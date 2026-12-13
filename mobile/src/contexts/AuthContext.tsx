import {
  createContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { deleteToken, getToken, setToken } from '@/services/auth/authStorage';
import { getProfile } from '@/services/api/authApi';
import { setUnauthorizedHandler } from '@/services/api/apiClient';
import { clearCacheForUser } from '@/services/cache/cacheManager';
import { decodeUserIdFromToken } from '@/hooks/useCurrentUserId';

type AuthStatus = 'loading' | 'signedIn' | 'signedOut' | 'offline';

export type AuthContextValue = {
  status: AuthStatus;
  sessionExpired: boolean;
  signIn: (token: string, remember?: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  retry: () => void;
};

export const AuthContext = createContext<AuthContextValue | null>(null);

// Xoá cache offline của tài khoản đang đăng xuất: đọc
// userId từ token CÒN trong storage, nên phải gọi trước deleteToken. Dùng cho cả
// đăng xuất chủ động và đăng xuất cưỡng bức khi token hết hạn. Xoá cache thất bại
// không được chặn đăng xuất — token vẫn phải bị xoá.
async function clearCacheOfCurrentUser() {
  try {
    const token = await getToken();
    const userId = token ? decodeUserIdFromToken(token) : null;
    if (userId !== null) {
      await clearCacheForUser(userId);
    }
  } catch (error) {
    console.warn('[AuthContext] Xoá cache khi đăng xuất thất bại', error);
  }
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [sessionExpired, setSessionExpired] = useState(false);

  // Bản sao status cho handler 401 (gọi ngoài vòng render).
  const statusRef = useRef<AuthStatus>('loading');
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Đăng xuất cưỡng bức: token không còn được server chấp nhận.
  const expireSession = useCallback(async () => {
    await clearCacheOfCurrentUser();
    await deleteToken();
    setSessionExpired(true);
    setStatus('signedOut');
  }, []);

  // Kiểm tra phiên đăng nhập. Không đặt 'loading' ở đây: lần đầu status đã là
  // 'loading', còn retry tự đặt trước khi gọi.
  const checkSession = useCallback(async () => {
    const token = await getToken();

    if (!token) {
      setStatus('signedOut');
      return;
    }

    try {
      await getProfile();
      setStatus('signedIn');
    } catch (error: any) {
      if (error?.response?.status === 401) {
        await expireSession();
      } else {
        setStatus('offline');
      }
    }
  }, [expireSession]);

  useEffect(() => {
    // checkSession chỉ setState sau await getToken() (không đồng bộ), rule báo nhầm.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    checkSession();
  }, [checkSession]);

  const retry = useCallback(() => {
    setStatus('loading');
    checkSession();
  }, [checkSession]);

  // Token hết hạn hoặc bị thu hồi (vd đổi mật khẩu) GIỮA phiên: mọi API trả 401
  // đều đưa về màn đăng nhập. Lúc đang kiểm tra phiên thì checkSession tự xử lý.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (statusRef.current !== 'signedIn') return;
      statusRef.current = 'signedOut';
      expireSession();
    });
    return () => setUnauthorizedHandler(null);
  }, [expireSession]);

  const signIn = useCallback(async (token: string, remember = true) => {
    await setToken(token, remember);
    setSessionExpired(false);
    setStatus('signedIn');
  }, []);

  const signOut = useCallback(async () => {
    await clearCacheOfCurrentUser();
    await deleteToken();
    setSessionExpired(false);
    setStatus('signedOut');
  }, []);

  return (
    <AuthContext.Provider value={{ status, sessionExpired, signIn, signOut, retry }}>
      {children}
    </AuthContext.Provider>
  );
}
