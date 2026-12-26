# Vận hành MKT Xưởng Guitar

## Bản chính

- Vercel dựng thư mục `web`. Đặt `API_PROXY_BASE_URL` trỏ tới dịch vụ Flask trên Render. Trình duyệt gọi API cùng tên miền với giao diện.
- Render chạy `pip install -r requirements.txt && npm --prefix services/zalo-bridge ci --omit=dev --ignore-scripts --no-audit --no-fund` rồi `python app.py`. Đặt `WEB_UI_URL` và `CORS_ORIGINS` theo địa chỉ giao diện, `SIMPLE_LOGIN_ONLY=true`, `FLOW_SUPABASE_SYNC_ENABLED=false` và `SCHEDULED_POST_WORKER_INTERVAL_SECONDS=0`.
- Chỉ dùng dự án Supabase của MKT. Cấu hình `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY` trên máy chủ. Kiểm tra nguồn khóa trong `/api/health?check_supabase=1` trước khi thay đổi quyền cơ sở dữ liệu. Khi máy chủ đã dùng khóa riêng, rà quyền truy cập ẩn danh và RLS cho từng bảng. Không chạy SQL khởi tạo của dự án khác.
- Nếu bảng hội thoại báo thiếu quyền (42501), kiểm tra biến môi trường của Render và khóa máy chủ đúng dự án. Không cấp quyền cho người dùng ẩn danh. Quản trị viên có thể ghi chú thủ công cho hội thoại đã lưu dự phòng. Chức năng gửi tin và trích xuất AI cần xác minh được quyền trên các bảng liên quan.
- Đặt `APP_SECRET_KEY` ổn định, ngẫu nhiên, ít nhất 24 ký tự. Tài liệu và ghi chú mới được mã hóa trước khi lưu vào `app_kv`. Nếu có `SALES_STORAGE_SECRET` thì ứng dụng dùng khóa này thay cho `APP_SECRET_KEY` để mã hóa. Chọn khóa trước lần lưu đầu, sao lưu riêng an toàn. Đổi khóa mà chưa chuyển dữ liệu sẽ làm mất khả năng đọc bản cũ.
- Không đưa cấu hình thật, tệp phiên trình duyệt, dữ liệu khách hay bản xuất cơ sở dữ liệu vào Git. Dùng phần quản lý biến môi trường của từng dịch vụ. Không đặt khóa trong biến `NEXT_PUBLIC_*`.

## Sử dụng

