import os
import re
import json
import time
import tempfile
from datetime import datetime
from typing import Optional
from fastapi import APIRouter, HTTPException, UploadFile, File, Form, Header
from pydantic import BaseModel, Field
from firebase_admin import firestore, auth
from google import genai
from google.genai import types

router = APIRouter(prefix="/api", tags=["Upload & Audio Review"])

PRIMARY_MODEL = os.getenv("GEMINI_PRIMARY_MODEL", "gemini-4-hydrogen")
FALLBACK_MODEL = os.getenv("GEMINI_FALLBACK_MODEL", "gemini-3.8-flash")
REQUIRE_AUTH_TOKEN = os.getenv("REQUIRE_AUTH_TOKEN", "false").lower() == "true"
MAX_AUDIO_DURATION_SECONDS = 300


def get_db():
    return firestore.client()


def get_gemini_client():
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY belum dikonfigurasi di server.")
    return genai.Client(api_key=api_key)


# ==========================================
# SCHEMAS OUTPUT JSON TERSTRUKTUR
# ==========================================
class FillerWordItem(BaseModel):
    word: str = Field(description="Kata pengisi terdeteksi: uhhh, ehh, uhhmmm, eee, mmm, anu, dll.")
    count: int = Field(description="Jumlah kemunculan kata pengisi")


class ObjectiveEvaluationItem(BaseModel):
    objective: str = Field(description="Teks poin target dari Key Objectives Checklist")
    achieved: bool = Field(description="True jika pembicara berhasil menyampaikan poin ini dalam audio, False jika belum")
    feedback: str = Field(description="Penjelasan singkat bukti dari ucapan atau saran perbaikan tanpa simbol markdown")


class VerbatimTranscriptSchema(BaseModel):
    transcript: str = Field(
        description="Transkrip verbatim lengkap dengan simbol intonasi (^, \\, -, ~, !, ?) dan seluruh filler words."
    )
    spoken_duration_seconds: float = Field(description="Durasi audio dalam detik.")
    total_words: int = Field(description="Total kata yang diucapkan.")
    filler_words: list[FillerWordItem] = Field(description="Rincian filler words yang terdeteksi.")


class SpeechReviewSchema(BaseModel):
    overall_score: int = Field(description="Skor keseluruhan public speaking (0-100).")
    summary: str = Field(description="Ringkasan evaluasi performa berbicara dalam teks polos tanpa markdown.")
    wpm: int = Field(description="Kecepatan bicara dalam Words Per Minute.")
    wpm_status: str = Field(description="Status tempo bicara: 'Ideal (120-150 WPM)', 'Terlalu Cepat', atau 'Terlalu Lambat'.")
    total_filler_words: int = Field(description="Total keseluruhan filler words.")
    filler_words_breakdown: list[FillerWordItem] = Field(description="Rincian jumlah masing-masing filler word.")
    objectives_evaluation: list[ObjectiveEvaluationItem] = Field(
        description="Hasil pengecekan AI terhadap setiap poin di Key Objectives Checklist."
    )
    strengths: list[str] = Field(description="Daftar kelebihan pembicara (teks polos tanpa ** atau #).")
    areas_to_improve: list[str] = Field(description="Daftar saran perbaikan (teks polos tanpa ** atau #).")
    pacing_and_pitch_notes: str = Field(description="Catatan tempo, jeda, dan variasi intonasi.")


# ==========================================
# VERIFIKASI ID TOKEN & KUOTA PENGGUNA
# ==========================================
def resolve_authenticated_user(
    form_user_id: Optional[str],
    authorization: Optional[str]
) -> str:
    """
    Memverifikasi Firebase ID Token dari header Authorization: Bearer <id_token>.
    Jika header dikirim, uid asli dari token divalidasi dan dipastikan cocok dengan form_user_id.
    """
    if authorization and authorization.startswith("Bearer "):
        token = authorization.split("Bearer ", 1)[1].strip()
        try:
            decoded = auth.verify_id_token(token)
        except Exception as e:
            raise HTTPException(
                status_code=401,
                detail=f"Session token tidak valid atau kedaluwarsa: {str(e)}"
            )

        token_uid = decoded["uid"]
        if form_user_id and form_user_id != token_uid:
            raise HTTPException(
                status_code=403,
                detail="Akses ditolak: user_id tidak sesuai dengan pemilik token."
            )
        return token_uid

    if REQUIRE_AUTH_TOKEN:
        raise HTTPException(
            status_code=401,
            detail="Header Authorization: Bearer <id_token> wajib dikirim."
        )

    if not form_user_id:
        raise HTTPException(status_code=400, detail="user_id wajib diisi.")

    return form_user_id


