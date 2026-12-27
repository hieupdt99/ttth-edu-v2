import type { DifficultyLevel, GradeLevel } from "@/types/database";

export type SubjectStrand = "D" | "H" | "X";

export interface KnttLesson {
  code: string;
  grade: GradeLevel;
  strand: SubjectStrand;
  chapterNumber: number;
  chapterRoman: string;
  chapterTitle: string;
  lessonNumber: number;
  title: string;
  scope: string;
}

export interface KnttChapterGroup {
  grade: GradeLevel;
  chapterNumber: number;
  chapterRoman: string;
  chapterTitle: string;
  lessons: KnttLesson[];
}

export interface ParsedId6 {
  id6: string;
  topicCode: string;
  grade: GradeLevel;
  strand: SubjectStrand;
  chapterNumber: number;
  lessonNumber: number;
  difficulty: DifficultyLevel;
  lesson: KnttLesson;
}

export const ID6_REGEX = /^[012][DHX][1-9]\d{2}[BHV]$/;

export const DIFFICULTY_LABELS: Record<DifficultyLevel, string> = {
  B: "Biết",
  H: "Hiểu",
  V: "Vận dụng",
};

/**
 * Quy tắc phân loại chuẩn từ `data/pham_vi_phan_loai.txt` (GDPT 2018 - sách KNTT).
 * Nhúng trực tiếp dưới dạng hằng TS để an toàn cho cả Client và Server (không dùng node:fs).
 */
export const KNTT_CLASSIFICATION_RULES = `# QUY TẮC PHÂN LOẠI CÂU HỎI TOÁN THPT (CHUẨN GDPT 2018 - SÁCH KNTT)

## 1. NGUYÊN TẮC CHUNG
- Xếp đúng GỐC KIẾN THỨC của câu hỏi, không phụ thuộc vào tên file đề gốc (ví dụ: câu ôn thi lớp 12 nhưng chỉ hỏi tìm nhóm chứa Q3 vẫn xếp về Toán 11 [1X309]; câu tính góc/khoảng cách không dùng tọa độ Oxyz vẫn xếp về Toán 11 Chương VII).
- Chuẩn 3 mức độ tư duy:
  + B (Biết): Nhận biết trực tiếp định nghĩa, công thức, tính chất cơ bản; đọc trực tiếp từ bảng biến thiên, đồ thị, bảng số liệu; tính toán 1 bước đơn giản.
  + H (Hiểu): Biến đổi 1-2 bước quen thuộc; kết hợp 2 tính chất trong cùng bài; đọc-suy luận từ đồ thị/bảng biến thiên; bài toán thực tế ĐÃ CHO SẴN công thức/hàm số/bảng số liệu chỉ cần thay số hoặc đọc trực tiếp.
  + V (Vận dụng): Kết hợp nhiều kiến thức/chuyên đề; bài toán chứa tham số phức tạp; bài toán thực tế yêu cầu TỰ THIẾT LẬP hàm số, phương trình, hệ bất phương trình hoặc TỰ GẮN HỆ TRỤC TỌA ĐỘ / MÔ HÌNH HÓA để giải quyết.

## 2. QUY TẮC PHÂN ĐỊNH CÁC CẶP BÀI DỄ NHẦM
1. Góc & Khoảng cách trong không gian:
   - Hình học tổng hợp (không dùng tọa độ Oxyz): Toán 11 Chương VII ([1H722] góc 2 đường thẳng, [1H724] góc đường-mặt, [1H725] góc nhị diện/2 mặt phẳng, [1H726] khoảng cách).
   - Dùng tọa độ Oxyz nhưng CHỈ tính góc giữa HAI VECTƠ (chưa dùng phương trình đường thẳng/mặt phẳng): Toán 12 Chương II [2H208].
   - Dùng tọa độ Oxyz với phương trình đường thẳng/mặt phẳng: Toán 12 Chương V ([2H514] khoảng cách điểm-mặt phẳng, [2H516] góc đường-đường, đường-mặt, mặt-mặt).
2. Mẫu số liệu ghép nhóm:
   - Lập bảng tần số ghép nhóm, giá trị đại diện: Toán 11 [1X308].
   - Số trung bình, trung vị, tìm nhóm chứa tứ phân vị (Q1, Q2, Q3), tính Q1/Q2/Q3, mốt: Toán 11 [1X309].
   - Khoảng biến thiên (R), khoảng tứ phân vị (Delta_Q = Q3 - Q1), giá trị ngoại lệ: Toán 12 [2X309].
   - Phương sai (s^2), độ lệch chuẩn (s): Toán 12 [2X310].
3. Vectơ & Tọa độ:
   - Mặt phẳng Oxy (2 tọa độ): Toán 10 Chương IV ([0H410], [0H411]) và Chương VII ([0H719]-[0H722]).
   - Không gian Oxyz (3 tọa độ): Toán 12 Chương II ([2H206]-[2H208]) và Chương V ([2H514]-[2H517]).
4. Xác suất:
   - Định nghĩa cổ điển P(A) = n(A)/n(Omega), đếm tổ hợp cơ bản: Toán 10 [0X926], [0X927].
   - Biến cố hợp/giao/độc lập, công thức cộng, công thức nhân độc lập: Toán 11 [1X828]-[1X830].
   - Xác suất có điều kiện P(A|B), sơ đồ cây, xác suất toàn phần, công thức Bayes: Toán 12 [2X618], [2X619].
5. Đạo hàm:
   - Định nghĩa đạo hàm, tiếp tuyến, ý nghĩa vật lý (vận tốc, gia tốc), quy tắc tính đạo hàm, đạo hàm cấp hai: Toán 11 [1D931]-[1D933].
   - Ứng dụng đạo hàm tìm đơn điệu, cực trị, GTLN-GTNN, tiệm cận, khảo sát đồ thị, bài toán tối ưu thực tiễn: Toán 12 [2D101]-[2D105].`;

