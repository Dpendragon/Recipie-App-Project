import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter, type Href } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AuthScreenHeader } from '@/components/auth/AuthScreenHeader';
import { ActionButton } from '@/components/common/ActionButton';
import { FormField } from '@/components/common/FormField';
import { Icon } from '@/components/common/Icon';
import { icons, type IconAsset } from '@/constants/assets';
import { colors, fonts, radius } from '@/constants/theme';
import { useAuth } from '@/hooks/useAuth';
import { getProfile, updateProfile } from '@/services/api/authApi';
import { uploadImage } from '@/services/api/mediaApi';
import type { User } from '@/types/auth.types';
import { getApiErrorMessage } from '@/utils/helpers';

// Giống form đăng công thức: nén nhẹ để ảnh dưới giới hạn 5 MB của backend.
const AVATAR_QUALITY = 0.7;
const NAME_MAX_LENGTH = 100;

type MenuItem = {
  title: string;
  subtitle: string;
  icon: IconAsset;
  href: Href;
};

// Lối vào các màn của riêng người dùng: công thức đã đăng, đăng món mới, đánh giá đã viết.
const MENU: MenuItem[] = [
  {
    title: 'Công thức của tôi',
    subtitle: 'Xem, sửa hoặc xoá món bạn đã đăng',
    icon: icons.notebookPen,
    href: '/recipe/my-recipes',
  },
  {
    title: 'Đăng công thức mới',
    subtitle: 'Chia sẻ món tủ của nhà bạn',
    icon: icons.formPlus,
    href: '/recipe/create',
  },
  {
    title: 'Đánh giá của tôi',
    subtitle: 'Những món bạn đã chấm sao',
    icon: icons.starFilled,
    href: '/my-reviews',
  },
];

// Chỉ hiện với tài khoản ADMIN.
const ADMIN_MENU: MenuItem[] = [
  {
    title: 'Quản lý người dùng',
    subtitle: 'Tìm tài khoản, cấp hoặc gỡ quyền quản trị',
    icon: icons.users,
    href: '/admin/users',
  },
  {
    title: 'Kiểm duyệt đánh giá',
    subtitle: 'Xem đánh giá mới và xoá nội dung vi phạm',
    icon: icons.shieldCheck,
    href: '/admin/reviews',
  },
];

