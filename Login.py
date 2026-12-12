import os
import json
import requests
from datetime import datetime
from typing import Optional
import firebase_admin
from firebase_admin import credentials, auth, firestore
from fastapi import FastAPI, HTTPException, Header
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr
from dotenv import load_dotenv

load_dotenv()

# ==========================================
# INISIALISASI FIREBASE ADMIN SDK
# ==========================================
if not firebase_admin._apps:
    firebase_env = os.getenv("FIREBASE_SERVICE_ACCOUNT")
    if firebase_env:
        cred = credentials.Certificate(json.loads(firebase_env, strict=False))
    else:
        base_dir = os.path.dirname(os.path.abspath(__file__))
        key_path = os.path.join(base_dir, "ServiceAccountKey.json")
        if not os.path.exists(key_path):
            key_path = "ServiceAccountKey.json"
        cred = credentials.Certificate(key_path)
    firebase_admin.initialize_app(cred)

FIREBASE_API_KEY = os.getenv("FIREBASE_API_KEY", "")

app = FastAPI(title="SpeakUp API", version="1.1.0")

# Izinkan akses dari React Native / Expo Go / Web
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ==========================================
# SCHEMAS REQUEST
# ==========================================
class GoogleLoginRequest(BaseModel):
    id_token: str


class EmailLoginRequest(BaseModel):
    email: EmailStr
    password: str


class EmailRegisterRequest(BaseModel):
    name: str
    email: EmailStr
    password: str


class SyncUserRequest(BaseModel):
    user_id: str
    email: str = ""
    name: str = ""


# ==========================================
# HELPER FIRESTORE USER & DAILY TOKEN RESET
# ==========================================
def get_or_create_user_profile(uid: str, email: str, name: str, provider: str) -> dict:
    db = firestore.client()
    user_ref = db.collection("users").document(uid)
    user_doc = user_ref.get()
    today_str = datetime.now().strftime("%Y-%m-%d")

    if not user_doc.exists:
        user_data = {
            "user_id": uid,
            "email": email,
            "name": name or (email.split("@")[0] if email else "User"),
            "auth_provider": provider,
            "tokens": 5,
            "last_token_reset": today_str,
            "created_at": datetime.now().isoformat(),
        }
        user_ref.set(user_data)
        return user_data

    user_data = user_doc.to_dict() or {}
    if user_data.get("last_token_reset") != today_str:
        new_tokens = max(user_data.get("tokens", 0), 5)
        user_ref.update({"tokens": new_tokens, "last_token_reset": today_str})
        user_data["tokens"] = new_tokens
        user_data["last_token_reset"] = today_str

    return user_data


def decode_bearer_token(authorization: Optional[str]) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail="Header Authorization: Bearer <id_token> wajib disertakan."
        )
    token = authorization.split("Bearer ", 1)[1].strip()
    try:
        return auth.verify_id_token(token)
    except Exception as e:
        raise HTTPException(
            status_code=401,
            detail=f"Session token tidak valid atau sudah kedaluwarsa: {str(e)}"
        )


# ==========================================
# ENDPOINTS AUTENTIKASI & SESSION
# ==========================================
@app.get("/")
def health_check():
    return {"status": "online", "service": "SpeakUp Backend API"}


@app.post("/api/login/google")
async def login_with_google(payload: GoogleLoginRequest):
    """Verifikasi Firebase ID Token hasil Google Sign-In dari frontend."""
    try:
        decoded_token = auth.verify_id_token(payload.id_token)
        uid = decoded_token["uid"]
        email = decoded_token.get("email", "")
        name = decoded_token.get("name", email.split("@")[0] if email else "User")

        user_data = get_or_create_user_profile(uid, email, name, provider="google")

        return {
            "status": "success",
            "user_id": uid,
            "id_token": payload.id_token,
            "data": user_data,
        }
    except Exception as e:
        raise HTTPException(
            status_code=401,
            detail=f"Autentikasi Google gagal atau token tidak valid: {str(e)}",
        )


