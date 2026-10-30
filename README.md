# BrewLite

Ứng dụng đặt và thanh toán đồ uống không dùng tiền mặt, thực hiện cho môn Công nghệ Phần mềm.

## Mục tiêu

BrewLite cho phép khách hàng:

- Xem menu đồ uống.
- Xem chi tiết, chọn size và topping.
- Thêm sản phẩm vào giỏ hàng.
- Đăng ký/đăng nhập bằng tài khoản.
- Tạo đơn và thanh toán bằng ví điện tử hoặc thẻ qua payment gateway giả lập.
- Xem xác nhận và lịch sử đơn hàng.

## Công nghệ

| Thành phần         | Công nghệ                               |
| ------------------ | --------------------------------------- |
| Frontend           | Next.js, React, TypeScript, TailwindCSS |
| State/API frontend | Zustand, TanStack React Query, Axios    |
| Backend            | NestJS, TypeScript, REST API            |
| Database           | PostgreSQL, Prisma                      |
| Authentication     | JWT, Passport, bcrypt                   |
| Payment            | VNPAY Sandbox, Mock Payment Gateway       |
| DevOps             | Docker Compose                          |

## Cấu trúc thư mục

```text
BrewLite/
├── backend/              # NestJS REST API
│   ├── prisma/            # Prisma schema và migration
│   ├── src/               # Module, controller, service, DTO
│   └── test/              # E2E test
├── frontend/              # Next.js application
│   ├── public/             # Static assets
│   └── src/app/            # Các màn hình frontend
├── docs/                  # Tài liệu đồ án
├── docker-compose.yml     # PostgreSQL local
└── README.md
```

## Yêu cầu môi trường

- Node.js 20 trở lên.
- npm 10 trở lên.
- Docker Desktop nếu chạy PostgreSQL bằng Docker Compose.
- Git.

Kiểm tra phiên bản:

```bash
node --version
npm --version
docker --version
```

## Cài đặt lần đầu

### 1. Clone project

```bash
git clone [<repository-url>](https://github.com/Tuan250206/BrewLite.git)
cd BrewLite
```

### 2. Cài dependency

Mở hai terminal riêng:

```bash
cd backend
npm install
```

```bash
cd frontend
npm install
```

### 3. Khởi động PostgreSQL

Từ thư mục gốc project:

```bash
docker compose up -d postgres
```

Thông tin database local:

```text
Host: localhost
Port: 5432
Database: brewlite_db
Username: postgres
Password: password
```

### 4. Cấu hình biến môi trường

Tạo file `backend/.env`:

```env
PORT=3001
DATABASE_URL="postgresql://postgres:password@localhost:5432/brewlite_db?schema=public"
JWT_SECRET="brewlite_dev_secret_key_change_in_production"
```

Tạo file `frontend/.env.local`:

```env
NEXT_PUBLIC_API_URL="http://localhost:3001"
```

Không commit các file `.env` hoặc `.env.local` chứa secret lên Git.

Để chạy VNPAY Sandbox, thêm cấu hình vào `backend/.env`:

```env
FRONTEND_URL=http://localhost:3000
PAYMENT_PROVIDER=vnpay
VNPAY_TMN_CODE=<sandbox-terminal-code>
VNPAY_HASH_SECRET=<sandbox-hash-secret>
VNPAY_PAYMENT_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_RETURN_URL=https://<ngrok-host>/payments/vnpay/return
VNPAY_IPN_URL=https://<ngrok-host>/payments/vnpay/ipn
```

Chạy `ngrok http 3001`, dùng URL HTTPS được cấp làm `<ngrok-host>` và cấu hình
cùng URL IPN trong trang quản lý VNPAY Sandbox. Sau khi thanh toán, VNPAY quay
về backend; backend chuyển trình duyệt về `FRONTEND_URL`. Ứng dụng chờ IPN xác
nhận trạng thái cuối cùng rồi mới hiển thị modal thành công/thất bại. Khởi động
lại backend sau khi sửa `.env`; URL ngrok miễn phí có thể đổi sau mỗi lần chạy.

## Chạy project ở chế độ development

### Backend

```bash
cd backend
npm run start:dev
```

