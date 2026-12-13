import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { API_BASE_URL } from '../env';

const BASE_URL_STORAGE_KEY = '@speakup_api_base_url';
const AUTH_STORAGE_KEY = '@speakup_auth_session';
const USER_HISTORY_PREFIX = '@speakup_user_history_';
const USER_DELETED_HISTORY_PREFIX = '@speakup_deleted_history_';

// Default backend URL from env.ts or platform/Expo Metro host fallback
const getDefaultBaseUrl = (): string => {
  if (process.env.EXPO_PUBLIC_API_BASE_URL) {
    return process.env.EXPO_PUBLIC_API_BASE_URL;
  }
  if (process.env.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL;
  }
  if (API_BASE_URL) {
    return API_BASE_URL;
  }
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.location?.hostname) {
      return `http://${window.location.hostname}:8000`;
    }
    return 'http://127.0.0.1:8000';
  }

  const hostUri =
    Constants.expoConfig?.hostUri ||
    (Constants as any).manifest2?.extra?.expoGo?.debuggerHost;

  if (typeof hostUri === 'string' && hostUri.length > 0) {
    const host = hostUri.split(':')[0];
    if (host === 'localhost' || host === '127.0.0.1') {
      return Platform.OS === 'android'
        ? 'http://10.0.2.2:8000'
        : 'http://127.0.0.1:8000';
    }
    return `http://${host}:8000`;
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:8000';
  }
  return 'http://127.0.0.1:8000';
};

export interface AuthSession {
  userId: string;
  email: string;
  token?: string | null;
  idToken?: string;
  refreshToken?: string;
  name?: string;
}

export interface StorePackage {
  package_id: string;
  tokens: number;
  price_idr: number;
}

export interface StoreInfoResponse {
  status: string;
  current_tokens: number;
  seconds_until_refresh: number;
  refresh_rule: string;
  packages: StorePackage[];
}

export interface StoreEvent {
  event_id: string;
  title: string;
  description: string;
  discount_percent: number;
}

export interface BackendFillerWordItem {
  word: string;
  count: number;
}

export interface BackendObjectiveEvaluation {
  objective: string;
  achieved: boolean;
  feedback: string;
}

export interface SpeechReviewData {
  overall_score: number;
  summary: string;
  wpm: number;
  wpm_status: string;
  total_filler_words: number;
  filler_words_breakdown: BackendFillerWordItem[];
  objectives_evaluation: BackendObjectiveEvaluation[];
  strengths: string[];
  areas_to_improve: string[];
  pacing_and_pitch_notes: string;
}

export interface UploadHistoryRecord {
  history_id: string;
  user_id: string;
  file_name?: string;
  filename?: string;
  source_type: 'upload' | 'recording';
  event_context: 'formal' | 'business' | 'non_formal' | 'keynote' | string;
  key_objectives?: string[];
  duration_seconds: number;
  total_words?: number;
  wpm?: number;
  total_filler_words?: number;
  filler_words?: BackendFillerWordItem[];
  transcript?: string;
  annotated_transcript?: string;
  review?: SpeechReviewData;
  speech_review?: string;
  created_at: string | { _seconds?: number; seconds?: number };
}

export interface HomeSummaryResponse {
  status: string;
  tokens: number;
  recent_history: UploadHistoryRecord[];
  store_events: StoreEvent[];
}

export interface UploadAudioResponse {
  status: string;
  history_id: string;
  remaining_tokens: number;
  data: UploadHistoryRecord;
}

/**
 * Pure JavaScript Base64 decoder to prevent `atob` runtime crashes on React Native / Hermes
 */
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
function b64DecodeUnicode(str: string): string {
  let output = '';
  let chr1: number, chr2: number, chr3: number;
  let enc1: number, enc2: number, enc3: number, enc4: number;
  let i = 0;

  const cleaned = str.replace(/[^A-Za-z0-9\+\/\=]/g, '');

  while (i < cleaned.length) {
    enc1 = B64_CHARS.indexOf(cleaned.charAt(i++));
    enc2 = B64_CHARS.indexOf(cleaned.charAt(i++));
    enc3 = B64_CHARS.indexOf(cleaned.charAt(i++));
    enc4 = B64_CHARS.indexOf(cleaned.charAt(i++));

    chr1 = (enc1 << 2) | (enc2 >> 4);
    chr2 = ((enc2 & 15) << 4) | (enc3 >> 2);
    chr3 = ((enc3 & 3) << 6) | enc4;

    output += String.fromCharCode(chr1);
    if (enc3 !== 64 && chr2 !== 0) output += String.fromCharCode(chr2);
    if (enc4 !== 64 && chr3 !== 0) output += String.fromCharCode(chr3);
  }

  return output;
}

