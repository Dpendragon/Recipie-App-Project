# Kiểm thử API bằng Postman / Newman

Thư mục này chứa bộ kiểm thử API của Recipe App:

| File | Nội dung |
| --- | --- |
| `Recipe-App.postman_collection.json` | Collection (schema v2.1.0), 13 folder, 168 request |
| `Local-Test.postman_environment.json` | Environment cho **database kiểm thử riêng**: được ghi dữ liệu khi đủ điều kiện |
| `Shared-ReadOnly.postman_environment.json` | Environment cho **môi trường dùng chung**: luôn chặn ghi |
| `fixtures/not-an-image.txt` | File văn bản cho case ME02 (upload sai định dạng) |
| `tools/generate.cjs` | Script sinh ra 4 file trên (xem mục 10). **Không sửa tay file JSON** |

Không file nào chứa mật khẩu, token hay secret. Mọi biến nhạy cảm để trống và có kiểu `secret`.

> **Cảnh báo:** Chỉ cho phép ghi dữ liệu khi chắc chắn `baseUrl` trỏ tới backend đang dùng **database kiểm thử riêng**.
> Đừng kết luận một database là database kiểm thử chỉ dựa vào tên hoặc port.
> Nên dùng database kiểm thử dựng riêng: seed xoá sạch 9 bảng, còn Setup tạo tài khoản mà không xoá được.

---

## 1. Import vào Postman Desktop

1. **Import** → chọn cả 3 file `.json` trong thư mục này.
2. Chọn environment ở góc trên bên phải: **Recipe App - Local-Test** hoặc **Recipe App - Shared-ReadOnly**.
3. Điền `baseUrl` (ví dụ `http://localhost:3000`, không có `/` ở cuối, không có đường dẫn).
4. Điền mật khẩu vào cột **Current value**, KHÔNG điền vào Initial value. Current value chỉ nằm trên máy bạn và không được export hay đồng bộ.
5. Case ME02 cần file `fixtures/not-an-image.txt`. Nếu Postman báo thiếu file, mở request ME02, tab Body, rồi chọn lại file này.
6. Không đổi tên environment sau khi import: canary gắn với tên environment (mục 3).

## 2. Hai environment

### Local-Test: database kiểm thử riêng

**Bạn điền:**

| Biến | Ý nghĩa |
| --- | --- |
| `baseUrl` | Địa chỉ backend, dạng `http(s)://host[:port]` |
| `allowWrite` | `false` (mặc định) thì mọi request ghi đều bị bỏ qua |
| `allowExternal` | `false` (mặc định) thì request `[EXT]` (Spoonacular, Cloudinary) bị bỏ qua |
| `allowMail` | `false` (mặc định) thì request `[MAIL]` (luồng OTP thật) bị bỏ qua |
| `canaryEmail`, `canaryPassword`, `expectedDbMarker` | Dùng để xác minh database (xem mục 3) |
| `canaryAllowedHosts` | Danh sách host (phân tách bằng dấu phẩy) được phép nhận mật khẩu canary. Mặc định `localhost,127.0.0.1,::1` |
| `adminEmail`, `adminPassword` | Tài khoản ADMIN có sẵn trên DB kiểm thử. Để trống thì folder 09 tự bỏ qua |
| `deletedUserEmail`, `deletedUserPassword` | Tuỳ chọn, cho case A06 (tài khoản đã xoá mềm, mật khẩu đúng) |
| `cleanupMaxAttempts` | Số lần thử xoá tối đa cho mỗi mục trong một lần chạy Cleanup. Mặc định `3` |

**Script tự quản lý (không cần điền):**

