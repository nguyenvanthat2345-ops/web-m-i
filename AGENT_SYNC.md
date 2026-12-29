# AGENT_SYNC — Nostaldern

## Quy tắc chung
- Chỉ trao đổi ý tưởng, phản biện, viết nháp hoặc review. KHÔNG sửa file code chính khi chưa được mình duyệt.
- Tối đa 2 vòng phản biện, sau đó chốt danh sách ngắn gọn để mình duyệt.
- Trả lời thẳng vào vấn đề, không xã giao dài dòng.

## Đề bài hiện tại
**Đợt 5-Agent Sync (Chặng 1A–2A hoàn tất & kiểm định + Spec Sprint 2B–3 sẵn sàng chốt)**

---

## [CODE - Agent 1 & 2]
### Agent A — QA & Security Fixes (P1/P2)
- **`firestore.rules`:** Chặn ghi mồ côi vào `slot_availability` cho user thường (ràng buộc `existsAfter`/`getAfter` đối chiếu `booked_slots` + `bookings` ở trạng thái `pending`, đúng `ownerUid`/`date`/`slotId`).
- **`src/components/AdminView.tsx`:** Thêm kiểm tra hợp lệ cho `depositPrompt` (chặn `<= 0` hoặc `> 50.000.000đ`, yêu cầu tích xác nhận thu vượt tổng đơn ban đầu khi có phụ phí trước khi đổi trạng thái).
- **`src/services/studioStore.ts`:** Đưa cập nhật/xóa `bookings` + `booked_slots` + `slot_availability` (và `galleries` khi xóa) vào `writeBatch` nguyên tử, không nuốt lỗi cập nhật chỉ mục lịch public, giữ nguyên `createdAt`/`ownerUid` bất biến.
- **`src/components/VietQrModal.tsx` & `src/components/GalleryView.tsx`:** Bổ sung link fallback trực tiếp `Mở ảnh QR trực tiếp` (`<a target="_blank" rel="noopener noreferrer">`) song song nút `Lưu ảnh QR về máy`, lọc URL an toàn (`https://` hoặc `/assets/`).

### Agent B — Sprint 2A Core Features
- **`src/utils/bookingNotes.ts` & `src/utils/bookingNotes.test.ts`:** Chuẩn hóa 5 `PHOTO_TONE_PRESETS` (4 swatch/tone), đếm Unicode code point (`countUnicodeCodePoints` bằng `Array.from`), ghép `composeBookingNotes` (`userNotes` + `[Tone màu: ...]` + `[Mã giới thiệu bạn bè: REF-...]`) **không bao giờ cắt/xóa ngầm chữ khách đã gõ** khi tràn 500 ký tự.
- **`bridge-worker/src/index.ts`:** Đồng bộ kiểm tra trần 500 Unicode code point trên `/api/booking/create`, trả HTTP `400` kèm số ký tự dư khi vượt.
- **`src/utils/shootPlanCanvas.ts` & `src/components/ShootPlanCard.tsx`:** Tách component thuần presentational nhận props chuẩn từ `BookingSection.tsx` (không tự tính lại giá/lịch); phân biệt rõ `Gợi ý điểm chụp` (5 preset An Giang) vs `Gợi ý chung theo ca chụp` khi nhập tay; tính chia đầu người hiển thị; xuất ảnh PNG `1080×1350` Analog Contact Sheet bằng **Canvas 2D thuần** (0 `html2canvas`, 0 CORS taint) + nút `Copy gửi nhóm Zalo`.
- **`src/components/BeforeAfterSlider.tsx` & `src/components/PortfolioSection.tsx`:** Thanh kéo so sánh RAW ↔ Nostaldern Retouch hỗ trợ chuột/cảm ứng (Pointer Events), bàn phím (`←`/`→`/`Shift`/`PageUp`/`PageDown`/`Home`/`End`), 3 nút nhanh (`Xem RAW`, `50 / 50`, `Xem Retouch`), chỉ hiện khi cả 2 URL hợp lệ sau `sanitizeImageSrc(normalizeImageUrl(...))`.
- **`src/components/BookingSection.tsx`:** Gắn bộ chọn Tone màu 5 preset, bộ đếm ký tự Unicode trực tiếp cho `notes` (bỏ giới hạn ngầm UTF-16), nhúng `ShootPlanCard` ở cột báo giá phải và thêm **Mobile Live Quote Bar** dùng `IntersectionObserver` (tự ẩn khi tới `ShootPlanCard`, không đè lên Mobile Quick Bar hay AI Widget).