const KNTT_LESSONS_DATA: readonly KnttLesson[] = [
  // =========================================================================
  // KHỐI 10 (27 bài: 0D101 – 0X927)
  // =========================================================================
  {
    code: "0D101",
    grade: 10,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Mệnh đề và tập hợp",
    lessonNumber: 1,
    title: "Mệnh đề",
    scope:
      "Mệnh đề, mệnh đề phủ định, kéo theo, tương đương, chứa biến, lượng từ với mọi/tồn tại.",
  },
  {
    code: "0D102",
    grade: 10,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Mệnh đề và tập hợp",
    lessonNumber: 2,
    title: "Tập hợp và các phép toán trên tập hợp",
    scope:
      "Tập hợp, tập con, tập bằng nhau, các tập số (khoảng/đoạn), phép giao/hợp/hiệu/phần bù, biểu đồ Ven.",
  },
  {
    code: "0D203",
    grade: 10,
    strand: "D",
    chapterNumber: 2,
    chapterRoman: "II",
    chapterTitle: "Bất phương trình và hệ bất phương trình bậc nhất hai ẩn",
    lessonNumber: 3,
    title: "Bất phương trình bậc nhất hai ẩn",
    scope:
      "Bất phương trình bậc nhất hai ẩn ax+by<=c, nghiệm và biểu diễn miền nghiệm trên mặt phẳng.",
  },
  {
    code: "0D204",
    grade: 10,
    strand: "D",
    chapterNumber: 2,
    chapterRoman: "II",
    chapterTitle: "Bất phương trình và hệ bất phương trình bậc nhất hai ẩn",
    lessonNumber: 4,
    title: "Hệ bất phương trình bậc nhất hai ẩn",
    scope:
      "Hệ bất phương trình bậc nhất hai ẩn, miền nghiệm đa giác, bài toán tối ưu tuyến tính F(x;y)=ax+by.",
  },
  {
    code: "0H305",
    grade: 10,
    strand: "H",
    chapterNumber: 3,
    chapterRoman: "III",
    chapterTitle: "Hệ thức lượng trong tam giác",
    lessonNumber: 5,
    title: "Giá trị lượng giác của một góc từ 0° đến 180°",
    scope:
      "Giá trị lượng giác (sin, cos, tan, cot) của góc từ 0 đến 180 độ, hai góc bù nhau/phụ nhau.",
  },
  {
    code: "0H306",
    grade: 10,
    strand: "H",
    chapterNumber: 3,
    chapterRoman: "III",
    chapterTitle: "Hệ thức lượng trong tam giác",
    lessonNumber: 6,
    title: "Hệ thức lượng trong tam giác",
    scope:
      "Định lí côsin, định lí sin, công thức diện tích tam giác, giải tam giác và đo đạc thực tế.",
  },
  {
    code: "0H407",
    grade: 10,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Vectơ",
    lessonNumber: 7,
    title: "Các khái niệm mở đầu",
    scope:
      "Khái niệm vectơ, độ dài, cùng phương, cùng hướng, bằng nhau, vectơ-không.",
  },
  {
    code: "0H408",
    grade: 10,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Vectơ",
    lessonNumber: 8,
    title: "Tổng và hiệu của hai vectơ",
    scope:
      "Tổng và hiệu của hai vectơ, quy tắc ba điểm, hình bình hành, hiệu, trung điểm/trọng tâm.",
  },
  {
    code: "0H409",
    grade: 10,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Vectơ",
    lessonNumber: 9,
    title: "Tích của một vectơ với một số",
    scope:
      "Tích của một vectơ với một số thực, điều kiện cùng phương, phân tích một vectơ theo hai vectơ.",
  },
  {
    code: "0H410",
    grade: 10,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Vectơ",
    lessonNumber: 10,
    title: "Vectơ trong mặt phẳng tọa độ",
    scope:
      "Tọa độ điểm và vectơ trong mặt phẳng Oxy, biểu thức tọa độ tổng/hiệu/tích với số, trung điểm/trọng tâm.",
  },
  {
    code: "0H411",
    grade: 10,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Vectơ",
    lessonNumber: 11,
    title: "Tích vô hướng của hai vectơ",
    scope:
      "Góc giữa hai vectơ, tích vô hướng (hình học và tọa độ Oxy), điều kiện vuông góc, ứng dụng vật lý (công).",
  },
  {
    code: "0X512",
    grade: 10,
    strand: "X",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Các số đặc trưng của mẫu số liệu không ghép nhóm",
    lessonNumber: 12,
    title: "Số gần đúng và sai số",
    scope: "Số gần đúng, sai số tuyệt đối, sai số tương đối, quy tròn số.",
  },
  {
    code: "0X513",
    grade: 10,
    strand: "X",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Các số đặc trưng của mẫu số liệu không ghép nhóm",
    lessonNumber: 13,
    title: "Các số đặc trưng đo xu thế trung tâm",
    scope:
      "Mẫu số liệu KHÔNG ghép nhóm: số trung bình, trung vị, tứ phân vị, mốt.",
  },
  {
    code: "0X514",
    grade: 10,
    strand: "X",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Các số đặc trưng của mẫu số liệu không ghép nhóm",
    lessonNumber: 14,
    title: "Các số đặc trưng đo độ phân tán",
    scope:
      "Mẫu số liệu KHÔNG ghép nhóm: khoảng biến thiên, khoảng tứ phân vị, phương sai, độ lệch chuẩn, giá trị bất thường.",
  },
  {
    code: "0D615",
    grade: 10,
    strand: "D",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Hàm số, đồ thị và ứng dụng",
    lessonNumber: 15,
    title: "Hàm số",
    scope:
      "Khái niệm hàm số, tập xác định, tập giá trị, đồ thị, tính đồng biến/nghịch biến trên khoảng.",
  },
  {
    code: "0D616",
    grade: 10,
    strand: "D",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Hàm số, đồ thị và ứng dụng",
    lessonNumber: 16,
    title: "Hàm số bậc hai",
    scope:
      "Hàm số bậc hai y=ax^2+bx+c, đỉnh, trục đối xứng, bảng biến thiên, đồ thị parabol, ứng dụng thực tế parabol.",
  },
  {
    code: "0D617",
    grade: 10,
    strand: "D",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Hàm số, đồ thị và ứng dụng",
    lessonNumber: 17,
    title: "Dấu của tam thức bậc hai",
    scope:
      "Tam thức bậc hai, định lí về dấu, giải bất phương trình bậc hai một ẩn.",
  },
  {
    code: "0D618",
    grade: 10,
    strand: "D",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Hàm số, đồ thị và ứng dụng",
    lessonNumber: 18,
    title: "Phương trình quy về phương trình bậc hai",
    scope:
      "Phương trình chứa căn quy về bậc hai: sqrt(ax^2+bx+c)=sqrt(dx^2+ex+f) và sqrt(ax^2+bx+c)=dx+e.",
  },
  {
    code: "0H719",
    grade: 10,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Phương pháp tọa độ trong mặt phẳng",
    lessonNumber: 19,
    title: "Phương trình đường thẳng",
    scope:
      "Phương trình đường thẳng trong Oxy: vectơ pháp tuyến, chỉ phương, phương trình tổng quát, tham số.",
  },
  {
    code: "0H720",
    grade: 10,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Phương pháp tọa độ trong mặt phẳng",
    lessonNumber: 20,
    title: "Vị trí tương đối giữa hai đường thẳng. Góc và khoảng cách",
    scope:
      "Vị trí tương đối hai đường thẳng, góc giữa hai đường thẳng, khoảng cách từ điểm đến đường thẳng trong Oxy.",
  },
  {
    code: "0H721",
    grade: 10,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Phương pháp tọa độ trong mặt phẳng",
    lessonNumber: 21,
    title: "Đường tròn trong mặt phẳng tọa độ",
    scope:
      "Phương trình đường tròn trong Oxy (tâm, bán kính), phương trình tiếp tuyến của đường tròn.",
  },
  {
    code: "0H722",
    grade: 10,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Phương pháp tọa độ trong mặt phẳng",
    lessonNumber: 22,
    title: "Ba đường conic",
    scope:
      "Ba đường conic (Elip, Hypebol, Parabol): phương trình chính tắc, tiêu điểm, tiêu cự, bán kính qua tiêu.",
  },
  {
    code: "0D823",
    grade: 10,
    strand: "D",
    chapterNumber: 8,
    chapterRoman: "VIII",
    chapterTitle: "Đại số tổ hợp",
    lessonNumber: 23,
    title: "Quy tắc đếm",
    scope: "Quy tắc cộng, quy tắc nhân, sơ đồ hình cây trong bài toán đếm.",
  },
  {
    code: "0D824",
    grade: 10,
    strand: "D",
    chapterNumber: 8,
    chapterRoman: "VIII",
    chapterTitle: "Đại số tổ hợp",
    lessonNumber: 24,
    title: "Hoán vị, chỉnh hợp và tổ hợp",
    scope: "Hoán vị, chỉnh hợp, tổ hợp và ứng dụng giải bài toán đếm.",
  },
  {
    code: "0D825",
    grade: 10,
    strand: "D",
    chapterNumber: 8,
    chapterRoman: "VIII",
    chapterTitle: "Đại số tổ hợp",
    lessonNumber: 25,
    title: "Nhị thức Newton",
    scope:
      "Khai triển nhị thức Newton (a+b)^n (với n=4, 5), tìm hệ số, số hạng tổng quát.",
  },
  {
    code: "0X926",
    grade: 10,
    strand: "X",
    chapterNumber: 9,
    chapterRoman: "IX",
    chapterTitle: "Tính xác suất theo định nghĩa cổ điển",
    lessonNumber: 26,
    title: "Biến cố và định nghĩa cổ điển của xác suất",
    scope:
      "Không gian mẫu, biến cố, biến cố đối, định nghĩa cổ điển của xác suất.",
  },
  {
    code: "0X927",
    grade: 10,
    strand: "X",
    chapterNumber: 9,
    chapterRoman: "IX",
    chapterTitle: "Tính xác suất theo định nghĩa cổ điển",
    lessonNumber: 27,
    title: "Thực hành tính xác suất theo định nghĩa cổ điển",
    scope:
      "Thực hành tính xác suất theo định nghĩa cổ điển kết hợp quy tắc đếm, hoán vị, chỉnh hợp, tổ hợp.",
  },

  // =========================================================================
  // KHỐI 11 (33 bài: 1D101 – 1D933)
  // =========================================================================
  {
    code: "1D101",
    grade: 11,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Hàm số lượng giác và phương trình lượng giác",
    lessonNumber: 1,
    title: "Giá trị lượng giác của góc lượng giác",
    scope:
      "Góc lượng giác, đơn vị radian, đường tròn lượng giác, giá trị lượng giác của góc bất kỳ, góc liên quan đặc biệt.",
  },
  {
    code: "1D102",
    grade: 11,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Hàm số lượng giác và phương trình lượng giác",
    lessonNumber: 2,
    title: "Công thức lượng giác",
    scope:
      "Công thức cộng, nhân đôi, biến đổi tích thành tổng, tổng thành tích.",
  },
  {
    code: "1D103",
    grade: 11,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Hàm số lượng giác và phương trình lượng giác",
    lessonNumber: 3,
    title: "Hàm số lượng giác",
    scope:
      "Hàm số lượng giác (sin, cos, tan, cot): tập xác định, tập giá trị, tính chẵn lẻ, tuần hoàn, đồ thị.",
  },
  {
    code: "1D104",
    grade: 11,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Hàm số lượng giác và phương trình lượng giác",
    lessonNumber: 4,
    title: "Phương trình lượng giác cơ bản",
    scope:
      "Phương trình lượng giác cơ bản: sin x=m, cos x=m, tan x=m, cot x=m và phương trình đưa về cơ bản.",
  },
  {
    code: "1D205",
    grade: 11,
    strand: "D",
    chapterNumber: 2,
    chapterRoman: "II",
    chapterTitle: "Dãy số. Cấp số cộng và cấp số nhân",
    lessonNumber: 5,
    title: "Dãy số",
    scope: "Dãy số, cách cho dãy số, dãy tăng/giảm, dãy bị chặn.",
  },
  {
    code: "1D206",
    grade: 11,
    strand: "D",
    chapterNumber: 2,
    chapterRoman: "II",
    chapterTitle: "Dãy số. Cấp số cộng và cấp số nhân",
    lessonNumber: 6,
    title: "Cấp số cộng",
    scope:
      "Cấp số cộng: định nghĩa, số hạng tổng quát u_n, tổng n số hạng đầu S_n.",
  },
  {
    code: "1D207",
    grade: 11,
    strand: "D",
    chapterNumber: 2,
    chapterRoman: "II",
    chapterTitle: "Dãy số. Cấp số cộng và cấp số nhân",
    lessonNumber: 7,
    title: "Cấp số nhân",
    scope:
      "Cấp số nhân: định nghĩa, số hạng tổng quát u_n, tổng n số hạng đầu S_n.",
  },
  {
    code: "1X308",
    grade: 11,
    strand: "X",
    chapterNumber: 3,
    chapterRoman: "III",
    chapterTitle:
      "Các số đặc trưng đo xu thế trung tâm của mẫu số liệu ghép nhóm",
    lessonNumber: 8,
    title: "Mẫu số liệu ghép nhóm",
    scope:
      "Mẫu số liệu ghép nhóm: ghép nhóm, tần số, giá trị đại diện của nhóm.",
  },
  {
    code: "1X309",
    grade: 11,
    strand: "X",
    chapterNumber: 3,
    chapterRoman: "III",
    chapterTitle:
      "Các số đặc trưng đo xu thế trung tâm của mẫu số liệu ghép nhóm",
    lessonNumber: 9,
    title: "Các số đặc trưng đo xu thế trung tâm",
    scope:
      "Mẫu số liệu ghép nhóm: số trung bình, trung vị, tứ phân vị (Q1, Q2, Q3, nhóm chứa tứ phân vị), mốt.",
  },
  {
    code: "1H410",
    grade: 11,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Quan hệ song song trong không gian",
    lessonNumber: 10,
    title: "Đường thẳng và mặt phẳng trong không gian",
    scope:
      "Điểm, đường thẳng, mặt phẳng trong không gian; giao tuyến hai mặt phẳng, giao điểm đường-mặt, thiết diện.",
  },
  {
    code: "1H411",
    grade: 11,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Quan hệ song song trong không gian",
    lessonNumber: 11,
    title: "Hai đường thẳng song song",
    scope:
      "Vị trí tương đối hai đường thẳng (chéo nhau, song song, cắt nhau), định lí ba giao tuyến.",
  },
  {
    code: "1H412",
    grade: 11,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Quan hệ song song trong không gian",
    lessonNumber: 12,
    title: "Đường thẳng và mặt phẳng song song",
    scope:
      "Đường thẳng song song với mặt phẳng: điều kiện, tính chất, giao tuyến song song.",
  },
  {
    code: "1H413",
    grade: 11,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Quan hệ song song trong không gian",
    lessonNumber: 13,
    title: "Hai mặt phẳng song song",
    scope:
      "Hai mặt phẳng song song: điều kiện, tính chất, định lí Thales trong không gian, hình lăng trụ và hình hộp.",
  },
  {
    code: "1H414",
    grade: 11,
    strand: "H",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Quan hệ song song trong không gian",
    lessonNumber: 14,
    title: "Phép chiếu song song",
    scope:
      "Phép chiếu song song: tính chất, hình biểu diễn của hình không gian.",
  },
  {
    code: "1D515",
    grade: 11,
    strand: "D",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Giới hạn. Hàm số liên tục",
    lessonNumber: 15,
    title: "Giới hạn của dãy số",
    scope:
      "Giới hạn hữu hạn/vô cực của dãy số, tổng cấp số nhân lùi vô hạn.",
  },
  {
    code: "1D516",
    grade: 11,
    strand: "D",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Giới hạn. Hàm số liên tục",
    lessonNumber: 16,
    title: "Giới hạn của hàm số",
    scope:
      "Giới hạn của hàm số tại một điểm, giới hạn một bên, giới hạn tại vô cực, khử dạng vô định.",
  },
  {
    code: "1D517",
    grade: 11,
    strand: "D",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Giới hạn. Hàm số liên tục",
    lessonNumber: 17,
    title: "Hàm số liên tục",
    scope:
      "Hàm số liên tục tại một điểm, trên khoảng/đoạn, ứng dụng chứng minh phương trình có nghiệm.",
  },
  {
    code: "1D618",
    grade: 11,
    strand: "D",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Hàm số mũ và hàm số lôgarit",
    lessonNumber: 18,
    title: "Lũy thừa với số mũ thực",
    scope:
      "Lũy thừa với số mũ nguyên, hữu tỉ, thực; tính chất và rút gọn biểu thức lũy thừa.",
  },
  {
    code: "1D619",
    grade: 11,
    strand: "D",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Hàm số mũ và hàm số lôgarit",
    lessonNumber: 19,
    title: "Lôgarit",
    scope:
      "Lôgarit: định nghĩa, tính chất, quy tắc tính, đổi cơ số, lôgarit thập phân và tự nhiên (ln).",
  },
  {
    code: "1D620",
    grade: 11,
    strand: "D",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Hàm số mũ và hàm số lôgarit",
    lessonNumber: 20,
    title: "Hàm số mũ và hàm số lôgarit",
    scope:
      "Hàm số mũ y=a^x và hàm số lôgarit y=log_a(x): tập xác định, tính đơn điệu, đồ thị.",
  },
  {
    code: "1D621",
    grade: 11,
    strand: "D",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Hàm số mũ và hàm số lôgarit",
    lessonNumber: 21,
    title: "Phương trình, bất phương trình mũ và lôgarit",
    scope:
      "Phương trình, bất phương trình mũ và lôgarit (cơ bản, cùng cơ số, đặt ẩn phụ, lôgarit hóa).",
  },
  {
    code: "1H722",
    grade: 11,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Quan hệ vuông góc trong không gian",
    lessonNumber: 22,
    title: "Hai đường thẳng vuông góc",
    scope:
      "Góc giữa hai đường thẳng, hai đường thẳng vuông góc trong không gian (hình học tổng hợp).",
  },
  {
    code: "1H723",
    grade: 11,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Quan hệ vuông góc trong không gian",
    lessonNumber: 23,
    title: "Đường thẳng vuông góc với mặt phẳng",
    scope:
      "Đường thẳng vuông góc với mặt phẳng: điều kiện, tính chất, định lí ba đường vuông góc.",
  },
  {
    code: "1H724",
    grade: 11,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Quan hệ vuông góc trong không gian",
    lessonNumber: 24,
    title: "Phép chiếu vuông góc. Góc giữa đường thẳng và mặt phẳng",
    scope:
      "Phép chiếu vuông góc, góc giữa đường thẳng và mặt phẳng (hình học tổng hợp).",
  },
  {
    code: "1H725",
    grade: 11,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Quan hệ vuông góc trong không gian",
    lessonNumber: 25,
    title: "Hai mặt phẳng vuông góc",
    scope:
      "Góc nhị diện, góc phẳng nhị diện, hai mặt phẳng vuông góc, hình chóp đều, lăng trụ đứng/đều.",
  },
  {
    code: "1H726",
    grade: 11,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Quan hệ vuông góc trong không gian",
    lessonNumber: 26,
    title: "Khoảng cách",
    scope:
      "Khoảng cách từ điểm đến đường/mặt, giữa đường-mặt song song, hai mặt song song, hai đường chéo nhau.",
  },
  {
    code: "1H727",
    grade: 11,
    strand: "H",
    chapterNumber: 7,
    chapterRoman: "VII",
    chapterTitle: "Quan hệ vuông góc trong không gian",
    lessonNumber: 27,
    title: "Thể tích",
    scope: "Thể tích khối chóp, khối chóp cụt đều, khối lăng trụ, khối hộp.",
  },
  {
    code: "1X828",
    grade: 11,
    strand: "X",
    chapterNumber: 8,
    chapterRoman: "VIII",
    chapterTitle: "Các quy tắc tính xác suất",
    lessonNumber: 28,
    title: "Biến cố hợp, biến cố giao, biến cố độc lập",
    scope: "Biến cố hợp, biến cố giao, biến cố xung khắc, biến cố độc lập.",
  },
  {
    code: "1X829",
    grade: 11,
    strand: "X",
    chapterNumber: 8,
    chapterRoman: "VIII",
    chapterTitle: "Các quy tắc tính xác suất",
    lessonNumber: 29,
    title: "Công thức cộng xác suất",
    scope:
      "Công thức cộng xác suất cho hai biến cố xung khắc và hai biến cố bất kỳ P(A ∪ B).",
  },
  {
    code: "1X830",
    grade: 11,
    strand: "X",
    chapterNumber: 8,
    chapterRoman: "VIII",
    chapterTitle: "Các quy tắc tính xác suất",
    lessonNumber: 30,
    title: "Công thức nhân xác suất cho hai biến cố độc lập",
    scope:
      "Công thức nhân xác suất cho hai biến cố độc lập P(AB)=P(A).P(B).",
  },
  {
    code: "1D931",
    grade: 11,
    strand: "D",
    chapterNumber: 9,
    chapterRoman: "IX",
    chapterTitle: "Đạo hàm",
    lessonNumber: 31,
    title: "Định nghĩa và ý nghĩa của đạo hàm",
    scope:
      "Định nghĩa đạo hàm tại một điểm, ý nghĩa hình học (tiếp tuyến), ý nghĩa vật lý (vận tốc tức thời).",
  },
  {
    code: "1D932",
    grade: 11,
    strand: "D",
    chapterNumber: 9,
    chapterRoman: "IX",
    chapterTitle: "Đạo hàm",
    lessonNumber: 32,
    title: "Các quy tắc tính đạo hàm",
    scope:
      "Quy tắc tính đạo hàm (tổng, hiệu, tích, thương, hàm hợp, hàm sơ cấp cơ bản).",
  },
  {
    code: "1D933",
    grade: 11,
    strand: "D",
    chapterNumber: 9,
    chapterRoman: "IX",
    chapterTitle: "Đạo hàm",
    lessonNumber: 33,
    title: "Đạo hàm cấp hai",
    scope: "Đạo hàm cấp hai, ý nghĩa cơ học (gia tốc tức thời).",
  },

  // =========================================================================
  // KHỐI 12 (19 bài: 2D101 – 2X619)
  // =========================================================================
  {
    code: "2D101",
    grade: 12,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số",
    lessonNumber: 1,
    title: "Tính đơn điệu và cực trị của hàm số",
    scope:
      "Tính đơn điệu (đồng biến, nghịch biến) và cực trị của hàm số (dùng đạo hàm, bảng biến thiên, đồ thị).",
  },
  {
    code: "2D102",
    grade: 12,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số",
    lessonNumber: 2,
    title: "Giá trị lớn nhất và giá trị nhỏ nhất của hàm số",
    scope:
      "Giá trị lớn nhất và giá trị nhỏ nhất (GTLN, GTNN) của hàm số trên đoạn/khoảng.",
  },
  {
    code: "2D103",
    grade: 12,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số",
    lessonNumber: 3,
    title: "Đường tiệm cận của đồ thị hàm số",
    scope:
      "Đường tiệm cận của đồ thị hàm số: tiệm cận đứng, tiệm cận ngang, tiệm cận xiên.",
  },
  {
    code: "2D104",
    grade: 12,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số",
    lessonNumber: 4,
    title: "Khảo sát sự biến thiên và vẽ đồ thị của hàm số",
    scope:
      "Khảo sát sự biến thiên và vẽ đồ thị hàm bậc 3, hàm phân thức (ax+b)/(cx+d), hàm (ax^2+bx+c)/(dx+e); nhận diện đồ thị.",
  },
  {
    code: "2D105",
    grade: 12,
    strand: "D",
    chapterNumber: 1,
    chapterRoman: "I",
    chapterTitle: "Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số",
    lessonNumber: 5,
    title:
      "Ứng dụng đạo hàm để giải quyết một số vấn đề liên quan đến thực tiễn",
    scope:
      "Ứng dụng đạo hàm giải quyết bài toán tối ưu thực tiễn (chi phí, lợi nhuận, thể tích, diện tích, tốc độ thay đổi).",
  },
  {
    code: "2H206",
    grade: 12,
    strand: "H",
    chapterNumber: 2,
    chapterRoman: "II",
    chapterTitle: "Vectơ và hệ trục tọa độ trong không gian",
    lessonNumber: 6,
    title: "Vectơ trong không gian",
    scope:
      "Vectơ trong không gian (không tọa độ): tổng, hiệu, quy tắc hình hộp, tích với số, góc và tích vô hướng.",
  },
  {
    code: "2H207",
    grade: 12,
    strand: "H",
    chapterNumber: 2,
    chapterRoman: "II",
    chapterTitle: "Vectơ và hệ trục tọa độ trong không gian",
    lessonNumber: 7,
    title: "Hệ trục tọa độ trong không gian",
    scope:
      "Hệ trục tọa độ Oxyz, tọa độ điểm, tọa độ vectơ trong không gian, bài toán gắn trục tọa độ thực tế.",
  },
  {
    code: "2H208",
    grade: 12,
    strand: "H",
    chapterNumber: 2,
    chapterRoman: "II",
    chapterTitle: "Vectơ và hệ trục tọa độ trong không gian",
    lessonNumber: 8,
    title: "Biểu thức tọa độ của các phép toán vectơ",
    scope:
      "Biểu thức tọa độ các phép toán vectơ trong Oxyz: tổng/hiệu/tích số, tích vô hướng, độ dài, góc giữa HAI VECTƠ, trung điểm/trọng tâm.",
  },
  {
    code: "2X309",
    grade: 12,
    strand: "X",
    chapterNumber: 3,
    chapterRoman: "III",
    chapterTitle:
      "Các số đặc trưng đo mức độ phân tán của mẫu số liệu ghép nhóm",
    lessonNumber: 9,
    title: "Khoảng biến thiên và khoảng tứ phân vị",
    scope:
      "Mẫu số liệu ghép nhóm: khoảng biến thiên (R) và khoảng tứ phân vị (Delta_Q = Q3 - Q1).",
  },
  {
    code: "2X310",
    grade: 12,
    strand: "X",
    chapterNumber: 3,
    chapterRoman: "III",
    chapterTitle:
      "Các số đặc trưng đo mức độ phân tán của mẫu số liệu ghép nhóm",
    lessonNumber: 10,
    title: "Phương sai và độ lệch chuẩn",
    scope: "Mẫu số liệu ghép nhóm: phương sai (s^2) và độ lệch chuẩn (s).",
  },
  {
    code: "2D411",
    grade: 12,
    strand: "D",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Nguyên hàm và tích phân",
    lessonNumber: 11,
    title: "Nguyên hàm",
    scope:
      "Nguyên hàm: định nghĩa, tính chất, bảng nguyên hàm các hàm số sơ cấp cơ bản, tìm hằng số C.",
  },
  {
    code: "2D412",
    grade: 12,
    strand: "D",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Nguyên hàm và tích phân",
    lessonNumber: 12,
    title: "Tích phân",
    scope:
      "Tích phân: định nghĩa, tính chất, công thức Newton-Leibniz, ứng dụng tích phân tính quãng đường/lượng thay đổi.",
  },
  {
    code: "2D413",
    grade: 12,
    strand: "D",
    chapterNumber: 4,
    chapterRoman: "IV",
    chapterTitle: "Nguyên hàm và tích phân",
    lessonNumber: 13,
    title: "Ứng dụng hình học của tích phân",
    scope:
      "Ứng dụng hình học của tích phân: diện tích hình phẳng, thể tích vật thể và khối tròn xoay.",
  },
  {
    code: "2H514",
    grade: 12,
    strand: "H",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Phương pháp tọa độ trong không gian",
    lessonNumber: 14,
    title: "Phương trình mặt phẳng",
    scope:
      "Phương trình mặt phẳng trong Oxyz: vectơ pháp tuyến, lập phương trình, vị trí tương đối, khoảng cách điểm đến mặt phẳng.",
  },
  {
    code: "2H515",
    grade: 12,
    strand: "H",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Phương pháp tọa độ trong không gian",
    lessonNumber: 15,
    title: "Phương trình đường thẳng trong không gian",
    scope:
      "Phương trình đường thẳng trong Oxyz: vectơ chỉ phương, phương trình tham số/chính tắc, vị trí tương đối hai đường thẳng.",
  },
  {
    code: "2H516",
    grade: 12,
    strand: "H",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Phương pháp tọa độ trong không gian",
    lessonNumber: 16,
    title: "Công thức tính góc trong không gian",
    scope:
      "Công thức tính góc trong Oxyz: góc giữa hai đường thẳng, góc giữa đường thẳng và mặt phẳng, góc giữa hai mặt phẳng.",
  },
  {
    code: "2H517",
    grade: 12,
    strand: "H",
    chapterNumber: 5,
    chapterRoman: "V",
    chapterTitle: "Phương pháp tọa độ trong không gian",
    lessonNumber: 17,
    title: "Phương trình mặt cầu",
    scope:
      "Phương trình mặt cầu trong Oxyz: tâm, bán kính, dạng chính tắc/khai triển, bài toán thực tế liên quan mặt cầu.",
  },
  {
    code: "2X618",
    grade: 12,
    strand: "X",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Xác suất có điều kiện",
    lessonNumber: 18,
    title: "Xác suất có điều kiện",
    scope:
      "Xác suất có điều kiện P(A|B), công thức nhân xác suất tổng quát P(AB)=P(A).P(B|A), sơ đồ hình cây.",
  },
  {
    code: "2X619",
    grade: 12,
    strand: "X",
    chapterNumber: 6,
    chapterRoman: "VI",
    chapterTitle: "Xác suất có điều kiện",
    lessonNumber: 19,
    title: "Công thức xác suất toàn phần và công thức Bayes",
    scope: "Công thức xác suất toàn phần và công thức Bayes.",
  },
];