| Biến | Ý nghĩa |
| --- | --- |
| `runId` | Mã lần chạy (timestamp), Setup tự sinh |
| `canaryRunId`, `canaryBaseUrl`, `canaryEnvName`, `canaryVerifiedAt` | Kết quả xác minh canary: cho `runId`, `baseUrl`, environment nào và lúc nào |
| `u1Email`, `u2Email`, `u1Password`, `u2Password` | **Setup tự sinh**. Cleanup cần chúng để đăng nhập lại, đừng xoá khi còn dữ liệu chưa dọn |
| `accessToken`, `user2Token`, `adminToken` | Token, Setup tự lưu |
| `invalidToken`, `tamperedToken`, `forgedPayloadToken` | Token lỗi dùng cho folder 10, Setup tự sinh |
| `recipeId`, `recipeId2`, `favoriteId`, `reviewId`, `mealPlanId`, `shoppingItemId`, … | ID do các request lưu lại |
| `created` | Danh sách dữ liệu đã tạo: `{type, id, owner, runId, done, …}`. Review được định danh bằng (chủ sở hữu, nguồn, recipeId) |
| `cleanupManual` | Dữ liệu Cleanup tìm thấy nhưng **không xác minh được nguồn gốc**: không tự xoá, cần xử lý tay |
| `createdOrphans` | Chỉ còn để tương thích bản cũ. Không còn được ghi tự động; nếu có giá trị thì cần xử lý tay |
| `promotedUserId` | User đang được nâng ADMIN tạm thời; Cleanup sẽ hạ quyền |
| `cleanupLoopCount`, `cleanupVerifiedOwners`, `cleanupPath`, `cleanupSource`, `cleanupToken` | Trạng thái nội bộ của Cleanup |
| `scanPath`, `scanQueue`, `scanState`, `scanToken` | Trạng thái nội bộ khi Cleanup liệt kê dữ liệu của U1/U2 |
| `recipeId2RunId` | `runId` của công thức phụ; admin chỉ xoá khi khớp `runId` hiện tại |
| `notFoundId` | `0`, id không bao giờ tồn tại |
| `maxResponseTime`, `maxResponseTimeSlow`, `maxResponseTimeExternal` | Ngưỡng thời gian phản hồi: 1500 / 3000 (bcrypt) / 8000 ms |

### Shared-ReadOnly: môi trường dùng chung

- Chỉ chạy được request đọc (GET) và `POST /auth/login`.
- Bạn tự điền `u1Email`/`u1Password` (và `u2…`, `admin…` nếu cần) của các tài khoản **đã có sẵn**. Có thể điền thêm `recipeId` của một công thức có sẵn.
- Các request phụ thuộc dữ liệu do Setup tạo (ví dụ `favoriteId`) sẽ tự bỏ qua vì thiếu biến.
- Không có biến canary nào.

## 3. Lớp chặn ghi và canary

Script pre-request ở mức collection chạy trước **mọi** request. Request nào bị chặn thì gọi `pm.execution.skipRequest()`. Khi đó request không được gửi và test script của nó không chạy, nên request bị chặn không bao giờ được tính là đạt. Console có dòng `[GUARD] Bỏ qua …` nêu lý do.

Một request ghi (POST/PUT/PATCH/DELETE, **trừ** `POST /auth/login`) chỉ được gửi khi **đủ tất cả** điều kiện sau:

1. `envProfile = local-test` và `readOnlyLock = false`, đồng thời tên environment không chứa "ReadOnly".
2. `allowWrite = true`.
3. URL bắt đầu bằng `{{baseUrl}}/`.
4. Canary còn hiệu lực:
   - `canaryRunId = runId`: canary đã được xác minh trong lần chạy này;
   - `canaryBaseUrl = baseUrl`: `baseUrl` không bị đổi sau khi xác minh;
   - `canaryEnvName` = tên environment đang chọn: không dùng lại canary khi đổi hoặc nhân bản environment;
   - `canaryVerifiedAt` cách hiện tại **không quá 60 phút**. Hết hạn thì mọi request ghi bị chặn; chạy lại S03 (hoặc 90 Cleanup, vốn tự xác minh lại) để gia hạn.

Thông tin canary (`{{canaryEmail}}`, `{{canaryPassword}}`) chỉ được gửi khi:

- request là `POST {{baseUrl}}/auth/login`;
- environment không ở chế độ chỉ đọc;
- `baseUrl` đúng dạng `http(s)://host[:port]` (không đường dẫn, không `user:pass@`) **và** host nằm trong `canaryAllowedHosts`.