Backend chạy tại [http://localhost:3001](http://localhost:3001).

### Frontend

```bash
cd frontend
npm run dev
```

Frontend chạy tại [http://localhost:3000](http://localhost:3000).

## Database và Prisma

Schema database nằm tại `backend/prisma/schema.prisma`.

Sau khi thay đổi schema, nhóm cần tạo migration bằng Prisma CLI phù hợp với phiên bản Prisma đang sử dụng, sau đó cập nhật database local. Không tự ý sửa database production bằng lệnh reset.

Các model chính hiện có:

- `User`: tài khoản và điểm loyalty.
- `Product`: đồ uống, giá, hình ảnh và tồn kho.
- `Order`: đơn hàng và trạng thái.
- `OrderItem`: sản phẩm trong đơn.
- `Payment`: giao dịch và idempotency key.

## API dự kiến

| Method | Endpoint         | Chức năng                            |
| ------ | ---------------- | ------------------------------------ |
| GET    | `/products`      | Lấy danh sách sản phẩm               |
| GET    | `/products/:id`  | Lấy chi tiết sản phẩm                |
| POST   | `/auth/register` | Đăng ký tài khoản                    |
| POST   | `/auth/login`    | Đăng nhập và nhận JWT                |
| POST   | `/orders`        | Tạo đơn hàng ở trạng thái `PENDING`  |
| POST   | `/payments`      | Khởi tạo giao dịch mock và email xác nhận |
| `POST /payments/gateway-confirm/:token` | Bên B tiếp nhận xác nhận từ khách |
| `POST /payments/webhook` | Bên A nhận callback có chữ ký từ Bên B |
| GET    | `/orders/me`     | Xem lịch sử đơn của người dùng       |

Ở chế độ mock, email chỉ hiển thị trong ứng dụng, không gửi ra Gmail thật.
Trong chế độ VNPAY Sandbox, callback IPN được xác minh chữ ký, mã giao dịch và
số tiền trước khi cập nhật payment/order. Khi thanh toán thành công, tồn kho
được giữ trong cùng transaction.

Để kiểm thử nhánh thất bại, chọn checkbox **Mô phỏng thanh toán thất bại** bên
dưới phương thức thanh toán. Ngay khi khách bấm **Thanh toán ngay**, cổng B gửi
webhook `PAYMENT_FAILED` về Bên A và ứng dụng mở modal thất bại. Trong modal,
**Thử lại** chuyển đơn về `PENDING`; **Hủy đơn** chuyển đơn về `CANCELLED`.

## Trạng thái đơn hàng

Luồng thành công:

```text
PENDING -> PAID -> PREPARING -> READY -> COMPLETED
```

Nhánh lỗi/ngoại lệ:

```text
PENDING -> PAYMENT_FAILED
PENDING -> CANCELLED
```

Backend phải từ chối các chuyển trạng thái không hợp lệ.

## Product Backlog

| Task | Nội dung                                               | Sprint   |
| ---- | ------------------------------------------------------ | -------- |
| 1    | Khởi tạo project và cấu trúc                           | Sprint 1 |
| 2    | API danh sách sản phẩm                                 | Sprint 1 |
| 3    | Trang menu frontend                                    | Sprint 1 |
| 4    | Chi tiết sản phẩm, size, topping                       | Sprint 1 |
| 5    | Giỏ hàng                                               | Sprint 2 |
| 6    | API tạo đơn                                            | Sprint 2 |
| 7    | Đăng ký/đăng nhập JWT                                  | Sprint 1 |
| 8    | Thanh toán không tiền mặt                              | Sprint 3 |
| 9    | Xác nhận, lịch sử đơn, Docker và README                | Sprint 3 |
| 10   | State machine, idempotency, tồn kho đồng thời, loyalty | Sprint 3 |

## Kiểm thử và build

Backend:

```bash
cd backend
npm run test
npm run test:e2e
npm run test:cov
npm run build
```

Frontend:

```bash
cd frontend
npm run lint
npm run build
```

Task 10 cần có test chứng minh:

1. Chặn chuyển trạng thái đơn hàng không hợp lệ.
2. Hai request có cùng `Idempotency-Key` chỉ tạo một giao dịch.
3. Đặt hàng đồng thời không làm tồn kho bị âm hoặc bán vượt số lượng.

## Quy tắc làm việc nhóm

- Mỗi thành viên tạo branch riêng theo task, ví dụ `feature/products-api`.
- Không commit file `.env`, `.env.local`, `node_modules` hoặc thư mục build.
- Mỗi pull request cần mô tả thay đổi và cách kiểm thử.
- Chạy test/build liên quan trước khi tạo pull request.
- Không sửa schema database mà không thông báo cho cả nhóm.
- Commit nên mô tả rõ nội dung, ví dụ `feat: add products endpoint`.

## Tài liệu tham khảo

- [NestJS Documentation](https://docs.nestjs.com/)
- [Next.js Documentation](https://nextjs.org/docs)
- [Prisma Documentation](https://www.prisma.io/docs)
- [Docker Compose Documentation](https://docs.docker.com/compose/)
