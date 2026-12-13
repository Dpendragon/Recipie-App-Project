import type { Role } from './auth.types';
import type { Paginated } from './pagination.types';
import type { RecipeSource } from './recipe.types';

// Một dòng của GET /admin/users.
export interface AdminUser {
  id: number;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: Role;
  createdAt: string;
}

// Một dòng của GET /admin/reviews.
export interface AdminReview {
  id: number;
  recipeId: string;
  source: RecipeSource;
  recipeTitle: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  author: { id: number; name: string; email: string };
}

export type AdminUserListResponse = Paginated<AdminUser>;
export type AdminReviewListResponse = Paginated<AdminReview>;