---

## [DESIGN - Agent 3] (Spec Sprint 2B–3 — Read-Only)
1. **Hệ thẩm mỹ *Analog Contact Sheet*:** Nâng cấp font tiếng Việt `Be Vietnam Pro`, bổ sung CSS tokens trong `src/index.css` (film grain SVG `opacity: 0.024/0.036`, `.analog-frame-tag` `01A · 35MM`, `.viewfinder-frame` góc L-brackets, `.shutter-tap`, `.animate-heart-pop`, tôn trọng `data-reduced-motion`). Ghi chú kiến trúc: Hero hiện nằm inline trong `src/App.tsx` (L932–1083).
2. **Photobooth 9:16 (`1080×1920`):** Hỗ trợ 2 bố cục `grid_2x2` & `strip_1x4`, bảng màu 7 mùa tách bạch khỏi Darkroom UI, caption tự nhập ≤42 ký tự + toggle mini QR referral; chế độ xem trước trước tất toán Vòng 2 giới hạn `540×960` có watermark, **chỉ** dùng `resolvePhotoPreviewUrl` + `decryptNsEncPreview` + `imageBytes.fill(0)` và không lộ `finalUrl`/nút tải.
3. **Poster "Lịch trống tuần này" 9:16 (`1080×1920`):** Vẽ Canvas 2D trong `QrStudioPanel.tsx` (`renderWeeklySchedulePosterCanvas` tái dùng `resolveDaySlots` & QR Level H).
4. **Social Proof & Thẻ Phim 35mm:** Khối *"Tiếng nói từ học sinh An Giang"* dạng contact-sheet memo notes (`testimonials: []` mặc định — zero fake data, chỉ hiện khi Admin nhập & bật `published`) và `LoyaltyFilmCard` 3–5 khung phim 35mm thuần presentational (lượt tích lũy xác thực từ Worker/Admin).

---

## [CONTENT - Agent 4] (Copy-Paste Ready — Read-Only)
1. **5 mẫu tin nhắn Zalo Follow-up 1 chạm cho Admin Kanban:** Phủ đủ `pending` (nhắc cọc), `deposited` (dặn trước 24h giờ vàng & trang phục), `selecting` (báo ảnh gốc + PIN + mẹo mở Chrome/Safari), `delivered` (trả Retouch + Photobooth + link `REF` + xin feedback 10 giây) dùng biến `{customerName}`, `{bookingCode}`, `{galleryPin}`, `{date}`, `{slotLabel}`, `{location}`, `{depositAmount}`, `{galleryUrl}`, `{referralUrl}`.
2. **Microcopy Hero & 7 Mùa lễ:** Tinh gọn CTA (`Tính giá & Xem lịch trống`, `Nhận ảnh Gallery`), nhãn plate (`FULL-FRAME · RAW`, `Chỉnh tay từng ảnh · Drive 5TB`), cùng 7 tagline 1 dòng & câu chốt banner khớp mã ưu đãi thật từng mùa.
3. **Bộ Caption Viral:** 3 mẫu caption kèm Poster Lịch trống tuần (IG Story/Threads, TikTok, Zalo lớp), 3 caption Story cho khách tải Photobooth 9:16 và mẫu dòng chữ cuối strip (≤26 ký tự).
4. **Thẻ Phim 35mm, Feedback 10s & AI Nosta:** Nội dung `EXP 01 → EXP 03` (+1 dấu từ đơn hoàn tất ≥69k hoặc bạn đặt qua `REF`), form feedback 3 mức + 6 chip + checkbox xin phép trích dẫn minh bạch, và 6 câu hỏi gợi ý nâng cấp cho Trợ lý AI Nosta (tạo dáng, chia tiền, dời lịch mưa...).

---