Như vậy mật khẩu canary không bao giờ bị gửi tới một host chưa được bạn xác nhận. Muốn dùng host khác (ví dụ một máy kiểm thử trong LAN), hãy tự thêm host đó vào `canaryAllowedHosts` sau khi đã chắc chắn đó là database kiểm thử riêng.

Ngoài ra:

- Tên request có `[EXT]` chỉ chạy khi `allowExternal = true`; có `[MAIL]` chỉ chạy khi `allowMail = true`.
- `POST /auth/forgot-password` chỉ được gửi khi email kết thúc bằng `.test`.
- Shared-ReadOnly có `envProfile=shared-readonly`, `readOnlyLock=true`, tên chứa "ReadOnly" và không có biến canary, nên không thể mở ghi chỉ bằng cách đổi `allowWrite`.

### Chuẩn bị canary (làm tay, một lần cho mỗi database kiểm thử)

1. Trên backend dùng **database kiểm thử riêng**, đăng ký một tài khoản canary có **họ tên** (`name`) là một chuỗi đặc trưng dài ít nhất 12 ký tự, ví dụ `QA-CANARY-<chuỗi ngẫu nhiên>`.
2. Điền vào Local-Test (cột Current value):
   - `canaryEmail`: email của tài khoản canary.
   - `canaryPassword`: mật khẩu của tài khoản đó.
   - `expectedDbMarker`: đúng chuỗi họ tên đã đặt.
3. Bước S03 của Setup đăng nhập bằng canary. Nếu `user.name === expectedDbMarker` thì S03 ghi `canaryRunId`, `canaryBaseUrl`, `canaryEnvName`, `canaryVerifiedAt`.

Setup **không** tự tạo canary. Nếu database chung có tài khoản trùng marker thì canary mất tác dụng, vì vậy hãy dùng chuỗi ngẫu nhiên và không tạo canary trên database chung.

### Chỉ đọc có chủ đích hay cấu hình sai? (S03b)

S03b chạy ngay sau S03:

- `allowWrite` khác `true` (hoặc environment Shared-ReadOnly): đây là chế độ **chỉ đọc có chủ đích**. S03b pass và ghi `[MODE] Chỉ đọc …`; các dòng `[GUARD]` sau đó là bỏ qua hợp lệ.
- Local-Test với `allowWrite = true` nhưng canary không hợp lệ (sai marker, sai mật khẩu, host không được phép, environment đang khoá chỉ đọc…): đây là **cấu hình sai**. S03b fail và dừng cả lần chạy, nên Newman kết thúc với exit code khác 0 thay vì báo PASS giả.

## 4. Thứ tự chạy

| Folder | Nội dung | Ghi dữ liệu? |
| --- | --- | --- |
| 00 Setup | Dừng nếu còn tồn đọng (S00), khởi tạo `runId`, xoá biến cũ, xác minh canary (S03) và chốt chặn (S03b), tạo U1/U2, đăng nhập, sinh token lỗi, tạo 2 công thức | Có |
| 01 Health | `GET /` | Không |
| 02 Auth | A01–A18 | A01, A03, A09–A18 |
| 03 Recipes | R02–R15 (không có tìm kiếm thật) | R02, R12–R15 |
| 04 Favorites | F01–F10 | Có |
| 05 Reviews | V01–V11 | Có |
| 06 Meal Plans | M01–M07 | Có |
| 07 Shopping Items | S01–S09 (chỉ LOCAL) | Có |
| 08 Ingredients + Media | I01–I03, ME01–ME02 (bị chặn trước khi tới Cloudinary) | ME01, ME02 |
| 09 Admin | AD01–AD08, nâng/hạ quyền U2, L8 (xoá công thức phụ thì danh sách dùng snapshot) | Có |
| 10 Security | Không token, token sai, sửa chữ ký, giả payload, sai scheme, sai role | SEC-09 |
| 90 Cleanup | Xác minh lại canary, hạ quyền, liệt kê và xoá dữ liệu của U1/U2 do lần chạy này tạo, báo cáo | Có (chỉ xoá/hạ quyền) |
| 99 Manual-External | Spoonacular, Cloudinary, OTP qua mail | Mặc định bị chặn |

