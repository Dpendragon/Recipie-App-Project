# Recipe Finder — Backend

API cho ứng dụng Recipe Finder: tài khoản, công thức, đánh giá, yêu thích, kế hoạch bữa ăn,
danh sách mua sắm và dinh dưỡng. Cách cài đặt toàn bộ dự án xem ở [README gốc](../README.md).

## Công nghệ

| Thành phần | Dùng |
| --- | --- |
| Framework | NestJS 12 (TypeScript) |
| Database | MySQL 8, truy cập qua Prisma 7 (adapter MariaDB) |
| Xác thực | JWT (Passport), mật khẩu băm bằng bcrypt |
| Kiểm tra dữ liệu vào | class-validator, class-transformer (`ValidationPipe` toàn cục) |
| Dịch vụ ngoài | Spoonacular (công thức mở rộng, dinh dưỡng), Brevo (email OTP), Cloudinary (ảnh) |
| Kiểm thử | Jest + ts-jest |
| Lint / format | oxlint, Prettier |

## Cấu trúc thư mục

```
backend/
├── prisma/
│   ├── schema.prisma        # mô hình dữ liệu
│   ├── migrations/          # lịch sử thay đổi cấu trúc database
│   └── seed.ts              # dữ liệu mẫu
├── prisma7.config.ts        # cấu hình Prisma CLI (đường dẫn schema, migration, seed)
├── src/
│   ├── main.ts              # khởi động server, ValidationPipe
│   ├── app.module.ts        # gom các module
│   ├── auth/                # đăng ký, đăng nhập, quên mật khẩu (OTP), JWT guard
│   ├── recipes/             # công thức: tìm kiếm, phổ biến, chi tiết, tạo/sửa/xoá
│   ├── ingredients/         # gợi ý tên nguyên liệu khi gõ
│   ├── nutrition/           # tính dinh dưỡng cho công thức
│   ├── reviews/             # đánh giá, chấm sao
│   ├── favorites/           # công thức yêu thích
│   ├── meal-plan/           # kế hoạch bữa ăn
│   ├── shopping-items/      # danh sách mua sắm
│   ├── media/               # upload ảnh lên Cloudinary
│   ├── mailer/              # gửi email qua Brevo
│   ├── prisma/              # PrismaService (kết nối database)
│   ├── common/              # decorator @Public, @CurrentUser, DTO phân trang, tiện ích
│   └── generated/prisma/    # Prisma Client sinh tự động (không commit)
├── test/                    # test end-to-end
├── Dockerfile
└── .env.example
```

Mỗi module theo mẫu của NestJS: `*.controller.ts` (nhận request), `*.service.ts` (xử lý nghiệp vụ),
`dto/` (kiểm tra dữ liệu vào), `*.spec.ts` (unit test).

## Xác thực

- `JwtAuthGuard` được đăng ký toàn cục: mọi route đều cần header `Authorization: Bearer <token>`.
- Route không cần đăng nhập được đánh dấu `@Public()` (đăng ký, đăng nhập, quên mật khẩu, `GET /`).
- Lấy người dùng hiện tại trong controller bằng `@CurrentUser()`.
- Token lấy từ `POST /auth/login`, hạn dùng theo `JWT_EXPIRES_IN` (mặc định 30 ngày).

## Phân quyền (USER / ADMIN)

- Mỗi tài khoản có cột `role`: `USER` (mặc định) hoặc `ADMIN`. Không đăng ký được tài khoản ADMIN qua `/auth/register`.
- Route chỉ dành cho admin gắn `@Roles(Role.ADMIN)`. `RolesGuard` toàn cục chạy sau `JwtAuthGuard`, sai vai trò thì trả `403`.
- Vai trò đọc từ database ở mỗi request (không ghi vào JWT), nên đổi vai trò có hiệu lực ngay, không cần đăng nhập lại.
- Admin không tự đổi được vai trò của mình, và không hạ được admin cuối cùng (`400`).
- Tài khoản quản trị mẫu (sau khi seed): `admin@gmail.com` / `password`.

## API

Công thức có hai nguồn: `LOCAL` (người dùng đăng) và `SPOONACULAR`; các endpoint theo công thức nhận
tham số `source` để phân biệt.

