import { ApiResponse } from '@nestjs/swagger';
import { ref } from '../common/swagger/api-schemas';

// Tài liệu Swagger cho các lỗi OTP của AuthService. Message và code chép đúng
// từ auth.service.ts. Body là object ném thẳng vào HttpException nên chỉ có
// { message, code }, không có statusCode.

// POST /auth/verify-reset-otp: 400 gồm 3 lỗi OTP và lỗi ValidationPipe.
export const ApiVerifyOtpBadRequest = () =>
  ApiResponse({
    status: 400,
    description: [
      'Phân nhánh theo `code`:',
      '- `OTP_EXPIRED`: email không tồn tại/đã xoá, chưa xin mã, mã đã dùng hoặc quá 10 phút.',
      '- `OTP_WRONG`: sai mã, còn lượt thử (tối đa 5 lần cho mỗi mã).',
      '- `OTP_LOCKED`: sai lần thứ 5, hoặc mã đã hết lượt thử. Phải xin mã mới.',
      'Không có `code` khi lỗi đến từ ValidationPipe (body dạng `{ statusCode, message[], error }`).',
    ].join('\n'),
    schema: { oneOf: [ref('OtpError'), ref('HttpError')] },
    examples: {
      OTP_EXPIRED: {
        summary: 'OTP_EXPIRED: mã hết hạn hoặc đã dùng',
        value: {
          message: 'Mã xác nhận đã hết hạn hoặc đã được sử dụng. Vui lòng gửi lại mã',
          code: 'OTP_EXPIRED',
        },
      },
      OTP_WRONG: {
        summary: 'OTP_WRONG: sai mã lần đầu (còn 4 lần)',
        value: {
          message: 'Mã xác nhận không đúng. Bạn còn 4 lần thử',
          code: 'OTP_WRONG',
        },
      },
      OTP_LOCKED: {
        summary: 'OTP_LOCKED: sai quá 5 lần',
        value: {
          message: 'Bạn đã nhập sai quá nhiều lần. Vui lòng gửi lại mã mới',
          code: 'OTP_LOCKED',
        },
      },
      VALIDATION: {
        summary: 'Dữ liệu không hợp lệ (ValidationPipe)',
        value: {
          statusCode: 400,
          message: ['Mã xác thực gồm đúng 6 chữ số'],
          error: 'Bad Request',
        },
      },
    },
  });

// POST /auth/forgot-password: 429 theo email, đếm trong bộ nhớ của tiến trình.
export const ApiOtpTooManyRequests = () =>
  ApiResponse({
    status: 429,
    description:
      'Cùng một email gửi yêu cầu lần thứ 4 trong 15 phút (đếm trong bộ nhớ của tiến trình, ' +
      'áp dụng cả với email không tồn tại; khởi động lại server thì đếm lại).',
    schema: ref('OtpError'),
    example: {
      message: 'Bạn đã yêu cầu mã quá nhiều lần. Vui lòng thử lại sau',
      code: 'OTP_TOO_MANY_REQUESTS',
    },
  });
