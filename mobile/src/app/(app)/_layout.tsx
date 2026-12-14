import { Stack } from 'expo-router';
import { SearchProvider } from '@/contexts/SearchContext';
import { useAuth } from '@/hooks/useAuth';

export default function AppLayout() {
  const { isAdmin } = useAuth();

  // Các màn quản trị chỉ mở được khi tài khoản là ADMIN, cùng cách _layout gốc
  // bảo vệ (app) và (auth). Đây chỉ là lớp giao diện: API /admin/* tự trả 403.
  return (
    <SearchProvider>
      <Stack screenOptions={{ headerShown: false }}>
        {/* Màn khai báo đầu tiên là màn mở đầu của Stack: phải là các tab, nếu không
            tài khoản ADMIN sẽ mở thẳng vào admin/users và không có màn để quay lại. */}
        <Stack.Screen name="(tabs)" />
        <Stack.Protected guard={isAdmin}>
          <Stack.Screen name="admin/users" />
          <Stack.Screen name="admin/reviews" />
        </Stack.Protected>
      </Stack>
    </SearchProvider>
  );
}