def verify_user_and_tokens(user_id: str, db):
    if not re.match(r"^[a-zA-Z0-9]{20,36}$", user_id):
        raise HTTPException(status_code=400, detail="Format user_id tidak valid.")

    user_ref = db.collection("users").document(user_id)
    user_doc = user_ref.get()

    if not user_doc.exists:
        try:
            auth.get_user(user_id)
        except Exception:
            raise HTTPException(status_code=404, detail="User ID tidak ditemukan.")

    today_str = datetime.now().strftime("%Y-%m-%d")

    if not user_doc.exists:
        user_ref.set({"tokens": 5, "last_token_reset": today_str}, merge=True)
        return user_ref, 5

    data = user_doc.to_dict() or {}
    current_tokens = data.get("tokens", 5)
    last_reset = data.get("last_token_reset", "")

    if last_reset != today_str:
        if current_tokens < 5:
            current_tokens = 5
        user_ref.update({"tokens": current_tokens, "last_token_reset": today_str})

    if current_tokens <= 0:
        raise HTTPException(status_code=403, detail="Token harian habis.")

    return user_ref, current_tokens


def get_mime_type(filename: str) -> str:
    ext = os.path.splitext(filename)[1].lower()
    mime_map = {
        ".mp3": "audio/mpeg",
        ".mp4": "audio/mp4",
        ".m4a": "audio/mp4",
        ".wav": "audio/wav",
        ".webm": "audio/webm",
    }
    if ext not in mime_map:
        raise HTTPException(
            status_code=400,
            detail="Format file tidak didukung. Gunakan .mp3, .m4a, .wav, .mp4, atau .webm."
        )
    return mime_map[ext]


def call_gemini_with_retry(
    client,
    contents,
    config=None,
    model: str = PRIMARY_MODEL,
    max_retries: int = 3
):
    models_to_try = [model]
    if FALLBACK_MODEL and FALLBACK_MODEL not in models_to_try:
        models_to_try.append(FALLBACK_MODEL)

    last_error = None

    for current_model in models_to_try:
        for attempt in range(max_retries):
            try:
                kwargs = {"model": current_model, "contents": contents}
                if config is not None:
                    kwargs["config"] = config
                return client.models.generate_content(**kwargs)
            except Exception as e:
                last_error = e
                error_str = str(e)
                if "404" in error_str or "NOT_FOUND" in error_str:
                    break
                if any(code in error_str for code in ["503", "429", "UNAVAILABLE", "RESOURCE_EXHAUSTED"]):
                    time.sleep(2 * (attempt + 1))
                    continue
                raise e

    raise HTTPException(
        status_code=502,
        detail=f"Gemini API gagal memproses audio: {str(last_error)}"
    )