/**
 * Safely decodes JWT payload to extract user UID (works for both Firebase custom token & idToken)
 */
export function extractUidFromJwt(jwtToken: string): string {
  try {
    const parts = jwtToken.split('.');
    if (parts.length < 2) return '';
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const decodedStr = b64DecodeUnicode(base64);
    const decoded = JSON.parse(decodedStr);

    // Custom tokens put user UID in 'uid'; ID tokens put it in 'user_id' or 'sub'
    return decoded.uid || decoded.user_id || decoded.sub || '';
  } catch (error) {
    console.error('Failed to decode JWT:', error);
    return '';
  }
}

export const ConfigStorage = {
  async getBaseUrl(): Promise<string> {
    const stored = await AsyncStorage.getItem(BASE_URL_STORAGE_KEY);
    return stored?.trim() || getDefaultBaseUrl();
  },
  async setBaseUrl(url: string): Promise<void> {
    await AsyncStorage.setItem(BASE_URL_STORAGE_KEY, url.trim());
  },
  async resetBaseUrl(): Promise<string> {
    await AsyncStorage.removeItem(BASE_URL_STORAGE_KEY);
    return getDefaultBaseUrl();
  },
};

export const AuthStorage = {
  async saveSession(session: AuthSession): Promise<void> {
    await AsyncStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  },
  async getSession(): Promise<AuthSession | null> {
    try {
      const raw = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  async clearSession(): Promise<void> {
    await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
  },
};

/**
 * Generic JSON API request with FastAPI detail error extraction
 */
export async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const baseUrl = await ConfigStorage.getBaseUrl();
  const url = `${baseUrl}${endpoint}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
  } catch {
    throw new Error(
      `Tidak dapat terhubung ke server backend di ${baseUrl}. Pastikan server FastAPI sedang berjalan.`
    );
  }

  let data: any = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    let errorMessage = 'Terjadi kesalahan pada server backend.';
    if (typeof data.detail === 'string') {
      errorMessage = data.detail;
    } else if (Array.isArray(data.detail) && data.detail[0]?.msg) {
      errorMessage = data.detail[0].msg;
    } else if (data.message) {
      errorMessage = data.message;
    }
    throw new Error(`${errorMessage} (${response.status}->${url})`);
  }

  return data as T;
}

/**
 * Multipart/form-data upload request (for Upload.py /api/upload)
 * Uses XMLHttpRequest for reliable FormData file uploads on Android OkHttp & HTTPS.
 */
export async function apiUpload<T>(
  endpoint: string,
  formData: FormData
): Promise<T> {
  const baseUrl = await ConfigStorage.getBaseUrl();
  const url = `${baseUrl}${endpoint}`;
  const session = await AuthStorage.getSession();
  const authToken = session?.idToken || session?.token;

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.timeout = 120000; // 2 minutes for Render cold start + Gemini processing

    if (authToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
    }

    xhr.onload = () => {
      let data: any = {};
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        data = {};
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as T);
      } else {
        let errorMessage = 'Gagal memproses file audio.';
        if (typeof data.detail === 'string') {
          errorMessage = data.detail;
        } else if (Array.isArray(data.detail) && data.detail[0]?.msg) {
          errorMessage = data.detail[0].msg;
        } else if (data.message) {
          errorMessage = data.message;
        }
        reject(new Error(`${errorMessage} (${xhr.status})`));
      }
    };

    xhr.onerror = () => {
      reject(
        new Error(
          `Gagal mengunggah file ke backend (${baseUrl}). Periksa koneksi internet atau server.`
        )
      );
    };

    xhr.ontimeout = () => {
      reject(
        new Error(
          `Waktu unggah habis saat menghubungi ${baseUrl}. Server mungkin sedang cold start, silakan coba lagi.`
        )
      );
    };

    xhr.send(formData);
  });
}

/**
 * High-level API Service wrapping all backend modules
 */
export const ApiService = {
  // Login.py routes
  async register(email: string, password: string, name?: string) {
    return apiRequest<{ status: string; message: string; user?: any }>('/api/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, ...(name ? { name } : {}) }),
    });
  },

  async login(email: string, password: string) {
    const res = await apiRequest<{
      status: string;
      message: string;
      token?: string;
      id_token?: string;
      idToken?: string;
      refreshToken?: string;
      user?: any;
    }>('/api/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });

    const resolvedToken = res.token || res.id_token || res.idToken || '';
    return {
      ...res,
      token: resolvedToken,
      idToken: res.idToken || res.id_token || resolvedToken,
    };
  },

  async verifyOtp(email: string, otpCode: string) {
    return apiRequest<{
      status: string;
      message: string;
      token: string | null;
    }>('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp_code: otpCode }),
    });
  },

  async resendOtp(email: string) {
    return apiRequest<{ status: string; message: string }>('/auth/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  async resetPassword(email: string) {
    return apiRequest<{ status: string; message: string }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  async getGoogleConfig() {
    return apiRequest<{ client_id: string }>('/auth/google-config');
  },

  async loginWithGoogle(params: { id_token?: string; access_token?: string }) {
    const res = await apiRequest<{
      status: string;
      message: string;
      token?: string;
      id_token?: string;
      idToken?: string;
      refreshToken?: string;
      email?: string;
      name?: string;
      user?: any;
    }>('/api/login/google', {
      method: 'POST',
      body: JSON.stringify(params),
    });

    const resolvedToken = res.token || res.id_token || res.idToken || '';
    return {
      ...res,
      token: resolvedToken,
      idToken: res.idToken || res.id_token || resolvedToken,
    };
  },

  async syncUserProfile(payload: Record<string, any>) {
    return apiRequest<{ status: string; message: string; data?: any }>('/api/users/sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getCurrentUser(idToken: string) {
    return apiRequest<{ status: string; user?: any }>('/api/me', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
  },

  // Home.py routes
  async getHomeSummary(userId: string) {
    return apiRequest<HomeSummaryResponse>(`/api/home/summary/${userId}`);
  },

  async getAllHistory(userId: string) {
    return apiRequest<{ status: string; total: number; data: UploadHistoryRecord[] }>(
      `/api/history/all/${userId}`
    );
  },

  async getHistoryDetail(historyId: string) {
    return apiRequest<{ status: string; data: UploadHistoryRecord }>(
      `/api/history/detail/${historyId}`
    );
  },

  async getStoreInfo(userId: string) {
    return apiRequest<StoreInfoResponse>(`/api/store/info/${userId}`);
  },

  async buyToken(userId: string, packageId: string) {
    return apiRequest<{
      status: string;
      message: string;
      new_token_balance: number;
    }>('/api/store/buy', {
      method: 'POST',
      body: JSON.stringify({ user_id: userId, package_id: packageId }),
    });
  },

  async updateProfileSettings(data: {
    userId: string;
    name?: string;
    notifications_enabled?: boolean;
    theme?: 'light' | 'dark' | 'system';
  }) {
    return apiRequest<{ status: string; message: string }>('/api/profile/settings', {
      method: 'PUT',
      body: JSON.stringify({
        user_id: data.userId,
        name: data.name,
        notifications_enabled: data.notifications_enabled,
        theme: data.theme,
      }),
    });
  },

  // Upload.py routes
  async uploadAudio(params: {
    userId: string;
    eventContext: 'formal' | 'business' | 'non_formal' | 'keynote';
    sourceType: 'upload' | 'recording';
    fileUri: string;
    filename?: string;
    mimeType?: string;
    keyObjectives?: string[];
  }): Promise<UploadAudioResponse> {
    const formData = new FormData();
    formData.append('user_id', params.userId);
    formData.append('event_context', params.eventContext);
    formData.append('source_type', params.sourceType);
    if (params.keyObjectives && params.keyObjectives.length > 0) {
      formData.append('key_objectives', JSON.stringify(params.keyObjectives));
    }

    const safeFilename = params.filename || `recording_${Date.now()}.m4a`;
    const ext = safeFilename.split('.').pop()?.toLowerCase();
    const extMimeMap: Record<string, string> = {
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
      mp4: 'audio/mp4',
      wav: 'audio/wav',
      webm: 'audio/webm',
    };
    const safeMimeType =
      (ext && extMimeMap[ext]) ||
      (params.mimeType && params.mimeType.includes('/') ? params.mimeType : 'audio/mp4');

    const normalizedUri = params.fileUri.startsWith('/')
      ? `file://${params.fileUri}`
      : params.fileUri;

    const fileObj: any = {
      uri: normalizedUri,
      name: safeFilename,
      type: safeMimeType,
    };
    formData.append('file', fileObj);

    return apiUpload<UploadAudioResponse>('/api/upload', formData);
  },
};