const LESSON_BY_CODE = new Map<string, KnttLesson>(
  KNTT_LESSONS_DATA.map((lesson) => [lesson.code, lesson])
);

const CHAPTER_GROUPS_BY_GRADE = new Map<GradeLevel, KnttChapterGroup[]>();

for (const grade of [10, 11, 12] as const) {
  const groups: KnttChapterGroup[] = [];
  const chapterMap = new Map<number, KnttChapterGroup>();

  for (const lesson of KNTT_LESSONS_DATA) {
    if (lesson.grade !== grade) continue;
    let group = chapterMap.get(lesson.chapterNumber);
    if (!group) {
      group = {
        grade,
        chapterNumber: lesson.chapterNumber,
        chapterRoman: lesson.chapterRoman,
        chapterTitle: lesson.chapterTitle,
        lessons: [],
      };
      chapterMap.set(lesson.chapterNumber, group);
      groups.push(group);
    }
    group.lessons.push(lesson);
  }

  CHAPTER_GROUPS_BY_GRADE.set(grade, groups);
}

export function getKnttLessons(grade?: GradeLevel): KnttLesson[] {
  if (grade === undefined) {
    return [...KNTT_LESSONS_DATA];
  }
  return KNTT_LESSONS_DATA.filter((lesson) => lesson.grade === grade);
}