# ==========================================
# ENDPOINT UPLOAD & EVALUASI AUDIO
# ==========================================
@router.post("/upload")
async def upload_and_review_audio(
    user_id: Optional[str] = Form(None),
    event_context: Optional[str] = Form(None),
    source_type: Optional[str] = Form("upload"),
    key_objectives: Optional[str] = Form(None),
    authorization: Optional[str] = Header(None),
    file: UploadFile = File(...)
):
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="File audio wajib diunggah.")

    # Verifikasi session token (id_token) jika dikirim oleh frontend
    verified_user_id = resolve_authenticated_user(user_id, authorization)

    mime_type = get_mime_type(file.filename)
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="File audio kosong.")

    # Parse daftar Key Objectives Checklist dari frontend
    parsed_objectives: list[str] = []
    if key_objectives:
        try:
            loaded = json.loads(key_objectives)
            if isinstance(loaded, list):
                parsed_objectives = [str(item).strip() for item in loaded if str(item).strip()]
        except Exception:
            parsed_objectives = [line.strip() for line in key_objectives.split(",") if line.strip()]

    db = get_db()
    user_ref, current_tokens = verify_user_and_tokens(verified_user_id, db)
    client = get_gemini_client()

    uploaded_gemini_file = None
    temp_file_path = None

    try:
        if len(file_bytes) < 15 * 1024 * 1024:
            audio_part = types.Part.from_bytes(data=file_bytes, mime_type=mime_type)
        else:
            suffix = os.path.splitext(file.filename)[1].lower()
            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                tmp.write(file_bytes)
                temp_file_path = tmp.name
            uploaded_gemini_file = client.files.upload(file=temp_file_path)
            audio_part = uploaded_gemini_file

        # STAGE 1: VERBATIM STT, PITCH & FILLER WORDS
        stt_prompt = (
            "Dengarkan rekaman audio ini dan buat transkrip VERBATIM persis seperti ucapan asli.\n"
            "Aturan:\n"
            "1. Jangan merapikan tata bahasa atau menghapus keraguan.\n"
            "2. Hitung semua filler words seperti 'uhhh', 'ehh', 'uhhmmm', 'eee', 'mmm', 'um', 'uh', 'like', 'anu'.\n"
            "3. Beri simbol intonasi suara: '^' (naik), '\\' (turun), '-' (datar), '~' (ragu), '!' (penekanan), '?' (tanya).\n"
            "4. Hitung total durasi audio (detik) dan total kata yang diucapkan.\n"
            "5. Keluarkan JSON murni sesuai skema tanpa simbol markdown ** atau #."
        )

        stt_response = call_gemini_with_retry(
            client=client,
            contents=[audio_part, stt_prompt],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=VerbatimTranscriptSchema,
                temperature=0.1,
            ),
        )

        stt_data = json.loads(stt_response.text)
        duration_sec = float(stt_data.get("spoken_duration_seconds", 0))

        if duration_sec > MAX_AUDIO_DURATION_SECONDS:
            raise HTTPException(
                status_code=400,
                detail=f"Durasi audio ({int(duration_sec)} detik) melebihi batas maksimal 300 detik."
            )

        transcript_text = stt_data.get("transcript", "")
        total_words = int(stt_data.get("total_words", len(transcript_text.split())))
        filler_list = stt_data.get("filler_words", [])
        total_fillers = sum(int(item.get("count", 0)) for item in filler_list)
        calculated_wpm = round((total_words / duration_sec) * 60) if duration_sec > 0 else 0

        # STAGE 2: REVIEW PUBLIC SPEAKING + EVALUASI KEY OBJECTIVES
        context_note = f"Konteks acara: {event_context}." if event_context else "Konteks acara: Presentasi umum."
        objectives_instruction = (
            f"Daftar Key Objectives Checklist yang harus dievaluasi dari transkrip:\n"
            f"{json.dumps(parsed_objectives, ensure_ascii=False)}\n"
            f"Periksa satu per satu apakah pembicara benar-benar menyampaikan poin tersebut dalam transkrip, lalu isi 'objectives_evaluation'."
            if parsed_objectives
            else "Tidak ada Key Objectives Checklist yang diaktifkan pengguna, kosongkan array 'objectives_evaluation' ([])."
        )

        review_prompt = (
            f"Kamu adalah pelatih public speaking profesional. Evaluasi rekaman berikut dalam Bahasa Indonesia.\n"
            f"{context_note}\n"
            f"Metrik terukur:\n"
            f"- Durasi: {round(duration_sec, 1)} detik\n"
            f"- Total Kata: {total_words} kata\n"
            f"- WPM: {calculated_wpm} kata per menit (ideal 120-150 WPM)\n"
            f"- Total Filler Words: {total_fillers} ({json.dumps(filler_list, ensure_ascii=False)})\n"
            f"- Transkrip Verbatim:\n{transcript_text}\n\n"
            f"{objectives_instruction}\n\n"
            f"Aturan wajib:\n"
            f"- Gunakan nilai wpm = {calculated_wpm} dan total_filler_words = {total_fillers}.\n"
            f"- DILARANG menggunakan simbol markdown seperti **, *, #, atau _ di dalam teks output."
        )

        review_response = call_gemini_with_retry(
            client=client,
            contents=[review_prompt],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=SpeechReviewSchema,
                temperature=0.4,
            ),
        )

        review_data = json.loads(review_response.text)
        review_data["wpm"] = calculated_wpm
        review_data["total_filler_words"] = total_fillers
        review_data["filler_words_breakdown"] = filler_list

        history_ref = db.collection("upload_history").document()
        history_id = history_ref.id
        created_at = datetime.now().isoformat()

        record = {
            "history_id": history_id,
            "user_id": verified_user_id,
            "file_name": file.filename,
            "source_type": source_type or "upload",
            "event_context": event_context or "",
            "key_objectives": parsed_objectives,
            "duration_seconds": round(duration_sec, 1),
            "total_words": total_words,
            "wpm": calculated_wpm,
            "total_filler_words": total_fillers,
            "filler_words": filler_list,
            "transcript": transcript_text,
            "review": review_data,
            "created_at": created_at,
        }

        history_ref.set(record)
        user_ref.update({"tokens": current_tokens - 1})

        return {
            "status": "success",
            "history_id": history_id,
            "remaining_tokens": current_tokens - 1,
            "data": record,
        }

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Terjadi kesalahan saat memproses audio: {str(e)}"
        )
    finally:
        if uploaded_gemini_file:
            try:
                client.files.delete(name=uploaded_gemini_file.name)
            except Exception:
                pass
        if temp_file_path and os.path.exists(temp_file_path):
            try:
                os.remove(temp_file_path)
            except Exception:
                pass