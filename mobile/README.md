# Recipe Finder — Mobile

Ứng dụng di động của Recipe Finder (Android / iOS), gọi API từ [backend](../backend/README.md).
Cách cài đặt toàn bộ dự án xem ở [README gốc](../README.md).

## Công nghệ

| Thành phần | Dùng |
| --- | --- |
| Nền tảng | Expo SDK 57, React Native 0.86, TypeScript |
| Điều hướng | Expo Router (mỗi file trong `src/app/` là một màn hình) |
| Gọi API | axios, tự gắn JWT vào header |
| Lưu token | expo-secure-store |
| Dùng khi mất mạng | expo-sqlite (cache công thức), @react-native-community/netinfo |
| Lint / kiểm tra kiểu | ESLint (cấu hình của Expo), `tsc --noEmit` |

## Cấu trúc thư mục

```
mobile/src/
├── app/                      # màn hình (Expo Router)
│   ├── (auth)/               # chào mừng, đăng nhập, đăng ký, quên mật khẩu
│   └── (app)/                # các màn cần đăng nhập
│       ├── (tabs)/           # thanh tab: Trang chủ, Yêu thích, Kế hoạch, Mua sắm
│       ├── search/           # tìm theo tên, chọn nguyên liệu
│       ├── recipe/           # chi tiết, đánh giá, đăng / sửa công thức, công thức của tôi
│       ├── account.tsx       # tài khoản, đăng xuất
│       └── my-reviews.tsx    # đánh giá đã viết
├── components/               # thành phần giao diện, chia theo màn (auth, home, recipe, ...)
├── services/
│   ├── api/                  # mỗi file một nhóm API: authApi, recipeApi, reviewApi, ...
│   ├── auth/                 # đọc / ghi token
│   └── cache/                # SQLite: lưu công thức để xem khi mất mạng
├── contexts/                 # AuthContext (đăng nhập), NetworkContext (trạng thái mạng), SearchContext
├── hooks/                    # useAuth, useRecipeSearch, useHomeFeed, ...
├── types/                    # kiểu dữ liệu khớp với response của backend
├── constants/                # màu, font, địa chỉ API, khoá lưu trữ
└── utils/                    # định dạng, kiểm tra dữ liệu nhập, xử lý ngày
```

Quy ước: màn hình chỉ lo hiển thị; gọi API qua `services/api`, logic dùng chung đặt trong `hooks/`.

## Cấu hình

Sao chép `.env.example` thành `.env`:

```
EXPO_PUBLIC_API_URL=http://<IP-LAN-cua-may>:3000
```

- Chạy trên điện thoại thật thì dùng IP LAN của máy tính (lệnh `ipconfig`), không dùng `localhost`.
- Điện thoại và máy tính phải cùng Wi-Fi. Đổi IP thì chạy lại `npx expo start -c`.
- Không đặt biến thì app dùng `http://localhost:3000` (chỉ hợp với máy ảo trên chính máy tính đó).

## Lệnh thường dùng

Chạy trong thư mục `mobile/`.

| Lệnh | Việc |
| --- | --- |
| `npx expo start` | Chạy dev server, quét QR bằng Expo Go |
| `npx expo start -c` | Chạy và xoá cache (sau khi sửa `.env`) |
| `npm run android` | Mở trên máy ảo Android |
| `npm run lint` | Kiểm tra code bằng ESLint |
| `npm run typecheck` | Kiểm tra lỗi kiểu TypeScript |
| `npx expo install <thu-vien>` | Cài thư viện đúng phiên bản với Expo SDK 57 |

## Lưu ý

- Expo Go trên điện thoại phải là bản **SDK 57**; cách cài xem mục 1 của [README gốc](../README.md).
- Không dùng `npm install <thu-vien>` cho thư viện React Native / Expo, vì dễ lệch phiên bản với SDK.
- Pipeline CI chạy `npm run lint` và `npm run typecheck` ở mọi Pull Request.
