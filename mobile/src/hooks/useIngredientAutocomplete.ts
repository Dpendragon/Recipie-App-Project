import { isCancel } from 'axios';
import { useEffect, useState } from 'react';
import { autocompleteIngredients } from '@/services/api/ingredientApi';
import type { Ingredient } from '@/types/ingredient.types';
import { useDebouncedValue } from './useDebouncedValue';

const DEBOUNCE_MS = 250;
const MAX_QUERY_LENGTH = 50;

// Gợi ý nguyên liệu theo chữ đang gõ trong ô tìm kiếm.
export function useIngredientAutocomplete(query: string) {
  const typed = query.trim().slice(0, MAX_QUERY_LENGTH);
  const debounced = useDebouncedValue(typed, DEBOUNCE_MS);

  const [suggestions, setSuggestions] = useState<Ingredient[]>([]);

  // Từ khoá đã gửi đi gần nhất; loading suy ra từ đây thay vì setState trong effect.
  const [settledQuery, setSettledQuery] = useState<string | null>(null);

  useEffect(() => {
    if (!debounced) return;

    const controller = new AbortController();
    autocompleteIngredients(debounced, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setSuggestions(result);
      })
      .catch((error) => {
        if (!isCancel(error)) setSuggestions([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSettledQuery(debounced);
      });

    return () => controller.abort();
  }, [debounced]);

  const loading = debounced !== '' && settledQuery !== debounced;
  // Xoá hết chữ thì ẩn gợi ý ngay
  return { suggestions: typed && debounced ? suggestions : [], loading };
}
