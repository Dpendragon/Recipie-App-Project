import { create, isAxiosError } from 'axios';
import { API_BASE_URL, API_TIMEOUT_MS } from '@/constants/api';
import { getToken } from '../auth/authStorage';

export const apiClient = create({
  baseURL: API_BASE_URL,
  timeout: API_TIMEOUT_MS,
});

// Nếu đang có token thì tự gắn vào header "Authorization: Bearer <token>".
apiClient.interceptors.request.use(async (config) => {
  const token = await getToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Các endpoint mà 401 KHÔNG có nghĩa là phiên đăng nhập hết hạn
// (vd đăng nhập sai mật khẩu, resetToken hết hạn).
const AUTH_FLOW_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/verify-reset-otp',
  '/auth/reset-password',
];

let unauthorizedHandler: (() => void) | null = null;

// AuthContext đăng ký hàm xử lý khi token bị server từ chối giữa phiên.
// Đăng ký qua callback để apiClient không phải import AuthContext (tránh vòng).
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

apiClient.interceptors.response.use(undefined, (error: unknown) => {
  if (isAxiosError(error) && error.response?.status === 401) {
    const url = error.config?.url ?? '';
    const sentToken = Boolean(error.config?.headers?.Authorization);
    if (sentToken && !AUTH_FLOW_PATHS.some((path) => url.startsWith(path))) {
      unauthorizedHandler?.();
    }
  }
  return Promise.reject(error);
});