export interface LocalHistoryItem extends UploadHistoryRecord {
  localAudioUri?: string;
}

const getCreatedAtMs = (createdAt: UploadHistoryRecord['created_at']): number => {
  if (!createdAt) return 0;
  if (typeof createdAt === 'string') {
    const t = Date.parse(createdAt);
    return Number.isNaN(t) ? 0 : t;
  }
  const secs = createdAt._seconds ?? createdAt.seconds;
  return typeof secs === 'number' ? secs * 1000 : 0;
};

export const LocalHistoryStorage = {
  async getHistory(userId: string): Promise<LocalHistoryItem[]> {
    if (!userId) return [];
    try {
      const raw = await AsyncStorage.getItem(`${USER_HISTORY_PREFIX}${userId}`);
      if (!raw) return [];
      const parsed: LocalHistoryItem[] = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.sort((a, b) => getCreatedAtMs(b.created_at) - getCreatedAtMs(a.created_at))
        : [];
    } catch {
      return [];
    }
  },

  async getHistoryItem(userId: string, historyId: string): Promise<LocalHistoryItem | null> {
    const list = await this.getHistory(userId);
    return list.find((item) => item.history_id === historyId) || null;
  },

  async saveHistoryItem(userId: string, item: LocalHistoryItem): Promise<LocalHistoryItem[]> {
    if (!userId) return [];
    const list = await this.getHistory(userId);
    const existingIdx = list.findIndex((x) => x.history_id === item.history_id);
    let updated: LocalHistoryItem[];
    if (existingIdx >= 0) {
      updated = [...list];
      updated[existingIdx] = { ...updated[existingIdx], ...item };
    } else {
      updated = [item, ...list];
    }
    updated.sort((a, b) => getCreatedAtMs(b.created_at) - getCreatedAtMs(a.created_at));
    await AsyncStorage.setItem(`${USER_HISTORY_PREFIX}${userId}`, JSON.stringify(updated));
    return updated;
  },

  async deleteHistoryItem(userId: string, historyId: string): Promise<LocalHistoryItem[]> {
    if (!userId) return [];
    const list = await this.getHistory(userId);
    const updated = list.filter((item) => item.history_id !== historyId);
    await AsyncStorage.setItem(`${USER_HISTORY_PREFIX}${userId}`, JSON.stringify(updated));

    try {
      const rawDel = await AsyncStorage.getItem(`${USER_DELETED_HISTORY_PREFIX}${userId}`);
      const deletedIds: string[] = rawDel ? JSON.parse(rawDel) : [];
      if (!deletedIds.includes(historyId)) {
        deletedIds.push(historyId);
        await AsyncStorage.setItem(
          `${USER_DELETED_HISTORY_PREFIX}${userId}`,
          JSON.stringify(deletedIds)
        );
      }
    } catch {
      // ignore
    }
    return updated;
  },

  async syncBackendHistory(
    userId: string,
    backendItems: UploadHistoryRecord[]
  ): Promise<LocalHistoryItem[]> {
    if (!userId) return [];
    const localList = await this.getHistory(userId);
    let deletedIds: string[] = [];
    try {
      const rawDel = await AsyncStorage.getItem(`${USER_DELETED_HISTORY_PREFIX}${userId}`);
      deletedIds = rawDel ? JSON.parse(rawDel) : [];
    } catch {
      deletedIds = [];
    }

    const byId = new Map<string, LocalHistoryItem>();
    for (const item of localList) {
      byId.set(item.history_id, item);
    }
    for (const bItem of backendItems) {
      if (deletedIds.includes(bItem.history_id)) continue;
      const existing = byId.get(bItem.history_id);
      byId.set(bItem.history_id, existing ? { ...bItem, localAudioUri: existing.localAudioUri } : bItem);
    }

    const merged = Array.from(byId.values()).sort(
      (a, b) => getCreatedAtMs(b.created_at) - getCreatedAtMs(a.created_at)
    );
    await AsyncStorage.setItem(`${USER_HISTORY_PREFIX}${userId}`, JSON.stringify(merged));
    return merged;
  },
};