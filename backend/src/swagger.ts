import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { OpenAPIObject } from '@nestjs/swagger';
import { API_SCHEMAS } from './common/swagger/api-schemas';

// Tài liệu API (Swagger UI) để khám phá và gọi thử API.
// main.ts chỉ gọi hàm này khi SWAGGER_ENABLED=true, nên mặc định (kể cả
// production) không có /docs. Test có thể gọi lại hàm này để kiểm tra tài liệu.
//   UI:   GET /docs
//   JSON: GET /docs-json
export const SWAGGER_PATH = 'docs';

export function setupSwagger(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Recipe App API')
    .setDescription(
      [
        'Đăng nhập qua POST /auth/login, bấm Authorize rồi dán accessToken (không cần gõ "Bearer").',
        '',
        'Lỗi mặc định có dạng `{ statusCode, message, error }`; `message` là mảng khi dữ liệu gửi lên không hợp lệ.',
        'Riêng luồng OTP trả `{ message, code }` (xem schema OtpError).',
        'Mọi route đều cần JWT, trừ các route không có biểu tượng ổ khoá.',
      ].join('\n'),
    )
    .setVersion('1.0')
    // Scheme mặc định tên "bearer": khớp với @ApiBearerAuth() không tham số.
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);

  // Schema response viết tay (service trả type TS nên plugin không sinh được).
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, ...API_SCHEMAS },
  };

  SwaggerModule.setup(SWAGGER_PATH, app, document, {
    // Giữ token đã nhập khi tải lại trang.
    swaggerOptions: { persistAuthorization: true },
  });

  return document;
}
