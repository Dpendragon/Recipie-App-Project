import { applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiResponse } from '@nestjs/swagger';
import { ref } from './api-schemas';

// Decorator tài liệu cho response lỗi. Chỉ thêm metadata Swagger, không đổi
// hành vi. Thông báo trong ví dụ chép đúng chuỗi mà code đang ném ra.

const ERROR_NAMES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

// Một tình huống lỗi: summary hiện trong ô chọn ví dụ của Swagger UI.
export type ErrorCase = { summary: string; message: string | string[] };

const exampleKey = (index: number) => `case${index + 1}`;

// Lỗi ném bằng chuỗi (hoặc ValidationPipe): { statusCode, message, error }.
// Mỗi mã HTTP chỉ có một mục trong tài liệu, nên các nguyên nhân cùng mã gộp
// lại thành nhiều ví dụ.
export function ApiErrorResponse(
  status: number,
  description: string,
  ...cases: ErrorCase[]
) {
  return ApiResponse({
    status,
    description,
    schema: ref('HttpError'),
    examples: Object.fromEntries(
      cases.map((c, i) => [
        exampleKey(i),
        {
          summary: c.summary,
          value: { statusCode: status, message: c.message, error: ERROR_NAMES[status] },
        },
      ]),
    ),
  });
}

// Lỗi từ ValidationPipe (message là mảng). messages là các thông báo thật
// trong DTO, chỉ để minh hoạ.
export const validationCase = (...messages: string[]): ErrorCase => ({
  summary: 'Dữ liệu không hợp lệ (ValidationPipe)',
  message: messages,
});

// ParseIntPipe trên :id.
export const PARSE_INT_CASE: ErrorCase = {
  summary: 'id trên đường dẫn không phải số nguyên',
  message: 'Validation failed (numeric string is expected)',
};

export const RECIPE_NOT_FOUND_CASE: ErrorCase = {
  summary: 'Công thức không tồn tại hoặc id sai định dạng',
  message: 'Không tìm thấy công thức',
};

export const SOURCE_INVALID_CASE: ErrorCase = validationCase(
  'Nguồn công thức phải là LOCAL hoặc SPOONACULAR',
);

// 401 do JwtAuthGuard/JwtStrategy: UnauthorizedException() không tham số nên
// body chỉ có message và statusCode.
const unauthorizedResponse = () =>
  ApiResponse({
    status: 401,
    description:
      'Thiếu hoặc sai access token, token hết hạn, tài khoản đã bị xoá, ' +
      'hoặc token cấp trước lần đặt lại mật khẩu gần nhất.',
    schema: ref('HttpError'),
    example: { message: 'Unauthorized', statusCode: 401 },
  });

// Route cần JWT: khoá Bearer trong Swagger UI cộng response 401.
// Dùng được ở cấp controller hoặc từng route.
export const ApiJwt = () => applyDecorators(ApiBearerAuth(), unauthorizedResponse());

// RolesGuard: tài khoản không phải ADMIN.
export const ApiAdminOnly = () =>
  applyDecorators(
    ApiJwt(),
    ApiErrorResponse(403, 'Tài khoản không có vai trò ADMIN.', {
      summary: 'Không phải ADMIN',
      message: 'Bạn không có quyền thực hiện thao tác này',
    }),
  );
