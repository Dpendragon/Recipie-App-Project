# Recipe Finder App

[![CI/CD](https://github.com/Dpendragon/Recipie-App-Project/actions/workflows/ci.yml/badge.svg)](https://github.com/Dpendragon/Recipie-App-Project/actions/workflows/ci.yml)

Ứng dụng di động gợi ý công thức nấu ăn từ nguyên liệu có sẵn trong bếp.

**Tính năng chính**

- Đăng ký, đăng nhập, quên mật khẩu bằng mã OTP gửi qua email
- Tìm công thức theo tên hoặc theo nguyên liệu (công thức của người dùng và nguồn Spoonacular)
- Đăng, sửa, xoá công thức của mình, kèm ảnh món ăn
- Đánh giá, chấm sao công thức; lưu công thức yêu thích
- Lập kế hoạch bữa ăn theo ngày, theo buổi
- Danh sách mua sắm, thêm nhanh nguyên liệu từ một công thức
- Xem thông tin dinh dưỡng của món ăn

**Cấu trúc repo**

| Thư mục / file | Nội dung | Chi tiết |
| --- | --- | --- |
| `backend/` | API: NestJS 12, Prisma 7, MySQL 8, JWT | [backend/README.md](backend/README.md) |
| `mobile/` | App: Expo SDK 57, React Native, Expo Router | [mobile/README.md](mobile/README.md) |
| `.github/workflows/` | Pipeline CI/CD (GitHub Actions) | Mục 8 |
| `docker-compose.yml` | Chạy backend + MySQL bằng Docker | Mục 8.2 |
| `setup-windows.ps1` | Script cài đặt môi trường trên Windows | Mục 3 |

---

## 1. Cài phần mềm

| Phần mềm | Bắt buộc | Link | Ghi chú |
| --- | --- | --- | --- |
| Node.js 22.13+ / 24 LTS | Có | https://nodejs.org/en/download | Script tự cài nếu máy chưa có |
| Git | Có | https://git-scm.com/downloads/win | Script tự cài nếu máy chưa có |
| VS Code | Có | https://code.visualstudio.com/download | Script tự cài nếu máy chưa có |
| MySQL Server 8 | Có | https://dev.mysql.com/downloads/installer/ | **Phải cài tay**. Ghi nhớ mật khẩu `root` đặt ở màn *Accounts and Roles* |
| MySQL Workbench | Không | https://dev.mysql.com/downloads/workbench/ | Xem bảng bằng giao diện |
| Expo Go **cho SDK 57** | Có | Android: https://expo.dev/go?sdkVersion=57&platform=android&device=true | Xem lưu ý bên dưới |
| Android Studio | Không | https://developer.android.com/studio | Chỉ khi muốn dùng máy ảo thay điện thoại thật |

> **Expo Go phải đúng SDK 57.** CH Play chỉ có bản mới nhất (SDK 58), mở dự án sẽ báo
> `Project is incompatible with this version of Expo Go`. Gỡ bản CH Play, mở link trên **bằng trình duyệt
> trên điện thoại**, tải APK và cài (cho phép "cài ứng dụng không rõ nguồn gốc"). Sau đó vào trang Expo Go
> trên CH Play → ⋮ → tắt **Bật tự động cập nhật**.

> **Đặt repo ở thư mục không dấu, không dấu cách**, ví dụ `D:\ChuyenDe\`. Đường dẫn có dấu cách
> hoặc tiếng Việt dễ gây lỗi khi build Android.

---

## 2. Clone repo

Mở **PowerShell** (không dùng terminal MSYS2/UCRT64):

```powershell
mkdir D:\ChuyenDe
cd D:\ChuyenDe
git clone https://github.com/Dpendragon/Recipie-App-Project.git
code Recipie-App-Project
```

Lần đầu dùng Git trên máy:

```powershell
git config --global user.name "Ten-GitHub-Cua-Ban"
git config --global user.email "email-github@example.com"
git config --global core.autocrlf true
```

---

## 3. Chạy script cài đặt `setup-windows.ps1`

### 3.1. Trước khi chạy

1. MySQL đang chạy: `Get-Service MySQL*` phải ra `Running`.
2. Biết mật khẩu `root` của MySQL. Kiểm tra bằng:

   ```powershell
   & (Get-ChildItem "C:\Program Files\MySQL\MySQL Server*\bin\mysql.exe").FullName -u root -p -e "SELECT VERSION();"
   ```

   In ra số phiên bản (ví dụ `8.0.46`) là đúng mật khẩu.

### 3.2. Chạy

Trong terminal PowerShell của VS Code, đứng ở **gốc repo** (cùng chỗ với `backend/` và `mobile/`):

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1 -SkipTools -Seed
```

| Tham số | Ý nghĩa |
| --- | --- |
| *(không có)* | Cài cả Git, Node.js, VS Code bằng winget nếu máy chưa có |
| `-SkipTools` | Bỏ qua bước cài phần mềm (máy đã có sẵn) |
| `-Seed` | Nạp dữ liệu mẫu. **Xoá sạch các bảng trước khi nạp** |

Script hỏi 3 câu khi tạo `backend/.env`:

| Câu hỏi | Trả lời |
| --- | --- |
| `User [root]:` | Nhấn **Enter** (dùng `root`) |
| `Mật khẩu:` | Gõ mật khẩu root MySQL (màn hình chỉ hiện `*`) |
| `Tên database [recipe_finder]:` | Nhấn **Enter** |

### 3.3. Script làm gì

| Bước | Việc |
| --- | --- |
| 1/6 | Cài Git, Node.js LTS, VS Code nếu thiếu; dừng nếu Node thấp hơn 22.13 |
| 2/6 | Cài các extension VS Code dùng cho dự án (Expo, Prisma, oxlint, ESLint, Prettier, MySQL, dotenv) |
| 3/6 | Kiểm tra MySQL ở cổng 3306 |
| 4/6 | Backend: `npm install`, thêm thư viện còn thiếu, tạo `backend/.env` (JWT_SECRET ngẫu nhiên), `prisma generate`, `prisma migrate deploy`, seed nếu có `-Seed` |
| 5/6 | Mobile: `npm install`, `npx expo install` thư viện còn thiếu, tạo `mobile/.env` với IP Wi-Fi của máy |
| 6/6 | Chép tài liệu tham khảo Prisma cho editor |

Chạy lại nhiều lần vẫn an toàn: phần nào đã có thì bỏ qua. Riêng `-Seed` mỗi lần chạy sẽ nạp lại dữ liệu mẫu từ đầu.

Thành công khi thấy các dòng:

```
  [OK] Database đã có đủ bảng.
  [OK] Đã tạo mobile/.env với EXPO_PUBLIC_API_URL=http://192.168.x.x:3000
=== XONG ===
```

---

## 4. Chạy dự án

Mở 2 terminal trong VS Code (nút **+** ở khung Terminal).

**Terminal 1 — backend**

```powershell
cd backend
npm run start:dev
```

Chờ dòng `Nest application successfully started`. Windows Firewall hỏi thì chọn **Allow** cho mạng Private.

**Terminal 2 — mobile**

```powershell
cd mobile
npx expo start
```

Quét QR bằng Expo Go. Điện thoại và laptop phải **cùng Wi-Fi**.

**Tài khoản mẫu** (sau khi seed): `nguyenvana@gmail.com` / `password`

Thử API không cần app:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/auth/login -ContentType "application/json" -Body '{"email":"nguyenvana@gmail.com","password":"password"}'
```

Trả về `accessToken` là backend đã nối được MySQL.

---

## 5. File `.env`

Không bao giờ commit `.env`. Mẫu nằm ở `backend/.env.example` và `mobile/.env.example`.

**`backend/.env`**

| Biến | Ý nghĩa |
| --- | --- |
| `DATABASE_URL` | Dùng cho lệnh Prisma. Mật khẩu có ký tự đặc biệt phải mã hoá: `@`→`%40`, `#`→`%23` |
| `DATABASE_HOST/PORT/USER/PASSWORD/NAME` | Dùng khi app chạy. Phải khớp với `DATABASE_URL` |
| `DATABASE_SSL`, `DATABASE_SSL_CA` | Chỉ dùng khi database trên cloud bắt buộc SSL (Aiven). Chạy trên máy thì để trống |
| `JWT_SECRET`, `RESET_TOKEN_SECRET` | Chuỗi ngẫu nhiên dài |
| `SPOONACULAR_API_KEY` | Nguồn công thức mở rộng, lấy miễn phí tại https://spoonacular.com/food-api/console. Bỏ trống thì chỉ tìm công thức nội bộ |
| `BREVO_API_KEY`, `MAIL_FROM_NAME`, `MAIL_FROM_EMAIL` | Gửi email OTP quên mật khẩu qua Brevo. Bỏ trống thì mã OTP được in ra log backend |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Lưu ảnh món ăn. Thiếu thì công thức vẫn lưu được nhưng không có ảnh |

**`mobile/.env`**

```
EXPO_PUBLIC_API_URL=http://<IP-LAN-cua-may>:3000
```

Lấy IP bằng `ipconfig` (dòng IPv4 của card Wi-Fi). Đổi mạng Wi-Fi thì IP đổi, phải sửa lại rồi chạy `npx expo start -c`.

---

## 6. Lỗi thường gặp

| Lỗi | Nguyên nhân | Cách sửa |
| --- | --- | --- |
| `npm : The term 'npm' is not recognized` | Terminal mở trước khi cài Node | Tắt hẳn VS Code rồi mở lại, hoặc chạy dòng nạp PATH bên dưới |
| `npx.ps1 cannot be loaded because running scripts is disabled` | PowerShell chặn script | `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` |
| `P1000: Authentication failed` | Sai user/mật khẩu MySQL | Xoá `backend\.env`, chạy lại script với `root` và đúng mật khẩu |
| `Unknown database` | Chưa có database | Workbench: `CREATE DATABASE recipe_finder CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;` |
| `npx prisma ...` hỏi cài `prisma@8...` | Đang đứng ở gốc repo | Nhấn `n`, `cd backend` rồi chạy lại |
| `Project is incompatible with this version of Expo Go` | Expo Go không phải bản SDK 57 | Cài Expo Go SDK 57 (mục 1) |
| `cd` báo `positional parameter cannot be found` | Đường dẫn có dấu cách | Bọc đường dẫn trong ngoặc kép: `cd "D:\Thu muc co dau cach"` |
| App báo lỗi mạng khi đăng nhập | Sai IP hoặc khác Wi-Fi | Sửa `mobile/.env`, cùng Wi-Fi, mở Firewall cho Node |

Dòng nạp lại PATH cho terminal hiện tại:

```powershell
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
```

Các dòng `vulnerabilities` khi `npm install` là cảnh báo của thư viện phụ, **không** chạy `npm audit fix --force`.

---

## 7. Làm việc với Git

```powershell
git checkout main
git pull origin main
git checkout -b ten-nhanh-cua-ban

# ... code ...

git status                      # kiểm tra không có file .env
git add .
git commit -m "feat(backend): mo ta ngan"
git push -u origin ten-nhanh-cua-ban
```

Sau đó lên GitHub tạo Pull Request vào `main`. Cập nhật code mới của nhóm vào nhánh mình: `git pull origin main`.

**Quy ước của nhóm**

- Không commit thẳng vào `main`. Mỗi việc một nhánh: `feature/<ten-viec>`, `fix/<ten-loi>`.
- Commit theo Conventional Commits: `<type>(<phạm vi>): <mô tả>`, ví dụ `feat(mobile): thêm màn tài khoản`.
  Các type hay dùng: `feat` (tính năng), `fix` (sửa lỗi), `test`, `docs`, `ci`, `build`, `refactor`, `chore`.
- PR chỉ được merge khi CI xanh và có ít nhất một thành viên khác review.
- Không commit file `.env` hay khoá bí mật; biến mới thì thêm vào `.env.example`.
- Thư viện mobile mới cài bằng `npx expo install <ten-thu-vien>` để đúng phiên bản Expo SDK.

---

## 8. CI/CD và Docker

### 8.1. Luồng làm việc

```
Nhánh feature/... ─► Pull Request ─► [CI] backend: lint, build, unit test
                                     [CI] mobile:  lint, typecheck
                                     [CI] docker:  build thử image backend
                                         │
                          ❌ đỏ: sửa rồi push lại   ✅ xanh: review ─► merge vào main
                                                                      │
                          [CI] backend, mobile chạy lại ─► [CD] docker: build + đẩy image lên ghcr.io
                                                                      │
                                     [CD] gọi Render Deploy Hook ─► Render build Docker image backend
                                                                    ─► prisma migrate deploy ─► chạy server
```

Workflow nằm ở `.github/workflows/ci.yml`; xem kết quả ở tab **Actions** trên GitHub. Huy hiệu ở đầu
README cho biết lần chạy mới nhất trên `main` đang xanh (passing) hay đỏ (failing).
Mỗi lần merge vào `main`, image backend được đẩy lên `ghcr.io/dpendragon/recipe-backend` với 2 tag:
`latest` và mã commit (dùng để quay lại bản cũ khi cần).
Báo cáo độ phủ test của backend được lưu thành artifact `backend-coverage` trong mỗi lần chạy.

Chạy giống CI trên máy trước khi push:

```powershell
cd backend; npx prisma generate; npm run lint; npm run build; npm run test:cov
cd ../mobile; npm run lint; npm run typecheck
```

### 8.2. Chạy backend bằng Docker trên máy

Cần Docker Desktop và file `backend/.env` (database trong `.env` bị bỏ qua, compose tự tạo MySQL riêng):

```powershell
docker compose up -d --build     # build image backend + chạy MySQL, http://localhost:3000
docker compose logs -f backend   # xem log
docker compose down              # tắt (thêm -v để xoá luôn dữ liệu MySQL)
```

MySQL trong Docker mở ở cổng `3307` trên máy (user `root`, mật khẩu `recipe_root`) để không đụng MySQL cài sẵn.

### 8.3. Cấu hình deploy (làm một lần)

1. **Aiven** (MySQL miễn phí): tạo service MySQL, ghi lại host, port, user, password, tên database, tải `ca.pem`.
2. **Render** → New → Web Service → chọn repo → Language **Docker**, Root Directory `backend`,
   Health Check Path `/`, Auto-Deploy **Off** (để chỉ deploy khi CI xanh). Thêm biến môi trường:
   - `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_USER`, `DATABASE_PASSWORD`, `DATABASE_NAME` theo Aiven
   - `DATABASE_URL=mysql://USER:PASSWORD@HOST:PORT/DBNAME?sslaccept=accept_invalid_certs`
   - `DATABASE_SSL=true`, `DATABASE_SSL_CA` = nội dung `ca.pem`
   - `JWT_SECRET`, `RESET_TOKEN_SECRET`, và tuỳ chọn Cloudinary, Brevo, Spoonacular như `backend/.env.example`
3. Render → Settings → **Deploy Hook**: copy URL.
4. GitHub → Settings → Secrets and variables → Actions → New repository secret `RENDER_DEPLOY_HOOK_URL` = URL ở bước 3.
5. GitHub → Settings → Branches → Add rule cho `main`: bật *Require a pull request before merging* và
   *Require status checks to pass* (chọn `backend`, `mobile`, `docker`).
