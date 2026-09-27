# BrewLite Team Contract

Tài liệu này là hợp đồng chung trước khi nhóm tách nhánh và làm song song. Mọi thay đổi làm thay đổi contract phải được thông báo trong nhóm và cập nhật tại tài liệu này.

## 1. Phạm vi hiện tại

- Task 1 đã hoàn thành.
- Task 2-10 chưa có implementation đầy đủ.
- Backend NestJS chạy cổng 3001.
- Frontend Next.js chạy cổng 3000.
- PostgreSQL chạy bằng Docker Compose.

## 2. Thứ tự ưu tiên

1. Chốt schema và API contract trong tài liệu này.
2. Task 2, 3, 4, 5, 7 làm song song.
3. Task 6 và 8 ghép vào các contract đã chốt.
4. Task 9 tích hợp end-to-end.
5. Task 10 bổ sung nghiệp vụ và test.

Frontend được phép dùng mock data trong lúc chờ backend hoàn thành, nhưng phải giữ đúng format bên dưới.

## 3. API contract

### Product

`GET /products`

Response `200`:

```json
[
  {
    "id": "product-id",
    "name": "Cappuccino",
    "price": 45000,
    "imageUrl": "/images/cappuccino.jpg",
    "stock": 20
  }
]
```

`GET /products/:id` trả về một object Product cùng format.

### Auth

`POST /auth/register`

```json
{
  "email": "customer@example.com",
  "password": "password123"
}
```

`POST /auth/login` trả về:

```json
{
  "accessToken": "jwt-token",
  "user": {
    "id": "user-id",
    "email": "customer@example.com",
    "loyaltyPoints": 0
  }
}
```

### Order

Client gửi `POST /orders` với JWT Bearer token:

```json
{
  "items": [
    {
      "productId": "product-id",
      "size": "M",
      "topping": "Trân châu",
      "qty": 1
    }
  ],
  "promoCode": null
}
```

Order mới tạo có status `PENDING` và response tối thiểu có `id`, `status`, `total`, `items`.

`GET /orders/me` trả về danh sách order của user hiện tại.

### Payment

`POST /payments` với JWT Bearer token và header `Idempotency-Key`:

```json
{
  "orderId": "order-id",
  "method": "EWALLET"
}
```

Method hợp lệ: `EWALLET` hoặc `CARD`.

- Thành công: order chuyển `PAID`.
- Thất bại: order chuyển `PAYMENT_FAILED`.
- Lặp lại cùng `Idempotency-Key`: trả lại kết quả cũ, không tạo payment mới.

## 4. Quy ước dữ liệu

- Tiền tệ dùng đơn vị đồng, kiểu number.
- `size` chỉ nhận `S`, `M`, `L`.
- `qty` là số nguyên lớn hơn 0.
- Status order hợp lệ: `PENDING`, `PAID`, `PREPARING`, `READY`, `COMPLETED`, `PAYMENT_FAILED`, `CANCELLED`.
- Backend validate request và không tin tổng tiền do frontend gửi lên.
- Frontend không hard-code response khác contract này.

## 5. Các quyết định đã chốt

Đây là các quyết định dùng chung cho MVP. Mọi người làm theo các giá trị này, không tự đặt quy tắc riêng trong branch cá nhân.

### 5.1 Sản phẩm mẫu

| Tên        | Giá gốc | Tồn kho ban đầu | Ảnh                      |
| ---------- | ------: | --------------: | ------------------------ |
| Cà phê sữa |   35000 |              20 | `/images/ca-phe-sua.jpg` |
| Americano  |   40000 |              20 | `/images/americano.jpg`  |
| Cappuccino |   45000 |              20 | `/images/cappuccino.jpg` |
| Trà đào    |   39000 |              20 | `/images/tra-dao.jpg`    |

### 5.2 Quy tắc size và topping

- Size `S`: cộng `0` đồng.
- Size `M`: cộng `5000` đồng.
- Size `L`: cộng `10000` đồng.
- Topping hợp lệ: `Trân châu` hoặc `Kem`, mỗi topping cộng `5000` đồng.
- MVP chỉ cho phép một topping trong mỗi `OrderItem` vì schema hiện tại dùng trường `topping` số ít.
- Công thức: `lineTotal = (productPrice + sizeExtra + toppingExtra) * qty`.
- Backend là nơi tính giá cuối cùng; frontend chỉ hiển thị số tiền dự kiến.

