import type { Role } from '@/types/auth.types';
import type {
  AdminReviewListResponse,
  AdminUser,
  AdminUserListResponse,
} from '@/types/admin.types';
import { apiClient } from './apiClient';

// Mọi endpoint /admin/* chỉ dành cho tài khoản ADMIN; tài khoản USER gọi vào nhận 403.

// GET /admin/users?q=&cursor=&limit=
export async function listUsers(
  q?: string,
  cursor?: number,
  limit?: number,
): Promise<AdminUserListResponse> {
  const { data } = await apiClient.get<AdminUserListResponse>('/admin/users', {
    params: { q: q || undefined, cursor, limit },
  });
  return data;
}

// PATCH /admin/users/:id/role. Không đổi được vai trò của chính mình, không hạ
// được admin cuối cùng (server trả 400 kèm lý do).
export async function updateUserRole(id: number, role: Role): Promise<AdminUser> {
  const { data } = await apiClient.patch<AdminUser>(`/admin/users/${id}/role`, { role });
  return data;
}

// GET /admin/reviews?cursor=&limit= — đánh giá mới nhất trước.
export async function listReviews(
  cursor?: number,
  limit?: number,
): Promise<AdminReviewListResponse> {
  const { data } = await apiClient.get<AdminReviewListResponse>('/admin/reviews', {
    params: { cursor, limit },
  });
  return data;
}

// DELETE /admin/reviews/:id — xoá đánh giá bất kỳ.
export async function removeReview(id: number): Promise<void> {
  await apiClient.delete(`/admin/reviews/${id}`);
}

// DELETE /admin/recipes/:id — xoá công thức LOCAL của bất kỳ ai.
export async function removeRecipe(id: string): Promise<void> {
  await apiClient.delete(`/admin/recipes/${encodeURIComponent(id)}`);
}
