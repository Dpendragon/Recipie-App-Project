import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ActionButton } from '@/components/common/ActionButton';
import { BottomSheet } from '@/components/common/BottomSheet';
import { icons } from '@/constants/assets';
import { appColors, appFonts, appRadius } from '@/constants/theme';
import { addMealPlanEntry } from '@/services/api/mealPlanApi';
import type { MealSlot } from '@/types/mealPlan.types';
import type { RecipeSource } from '@/types/shopping.types';
import { getApiErrorMessage } from '@/utils/helpers';
import {
  addDays,
  dayHeading,
  MEAL_SLOT_LABELS,
  MEAL_SLOTS,
  toDateOnly,
  today,
} from '@/utils/mealPlanDates';
import { DayStrip } from './DayStrip';

export type MealPlanRecipe = {
  recipeId: string;
  source: RecipeSource;
  title: string;
  imageUrl: string | null;
};

type Props = {
  // null = đóng sheet.
  recipe: MealPlanRecipe | null;
  onClose: () => void;
  // Gọi sau khi thêm thành công, kèm câu thông báo để màn cha hiện toast.
  onAdded: (message: string) => void;
};

const DAYS_AHEAD = 7;

// Chọn ngày (7 ngày tới) và buổi để thêm 1 công thức vào kế hoạch (UC-21).
export function AddToMealPlanSheet({ recipe, onClose, onAdded }: Props) {
  return (
    <BottomSheet visible={recipe !== null} onClose={onClose} title="Thêm vào kế hoạch">
      {/* key theo công thức: mỗi lần mở là một trạng thái chọn mới. */}
      {recipe ? (
        <SheetContent
          key={`${recipe.source}:${recipe.recipeId}`}
          recipe={recipe}
          onClose={onClose}
          onAdded={onAdded}
        />
      ) : null}
    </BottomSheet>
  );
}

function SheetContent({
  recipe,
  onClose,
  onAdded,
}: Omit<Props, 'recipe'> & { recipe: MealPlanRecipe }) {
  const days = useMemo(() => {
    const start = today();
    return Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(start, i));
  }, []);
  const [day, setDay] = useState<Date>(days[0]);
  const [slot, setSlot] = useState<MealSlot>('dinner');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await addMealPlanEntry({
        recipeId: recipe.recipeId,
        source: recipe.source,
        // Snapshot chỉ được backend dùng với SPOONACULAR; LOCAL server tự lấy.
        titleSnapshot: recipe.title,
        imageSnapshot: recipe.imageUrl ?? undefined,
        date: toDateOnly(day),
        mealSlot: slot,
      });
      onAdded(
        `Đã thêm vào ${MEAL_SLOT_LABELS[slot].title.toLowerCase()} · ${dayHeading(day)}`,
      );
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.content}>
      <Text style={styles.recipeTitle} numberOfLines={2}>
        {recipe.title}
      </Text>

      <Text style={styles.label}>Ngày</Text>
      <DayStrip days={days} selected={day} plannedDates={new Set()} onSelect={setDay} />

      <Text style={styles.label}>Buổi</Text>
      <View style={styles.chips}>
        {MEAL_SLOTS.map((s) => {
          const active = s === slot;
          return (
            <Pressable
              key={s}
              onPress={() => setSlot(s)}
              style={[styles.chip, active ? styles.chipActive : null]}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                {MEAL_SLOT_LABELS[s].title}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.note}>
        Món được thêm mới, không thay thế món đã có trong buổi này.
      </Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <ActionButton
        title={`Thêm vào ${MEAL_SLOT_LABELS[slot].title.toLowerCase()}`}
        icon={icons.plusWhite}
        onPress={handleSubmit}
        loading={submitting}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12, paddingTop: 8 },
  recipeTitle: { fontFamily: appFonts.semiBold, fontSize: 15, color: appColors.textDark },
  label: { fontFamily: appFonts.semiBold, fontSize: 12, color: appColors.textMuted, marginTop: 4 },
  chips: { flexDirection: 'row', gap: 8 },
  chip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: appRadius.pill,
    borderWidth: 1,
    borderColor: appColors.border,
    backgroundColor: appColors.surface,
  },
  chipActive: { backgroundColor: appColors.primary, borderColor: appColors.primary },
  chipText: { fontFamily: appFonts.semiBold, fontSize: 12, color: appColors.textDark },
  chipTextActive: { color: appColors.white },
  note: { fontFamily: appFonts.regular, fontSize: 11, color: appColors.textMuted },
  error: { fontFamily: appFonts.regular, fontSize: 12, color: appColors.danger },
});