1. Tải tiện ích tại [MKT](https://mktxuongghita.vercel.app/api/extension/download), giải nén, mở `chrome://extensions`, bật chế độ dành cho nhà phát triển và nạp thư mục có `manifest.json`. Khi cập nhật, thay nội dung thư mục tiện ích cũ, nạp lại và mở lại các tab liên quan. Chỉ sử dụng tài khoản và hội thoại được phép quản lý.
2. Vào **Hộp thư đa kênh** tại `/inbox`. Đồng bộ hội thoại Messenger hoặc Zalo từ trình duyệt. Thêm ghi chú theo từng hội thoại, tối đa 40 mục. Kiểm tra bản nháp do AI trích xuất trước khi lưu. Gợi ý trả lời Zalo có thể chuyển ghi chú và đoạn tài liệu phù hợp cho nhà cung cấp AI đã cấu hình. Tránh ghi thông tin nhạy cảm.
3. Vào **Trợ lý bán hàng** tại `/tro-ly`. Quản trị viên thêm tài liệu dùng chung hoặc đồng bộ hồ sơ doanh nghiệp. Tìm không dấu hoạt động theo từ khóa. Muốn tìm theo ngữ nghĩa, bật Gemini lúc lưu và lúc tìm. Dữ liệu liên quan được gửi đến Gemini và có thể phát sinh phí. Kho giới hạn 64 đoạn, mỗi tài liệu tối đa 4.000 ký tự.
4. **Sử dụng AI** thống kê 500 lượt gần nhất trên từng tiến trình API, được đặt lại sau khi khởi động lại. Chi phí chỉ là ước tính cho các mô hình Gemini có đơn giá và số token. Lượt gọi của dịch vụ TikTok Live được tính riêng ở nhà cung cấp.

## Dịch vụ tùy chọn

Dịch vụ Render `mktxuongghita-api.onrender.com` chạy các tiến trình nội bộ khi cần. Mỗi tiến trình chỉ lắng nghe trên `127.0.0.1` và dùng khóa ngẫu nhiên riêng. Đặt `MKT_EMBEDDED_TOOLS=false` để tắt hoặc `true` để bật ở máy khác. URL dịch vụ riêng luôn được ưu tiên. Render Free có thể ngủ sau 15 phút không có yêu cầu. Khi máy chủ khởi động lại, cần quét lại QR, mở lại kênh Live và kiểm tra các Lead đã lưu.

- Không cần tạo thêm máy chủ cho Zalo và TikTok Live trên Render hiện tại. Messenger cần biến môi trường của Trang như hướng dẫn bên dưới. Chỉ các cuộc hội thoại có quyền đã xác minh và ánh xạ người nhận mới gửi được.
- Đặt `GEMINI_API_KEY` trong Environment của Render để dùng Gemini. Khi chưa có khóa riêng cho nhân viên và đang dùng mẫu mặc định, máy chủ sử dụng `gemini-3.1-flash-lite`. Có thể chọn mô hình khác qua `GEMINI_SERVER_MODEL`. Tách riêng khóa xử lý bình luận Live, không chuyển khóa Gemini chung sang tiến trình Live.
- Với Docker Compose hoặc khi tách các dịch vụ ra máy riêng, cấu hình các cặp biến bên dưới.

| Chức năng | Địa chỉ nội bộ để cấu hình ở Flask khi dùng Compose | Khóa chung riêng cho từng dịch vụ |
| --- | --- | --- |
| Zalo | `ZALO_BRIDGE_URL=http://zalo-bridge:8090` | `ZALO_BRIDGE_API_KEY` |
| Messenger | `MESSENGER_BRIDGE_URL=http://messenger-bridge:8091` | `MESSENGER_BRIDGE_API_KEY` |
| TikTok Live | `TIKTOK_LIVE_HUNTER_URL=http://tiktok-live-hunter:8093` | `TIKTOK_LIVE_HUNTER_KEY` |

Dùng khóa ngẫu nhiên khác nhau, mỗi khóa ít nhất 24 ký tự. Với Flask trên Render, dùng URL HTTPS được giới hạn truy cập mà Render kết nối được. Các tên máy nội bộ trong bảng chỉ hoạt động trong mạng Compose. Không mở trực tiếp cổng dịch vụ ra Internet.

Nếu tự vận hành tất cả trên một máy, tạo `.env` riêng tại máy đó rồi chạy lệnh dưới đây. Bỏ các profile không cần. Chỉ chạy một bản máy chủ chính xử lý cùng dữ liệu.

```sh
docker compose --profile live --profile zalo --profile messenger up -d --build
```

- Zalo dùng thư viện không chính thức `zca-js`. Quản trị viên quét QR trong tab Zalo bằng tài khoản bán hàng. Phiên giữ trong bộ nhớ, cần kết nối lại khi khởi động lại dịch vụ.
- Messenger cần `MESSENGER_PAGE_ID`, `MESSENGER_PAGE_TOKEN` và `META_GRAPH_VERSION` phù hợp với ứng dụng Meta. Dịch vụ gửi dưới danh nghĩa Trang.
- Chỉ ghép người nhận đã xác minh. Đặt `SALES_RECIPIENTS` ở Flask dưới dạng đối tượng JSON có khóa `<kênh>:<mã nhân viên đăng nhập>:<conversation_key>`, giá trị là chuỗi ID số của người nhận trên nền tảng. Kênh là `zalo` hoặc `messenger`. Dùng ID theo Trang cho Messenger. Không suy diễn ID từ tên, URL hoặc mã hội thoại của tiện ích. Nhân viên kiểm tra người nhận và xác nhận trước từng lần gửi.
- TikTok Live lọc bình luận theo từ khóa. Chỉ đặt `LIVE_GEMINI_API_KEY` khi được phép chuyển nội dung cho Gemini. Quản trị viên nhập kênh, chọn **Bắt đầu**, sau đó **Tải bình luận**. Chỉ các mục được chọn và xác nhận mới được thêm vào Lead. Dừng kênh sau khi dùng. Bộ đệm bị xóa khi dịch vụ khởi động lại.
