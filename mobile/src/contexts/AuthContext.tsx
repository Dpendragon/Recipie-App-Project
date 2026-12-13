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
import type { Role } from '@/types/auth.types';

type AuthStatus = 'loading' | 'signedIn' | 'signedOut' | 'offline';

export type AuthContextValue = {
  status: AuthStatus;
  sessionExpired: boolean;
  // Vai trò của tài khoản đang đăng nhập; null khi chưa đăng nhập.
  // Chỉ dùng để ẩn/hiện giao diện quản trị, backend vẫn tự kiểm tra quyền.
  role: Role | null;
  isAdmin: boolean;
  signIn: (token: string, remember?: boolean, role?: Role) => Promise<void>;
  signOut: () => Promise<void>;
  retry: () => void;
  syncRole: (role: Role) => void;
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
  const [role, setRole] = useState<Role | null>(null);

  // Bản sao status cho handler 401 (gọi ngoài vòng render).
  const statusRef = useRef<AuthStatus>('loading');
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Đăng xuất cưỡng bức: token không còn được server chấp nhận.
  const expireSession = useCallback(async () => {
    await clearCacheOfCurrentUser();
    await deleteToken();
    setRole(null);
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
      const profile = await getProfile();
      setRole(profile.role);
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

  // role lấy từ phản hồi POST /auth/login nên không cần gọi thêm /auth/profile.
  const signIn = useCallback(async (token: string, remember = true, nextRole?: Role) => {
    await setToken(token, remember);
    setRole(nextRole ?? 'USER');
    setSessionExpired(false);
    setStatus('signedIn');
  }, []);

  const signOut = useCallback(async () => {
    await clearCacheOfCurrentUser();
    await deleteToken();
    setRole(null);
    setSessionExpired(false);
    setStatus('signedOut');
  }, []);

  // Màn Tài khoản tải lại profile mỗi lần mở: cập nhật role nếu admin khác vừa đổi.
  const syncRole = useCallback((nextRole: Role) => setRole(nextRole), []);

  return (
    <AuthContext.Provider
      value={{
        status,
        sessionExpired,
        role,
        isAdmin: role === 'ADMIN',
        signIn,
        signOut,
        retry,
        syncRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