export default function AccountScreen() {
  const router = useRouter();
  const { signOut, isAdmin, syncRole } = useAuth();
  const [user, setUser] = useState<User | null>(null);
  // null = không sửa tên; chuỗi = đang sửa với giá trị trong ô nhập.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Tên và email chỉ để hiển thị: lỗi hay mất mạng thì để trống, các nút vẫn dùng được.
  useEffect(() => {
    let active = true;
    getProfile()
      .then((profile) => {
        if (!active) return;
        setUser(profile);
        // Vai trò có thể vừa bị admin khác đổi: đồng bộ để ẩn/hiện mục Quản trị.
        syncRole(profile.role);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [syncRole]);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const confirmSignOut = () => {
    Alert.alert('Đăng xuất', 'Bạn có muốn đăng xuất khỏi Recipe App?', [
      { text: 'Huỷ', style: 'cancel' },
      { text: 'Đăng xuất', style: 'destructive', onPress: () => signOut() },
    ]);
  };

  const saveName = async () => {
    if (nameDraft === null) return;
    const name = nameDraft.trim();
    if (name.length > NAME_MAX_LENGTH) {
      setNameError(`Họ tên tối đa ${NAME_MAX_LENGTH} ký tự`);
      return;
    }
    setSavingName(true);
    setNameError(null);
    try {
      // Để trống là xoá tên.
      setUser(await updateProfile({ name: name || null }));
      setNameDraft(null);
    } catch (error) {
      setNameError(getApiErrorMessage(error));
    } finally {
      setSavingName(false);
    }
  };

  // Đổi ảnh đại diện: chọn ảnh -> POST /media/images -> PATCH /auth/profile.
  const changeAvatar = async () => {
    if (!user || uploadingAvatar) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: AVATAR_QUALITY,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (result.canceled || !result.assets[0]) return;

    setUploadingAvatar(true);
    try {
      const avatarUrl = await uploadImage(result.assets[0].uri);
      setUser(await updateProfile({ avatarUrl }));
    } catch (error) {
      Alert.alert('Không đổi được ảnh đại diện', getApiErrorMessage(error));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const displayName = user?.name?.trim() || 'Bạn';
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <AuthScreenHeader
          title="Tài khoản"
          subtitle="Thông tin cá nhân, công thức và đánh giá của bạn."
          onBack={goBack}
        />

        <View style={styles.profile}>
          <Pressable
            onPress={() => void changeAvatar()}
            disabled={!user || uploadingAvatar}
            accessibilityRole="button"
            accessibilityLabel="Đổi ảnh đại diện"
            style={styles.avatar}
          >
            {uploadingAvatar ? (
              <ActivityIndicator color={colors.primary} />
            ) : user?.avatarUrl ? (
              <Image source={{ uri: user.avatarUrl }} style={styles.avatarImage} contentFit="cover" />
            ) : user ? (
              <Text style={styles.initial}>{initial}</Text>
            ) : (
              <Icon icon={icons.user} />
            )}
          </Pressable>
          <View style={styles.profileText}>
            <Text style={styles.name} numberOfLines={1}>
              {displayName}
            </Text>
            {user ? (
              <Text style={styles.email} numberOfLines={1}>
                {user.email}
              </Text>
            ) : null}
          </View>
          {user && nameDraft === null ? (
            <Pressable
              onPress={() => {
                setNameError(null);
                setNameDraft(user.name ?? '');
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Sửa họ tên"
            >
              <Text style={styles.editLink}>Sửa</Text>
            </Pressable>
          ) : null}
        </View>

        {nameDraft !== null ? (
          <View style={styles.editCard}>
            <FormField
              label="Họ tên"
              hint={`Tối đa ${NAME_MAX_LENGTH} ký tự`}
              value={nameDraft}
              onChangeText={setNameDraft}
              maxLength={NAME_MAX_LENGTH}
              autoFocus
              error={nameError}
              placeholder="Để trống nếu không muốn hiện tên"
            />
            <View style={styles.editActions}>
              <View style={styles.editAction}>
                <ActionButton
                  title="Huỷ"
                  variant="secondary"
                  onPress={() => setNameDraft(null)}
                  disabled={savingName}
                />
              </View>
              <View style={styles.editAction}>
                <ActionButton title="Lưu" onPress={() => void saveName()} loading={savingName} />
              </View>
            </View>
          </View>
        ) : null}

        <MenuList items={MENU} onOpen={(href) => router.push(href)} />

        {isAdmin ? (
          <>
            <Text style={styles.sectionTitle}>Quản trị</Text>
            <MenuList items={ADMIN_MENU} onOpen={(href) => router.push(href)} />
          </>
        ) : null}

        <View style={styles.signOut}>
          <ActionButton title="Đăng xuất" variant="danger" onPress={confirmSignOut} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function MenuList({ items, onOpen }: { items: MenuItem[]; onOpen: (href: Href) => void }) {
  return (
    <View style={styles.menu}>
      {items.map((item, index) => (
        <Pressable
          key={item.title}
          onPress={() => onOpen(item.href)}
          accessibilityRole="button"
          accessibilityLabel={item.title}
          style={({ pressed }) => [
            styles.row,
            index > 0 ? styles.rowDivider : null,
            pressed ? styles.rowPressed : null,
          ]}
        >
          <View style={styles.rowIcon}>
            <Icon icon={item.icon} style={styles.rowIconImage} />
          </View>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>{item.title}</Text>
            <Text style={styles.rowSubtitle}>{item.subtitle}</Text>
          </View>
          <Icon icon={icons.chevronRight} style={styles.chevron} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  sectionTitle: {
    marginTop: 24,
    fontFamily: fonts.semiBold,
    fontSize: 13,
    color: colors.textMid,
  },
  scroll: { paddingHorizontal: 22, paddingTop: 12, paddingBottom: 32 },

  profile: {
    marginTop: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 18,
    borderRadius: radius.card,
    backgroundColor: colors.softGreen,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  avatarImage: { width: '100%', height: '100%' },
  initial: { fontFamily: fonts.bold, fontSize: 22, color: colors.primary },
  profileText: { flex: 1, gap: 3 },
  name: { fontFamily: fonts.bold, fontSize: 18, color: colors.textDark },
  email: { fontFamily: fonts.regular, fontSize: 13, color: colors.textMid },
  editLink: { fontFamily: fonts.semiBold, fontSize: 13, color: colors.primary },
  editCard: {
    marginTop: 12,
    gap: 12,
    padding: 16,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  editActions: { flexDirection: 'row', gap: 10 },
  editAction: { flex: 1 },

  menu: {
    marginTop: 20,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 16 },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowPressed: { backgroundColor: colors.background },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.softGreen,
  },
  rowIconImage: { width: 19, height: 19 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontFamily: fonts.semiBold, fontSize: 15, color: colors.textDark },
  rowSubtitle: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.textMuted },
  chevron: { width: 18, height: 18 },

  signOut: { marginTop: 28 },
});
