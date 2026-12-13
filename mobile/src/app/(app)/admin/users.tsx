import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AdminScreenHeader } from '@/components/admin/AdminScreenHeader';
import { ActionButton } from '@/components/common/ActionButton';
import { Notice } from '@/components/common/Notice';
import { SearchBar } from '@/components/common/SearchBar';
import { Toast } from '@/components/common/Toast';
import { fontSize, spacing } from '@/constants/layout';
import { colors, fonts, radius } from '@/constants/theme';
import { useCurrentUserId } from '@/hooks/useCurrentUserId';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { usePagedList } from '@/hooks/usePagedList';
import { useToast } from '@/hooks/useToast';
import { listUsers, updateUserRole } from '@/services/api/adminApi';
import type { AdminUser } from '@/types/admin.types';
import { getApiErrorMessage } from '@/utils/helpers';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 400;

export default function AdminUsersScreen() {
  const router = useRouter();
  const currentUserId = useCurrentUserId();
  const { toast, showToast } = useToast();
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);
  // id người dùng đang được đổi vai trò, để khoá nút của dòng đó.
  const [pendingId, setPendingId] = useState<number | null>(null);

  const fetchPage = useCallback(
    (cursor?: number) => listUsers(debouncedQuery, cursor, PAGE_SIZE),
    [debouncedQuery],
  );
  const list = usePagedList<AdminUser>(fetchPage, (message) => showToast(message, 'error'));
  const { setItems } = list;

  const changeRole = useCallback(
    async (user: AdminUser) => {
      const nextRole = user.role === 'ADMIN' ? 'USER' : 'ADMIN';
      setPendingId(user.id);
      try {
        const updated = await updateUserRole(user.id, nextRole);
        setItems((current) => current.map((item) => (item.id === updated.id ? updated : item)));
        showToast(
          nextRole === 'ADMIN'
            ? `Đã cấp quyền quản trị cho ${displayName(user)}`
            : `Đã gỡ quyền quản trị của ${displayName(user)}`,
        );
      } catch (error) {
        showToast(getApiErrorMessage(error), 'error');
      } finally {
        setPendingId(null);
      }
    },
    [setItems, showToast],
  );

  const confirmChangeRole = (user: AdminUser) => {
    const promote = user.role !== 'ADMIN';
    Alert.alert(
      promote ? 'Cấp quyền quản trị?' : 'Gỡ quyền quản trị?',
      promote
        ? `${displayName(user)} sẽ quản lý được người dùng và xoá nội dung của người khác.`
        : `${displayName(user)} sẽ trở lại tài khoản thường.`,
      [
        { text: 'Huỷ', style: 'cancel' },
        {
          text: promote ? 'Cấp quyền' : 'Gỡ quyền',
          style: promote ? 'default' : 'destructive',
          onPress: () => void changeRole(user),
        },
      ],
    );
  };

  const renderBody = () => {
    if (list.phase === 'loading') {
      return (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      );
    }

    if (list.phase === 'error') {
      return (
        <View style={styles.errorBlock}>
          <Notice
            variant="error"
            title="Không tải được danh sách người dùng"
            message={list.errorMessage ?? 'Đã có lỗi xảy ra. Vui lòng thử lại.'}
          />
          <ActionButton title="Thử lại" onPress={list.retry} />
        </View>
      );
    }

    return (
      <FlatList
        data={list.items}
        keyExtractor={(user) => String(user.id)}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        onEndReached={() => void list.loadMore()}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={list.refreshing}
            onRefresh={list.refresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
        ListEmptyComponent={
          <Text style={styles.empty}>
            {debouncedQuery ? 'Không có người dùng nào khớp từ khoá.' : 'Chưa có người dùng nào.'}
          </Text>
        }
        renderItem={({ item }) => (
          <UserRow
            user={item}
            isSelf={item.id === currentUserId}
            pending={pendingId === item.id}
            onChangeRole={() => confirmChangeRole(item)}
          />
        )}
        ListFooterComponent={
          list.loadingMore ? <ActivityIndicator color={colors.primary} /> : null
        }
      />
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <AdminScreenHeader
        title="Quản lý người dùng"
        subtitle="Tìm tài khoản theo tên hoặc email, cấp hoặc gỡ quyền quản trị."
        onBack={() => router.back()}
      />
      <View style={styles.search}>
        <SearchBar
          value={query}
          onChangeText={setQuery}
          onClear={() => setQuery('')}
          placeholder="Tìm theo tên hoặc email"
        />
      </View>

      {renderBody()}

      <Toast toast={toast} />
    </SafeAreaView>
  );
}

function displayName(user: AdminUser): string {
  return user.name?.trim() || user.email;
}

type UserRowProps = {
  user: AdminUser;
  isSelf: boolean;
  pending: boolean;
  onChangeRole: () => void;
};

function UserRow({ user, isSelf, pending, onChangeRole }: UserRowProps) {
  const isAdmin = user.role === 'ADMIN';
  const name = user.name?.trim() || 'Chưa đặt tên';

  return (
    <View style={styles.row}>
      <View style={styles.avatar}>
        <Text style={styles.initial}>{(user.name?.trim() || user.email).charAt(0).toUpperCase()}</Text>
      </View>
      <View style={styles.rowText}>
        <View style={styles.nameLine}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          <View style={[styles.badge, isAdmin ? styles.badgeAdmin : null]}>
            <Text style={[styles.badgeText, isAdmin ? styles.badgeTextAdmin : null]}>
              {isAdmin ? 'ADMIN' : 'USER'}
            </Text>
          </View>
        </View>
        <Text style={styles.email} numberOfLines={1}>
          {user.email}
        </Text>
      </View>
      {isSelf ? (
        // Không cho tự đổi vai trò của mình (server cũng chặn).
        <Text style={styles.selfLabel}>Bạn</Text>
      ) : (
        <Pressable
          onPress={onChangeRole}
          disabled={pending}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={isAdmin ? `Gỡ quyền quản trị của ${name}` : `Cấp quyền quản trị cho ${name}`}
          style={({ pressed }) => [styles.roleButton, pressed || pending ? styles.pressed : null]}
        >
          {pending ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Text style={[styles.roleButtonText, isAdmin ? styles.demoteText : null]}>
              {isAdmin ? 'Gỡ quyền' : 'Cấp quyền'}
            </Text>
          )}
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  search: { paddingHorizontal: 22, paddingBottom: 12 },
  list: { paddingHorizontal: 22, paddingBottom: 40, gap: 10 },
  center: { alignItems: 'center', paddingVertical: 40 },
  errorBlock: { gap: 14, paddingHorizontal: 22 },
  empty: {
    paddingVertical: 32,
    textAlign: 'center',
    fontFamily: fonts.regular,
    fontSize: fontSize.xs,
    color: colors.textMid,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: 14,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.softGreen,
  },
  initial: { fontFamily: fonts.bold, fontSize: 16, color: colors.primary },
  rowText: { flex: 1, gap: 2 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, fontFamily: fonts.semiBold, fontSize: 15, color: colors.textDark },
  email: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
  },
  badgeAdmin: { backgroundColor: colors.primary },
  badgeText: { fontFamily: fonts.semiBold, fontSize: 10, color: colors.textMid },
  badgeTextAdmin: { color: colors.white },
  selfLabel: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  roleButton: {
    minWidth: 82,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  roleButtonText: { fontFamily: fonts.semiBold, fontSize: 12, color: colors.primary },
  demoteText: { color: colors.error },
  pressed: { opacity: 0.6 },
});