### 5.3 Khuyến mãi và loyalty

- Mã `WELCOME10` giảm 10% trên tổng tiền sản phẩm, tối đa `30000` đồng.
- Mã không hợp lệ hoặc hết hạn phải bị từ chối, không âm tổng tiền.
- MVP chưa cần tạo bảng Promo; có thể quản lý mã mẫu trong service backend.
- Sau khi order chuyển sang `PAID`, user nhận `1` điểm cho mỗi `10000` đồng đã thanh toán, làm tròn xuống.
- MVP chỉ cộng điểm, chưa cho đổi điểm.

### 5.4 Mock payment

- `EWALLET` và `CARD` là hai method hợp lệ.
- Payment mặc định thành công và chuyển order sang `PAID`.
- Để test nhánh lỗi, dùng `Idempotency-Key` bắt đầu bằng `fail-`; payment chuyển sang `PAYMENT_FAILED` và không tạo giao dịch thành công.
- Dùng lại cùng `Idempotency-Key` phải trả cùng kết quả cũ, không tạo Payment thứ hai.
- Không tích hợp ví/thẻ thật trong MVP.

### 5.5 ERD và database

- ERD phải bám theo các model hiện có trong `backend/prisma/schema.prisma`.
- Quan hệ bắt buộc: `User 1-n Order`, `Order 1-n OrderItem`, `Product 1-n OrderItem`, `Order 1-n Payment`.
- `OrderItem` là bảng trung gian lưu `productId`, `size`, `topping`, `qty`, `lineTotal`.
- `Payment.idempotencyKey` phải unique.
- Người vẽ ERD có thể bổ sung file sau, nhưng không được tự thêm bảng hoặc đổi quan hệ nếu chưa báo nhóm.

### 5.6 Người tích hợp

- Leader do nhóm bình chọn là release integrator.
- Leader quản lý checklist merge, chạy build/test chung và xác nhận demo end-to-end.
- Người phụ trách test tích hợp hỗ trợ leader kiểm tra các Pull Request liên quan.
- Tất cả thành viên vẫn chịu trách nhiệm review phần code liên quan của mình.

## 6. Phân chia owner

| Owner   | Phạm vi                                   | File/module dự kiến                                 |
| ------- | ----------------------------------------- | --------------------------------------------------- |
| Người 1 | Task 2, inventory concurrency             | `backend/src/products`, `backend/src/inventory`     |
| Người 2 | Task 3, API/integration test              | `frontend/src/app/menu`, `backend/test`             |
| Người 3 | Task 4, product detail                    | `frontend/src/app/products`                         |
| Người 4 | Task 5, promo/loyalty                     | `frontend/src/stores`, `backend/src/loyalty`        |
| Người 5 | Task 6, 7, order state machine            | `backend/src/auth`, `backend/src/orders`            |
| Người 6 | Task 8, payment idempotency, confirmation | `backend/src/payments`, `frontend/src/app/checkout` |

Task 9 là công việc tích hợp chung: Docker, README, confirmation, order history và demo end-to-end.

## 7. Quy ước Git

- Mỗi task làm trên branch `feature/<task-name>`.
- Không sửa schema, API response hoặc enum status mà không thông báo nhóm.
- Pull Request phải ghi file đã sửa và lệnh test đã chạy.
- Trước khi merge phải pass build của package liên quan.
- Không commit `.env`, `.env.local`, `node_modules`, `dist`, `.next` hoặc `*.tsbuildinfo`.

## 8. Definition of Ready cho mỗi task

Task chỉ bắt đầu code khi đã có owner, contract liên quan đã chốt, dữ liệu mock hoặc test case mẫu, và biết cách chạy package mình phụ trách.

## 9. Definition of Done cho mỗi task

- Code build được.
- Có test hoặc cách demo theo acceptance criteria.
- Xử lý loading/error/validation ở mức phù hợp.
- Pull Request đã được review.
- README hoặc tài liệu này được cập nhật nếu có thay đổi contract.
