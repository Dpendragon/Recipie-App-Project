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
import { Toast } from '@/components/common/Toast';
import { formatReviewDate, formatStars } from '@/components/review/format';
import { extraColors, fontSize } from '@/constants/layout';
import { colors, fonts, radius } from '@/constants/theme';
import { usePagedList } from '@/hooks/usePagedList';
import { useToast } from '@/hooks/useToast';
import { listReviews, removeReview } from '@/services/api/adminApi';
import type { AdminReview } from '@/types/admin.types';
import { getApiErrorMessage } from '@/utils/helpers';

const PAGE_SIZE = 20;
const COMMENT_LINES = 4;

export default function AdminReviewsScreen() {
  const router = useRouter();
  const { toast, showToast } = useToast();
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const fetchPage = useCallback((cursor?: number) => listReviews(cursor, PAGE_SIZE), []);
  const list = usePagedList<AdminReview>(fetchPage, (message) => showToast(message, 'error'));
  const { setItems } = list;

  const deleteReview = useCallback(
    async (review: AdminReview) => {
      setDeletingId(review.id);
      try {
        await removeReview(review.id);
        setItems((current) => current.filter((item) => item.id !== review.id));
        showToast('Đã xoá đánh giá');
      } catch (error) {
        showToast(getApiErrorMessage(error), 'error');
      } finally {
        setDeletingId(null);
      }
    },
    [setItems, showToast],
  );

  const confirmDelete = (review: AdminReview) => {
    Alert.alert(
      'Xoá đánh giá này?',
      `Đánh giá của ${review.author.name} cho "${review.recipeTitle}" sẽ bị xoá vĩnh viễn.`,
      [
        { text: 'Huỷ', style: 'cancel' },
        { text: 'Xoá', style: 'destructive', onPress: () => void deleteReview(review) },
      ],
    );
  };

  const openRecipe = (review: AdminReview) => {
    router.push({
      pathname: '/recipe/[id]',
      params: { id: review.recipeId, source: review.source },
    });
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
            title="Không tải được danh sách đánh giá"
            message={list.errorMessage ?? 'Đã có lỗi xảy ra. Vui lòng thử lại.'}
          />
          <ActionButton title="Thử lại" onPress={list.retry} />
        </View>
      );
    }

    return (
      <FlatList
        data={list.items}
        keyExtractor={(review) => String(review.id)}
        contentContainerStyle={styles.list}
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
        ListEmptyComponent={<Text style={styles.empty}>Chưa có đánh giá nào.</Text>}
        renderItem={({ item }) => (
          <ReviewRow
            review={item}
            deleting={deletingId === item.id}
            onOpenRecipe={() => openRecipe(item)}
            onDelete={() => confirmDelete(item)}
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
        title="Kiểm duyệt đánh giá"
        subtitle="Đánh giá mới nhất của mọi người dùng. Xoá những nội dung vi phạm."
        onBack={() => router.back()}
      />

      {renderBody()}

      <Toast toast={toast} />
    </SafeAreaView>
  );
}

type ReviewRowProps = {
  review: AdminReview;
  deleting: boolean;
  onOpenRecipe: () => void;
  onDelete: () => void;
};

function ReviewRow({ review, deleting, onOpenRecipe, onDelete }: ReviewRowProps) {
  const comment = review.comment?.trim();

  return (
    <View style={styles.card}>
      <Pressable
        onPress={onOpenRecipe}
        accessibilityRole="button"
        accessibilityLabel={`Xem công thức ${review.recipeTitle}`}
      >
        <Text style={styles.recipeTitle} numberOfLines={1}>
          {review.recipeTitle}
        </Text>
      </Pressable>

      <View style={styles.metaRow}>
        <Text style={styles.author} numberOfLines={1}>
          {`${review.author.name} · ${review.author.email}`}
        </Text>
        <Text style={styles.date}>{formatReviewDate(review.updatedAt)}</Text>
      </View>

      <Text style={styles.stars} accessibilityLabel={`${review.rating} trên 5 sao`}>
        {formatStars(review.rating)}
      </Text>

      {comment ? (
        <Text style={styles.comment} numberOfLines={COMMENT_LINES}>
          {comment}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <ActionButton
          title={deleting ? 'Đang xoá…' : 'Xoá đánh giá'}
          variant="danger"
          onPress={onDelete}
          disabled={deleting}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  list: { paddingHorizontal: 22, paddingBottom: 40, gap: 12 },
  center: { alignItems: 'center', paddingVertical: 40 },
  errorBlock: { gap: 14, paddingHorizontal: 22 },
  empty: {
    paddingVertical: 32,
    textAlign: 'center',
    fontFamily: fonts.regular,
    fontSize: fontSize.xs,
    color: colors.textMid,
  },

  card: {
    gap: 8,
    padding: 16,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  recipeTitle: { fontFamily: fonts.semiBold, fontSize: 15, color: colors.primary },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  author: { flex: 1, fontFamily: fonts.regular, fontSize: 12, color: colors.textMid },
  date: { fontFamily: fonts.regular, fontSize: 10, color: colors.textMuted },
  stars: { fontFamily: fonts.regular, fontSize: 16, color: extraColors.star },
  comment: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: colors.textDark },
  actions: { marginTop: 4 },
});
