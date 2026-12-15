import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  ApiErrorResponse,
  ApiJwt,
  validationCase,
} from '../common/swagger/api-error.decorators';
import { ref } from '../common/swagger/api-schemas';
import { ApiOtpTooManyRequests, ApiVerifyOtpBadRequest } from './auth.swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { VerifyResetOtpDto } from './dto/verify-reset-otp.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // POST /auth/register
  @ApiOperation({
    summary: 'Đăng ký tài khoản',
    description:
      'Email được trim và chuyển chữ thường. Mật khẩu 8–72 ký tự, gồm cả chữ cái và chữ số. ' +
      'Không trả token: đăng ký xong gọi POST /auth/login.',
  })
  @ApiBody({
    type: RegisterDto,
    examples: {
      day_du: {
        summary: 'Đủ thông tin',
        value: { email: 'an.nguyen@example.com', password: 'Matkhau123', name: 'Nguyễn An' },
      },
      khong_ten: {
        summary: 'Không có tên',
        value: { email: 'binh.tran@example.com', password: 'Matkhau123' },
      },
    },
  })
  @ApiCreatedResponse({ description: 'Tài khoản vừa tạo.', schema: ref('PublicUser') })
  @ApiErrorResponse(
    400,
    'Dữ liệu không hợp lệ.',
    validationCase('Email không hợp lệ', 'Mật khẩu phải gồm cả chữ cái và chữ số'),
  )
  @ApiErrorResponse(409, 'Email đã có tài khoản.', {
    summary: 'Email trùng',
    message: 'Email đã được sử dụng',
  })
  @Public()
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  // POST /auth/login
  // @HttpCode(200) để trả 200 OK cho đúng nghĩa.
  @ApiOperation({
    summary: 'Đăng nhập',
    description: 'Trả accessToken (JWT). Bấm Authorize và dán accessToken để gọi các route có ổ khoá.',
  })
  @ApiBody({
    type: LoginDto,
    examples: {
      dang_nhap: {
        summary: 'Đăng nhập',
        value: { email: 'an.nguyen@example.com', password: 'Matkhau123' },
      },
    },
  })
  @ApiOkResponse({ description: 'Đăng nhập thành công.', schema: ref('LoginResponse') })
  @ApiErrorResponse(
    400,
    'Dữ liệu không hợp lệ.',
    validationCase('Email không hợp lệ', 'Vui lòng nhập mật khẩu'),
  )
  @ApiErrorResponse(401, 'Sai email hoặc mật khẩu, hoặc tài khoản đã bị xoá.', {
    summary: 'Sai thông tin đăng nhập',
    message: 'Email hoặc mật khẩu không đúng',
  })
  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  // POST /auth/forgot-password — gửi mã OTP 6 số qua email
  @ApiOperation({
    summary: 'Quên mật khẩu: gửi mã OTP qua email',
    description:
      'Luôn trả cùng một thông báo dù email có tồn tại hay không (không lộ tài khoản). ' +
      'Mã gồm 6 chữ số, hết hạn sau 10 phút. Mỗi tài khoản tối đa 3 mã trong 15 phút: vượt mức vẫn trả 200 ' +
      'nhưng không gửi mã. Gửi email lỗi cũng vẫn trả 200 (chỉ ghi log).',
  })
  @ApiBody({
    type: ForgotPasswordDto,
    examples: { mac_dinh: { summary: 'Email', value: { email: 'an.nguyen@example.com' } } },
  })
  @ApiOkResponse({
    description: 'Thông báo trung lập.',
    schema: ref('MessageResponse'),
    example: { message: 'Nếu email tồn tại, mã xác nhận đã được gửi' },
  })
  @ApiErrorResponse(400, 'Email sai định dạng.', validationCase('Email không hợp lệ'))
  @ApiOtpTooManyRequests()
  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  // POST /auth/verify-reset-otp — kiểm tra mã OTP, đúng thì trả về resetToken
  @ApiOperation({
    summary: 'Xác minh mã OTP',
    description:
      'Đúng mã thì trả resetToken (hạn 10 phút) và mã bị đánh dấu đã dùng. ' +
      'Chỉ mã mới nhất của tài khoản được kiểm tra.',
  })
  @ApiBody({
    type: VerifyResetOtpDto,
    examples: {
      mac_dinh: { summary: 'Email và mã OTP', value: { email: 'an.nguyen@example.com', otp: '123456' } },
    },
  })
  @ApiOkResponse({ description: 'Mã đúng.', schema: ref('ResetTokenResponse') })
  @ApiVerifyOtpBadRequest()
  @ApiErrorResponse(500, 'Server thiếu cấu hình RESET_TOKEN_SECRET.', {
    summary: 'Thiếu cấu hình',
    message: 'Máy chủ chưa được cấu hình',
  })
  @Public()
  @Post('verify-reset-otp')
  @HttpCode(HttpStatus.OK)
  verifyResetOtp(@Body() dto: VerifyResetOtpDto) {
    return this.authService.verifyResetOtp(dto);
  }

  // POST /auth/reset-password — dùng resetToken để đặt mật khẩu mới
  @ApiOperation({
    summary: 'Đặt mật khẩu mới bằng resetToken',
    description:
      'Mỗi resetToken chỉ dùng được một lần. Thành công thì mọi accessToken cũ của tài khoản hết hiệu lực.',
  })
  @ApiBody({
    type: ResetPasswordDto,
    examples: {
      mac_dinh: {
        summary: 'resetToken và mật khẩu mới',
        value: { resetToken: '<resetToken từ /auth/verify-reset-otp>', newPassword: 'Matkhaumoi456' },
      },
    },
  })
  @ApiOkResponse({
    description: 'Đổi mật khẩu thành công.',
    schema: ref('MessageResponse'),
    example: { message: 'Đặt lại mật khẩu thành công' },
  })
  @ApiErrorResponse(
    400,
    'Dữ liệu không hợp lệ, hoặc mật khẩu mới trùng mật khẩu cũ.',
    validationCase('Mật khẩu tối thiểu 8 ký tự'),
    { summary: 'Trùng mật khẩu cũ', message: 'Mật khẩu mới không được trùng mật khẩu cũ' },
  )
  @ApiErrorResponse(
    401,
    'resetToken sai, hết hạn, đã dùng, hoặc tài khoản không còn.',
    {
      summary: 'Token sai chữ ký, hết hạn hoặc đã dùng',
      message: 'Phiên đặt lại mật khẩu đã hết hạn. Vui lòng thực hiện lại từ đầu',
    },
    { summary: 'Token không phải loại đặt lại mật khẩu', message: 'resetToken không hợp lệ' },
    { summary: 'Tài khoản đã xoá', message: 'Tài khoản không tồn tại' },
  )
  @ApiErrorResponse(500, 'Server thiếu cấu hình RESET_TOKEN_SECRET.', {
    summary: 'Thiếu cấu hình',
    message: 'Máy chủ chưa được cấu hình',
  })
  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  // GET /auth/profile
  // Phải có JWT hợp lệ mới vào được.
  @ApiOperation({ summary: 'Thông tin tài khoản đang đăng nhập' })
  @ApiJwt()
  @ApiOkResponse({ schema: ref('PublicUser') })
  @Get('profile')
  getProfile(@CurrentUser() user: unknown) {
    return user;
  }

  // PATCH /auth/profile — cập nhật tên, ảnh đại diện (UC-04)
  @ApiOperation({
    summary: 'Cập nhật tên, ảnh đại diện',
    description:
      'Trường không gửi thì giữ nguyên; gửi null (hoặc tên toàn khoảng trắng) là xoá. ' +
      'avatarUrl lấy từ POST /media/images.',
  })
  @ApiJwt()
  @ApiBody({
    type: UpdateProfileDto,
    examples: {
      doi_ten_anh: {
        summary: 'Đổi tên và ảnh',
        value: {
          name: 'Nguyễn Văn An',
          avatarUrl: 'https://res.cloudinary.com/demo/image/upload/avatar.jpg',
        },
      },
      xoa_anh: { summary: 'Xoá ảnh đại diện', value: { avatarUrl: null } },
    },
  })
  @ApiOkResponse({ description: 'Thông tin sau khi cập nhật.', schema: ref('PublicUser') })
  @ApiErrorResponse(
    400,
    'Body rỗng hoặc dữ liệu không hợp lệ.',
    { summary: 'Không gửi trường nào', message: 'Không có thông tin để cập nhật' },
    validationCase('Ảnh đại diện không hợp lệ'),
  )
  @Patch('profile')
  updateProfile(
    @CurrentUser() user: { id: number },
    @Body() dto: UpdateProfileDto,
  ) {
    return this.authService.updateProfile(user.id, dto);
  }
}