- **Luôn chạy 00 Setup trước**, và chạy **90 Cleanup** sau cùng trong **cùng environment**.
- 02 Auth: A12–A14 làm tăng bộ đếm OTP **trong bộ nhớ** của server (3 lần / 15 phút / email). Email dùng `runId` nên mỗi lần chạy độc lập với nhau. Server chạy nhiều instance thì A14-4 có thể không ra 429.

### Setup không chạy khi còn dữ liệu tồn đọng (S00)

S00 dừng Setup (assertion fail rồi `setNextRequest(null)`) khi còn bất kỳ điều nào sau:

- `created` có mục chưa dọn (trừ user/media vốn không xoá được qua API), có mục `unknown`, hoặc `created` không đọc được;
- `cleanupManual` hoặc `createdOrphans` khác rỗng (hoặc hỏng);
- `promotedUserId` còn giá trị.

Khi dừng, Setup **không đổi biến nào**: mật khẩu U1/U2, token, `runId`, `created` được giữ nguyên để Cleanup dùng. S01, S02, S04, S05 cũng tự kiểm tra lại điều này nên chạy lẻ từng request cũng không xoá được dấu vết. Không có chế độ "bỏ qua dữ liệu tồn đọng": hãy chạy 90 Cleanup trước.

### Theo dõi dữ liệu tạo ra

- Mọi request có thể tạo dữ liệu (kể cả case lỗi như F05, V05a, M04a…) ghi vào `created` **ngay đầu** test script, trước mọi kiểm tra khác, hễ response là 2xx. Case lỗi mà server lại trả 2xx vẫn được theo dõi và có cảnh báo `[track] … ngoài dự kiến`.
- Response 2xx nhưng không đọc được id: ghi một mục `unknown` và test fail rõ ràng (script không dừng giữa chừng). Cleanup chỉ coi mục này là xong khi danh sách đầy đủ của chủ sở hữu không còn dòng nào cùng loại.
- User (U1/U2, kể cả A01/A03 nếu server lỡ tạo) và ảnh `media` chỉ được ghi để báo cáo, vì API không xoá được.

### Cleanup làm gì

1. **C00a** huỷ canary cũ, đặt lại trạng thái Cleanup, cho các mục chưa xong được thử lại từ đầu.
2. **C00b** xác minh lại canary (cùng điều kiện với S03). Thất bại thì nhảy tới C05: **không xoá gì**.
3. **C00c/C00d** đăng nhập lại U1/U2. Chỉ coi là tài khoản kiểm thử của lần chạy này khi id khớp `u1Id`/`u2Id`, email đúng `qa-u1+<runId>@example.test`/`qa-u2+<runId>@example.test` và `created` có mục user tương ứng. Không xác minh được thì không đụng tới dữ liệu của tài khoản đó.
4. **C00e/C01** (chỉ khi còn `promotedUserId` là U1/U2 của lần chạy này): đăng nhập admin và hạ quyền về USER.
5. **C02** liệt kê qua API, có phân trang, dữ liệu của U1/U2 đã xác minh: `recipes/mine`, `favorites`, `reviews/mine`, `shopping-items`, `meal-plan` (31 ngày kể từ `planFrom`).
   - Mục đã có trong `created`: xác nhận đúng chủ sở hữu (công thức được đánh dấu "đã xác minh").
   - Mục chưa theo dõi: chỉ thêm vào danh sách xoá khi tạo **sau** tài khoản kiểm thử, và riêng công thức thì tiêu đề phải chứa `runId`.
   - Mục không xác định được nguồn gốc: đưa vào `cleanupManual`, **không xoá**.
