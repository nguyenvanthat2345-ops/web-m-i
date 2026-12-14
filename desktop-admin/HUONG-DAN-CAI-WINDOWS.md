# Hướng dẫn rút gọn quy trình cập nhật Nostaldern (Không cần tải ZIP nữa!)

Thay vì mỗi lần sửa code phải tải ZIP → giải nén → cài lại `node_modules` → chép lại khóa API, bạn chỉ cần làm **1 lần duy nhất** theo **Cách 1 (Cloud Online + App Windows)** bên dưới. Về sau cứ sửa trên AI Studio và bấm đẩy lên GitHub là cả **Web khách hàng**, **AI Nosta** và **App Windows Admin** đều tự động cập nhật!

---

## Cách 1 (Khuyên dùng): GitHub + Render Miễn phí (0đ, không cần thẻ Visa) + App Windows Cloud

### Bước 1: Kết nối dự án AI Studio với GitHub (miễn phí)
1. Tạo tài khoản miễn phí tại `https://github.com` (nếu chưa có).
2. Trong AI Studio, bấm biểu tượng **GitHub** (hoặc **Push to GitHub**) để đẩy toàn bộ mã nguồn dự án này lên 1 kho (repository) mới trên GitHub của bạn (có thể để Private hoặc Public đều được).

### Bước 2: Đưa web lên Render miễn phí (không đòi thẻ Visa)
1. Truy cập `https://render.com` → bấm **Get Started** → đăng nhập bằng tài khoản **GitHub** của bạn.
2. Bấm **New +** → chọn **Blueprint** → chọn kho GitHub dự án Nostaldern vừa tạo.
3. Render sẽ tự đọc sẵn file `render.yaml` (Node 22, máy chủ Singapore, tự cập nhật mỗi khi GitHub có code mới, đã bật sẵn cổng Admin ẩn).
4. Ở ô **`GEMINI_API_KEY`**, dán **Khóa API Gemini** của bạn vào (chỉ cần nhập **1 lần duy nhất**, về sau cập nhật code không bao giờ bị mất).
5. Bấm **Apply** và chờ khoảng 2–3 phút → bạn sẽ nhận được đường link web online dạng:
   `https://nostaldern-studio.onrender.com` (hoặc tên tương tự Render cấp).

### Bước 3: Cho phép đăng nhập Google Admin trên tên miền Render (1 lần duy nhất)
1. Mở **Firebase Console** (`https://console.firebase.google.com`) → chọn dự án **`nostaldern-drive`**.
2. Vào mục **Authentication** → tab **Settings** → **Authorized domains**.
3. Bấm **Add domain** → nhập đúng tên miền Render của bạn (ví dụ: `nostaldern-studio.onrender.com`) → bấm **Add**.
4. Từ giờ, chỉ tài khoản Google chủ studio (`nguyenvanthat2345@gmail.com`) mới đăng nhập được vào cổng Admin online; khách bình thường mở trang chủ hoàn toàn không thấy bất kỳ nút quản trị nào.

### Bước 4: Cài App Windows Cloud (3 giây — không cần Node.js hay giữ file ZIP!)
1. Giải nén dự án 1 lần cuối cùng (lần duy nhất này thôi).
2. Mở thư mục `desktop-admin` → nhấp đúp **`Setup-Cloud-Admin.bat`**.
3. Dán link web Render của bạn (ví dụ `https://nostaldern-studio.onrender.com`) rồi nhấn **Enter**.
4. Xong! App đã tự cài cố định vào hệ thống Windows (`%LOCALAPPDATA%\NostaldernAdminStudio\app`) cùng icon ngoài **Desktop**, **Start Menu**, **Khay hệ thống (System Tray)** và lệnh nhanh `Win + R → nostaldern-admin`.
5. **Bạn có thể xóa hẳn file ZIP trong Downloads** — app vẫn chạy bình thường!

### Từ lần sau muốn thêm tính năng hoặc sửa giao diện:
- Sửa trên AI Studio → bấm đồng bộ lên **GitHub**.
- Chờ khoảng **1 phút** để Render tự cập nhật.
- Mở icon **Nostaldern Admin Studio** ngoài Desktop → tự động có bản mới nhất ngay lập tức!
- *(Lưu ý nhỏ của gói Free trên Render: nếu 15 phút không có ai vào web, lượt mở đầu tiên sẽ mất ~20–30 giây để đánh thức máy chủ; biểu tượng ở khay hệ thống Windows cũng tự gửi tín hiệu đánh thức ngầm giúp bạn.)*

---

## Cách 2 (Chạy trên máy Windows với Launcher tự cập nhật như Game — KHÔNG cần cài Git!)

App `NostaldernAdmin.exe` nay đã tích hợp sẵn **Nostaldern Studio Launcher** hoạt động giống hệt launcher game:
1. Giải nén dự án vào 1 thư mục cố định ngoài Downloads (ví dụ `D:\nostaldern`).
2. Chạy `desktop-admin\Install-Nostaldern-Admin.bat` **1 lần duy nhất** và đặt khóa API vào `D:\nostaldern\.env`.
3. Chuột phải biểu tượng **Nostaldern** ở khay hệ thống Windows → chọn **Cai dat Auto-Update tu GitHub (Launcher)...** → dán tên kho GitHub (ví dụ `ten-cua-ban/nostaldern-studio`, nếu kho Private thì dán thêm GitHub Token).
4. **Từ đó trở đi**, mỗi lần bạn bấm mở icon **Nostaldern Admin Studio**:
   - Launcher hiện thanh tiến trình tự kiểm tra bản mới nhất trên GitHub.
   - Nếu có bản mới, tự tải gói cập nhật về và chép đè chỉ các file thay đổi.
   - **Tự động giữ nguyên 100% file `.env` (khóa API)** và **giữ nguyên `node_modules`** (chỉ chạy `npm install` khi `package.json` có thư viện mới).
   - Cập nhật xong tự mở thẳng giao diện Admin Studio cho bạn dùng luôn!

---

## Chuyển đổi Cloud / Local & Gỡ cài đặt
- **Đổi link Render, cài Auto-Update Launcher hoặc chuyển Cloud / Local**: chuột phải icon **Nostaldern** ở khay hệ thống Windows (góc dưới bên phải cạnh đồng hồ).
- **Gỡ cài đặt hoàn toàn**: mở **Windows Settings → Apps → Installed apps → Nostaldern Admin Studio → Uninstall** (hoặc chạy `Uninstall-Nostaldern-Admin.bat`).