export function getKnttChapters(grade: GradeLevel): KnttChapterGroup[] {
  const groups = CHAPTER_GROUPS_BY_GRADE.get(grade) ?? [];
  return groups.map((group) => ({
    ...group,
    lessons: [...group.lessons],
  }));
}

export function findLessonByCode(
  code5: string | null | undefined
): KnttLesson | null {
  if (!code5) return null;
  const normalized = code5.trim().toUpperCase();
  if (normalized.length !== 5) return null;
  return LESSON_BY_CODE.get(normalized) ?? null;
}

export function validateId6(code: string | null | undefined): boolean {
  if (!code) return false;
  const normalized = code.trim().toUpperCase();
  if (!ID6_REGEX.test(normalized)) return false;
  return findLessonByCode(normalized.slice(0, 5)) !== null;
}

export function parseId6(code: string | null | undefined): ParsedId6 | null {
  if (!code) return null;
  const normalized = code.trim().toUpperCase();
  if (!ID6_REGEX.test(normalized)) return null;

  const topicCode = normalized.slice(0, 5);
  const lesson = findLessonByCode(topicCode);
  if (!lesson) return null;

  const difficulty = normalized[5] as DifficultyLevel;
  const gradeMap: Record<string, GradeLevel> = {
    "0": 10,
    "1": 11,
    "2": 12,
  };

  return {
    id6: normalized,
    topicCode,
    grade: gradeMap[normalized[0]] ?? lesson.grade,
    strand: normalized[1] as SubjectStrand,
    chapterNumber: Number(normalized[2]),
    lessonNumber: Number(normalized.slice(3, 5)),
    difficulty,
    lesson,
  };
}

export function buildId6(
  topicCode: string | null | undefined,
  difficulty: DifficultyLevel | null | undefined
): string | null {
  if (!topicCode || !difficulty) return null;
  const normalizedTopic = topicCode.trim().toUpperCase();
  const normalizedDiff = difficulty.trim().toUpperCase() as DifficultyLevel;
  if (
    normalizedDiff !== "B" &&
    normalizedDiff !== "H" &&
    normalizedDiff !== "V"
  ) {
    return null;
  }
  const candidate = `${normalizedTopic}${normalizedDiff}`;
  return validateId6(candidate) ? candidate : null;
}
