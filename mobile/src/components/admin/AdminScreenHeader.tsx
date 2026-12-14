import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/common/Icon';
import { icons } from '@/constants/assets';
import { fontSize, spacing } from '@/constants/layout';
import { colors, fonts } from '@/constants/theme';

type Props = {
  title: string;
  subtitle: string;
  onBack: () => void;
};

// Tiêu đề màn quản trị: nút quay lại, tên màn, dòng mô tả. Giống màn Đánh giá của tôi.
export function AdminScreenHeader({ title, subtitle, onBack }: Props) {
  return (
    <View style={styles.header}>
      <View style={styles.row}>
        <Pressable onPress={onBack} hitSlop={10} accessibilityRole="button" accessibilityLabel="Quay lại">
          <Icon icon={icons.arrowLeft} />
        </Pressable>
        <Text style={styles.title}>{title}</Text>
      </View>
      <Text style={styles.subtitle}>{subtitle}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { gap: 10, paddingHorizontal: 22, paddingTop: 9, paddingBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: fontSize.xl,
    lineHeight: 29,
    letterSpacing: -0.7,
    color: colors.textDark,
  },
  subtitle: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19.5, color: colors.textMid },
});
