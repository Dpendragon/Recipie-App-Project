import { SplashScreen } from 'expo-router';
import { useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';

SplashScreen.preventAutoHideAsync();

// Giữ splash screen cho tới khi biết chắc trạng thái đăng nhập
export function SplashScreenController() {
  const { status } = useAuth();

  useEffect(() => {
    if (status !== 'loading') {
      SplashScreen.hide();
    }
  }, [status]);

  return null;
}
