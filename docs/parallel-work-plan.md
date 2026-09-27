# BrewLite Parallel Work Plan

Kế hoạch này tách từ `team-contract.md` để nhóm 6 người có thể làm song song. Task 1 đã hoàn thành.

## Giả định tiến độ

- Tổng thời gian: 10 ngày làm việc.
- Ngày bắt đầu giả định: Thứ Hai 28/09/2026.
- Ngày kết thúc mục tiêu: Thứ Sáu 09/10/2026.
- Mỗi owner tự tạo branch riêng và mở Pull Request khi đạt Definition of Done.
- Nếu nhóm bắt đầu ngày khác, dùng cột `Ngày` làm mốc chính và dời ngày lịch tương ứng.

## Phân công chính

| Owner   | Task                                  | Đầu ra bắt buộc                                                                         | Deadline                                           |
| ------- | ------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Người 1 | Task 2 + inventory concurrency        | `GET /products`, seed products, product tests, transaction/optimistic locking prototype | Task 2: Ngày 3; inventory: Ngày 8                  |
| Người 2 | Task 3 + test tích hợp                | Trang Menu, API client, loading/empty/error state, smoke test                           | UI ban đầu: Ngày 3; hoàn thiện: Ngày 7             |
| Người 3 | Task 4                                | Product detail, size/topping, tính giá, responsive UI                                   | Ngày 4                                             |
| Người 4 | Task 5 + promo/loyalty                | Cart store, thêm/sửa/xóa, tổng tiền, promo/loyalty service                              | Cart: Ngày 5; loyalty: Ngày 9                      |
| Người 5 | Task 6 + Task 7 + Order State Machine | Auth JWT, order API, DTO validation, transition guard và state tests                    | Auth: Ngày 4; order: Ngày 6; state machine: Ngày 8 |
| Người 6 | Task 8 + payment idempotency          | Mock payment, payment UI, `Idempotency-Key`, retry/failure tests                        | Payment UI: Ngày 5; payment API: Ngày 8            |

## Lịch làm việc theo ngày

### Ngày 1 - Chốt contract và khởi động

Tất cả thành viên:

- Đọc và đồng ý với `team-contract.md`.
- Xác nhận schema Product, User, Order, OrderItem, Payment.
- Xác nhận enum OrderStatus và response API.
- Tạo branch cá nhân.

Người 1 và 5:

- Kiểm tra Prisma schema.
- Tạo kế hoạch migration/seed và Prisma service.

Người 2, 3, 4, 6:

- Tạo mock data đúng format contract.
- Tạo khung feature frontend, không đợi backend xong.

### Ngày 2-3 - Làm song song phần nền tảng

- Người 1: hoàn thành Products API và seed.
- Người 2: làm Menu với mock data, sau đó nối API.
- Người 3: làm Product Detail.
- Người 4: làm Cart store.
- Người 5: làm register/login JWT.
- Người 6: làm Payment UI bằng mock order.

Cuối Ngày 3:

- Products API có test.
- Menu có thể render dữ liệu.
- Schema request/response không bị thay đổi tùy ý.

### Ngày 4-5 - Hoàn thiện frontend và auth

- Người 1: sửa lỗi Products API và hỗ trợ database.
- Người 2: hoàn thiện loading/error và test Menu.
- Người 3: hoàn thiện size/topping và giá.
- Người 4: hoàn thiện cart quantity/tổng tiền.
- Người 5: hoàn thiện JWT guard và test auth.
- Người 6: hoàn thiện payment screen, method `EWALLET`/`CARD`.

Cuối Ngày 5:

- Frontend có thể đi từ Menu -> Detail -> Cart bằng mock data.
- Auth register/login chạy được.
- Mỗi PR phải có build hoặc test tương ứng.

### Ngày 6-7 - Nối Order API và ghép luồng

- Người 5: làm `POST /orders`, tính total từ database, status `PENDING`.
- Người 2: nối Menu với Products API thật.
- Người 3 và 4: nối Detail/Cart với format Order request.
- Người 6: chuẩn bị request Payment sau khi có order id.
- Người 1: kiểm tra stock và API product detail.

Cuối Ngày 7:

- User đăng nhập có thể tạo order từ cart.
- Tổng tiền backend tự tính, không tin total từ frontend.
- Có một happy path chạy được đến `PENDING`.

### Ngày 8 - Payment và nghiệp vụ đồng thời

- Người 6: hoàn thành `POST /payments` và idempotency.
- Người 5: hoàn thành Order State Machine.
- Người 1: hoàn thành transaction/optimistic locking cho stock.
- Người 2: viết integration test cho happy path.
- Người 3 và 4: sửa UI theo response thật.

Cuối Ngày 8:

- Thanh toán thành công chuyển order sang `PAID`.
- Thanh toán lỗi chuyển sang `PAYMENT_FAILED`.
- Hai request cùng Idempotency-Key không tạo payment thứ hai.
- Không có transition order trái phép.

### Ngày 9 - Task 9 và loyalty

Tất cả thành viên phối hợp:

- Confirmation screen hiển thị order id và status.
- `GET /orders/me` hiển thị lịch sử đơn.
- Người 4 hoàn thiện promo/loyalty.
- Người 2 và 3 chạy smoke test frontend.
- Người 1 kiểm tra seed, migration và database clean setup.
- Người 6 kiểm tra payment failure/retry.
- Leader do nhóm bình chọn làm release integrator, chạy checklist merge và Docker Compose.

### Ngày 10 - Chốt và demo

- Chạy backend build, test, e2e.
- Chạy frontend lint, build.
- Chạy Docker Compose từ trạng thái database mới.
- Test end-to-end: Menu -> Detail -> Cart -> Login -> Order -> Payment -> Confirmation.
- Cập nhật README với lệnh cài đặt, seed, chạy và demo.
- Review các PR còn lại và tạo tag/commit demo.

## Branch đề xuất

```text
feature/products-api
feature/menu-page
feature/product-detail
feature/cart
feature/auth-orders
feature/payment
```

## Quy tắc ghép code

1. Không merge khi build package liên quan đang fail.
2. Không đổi API response, enum status hoặc Prisma schema mà không báo cả nhóm.
3. Frontend được dùng mock data, nhưng mock phải đúng contract.
4. Mỗi PR phải ghi acceptance criteria đã kiểm tra.
5. Mỗi ngày cập nhật ngắn: đã xong, đang làm, blocker.
6. Nếu một task bị trễ qua deadline, owner báo ngay để đội ngũ hỗ trợ, không đợi đến Ngày 10.

## Definition of Done cuối đợt

- Backend và frontend build thành công.
- Products, auth, order, payment và order history chạy được.
- Có test cho state transition, idempotency và concurrent inventory.
- Docker Compose khởi động được PostgreSQL.
- README hướng dẫn người mới chạy dự án từ đầu.
- Demo end-to-end chạy được trên máy của ít nhất hai thành viên.
