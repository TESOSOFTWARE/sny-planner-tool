# MoM bổ sung — Import kế hoạch đóng gói và pallet

Ngày ghi nhận: 30/11/2026  
Nguồn: yêu cầu và xác nhận trực tiếp qua hội thoại; **đây không phải biên bản của một cuộc họp trực tiếp**.

## §1. Import hai mẫu kế hoạch ở màn hình Kế hoạch sản xuất

### Yêu cầu đã xác nhận

- Tại `/schedule`, công đoạn **Đóng gói**, cho phép nhập một trong hai mẫu:
  - `Hướng dẫn đóng gói 2026.xlsx`
  - `KẾ HOẠCH ĐÓNG PALLET.xlsx`
- Đọc toàn bộ sheet của workbook; với file kế hoạch pallet, người dùng xác nhận phạm vi là tất cả sheet.
- Sau bước xem trước và người dùng xác nhận, lưu kế hoạch vào hệ thống và hiển thị lại trong màn hình Kế hoạch sản xuất.
- Ánh xạ theo ý nghĩa cột nguồn và schema hiện tại; không gán dữ liệu sang trường khác nghĩa chỉ để lấp đủ trường.

### Quy tắc an toàn dữ liệu

- Dùng luồng xem trước → xác nhận đang có; không gọi confirm trên production trong quá trình phát triển/QA.
- Bảo toàn giá trị gốc cùng nguồn sheet/dòng. Không chạy macro hoặc công thức Excel.
- Không tự gắn PI vào đơn thật bằng fuzzy match.
- Chỉ điền ngày lịch khi nguồn xác định được ngày kế hoạch. Giữ nguyên ngày và dữ liệu nguồn trong payload khi ngữ nghĩa chưa chắc chắn.
- Không thay/xóa batch cũ trong lúc nhập; cùng file/profile/phạm vi phải idempotent theo hợp đồng hiện có.

### Quyết định đã chốt

Ô `DATE` ở file `Hướng dẫn đóng gói 2026.xlsx` là công thức `NOW()`. Người dùng xác nhận chỉ giữ giá trị cache làm metadata nguồn, không dùng làm `planDate` cho các dòng.

### Tham chiếu

- Task implementation plan: [`packing-plan-import-2026-11-30.md`](../../plans/packing-plan-import-2026-11-30.md)
- Schema snapshot hiện hành: `ProductionStagePlanImportBatch` và `ProductionStagePlanImportRow` trong `prisma/schema.prisma`.
