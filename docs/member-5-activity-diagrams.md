# Thành viên 5 — Hậu mãi và quản trị kho

Bốn sơ đồ Activity dưới đây mô tả luồng nghiệp vụ giữa khách hàng, nhân viên và hệ thống. Mỗi sơ đồ dùng ký hiệu bắt đầu/kết thúc, hành động và nút quyết định; các nhánh lựa chọn được ghi rõ trên đường đi.

## 1. Yêu cầu đổi trả / hoàn tiền (khách hàng gửi)

```mermaid
flowchart TD
    A((Bắt đầu)) --> B[Khách hàng mở lịch sử đơn hàng]
    B --> C[Chọn đơn hàng cần hỗ trợ]
    C --> D{Đơn hàng đã giao và còn trong thời hạn đổi trả?}
    D -- Không --> E[Thông báo đơn hàng không đủ điều kiện]
    E --> Z((Kết thúc))
    D -- Có --> F[Chọn sản phẩm cần đổi trả]
    F --> G{Chọn loại yêu cầu}
    G --> H[Đổi size]
    H --> H2[Chọn size muốn đổi]
    G --> I[Sản phẩm lỗi]
    I --> I2[Chọn lý do lỗi]
    G --> J[Hoàn tiền]
    J --> J2[Chọn lý do hoàn tiền]
    H2 --> K[Nhập mô tả và đính kèm ảnh minh chứng nếu có]
    I2 --> K
    J2 --> K
    K --> L{Thông tin yêu cầu hợp lệ?}
    L -- Không --> M[Hiển thị lỗi và yêu cầu bổ sung thông tin]
    M --> K
    L -- Có --> N[Gửi yêu cầu đổi trả / hoàn tiền]
    N --> O[Hệ thống lưu yêu cầu ở trạng thái Chờ duyệt]
    O --> P[Thông báo mã yêu cầu và trạng thái cho khách hàng]
    P --> Z
```

## 2. Xử lý duyệt đổi trả và hoàn tiền

```mermaid
flowchart TD
    A((Bắt đầu)) --> B[Nhân viên mở danh sách yêu cầu Chờ duyệt]
    B --> C[Chọn yêu cầu và xem đơn hàng, lý do, ảnh minh chứng]
    C --> D{Yêu cầu đủ điều kiện và minh chứng hợp lệ?}
    D -- Không --> E[Từ chối yêu cầu và ghi rõ lý do]
    E --> F[Hệ thống cập nhật trạng thái Từ chối]
    F --> G[Thông báo kết quả cho khách hàng]
    G --> Z((Kết thúc))
    D -- Có --> H{Phương án xử lý}
    H -- Đổi size / đổi sản phẩm --> I[Hướng dẫn khách gửi sản phẩm về]
    I --> J[Nhận hàng và kiểm tra tình trạng thực tế]
    J2 --> K{Sản phẩm đạt điều kiện nhập lại kho?}
    K -- Có --> L[Nhập lại số lượng phù hợp vào đúng biến thể size / màu]
    K -- Không --> M[Ghi nhận hàng lỗi, không cộng vào tồn bán được]
    L --> N[Chuẩn bị sản phẩm thay thế và tạo yêu cầu giao đổi]
    M --> N
    N --> O[Cập nhật trạng thái Đã xử lý đổi]
    H -- Hoàn tiền --> P[Tiếp nhận sản phẩm hoàn và kiểm tra thực tế]
    P --> Q{Sản phẩm đạt điều kiện hoàn tiền?}
    Q -- Không --> E
    Q -- Có --> R[Thực hiện hoàn tiền theo phương thức phù hợp]
    R --> S[Nhập lại kho nếu sản phẩm còn đủ điều kiện bán]
    S --> T[Cập nhật trạng thái Đã hoàn tiền]
    O --> U[Thông báo kết quả xử lý cho khách hàng]
    T --> U
    U --> Z
```

## 3. Nhập kho sản phẩm (tạo phiếu nhập)

```mermaid
flowchart TD
    A((Bắt đầu)) --> B[Thủ kho chọn Tạo phiếu nhập]
    B --> C[Chọn hoặc tạo thông tin nhà cung cấp]
    C --> D[Nhập ngày nhập và thông tin chứng từ]
    D --> E[Thêm sản phẩm vào phiếu]
    E --> F[Chọn dòng sản phẩm và biến thể size / màu]
    F --> G[Nhập số lượng và giá nhập]
    G --> H{Còn biến thể cần nhập?}
    H -- Có --> F
    H -- Không --> I[Hệ thống tính tổng số lượng và giá trị phiếu]
    I --> J{Thông tin phiếu hợp lệ?}
    J -- Không --> K[Hiển thị lỗi để thủ kho chỉnh sửa]
    K --> E
    J -- Có --> L[Thủ kho xác nhận phiếu nhập]
    L --> M[Hệ thống ghi nhận phiếu nhập]
    M --> N[Cộng tồn kho theo từng biến thể size / màu]
    N --> O[Lưu người tạo và thời điểm nhập]
    O --> P[Hiển thị mã phiếu và tồn kho mới]
    P --> Z((Kết thúc))
```

## 4. Kiểm kê kho (cân bằng tồn kho)

```mermaid
flowchart TD
    A((Bắt đầu)) --> B[Thủ kho tạo phiên kiểm kê]
    B --> C[Chọn kho / khu vực và phạm vi sản phẩm]
    C --> D[Hệ thống chốt danh sách biến thể và tồn hệ thống]
    D --> E[Thủ kho đếm số lượng thực tế theo size / màu]
    E --> F[Nhập số đếm thực tế]
    F --> G{Còn biến thể chưa kiểm kê?}
    G -- Có --> E
    G -- Không --> H[Hệ thống so sánh tồn thực tế với tồn hệ thống]
    H --> I{Có chênh lệch?}
    I -- Không --> J[Xác nhận kiểm kê khớp]
    J2 --> K[Lưu biên bản kiểm kê]
    K --> Z((Kết thúc))
    I -- Có --> L[Hiển thị biến thể lệch và số lượng chênh]
    L --> M[Thủ kho nhập ghi chú / nguyên nhân chênh lệch]
    M --> N[Trình phiếu điều chỉnh để người có quyền duyệt]
    N --> O{Phiếu điều chỉnh được duyệt?}
    O -- Không --> P[Trả phiếu để bổ sung hoặc kiểm đếm lại]
    P --> E
    O -- Có --> Q{Chênh lệch tăng hay giảm?}
    Q -- Tăng --> R[Tạo phiếu điều chỉnh tăng tồn]
    Q -- Giảm --> S[Tạo phiếu điều chỉnh giảm tồn]
    R --> T[Hệ thống cập nhật tồn kho theo biến thể]
    S --> T
    T --> U[Lưu biên bản, người duyệt và lịch sử điều chỉnh]
    U --> V[Hiển thị tồn kho sau kiểm kê]
    V --> Z
```