## [QA & VERIFICATION - Agent 5]
### 5 lỗi bảo mật & UX đã bắt và sửa triệt để trong vòng kiểm định
1. **[P1 Security — `firestore.rules`] Chặn ghi mồ côi trên `booked_slots`:** Trước khi sửa, user thường đã xác minh email vẫn có thể tự tạo `booked_slots/{date}_{slotId}` (hoặc `{bookingCode}`) ở trạng thái `pending` hoặc ghi đè slot `cancelled` mà không có `bookings/{bookingCode}` tương ứng — gây DoS khóa ca 30 phút với Worker. **Đã sửa:** thêm `hasMatchingPendingBooking(incoming())` (`existsAfter`/`getAfter` đối chiếu `bookings/{bookingCode}` đúng `ownerUid`/`date`/`slotId`/`status == 'pending'`), và khóa non-admin chỉ được ghi key `{date}_{slotId}`.
2. **[P1 Data Integrity — `src/services/studioStore.ts` + `src/utils/bookingNotes.ts`] Sửa lệch UTF-16 vs Unicode code points khi lưu `notes`:** `firestore.rules` (`string.size()`), `BookingSection.tsx` và `bridge-worker` đều đếm Unicode code points (`Array.from`), nhưng `studioStore.ts` vẫn gọi `booking.notes.slice(0, 500)` theo UTF-16 — dễ cắt cụt tag `REF-...` hoặc cắt đôi surrogate pair emoji. **Đã sửa:** thêm `sliceUnicodeCodePoints()` vào `bookingNotes.ts`, áp dụng tại `studioStore.ts` và bổ sung test hồi quy.
3. **[P2 Browser Trap & Darkroom — `src/components/VietQrModal.tsx` & `src/components/GalleryView.tsx`] Sửa bẫy `window.open(..., 'noopener,noreferrer')` sau `await fetch()`:** Theo chuẩn HTML, truyền `noopener` khiến `window.open()` **luôn trả về `null`** ngay cả khi mở tab thành công (hiển thị sai thông báo bị chặn popup), đồng thời gọi sau `await` dễ bị iOS Safari chặn popup. **Đã sửa:** bỏ `window.open()` sau `await`, gắn/gỡ `<a download>` chuẩn vào `document.body`, khi CORS chặn thì làm nổi bật trực tiếp thẻ `<a target="_blank" rel="noopener noreferrer">` (kích hoạt đồng bộ, không bị chặn popup) + bổ sung `dark:text-amber-300` cho dòng nhắc tiền thiếu trong `VietQrModal.tsx`.
4. **[P2 UX & Canvas Edge Cases — `src/components/ShootPlanCard.tsx`, `src/utils/shootPlanCanvas.ts`, `src/components/BookingSection.tsx`]:**
   - Tự xóa `previewPngUrl` & `exportNotice` khi khách đổi gói/ngày/ca/địa điểm/tone/số người chia tiền để tránh lưu nhầm ảnh PNG cũ.
   - Sửa `wrapTextLines` trong `shootPlanCanvas.ts`: cắt gọn token quá dài ở dòng cuối (tránh tràn ngang canvas) và cắt `…` theo code point (`Array.from`).
   - Sửa badge xác nhận mã giới thiệu trong `BookingSection.tsx`: chỉ hiện khi `sanitizeReferralCode(referralCode).length > 0` (tránh hiện badge rỗng khi gõ toàn ký tự đặc biệt).
5. **[P2 Admin UX — `src/components/AdminView.tsx`]:** Trong `depositPrompt`, nếu nhập `> 50.000.000đ` thì báo lỗi giới hạn ngay thay vì bị ẩn sau checkbox xác nhận thu vượt tổng đơn; đổi checkbox sang `accent-[var(--accent-season)]` hợp Darkroom và cho đóng bằng `Escape` / click nền.

### Kết quả kiểm chứng thực tế (sau khi sửa — exit code 0 toàn bộ)
- **`npm test`:** `85/85` pass, `0` fail (`EXIT_TEST=0`, bổ sung +2 test cho `sliceUnicodeCodePoints` & `shootPlanCanvas`).
- **`npm run lint` (`tsc --noEmit && eslint .`):** `0` error, `0` warning (`EXIT_LINT=0`).
- **`npm run build` (`vite build` + PWA):** thành công (`EXIT_BUILD=0`), `dist/assets/index-*.js` = `218.38 kB` (`gzip 62.12 kB`); xác minh `dist/index.html` & `src/` **không** import hay preload `html2canvas` vào trang chủ (`vendor-html2canvas` chỉ nằm nhánh lazy của `jspdf`). `public/og-cover.jpg` = `95.4 kB` (`1200×630`).
- **Cloudflare Worker bundle (`esbuild bridge-worker/src/index.ts`):** `115.9 kB`, không lỗi (`EXIT_ESBUILD=0`).