6. **C03** lặp, mỗi lượt xoá **một** mục theo thứ tự mua sắm → kế hoạch → đánh giá → yêu thích → công thức, bằng token của **chủ sở hữu**:
   - Chỉ 204 hoặc 404 mới được tính là xong.
   - Status khác (401, 403, 500, …) tăng số lần thử; đủ `cleanupMaxAttempts` lần thì đánh dấu `failed` và giữ lại.
   - Tổng số lượt bị giới hạn cứng để không lặp vô hạn.
7. **C04** liệt kê lại: mục đã đánh dấu xong mà vẫn còn thì mở lại; mục đang chờ mà không còn trong danh sách đầy đủ thì coi là đã xoá.
8. **C05** báo cáo. Chỉ khi **không còn mục chưa dọn**, `cleanupManual`/`createdOrphans` rỗng và không còn `promotedUserId` thì mới xoá token, canary và biến tạm. Ngược lại C05 fail và **giữ nguyên** mọi dấu vết (created, mật khẩu U1/U2, token).

> **U1 và U2 KHÔNG xoá được:** API không có chức năng xoá user. Mỗi lần chạy Setup sẽ để lại 2 tài khoản `qa-u1+<runId>@example.test` và `qa-u2+<runId>@example.test`. Muốn dọn thì phải dựng lại database kiểm thử. Ảnh đã tải lên Cloudinary (X06) cũng không xoá được qua API.

### Khi Cleanup chưa xong

1. Đọc console của C05: danh sách "Còn chờ dọn", "Cần xử lý tay" và lý do (`lastStatus`, `reason`).
2. Sửa nguyên nhân (backend tắt, token hết hạn, …) rồi **chạy lại riêng folder 90 Cleanup với cùng environment**. Mỗi lần chạy lại, mục chưa xong được thử thêm tối đa `cleanupMaxAttempts` lần.
3. Mục trong `cleanupManual` (hoặc `createdOrphans` từ bản cũ): kiểm tra bằng tay trên database kiểm thử. Xoá bằng tay nếu đúng là dữ liệu kiểm thử, sau đó xoá mục đó khỏi biến (hoặc đặt lại `[]`).
4. Chỉ đặt lại `created`, `cleanupManual`, `createdOrphans`, `promotedUserId` bằng tay **sau khi** đã kiểm tra xong. Setup sẽ không chạy cho tới khi các biến này sạch.

## 5. Chạy bằng Collection Runner (Postman Desktop)

1. Chọn environment **Local-Test**, đặt `allowWrite = true` ở Current value, điền canary.
2. Chuột phải collection, chọn **Run collection**. Bỏ chọn folder **99 Manual-External**. Giữ đúng thứ tự: 00 trước, 90 sau.
3. Muốn chạy riêng một folder (ví dụ 05 Reviews) thì chạy 00 Setup trước, rồi folder đó, rồi 90 Cleanup. Mọi biến đều lưu trong environment nên vẫn còn giữa các lần chạy Runner. Canary chỉ có hiệu lực 60 phút: quá thời gian thì chạy lại S03.
4. Chạy xong, đặt `allowWrite` về `false`.

## 6. Chạy bằng Newman

Newman cài global (yêu cầu ≥ 6.1.0 vì cần `pm.execution.skipRequest()`):

```bash
npm install -g newman@6
newman --version
```

Chạy từ thư mục `backend/postman`. Mật khẩu được truyền qua biến môi trường của shell và **không ghi vào file trong repo**. Báo cáo và environment xuất ra đều nằm **ngoài repo**, trong thư mục tạm của người dùng.

**Git Bash / Linux / macOS:**

