import { useCallback, useEffect, useRef, useState } from 'react';
import type { Paginated } from '@/types/pagination.types';
import { getApiErrorMessage } from '@/utils/helpers';

type Phase = 'loading' | 'ready' | 'error';

// Danh sách phân trang cursor ({ data, meta }) dùng cho các màn quản trị.
// fetchPage đổi (vd đổi từ khoá tìm kiếm) thì tự tải lại từ trang đầu, nên
// truyền vào một hàm đã bọc useCallback.
export function usePagedList<T extends { id: number }>(
  fetchPage: (cursor?: number) => Promise<Paginated<T>>,
  onLoadMoreError?: (message: string) => void,
) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [items, setItems] = useState<T[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Mỗi lần tải trang đầu tăng id: kết quả của lượt cũ bị bỏ qua.
  const requestIdRef = useRef(0);
  // Chặn onEndReached gọi trùng khi trang sau chưa về.
  const loadingRef = useRef(false);

  const loadFirstPage = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    try {
      const result = await fetchPage(undefined);
      if (requestId !== requestIdRef.current) return;
      setItems(result.data);
      setNextCursor(result.meta.nextCursor);
      setHasMore(result.meta.hasMore);
      setErrorMessage(null);
      setPhase('ready');
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      setItems([]);
      setHasMore(false);
      setNextCursor(null);
      setErrorMessage(getApiErrorMessage(error));
      setPhase('error');
    }
  }, [fetchPage]);

  useEffect(() => {
    // loadFirstPage chỉ setState sau await (không đồng bộ), rule báo nhầm.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadFirstPage();
  }, [loadFirstPage]);

  const retry = () => {
    setPhase('loading');
    void loadFirstPage();
  };

  const refresh = () => {
    setRefreshing(true);
    void loadFirstPage().finally(() => setRefreshing(false));
  };

  const loadMore = async () => {
    if (loadingRef.current || !hasMore || nextCursor === null) return;
    const requestId = requestIdRef.current;
    loadingRef.current = true;
    setLoadingMore(true);
    try {
      const result = await fetchPage(nextCursor);
      if (requestId !== requestIdRef.current) return;
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...result.data.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(result.meta.nextCursor);
      setHasMore(result.meta.hasMore);
    } catch (error) {
      if (requestId === requestIdRef.current) onLoadMoreError?.(getApiErrorMessage(error));
    } finally {
      loadingRef.current = false;
      setLoadingMore(false);
    }
  };

  return {
    phase,
    items,
    setItems,
    errorMessage,
    hasMore,
    loadingMore,
    refreshing,
    retry,
    refresh,
    loadMore,
  };
}