@app.post("/api/login")
async def login_with_email(payload: EmailLoginRequest):
    """Login Email & Password melalui Firebase Auth REST API dan mengembalikan id_token."""
    if not FIREBASE_API_KEY:
        raise HTTPException(
            status_code=500,
            detail="FIREBASE_API_KEY belum diatur di environment server."
        )

    url = f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={FIREBASE_API_KEY}"
    res = requests.post(
        url,
        json={
            "email": payload.email,
            "password": payload.password,
            "returnSecureToken": True,
        },
        timeout=15,
    )
    result = res.json()

    if not res.ok:
        err_msg = result.get("error", {}).get("message", "Email atau password salah.")
        raise HTTPException(status_code=401, detail=f"Login gagal: {err_msg}")

    uid = result["localId"]
    id_token = result["idToken"]
    user_data = get_or_create_user_profile(
        uid=uid,
        email=payload.email,
        name=payload.email.split("@")[0],
        provider="password",
    )

    return {
        "status": "success",
        "user_id": uid,
        "id_token": id_token,
        "refresh_token": result.get("refreshToken", ""),
        "data": user_data,
    }


@app.post("/api/register")
async def register_with_email(payload: EmailRegisterRequest):
    """Registrasi akun baru Email & Password serta membuat profil token harian."""
    if not FIREBASE_API_KEY:
        raise HTTPException(
            status_code=500,
            detail="FIREBASE_API_KEY belum diatur di environment server."
        )

    url = f"https://identitytoolkit.googleapis.com/v1/accounts:signUp?key={FIREBASE_API_KEY}"
    res = requests.post(
        url,
        json={
            "email": payload.email,
            "password": payload.password,
            "returnSecureToken": True,
        },
        timeout=15,
    )
    result = res.json()

    if not res.ok:
        err_msg = result.get("error", {}).get("message", "Registrasi gagal.")
        raise HTTPException(status_code=400, detail=f"Registrasi gagal: {err_msg}")

    uid = result["localId"]
    id_token = result["idToken"]

    try:
        auth.update_user(uid, display_name=payload.name)
    except Exception:
        pass

    user_data = get_or_create_user_profile(
        uid=uid,
        email=payload.email,
        name=payload.name,
        provider="password",
    )

    return {
        "status": "success",
        "user_id": uid,
        "id_token": id_token,
        "refresh_token": result.get("refreshToken", ""),
        "data": user_data,
    }


@app.post("/api/users/sync")
async def sync_user_profile(
    payload: SyncUserRequest,
    authorization: Optional[str] = Header(None),
):
    """Sinkronisasi profil Firestore setelah login Firebase Client SDK di frontend."""
    if authorization:
        decoded = decode_bearer_token(authorization)
        if decoded["uid"] != payload.user_id:
            raise HTTPException(status_code=403, detail="User ID tidak cocok dengan token.")

    user_data = get_or_create_user_profile(
        uid=payload.user_id,
        email=payload.email,
        name=payload.name,
        provider="firebase_client",
    )
    return {"status": "success", "user_id": payload.user_id, "data": user_data}


@app.get("/api/me")
async def get_current_user(authorization: Optional[str] = Header(None)):
    """Cek status session token dan sisa kuota harian pengguna."""
    decoded = decode_bearer_token(authorization)
    uid = decoded["uid"]
    email = decoded.get("email", "")
    name = decoded.get("name", email.split("@")[0] if email else "User")
    user_data = get_or_create_user_profile(uid, email, name, provider="firebase")
    return {"status": "success", "user_id": uid, "data": user_data}


# Daftarkan router Home dan Upload
from Home import router as home_router
from Upload import router as upload_router

app.include_router(home_router)
app.include_router(upload_router)

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8000))
    uvicorn.run("Login:app", host="0.0.0.0", port=port, reload=True)