### Rủi ro còn lại / Lưu ý triển khai
- **Chưa chạy Firestore Rules Emulator test tự động:** Nên xác minh bộ 3 thao tác (khách tạo đơn 3-doc batch, user giả mạo tạo `booked_slots` mồ côi bị deny, Admin cập nhật/xóa batch) trên Firebase Rules Playground / Emulator trước khi đẩy production.
- **Thứ tự deploy production là bắt buộc** để tránh lịch public trống trước khi backfill hoàn tất (xem `[CHỐT]`).

---

## [CHỐT]
### 1. Checklist Deploy Production cho Gói 1A–2A (Bắt buộc đúng thứ tự)
1. **Deploy `bridge-worker` trước** kèm Durable Object migration `v1` cho `SecurityLimiterDO` (chuẩn bị hướng **forward-fix** cho DO migration, không giả định rollback state). Worker tiếp tục dual-write `booked_slots` và `slot_availability` trong giai đoạn chuyển tiếp.
2. **Deploy Web Client mới khi rules cũ vẫn còn hiệu lực.** Client đọc `slot_availability` trước, thử `booked_slots` nếu index mới bị từ chối hoặc rỗng, và khóa toàn bộ 21 ngày hiển thị nếu không đọc được nguồn nào. Client mới vì vậy chạy được cả trước lẫn sau khi siết rules.
3. **Chạy backfill idempotent `booked_slots → slot_availability`** dưới rules cũ. Đối chiếu mọi booking còn hiệu lực từ hôm nay trở đi với index public; không chuyển bước nếu thiếu hoặc lệch ca.
4. **Chờ Web Client mới cập nhật và các phiên cũ được refresh/drain.** Xác minh bản mới thực tế trên web/PWA và thử tải lịch. Client cũ không thể đọc rules cuối cùng an toàn; nếu chưa thể xác nhận drain thì giữ rules cũ và dừng rollout tại đây.
5. **Deploy `firestore.rules` cuối cùng** (siết `booked_slots` và chỉ cho đọc lịch public từ `slot_availability`) sau khi backfill và rollout client đã xác nhận. Kiểm tra guest có thể đọc lịch public, khách không thể list `booked_slots`, và Admin vẫn cập nhật/xóa batch được bằng Rules Emulator/Playground trước khi mở traffic.

**Không deploy Rules trước Worker/Web/Backfill.** Rules cuối không mở lại quyền list `booked_slots`, vì collection này chứa `bookingCode` và `ownerUid`.

### 2. Lộ trình tiếp theo — Sprint 2B–3 (Chờ duyệt triển khai)
- **Sprint 2B (Visual + Admin Productivity + Growth):**
  - Áp hệ *Analog Contact Sheet* từ Agent 3 (`Be Vietnam Pro`, CSS tokens `src/index.css`, microcopy Hero & 7 mùa từ Agent 4).
  - Thêm 5 nút **Zalo Follow-up 1 chạm** trên thẻ đơn Kanban trong `AdminView.tsx`.
  - Bổ sung **Poster "Lịch trống tuần này" 9:16** Canvas 2D trong `QrStudioPanel.tsx` kèm 3 mẫu caption copy nhanh.
- **Sprint 3 (Viral Photobooth & Retention):**
  - Nâng cấp `GalleryPhotoboothModal.tsx` sang `1080×1920` (`grid_2x2` & `strip_1x4`, 7 theme mùa tách khỏi Darkroom UI, caption ≤42 ký tự + mini QR `REF`, preview watermark `540×960` qua `decryptNsEncPreview` + `fill(0)` trước tất toán).
  - Bổ sung Social Proof thật (`testimonials: []` mặc định, Admin kiểm duyệt `published`), `LoyaltyFilmCard` 35mm presentational, Form Feedback 10 giây và 6 câu hỏi gợi ý mới cho AI Nosta.