| Nhóm | Method | Đường dẫn | Mô tả |
| --- | --- | --- | --- |
| Hệ thống | GET | `/` | Kiểm tra server còn chạy (public) |
| Auth | POST | `/auth/register` | Đăng ký (public) |
| | POST | `/auth/login` | Đăng nhập, trả `accessToken` (public) |
| | POST | `/auth/forgot-password` | Gửi mã OTP về email (public) |
| | POST | `/auth/verify-reset-otp` | Xác nhận OTP, trả `resetToken` (public) |
| | POST | `/auth/reset-password` | Đặt mật khẩu mới (public) |
| | GET | `/auth/profile` | Thông tin người dùng hiện tại |
| Công thức | GET | `/recipes/search` | Tìm theo tên, nguyên liệu, chế độ ăn |
| | GET | `/recipes/popular` | Công thức phổ biến |
| | GET | `/recipes/mine` | Công thức của tôi |
| | GET | `/recipes/:id` | Chi tiết công thức |
| | POST | `/recipes` | Tạo công thức |
| | PATCH | `/recipes/:id` | Sửa công thức của mình |
| | DELETE | `/recipes/:id` | Xoá công thức của mình |
| Nguyên liệu | GET | `/ingredients/autocomplete` | Gợi ý tên nguyên liệu |
| Đánh giá | GET | `/recipes/:id/reviews` | Danh sách đánh giá + điểm trung bình |
| | POST | `/recipes/:id/reviews` | Tạo hoặc sửa đánh giá của mình |
| | DELETE | `/recipes/:id/reviews` | Xoá đánh giá của mình |
| | GET | `/reviews/mine` | Đánh giá tôi đã viết |
| Yêu thích | GET / POST | `/favorites` | Danh sách / thêm yêu thích |
| | DELETE | `/favorites/:id` | Bỏ yêu thích |
| Kế hoạch | GET / POST | `/meal-plan` | Xem theo khoảng ngày / thêm món |
| | PATCH / DELETE | `/meal-plan/:id` | Sửa / xoá món trong kế hoạch |
| Mua sắm | GET / POST | `/shopping-items` | Danh sách / thêm mục |
| | POST | `/shopping-items/from-recipe/:id` | Thêm nguyên liệu của một công thức |
| | PATCH / DELETE | `/shopping-items/:id` | Sửa (đánh dấu đã mua) / xoá |
| Ảnh | POST | `/media/images` | Upload ảnh món ăn (multipart, tối đa 5 MB) |
| Quản trị (ADMIN) | GET | `/admin/users?q=&cursor=&limit=` | Danh sách người dùng, tìm theo tên/email |
| | PATCH | `/admin/users/:id/role` | Đổi vai trò, body `{ "role": "ADMIN" \| "USER" }` |
| | GET | `/admin/reviews?cursor=&limit=` | Đánh giá mới nhất để kiểm duyệt |
| | DELETE | `/admin/reviews/:id` | Xoá một đánh giá bất kỳ |
| | DELETE | `/admin/recipes/:id` | Xoá một công thức bất kỳ |

## Lệnh thường dùng

Chạy trong thư mục `backend/`.

| Lệnh | Việc |
| --- | --- |
| `npm run start:dev` | Chạy server, tự khởi động lại khi sửa code (http://localhost:3000) |
| `npm run build` | Build ra `dist/` |
| `npm run start:prod` | Chạy bản đã build |
| `npm run lint` | Kiểm tra code bằng oxlint |
| `npm run format` | Định dạng code bằng Prettier |
| `npm test` | Chạy unit test |
| `npm run test:cov` | Unit test + báo cáo độ phủ (thư mục `coverage/`) |
| `npm run test:e2e` | Test end-to-end |

**Prisma**

| Lệnh | Việc |
| --- | --- |
| `npx prisma generate` | Sinh lại Prisma Client sau khi sửa `schema.prisma` hoặc sau khi clone |
| `npx prisma migrate dev --name <ten>` | Tạo migration mới từ thay đổi trong schema |
| `npx prisma migrate deploy` | Áp các migration còn thiếu (dùng khi deploy) |
| `npx prisma db seed` | Nạp dữ liệu mẫu (xoá dữ liệu cũ trong các bảng) |
| `npx prisma studio` | Xem và sửa dữ liệu bằng giao diện web |

Tài khoản mẫu sau khi seed: `nguyenvana@gmail.com` / `password` (các tài khoản khác trong `prisma/seed.ts`
dùng chung mật khẩu này).

## Biến môi trường

Sao chép `.env.example` thành `.env` rồi điền giá trị. Ý nghĩa từng biến được ghi ngay trong
`.env.example` và ở mục 5 của [README gốc](../README.md).

## Unit test

Test nằm cạnh code, đặt tên `*.spec.ts`. Prisma được giả lập (mock) nên chạy test không cần database.
Pipeline CI chạy `npm run test:cov` ở mọi Pull Request và lưu báo cáo độ phủ thành artifact.

## Docker

`Dockerfile` build backend thành image chạy được ở mọi nơi; khi khởi động, container tự chạy
`prisma migrate deploy` rồi mới chạy server. Chạy kèm MySQL trên máy bằng `docker compose` ở thư mục gốc,
xem mục 8 của [README gốc](../README.md).