```bash
cd backend/postman
OUT="${TEMP:-/tmp}/recipe-newman"; mkdir -p "$OUT"
read -rs CANARY_PASSWORD; export CANARY_PASSWORD      # gõ mật khẩu, không hiện ra màn hình
read -rs ADMIN_PASSWORD;  export ADMIN_PASSWORD

newman run Recipe-App.postman_collection.json \
  -e Local-Test.postman_environment.json \
  --env-var "baseUrl=http://localhost:3000" \
  --env-var "allowWrite=true" \
  --env-var "canaryEmail=<email canary>" \
  --env-var "canaryPassword=$CANARY_PASSWORD" \
  --env-var "expectedDbMarker=<marker>" \
  --env-var "adminEmail=<email admin>" \
  --env-var "adminPassword=$ADMIN_PASSWORD" \
  --folder "00 Setup" --folder "01 Health" --folder "02 Auth" --folder "03 Recipes" \
  --folder "04 Favorites" --folder "05 Reviews" --folder "06 Meal Plans" \
  --folder "07 Shopping Items" --folder "08 Ingredients + Media" --folder "09 Admin" \
  --folder "10 Security" --folder "90 Cleanup" \
  --working-dir . \
  --reporters cli,junit --reporter-junit-export "$OUT/newman-report.xml" \
  --export-environment "$OUT/env-after-run.json"
echo "exit=$?"
unset CANARY_PASSWORD ADMIN_PASSWORD
```

**PowerShell (5.1 và 7):**

```powershell
cd backend/postman
$out = Join-Path $env:TEMP 'recipe-newman'
New-Item -ItemType Directory -Force $out | Out-Null
$sec = Read-Host -AsSecureString 'Canary password'
$env:CANARY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
newman run Recipe-App.postman_collection.json `
  -e Local-Test.postman_environment.json `
  --env-var "baseUrl=http://localhost:3000" `
  --env-var "allowWrite=true" `
  --env-var "canaryEmail=<email canary>" `
  --env-var "canaryPassword=$env:CANARY_PASSWORD" `
  --env-var "expectedDbMarker=<marker>" `
  --folder "00 Setup" --folder "02 Auth" --folder "90 Cleanup" `
  --working-dir . `
  --reporters cli,junit --reporter-junit-export "$out\newman-report.xml" `
  --export-environment "$out\env-after-run.json"
"exit=$LASTEXITCODE"
Remove-Item Env:CANARY_PASSWORD
```

Lưu ý:

- Phải liệt kê `--folder` để **không** chạy 99 Manual-External. Newman chạy các folder theo thứ tự trong collection, không theo thứ tự tham số.
- `--working-dir .` giúp ME02 tìm thấy `fixtures/not-an-image.txt`.
- Exit code khác 0 nghĩa là có test fail, kể cả khi S00 dừng vì còn tồn đọng hoặc S03b dừng vì cấu hình sai.
- Chỉ đọc, trên môi trường chung: dùng `-e Shared-ReadOnly.postman_environment.json` và chỉ truyền `baseUrl`, `u1Email`, `u1Password`. Mọi request ghi tự bỏ qua; S03b ghi `[MODE] Chỉ đọc`.
- Mật khẩu truyền bằng `--env-var` có thể bị lưu trong lịch sử lệnh nếu bạn gõ thẳng giá trị. Hãy dùng biến môi trường như ví dụ trên.

### Báo cáo JUnit và environment xuất ra

