# Plan — Import kế hoạch đóng gói và pallet

Ngày: 30/11/2026  
Nguồn: [MoM 30/11/2026 §1](../context/mom-2026-11-30/README.md)  
Trạng thái: **ĐÃ DUYỆT IMPLEMENT — đã triển khai; một số gate bị giới hạn bởi môi trường.**

## Mục tiêu và bằng chứng ban đầu

Hỗ trợ hai workbook tại `/schedule` → công đoạn **Đóng gói**: xem trước, xác nhận lưu bằng luồng hiện có, rồi xem dữ liệu theo tháng.

Kiểm tra offline trên hai file người dùng cung cấp:

- `Hướng dẫn đóng gói 2026.xlsx`: 1 sheet, vùng A1:AJ341; tiêu đề ở hàng 3; 36 cột; ô `DATE` B2 chứa công thức `NOW()` với giá trị cache tương ứng 30/10/2026 14:56. Parser hiện tại không nhận cấu trúc này. Các dòng không có ngày riêng.
- `KẾ HOẠCH ĐÓNG PALLET.xlsx`: 59 sheet. Parser hiện tại nhận diện 39 sheet và 1.727 dòng qua các lần dry-run theo tháng; 20 sheet chưa nhận diện, gồm các bố cục cũ không có header chuẩn và sheet `LOWS 26-2`.
- Các kết quả trên chỉ là dry-run parser local; không truy cập DB.

## Phương án đề xuất

1. Thêm profile riêng cho **Hướng dẫn đóng gói**; giữ các giá trị cột trong `displayData` JSON, kèm tên cột/nguồn và gán `orderRef` từ cột Đơn hàng khi có.
2. Mở rộng profile **Kế hoạch đóng pallet** để xử lý mọi sheet có dữ liệu, bao gồm biến thể bố cục đã quan sát. Không bỏ qua sheet có dữ liệu mà không nêu lý do; preview phải phân loại sheet/dòng không hỗ trợ và không cho xác nhận một phần ngoài ý muốn.
3. Với pallet, parse ngày từ tên sheet hoặc ngày nguồn trong sheet; nếu hai nguồn mâu thuẫn thì giữ cảnh báo và không tự xếp ngày.
4. Theo xác nhận người dùng, giữ ô `DATE=NOW()` và giá trị cache như metadata nguồn, không gán `planDate` cho từng dòng. Không chạy/tính lại công thức; parser chỉ đọc giá trị cache do workbook cung cấp.
5. Tái sử dụng `ProductionStagePlanImportBatch` / `ProductionStagePlanImportRow`, preview hash và confirm transaction hiện có. Không thêm model/migration và không ghi vào `ProductionOutputPlan.plannedValue`, vì workbook chứa nhiều thông số đóng gói không tương đương một chỉ tiêu số.
6. Sửa UI để chọn đúng profile, xem trước đủ dữ liệu và lọc lịch đã lưu theo tháng; giữ provenance sheet/dòng và trạng thái chưa xếp ngày.

## Phạm vi dự kiến

- `src/lib/excel/parseStagePlanWorkbook.ts`
- `src/lib/excel/parseStagePlanWorkbook.test.ts`
- `src/lib/excel/prepareStagePlanFiles.ts` (chỉ nếu cần giữ nguyên workbook nhiều sheet khi chia file lớn)
- `src/components/schedule/StagePlanImportWorkspace.tsx`
- `src/app/api/schedule/plan-import/route.ts`
- `src/app/api/schedule/plan-import/confirm/route.ts`
- `src/app/api/schedule/plan-import/records/route.ts`
- `src/app/api/schedule/plan-import/available/route.ts`
- Test route/import hiện có liên quan
- Không sửa schema/SQL; không sửa các thay đổi đang có trong `production-records/*` và `ProductionImportWorkspace.tsx`.

## Rủi ro và rollback

- Confirm của import mới sẽ ghi batch/rows vào DB khi người dùng thao tác trong app. Local, preview và production hiện dùng chung DB; agent không chạy confirm thật, không chạy SELECT/INSERT trực tiếp, migration, seed hoặc backfill.
- Import cùng file/profile/scope phải idempotent. Một file khác nội dung tạo batch riêng; UI chỉ đọc batch mới nhất theo hợp đồng hiện có.
- Rollback code bằng revert các thay đổi riêng của task. Không tự xóa batch đã được người dùng nhập; mọi thao tác dữ liệu cần duyệt riêng.
- Workbook pallet có biến thể lịch sử; nếu một sheet chưa thể ánh xạ có căn cứ, preview phải chỉ rõ và chặn xác nhận thiếu dữ liệu, thay vì báo thành công-shaped.

## Acceptance và QA

- Test parser với fixture đã sanitize cho từng bố cục, PI tiếp diễn, subtotal/footer, ngày tab/ngày nội bộ xung đột, sheet `LOWS 26-2`, và các cột của hướng dẫn đóng gói.
- Offline dry-run cả hai workbook được cung cấp: mọi sheet được phân loại; số dòng có thể truy vết về sheet/dòng; không chạy công thức Excel; không ghi DB.
- Route tests xác nhận preview không ghi, confirm re-parse + kiểm snapshot, cùng file không tạo bản ghi trùng, lỗi báo rõ.
- Typecheck, test mục tiêu, `npm run build`; UI kiểm tra preview và dữ liệu đã lưu chỉ bằng fixture/mock/local cô lập, tuyệt đối không dùng DB thật.

## Duyệt

- Người dùng duyệt phương án: import cả hai mẫu; pallet bao phủ tất cả sheet; lưu qua schema/confirm hiện có; không dùng DB thật cho QA.
- Người dùng xác nhận B2 (`DATE=NOW()`) chỉ là metadata nguồn; không gán `planDate` từng dòng.

## Kết quả triển khai và kiểm chứng

- Parser offline nhận diện 1/1 sheet hướng dẫn (309 dòng hợp lệ, `planDate=null`, DATE nguồn `30/10/2026`) và 59/59 sheet pallet (2.833 dòng, 0 sheet bỏ sót; 2.058 dòng có ngày).
- Test parser + preview/confirm mock + records/available: **27 pass**. `npm run typecheck`: **pass**.
- Không gọi confirm thật, không đọc/ghi DB thật. Preview/confirm route được kiểm bằng mock trong test.
- `npm run build` dừng ở `prisma generate` do Windows `EPERM` khi thay `query_engine-windows.dll.node`; giữ nguyên dev server đang chạy, không kết thúc process của người dùng. `npx next build` riêng kết thúc exit code 0 nhưng log có lỗi thử tải Google Fonts; build script đầy đủ vẫn chưa pass.
- Browser QA `/schedule` chưa thực hiện được: trang chuyển tới `/login`; đăng nhập sẽ vượt phạm vi QA DB đã duyệt. Không dùng tài khoản test hoặc confirm import.
