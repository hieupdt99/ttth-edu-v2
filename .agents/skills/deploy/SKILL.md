---
name: deploy
description: Kiểm tra build, đảm bảo không lộ .env.local, commit và push lên GitHub để Vercel tự động deploy ttth-edu-v2.
---

# Quy trình Deploy TTTH Education v2

Thực hiện tuần tự từng bước, **dừng ngay lập tức** nếu có bất kỳ bước nào thất bại:

1. **Kiểm tra an toàn môi trường:**
   - Chạy `git status --short` để xem các file thay đổi.
   - Xác nhận tuyệt đối KHÔNG có `.env.local`, `.env`, hoặc file chứa API key trong danh sách theo dõi/staging. Nếu có, dừng ngay và cảnh báo.
   - Nếu không có thay đổi nào cần commit, thông báo và dừng.

2. **Kiểm tra TypeScript & Production Build:**
   - Chạy `npx tsc --noEmit`.
   - Chạy `npm run build`.
   - Chỉ đi tiếp khi cả hai lệnh đạt **0 lỗi**.

3. **Commit & Push lên GitHub (`hieupdt99/ttth-edu-v2`):**
   - Xem nhanh `git diff --stat` để đặt commit message ngắn gọn theo chuẩn Conventional Commits (`feat:`, `fix:`, `chore:`).
   - Chạy `git add .`, `git commit -m "<message>"` và `git push origin main`.

4. **Xác nhận sau khi đẩy:**
   - Nếu plugin Vercel đang bật, kiểm tra trạng thái deployment mới nhất cho project `ttth-edu-v2`.
   - Báo ngắn gọn: mã commit, danh sách file chính đã cập nhật, và trạng thái build trên Vercel.