- Báo cáo JUnit ghi vào `%TEMP%\recipe-newman\newman-report.xml` (PowerShell: `$env:TEMP\recipe-newman\…`, Git Bash: `$TEMP/recipe-newman/…`). **Không** ghi báo cáo vào thư mục repo và không `git add` nó.
- Newman không ghi ngược vào file environment trong repo. `--export-environment` cũng ghi ra thư mục tạm ở trên: file này chứa **token, mật khẩu U1/U2 và mật khẩu canary**. Chỉ giữ nó tới khi Cleanup hoàn tất rồi xoá đi; tuyệt đối không chép vào repo.
- Cleanup chưa xong: chạy lại chỉ folder 90 Cleanup với environment đã xuất:

  ```bash
  newman run Recipe-App.postman_collection.json -e "$OUT/env-after-run.json" \
    --folder "90 Cleanup" --reporters cli --export-environment "$OUT/env-after-run.json"
  ```

  ```powershell
  newman run Recipe-App.postman_collection.json -e "$out\env-after-run.json" `
    --folder "90 Cleanup" --reporters cli --export-environment "$out\env-after-run.json"
  ```

  Newman đặt tên environment theo file `-e`. Tên khác lần chạy trước không sao, vì C00b luôn xác minh lại canary (và ghi tên environment mới) trước khi xoá.
- Xong thì xoá thư mục tạm: `rm -rf "$OUT"` hoặc `Remove-Item -Recurse -Force $out`.

## 7. Request tuyệt đối KHÔNG chạy khi chưa xác nhận database riêng

- **00 Setup** từ S04 trở đi: tạo user và công thức.
- Mọi request có `[W]` trong tên, tức là toàn bộ 02 (A01, A03, A09–A18), 03 (R02, R12–R15), 04–07, ME01–ME02, 09 (phần PATCH/DELETE và L8), SEC-09.
- **90 Cleanup**: xoá dữ liệu và hạ quyền.
- Request có `[DEL]`: AD07a, AD08a, L8-4, C03.
- **99 Manual-External**:
  - `[EXT]` tốn quota Spoonacular hoặc tải ảnh lên Cloudinary (ảnh **không** xoá được qua API).
  - `[MAIL]` tạo OTP và có thể gửi mail qua Brevo.

Lớp chặn đã từ chối những request này theo mặc định. Đừng mở `allowWrite`, `allowExternal` hay `allowMail` trên môi trường chưa xác nhận.

## 8. Folder 99 Manual-External (chạy tay từng request)

| Request | Ghi chú |
| --- | --- |
| X01, X02 `[EXT]` | Tìm kiếm, gọi Spoonacular khi kết quả LOCAL < 5 |
| X03 `[EXT]` | Chi tiết công thức SPOONACULAR (`spoonacularRecipeId`) |
| X04 `[EXT][W]` | Thêm mua sắm từ công thức SPOONACULAR. Kết quả được đưa vào `created` |
| X05 `[EXT][W]` | Tạo công thức có `nameEn`, gọi `parseIngredients`. Kết quả được đưa vào `created` |
| X06 `[EXT][W]` | Upload ảnh thật: tự chọn file trong Postman Desktop. URL ảnh được ghi vào `created` để báo cáo (không xoá được qua API) |
| X07–X12 `[MAIL]` | Luồng quên mật khẩu trên U1, chỉ dùng khi backend **không** cấu hình Brevo và OTP được in ra log. Chép OTP vào `otpFromLog`. X10 cập nhật `u1Password` để Cleanup vẫn đăng nhập được |

Kết quả các request này phụ thuộc dịch vụ ngoài: chỉ kiểm tra bằng mắt, không dùng làm test tự động.

## 9. Test script

- Mức collection: thời gian phản hồi dưới ngưỡng, và body lỗi (≥ 400) đúng dạng:
  - `{statusCode, message[, error]}`
  - hoặc `{message, code}` cho OTP / 429.
- Mức request: status code, cấu trúc JSON, các trường quan trọng, thông báo lỗi (khớp với DTO và service). Lưu token và ID vào environment.
- Request thiếu biến cần thiết, ví dụ chưa có `adminToken`, sẽ tự bỏ qua kèm dòng `[SKIP]` trong console.

## 10. Sinh lại Collection và Environment

Bốn file trong thư mục này được sinh bởi `tools/generate.cjs`. Muốn sửa test, hãy sửa script rồi sinh lại, không sửa tay file JSON (Postman Desktop có thể xuất lại file theo định dạng khác).

Chạy từ thư mục `backend` (chỉ cần Node, không cần cài gói nào):

```bash
node postman/tools/generate.cjs              # ghi đè 4 file trong backend/postman
node postman/tools/generate.cjs --check      # chỉ so sánh; khác thì báo tên file và exit 1
node postman/tools/generate.cjs --out <dir>  # ghi ra thư mục khác để thử
```

- Script chỉ dùng `fs`/`path`: không đọc `.env`, không gửi HTTP request, không kết nối database, không chứa secret.
- Kết quả chỉ phụ thuộc vào nội dung script, nên chạy lại bao nhiêu lần cũng ra cùng nội dung (xuống dòng CRLF).
- Sau khi sửa script, chạy `--check` để chắc file JSON trong repo khớp với script.
