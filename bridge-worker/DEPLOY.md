# Hướng dẫn Deploy Cloudflare Worker (`bridge-worker`)

Worker này nối trực tiếp Frontend React **Nostaldern**, dự án Firebase chính chủ **`nostaldern-drive`** (named database `ai-studio-4cc93ca5-2afe-497e-89a4-9adb10aaf7fe`), kho **Google Drive 5 TB** và webhook ngân hàng **SePay / PayOS**.

---

## Bước 1: Cài đặt và đăng nhập Cloudflare Wrangler

Mở Terminal bên trong thư mục `bridge-worker/`:

```bash
cd bridge-worker
npm install
npx wrangler login
```

---

## Bước 2: Nạp toàn bộ bí mật bằng `wrangler secret put`

Chạy lần lượt các lệnh dưới đây và dán giá trị tương ứng khi Wrangler hỏi (tất cả được mã hóa an toàn trên Cloudflare, **không lưu trong mã nguồn**):

```bash
# 1. Google Drive 5 TB OAuth Credentials
npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID
npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET
npx wrangler secret put GOOGLE_OAUTH_REFRESH_TOKEN

# 2. Firebase Service Account (nostaldern-drive)
npx wrangler secret put FIREBASE_CLIENT_EMAIL
npx wrangler secret put FIREBASE_PRIVATE_KEY

# 3. Khóa bảo vệ tuyến upload Admin (tự đặt chuỗi ngẫu nhiên dài ≥ 24 ký tự)
npx wrangler secret put ADMIN_UPLOAD_KEY

# 4. Khóa xác thực Webhook SePay / PayOS (trùng với API Key cấu hình trên SePay/PayOS)
npx wrangler secret put WEBHOOK_SECRET

# 5. (Tùy chọn) Chỉ cần nếu bạn muốn xác thực thêm chữ ký HMAC-SHA256 của PayOS
npx wrangler secret put PAYOS_CHECKSUM_KEY
```

> **Mẹo dán `FIREBASE_PRIVATE_KEY`:** Bạn có thể dán nguyên chuỗi `"private_key"` từ file JSON Service Account (có `-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n`), Worker đã tự động chuẩn hóa ký tự xuống dòng `\n`.

---

## Bước 3: Cập nhật tên miền CORS & Deploy lên Cloudflare

1. Mở `bridge-worker/wrangler.toml`, thêm tên miền web thật của bạn vào `ALLOWED_ORIGINS` (phân cách bằng dấu phẩy, ví dụ: `http://localhost:3000,https://nostaldern.vn,https://nostaldern-drive.web.app`).
2. Chạy lệnh deploy:

```bash
npx wrangler deploy
```

3. Sao chép URL Worker trả về (ví dụ: `https://nostaldern-bridge-worker.<subdomain>.workers.dev`).

---

## Bước 4: Nối vào Frontend React (`.env`)

Tạo hoặc cập nhật file `.env` ở thư mục gốc của dự án web React:

```env
VITE_BRIDGE_WORKER_URL="https://nostaldern-bridge-worker.<subdomain>.workers.dev"
```

> **Bảo mật:** KHÔNG BAO GIỜ đặt `ADMIN_UPLOAD_KEY` hay `MEDIA_SIGNING_SECRET` vào biến `VITE_*` (Vite sẽ đóng gói công khai ra trình duyệt). Mọi thao tác Admin được xác thực bằng Firebase Google ID Token chính chủ; bí mật Worker chỉ nạp bằng `npx wrangler secret put`.

---

## Bước 5: Cấu hình Webhook SePay / PayOS

- **Webhook URL:** `https://nostaldern-bridge-worker.<subdomain>.workers.dev/api/payment/webhook`
- **SePay:** Chọn kiểu xác thực `API Key`, nhập giá trị trùng `WEBHOOK_SECRET` (SePay gửi qua header `Authorization: Apikey <WEBHOOK_SECRET>`).
- **PayOS:** Gắn header `X-Webhook-Secret: <WEBHOOK_SECRET>` hoặc nạp `PAYOS_CHECKSUM_KEY` ở Bước 2.
- **Quy ước nội dung chuyển khoản:**
  - Đặt cọc giữ lịch: `COC <MÃ_ĐƠN>` (VD: `COC NS261201`) → Tự chuyển đơn sang `deposited` và tắt mã VietQR realtime trên màn hình khách.
  - Thanh toán phần còn lại: `TT <MÃ_ĐƠN>` (VD: `TT NS261201`) → Tự mở khóa tải ảnh gốc không nén trên trang Gallery.

---

## Bước 6: Triển khai Firestore Rules lên dự án `nostaldern-drive`

Từ thư mục gốc dự án, chạy:

```bash
npx firebase use nostaldern-drive
npx firebase deploy --only firestore:rules
```
