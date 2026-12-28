import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { requireTeacher } from "@/lib/ai/auth";
import {
  LATEX_JSON_ESCAPE_RULE,
  loadImagePart,
  runStructuredInteraction,
  toVietnameseAiError,
  type GeminiInputPart,
} from "@/lib/ai/gemini";
import { repairLatexJsonEscapes } from "@/lib/latex/repair";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_PAYLOAD_BYTES = Math.floor(3.5 * 1024 * 1024); // strictly < 3.5 MB (Vercel 4.5 MB safety)
const MAX_PAGES_PER_REQUEST = 2;

interface PageInputItem {
  pageNumber: number;
  imageBase64: string;
  mimeType?: string;
}

interface ExtractPdfAiPayload {
  detectedTitle?: unknown;
  texContent?: unknown;
  startsWithContinuation?: unknown;
  endsIncomplete?: unknown;
  missingImageCount?: unknown;
}

const EXTRACT_PDF_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    detectedTitle: { type: "string" },
    texContent: { type: "string" },
    startsWithContinuation: { type: "boolean" },
    endsIncomplete: { type: "boolean" },
    missingImageCount: { type: "integer" },
  },
  required: ["texContent", "startsWithContinuation", "endsIncomplete"],
};

function repairStructuralTexEscapes(raw: string): string {
  if (!raw) return raw;
  let out = raw;
  out = out.replace(/\u0008(egin|oxed|ig[glr]*|ullet)(?![a-zA-Z])/g, "\\b$1");
  out = out.replace(/\u000C(rac|orall)(?![a-zA-Z])/g, "\\f$1");
  out = out.replace(/\t(extbf|extit|ext|oprule|imes)(?=[{\s\\])/g, "\\t$1");
  return repairLatexJsonEscapes(out);
}

function buildSystemInstruction(
  pageNumbers: number[],
  hasAnswerKey: boolean,
): string {
  const primaryPage = pageNumbers[0] ?? 1;
  const pageHintList = pageNumbers.join(", ");

  const answerInstruction = hasAnswerKey
    ? [
        "- **CHẾ ĐỘ CÓ SẴN ĐÁP ÁN / LỜI GIẢI:** Quan sát cực kỳ kỹ các phương án được **tô đậm, gạch chân, khoanh tròn, tô màu nền** hoặc đối chiếu bảng đáp án xuất hiện trên trang để gắn `\\True ` ngay đầu phương án đúng trong `\\choice` và mệnh đề Đúng trong `\\choiceTF`.",
        "- Với câu Trả lời ngắn, điền đáp số chuẩn vào `\\shortans{...}` nếu thấy đáp án trên trang.",
        "- Nếu trên trang có lời giải chi tiết, giữ nguyên và đưa đầy đủ vào `\\loigiai{...}`.",
      ].join("\n")
    : [
        "- **CHẾ ĐỘ ĐỀ TRẮNG (không ép đáp án):** Chỉ gắn `\\True ` nếu trang thực sự có dấu hiệu đáp án rõ ràng (tô đậm/gạch chân/khoanh tròn/bảng đáp án). Nếu không thấy đáp án, không tự giải hoặc đoán đáp án.",
        "- Chỉ xuất `\\loigiai{...}` khi trên trang thực sự in lời giải.",
      ].join("\n");

  return [
    `Bạn là chuyên gia OCR & số hóa đề thi Toán THPT Việt Nam sang mã LaTeX chuẩn \`ex_test\` (xử lý trang: ${pageHintList}).`,
    "Hãy trích xuất CHÍNH XÁC 100% nội dung câu hỏi, số liệu, công thức Toán và tiếng Việt có dấu trên ảnh trang PDF được cung cấp.",
    "",
    "### Quy tắc cấu trúc `ex_test` (bắt buộc tương thích `parseTexExam`):",
    "- **Trắc nghiệm 4 phương án (Phần I):**",
    "  `\\begin{ex} <đề bài> \\choice {<PA A>}{<PA B>}{<PA C>}{<PA D>} \\loigiai{<nếu có>} \\end{ex}`",
    "  (Bỏ nhãn thừa như `Câu 1.`, `A.`, `B.`, `C.`, `D.` ở đầu đề và đầu phương án.)",
    "- **Đúng/Sai (Phần II):**",
    "  `\\begin{ex} <đề bài> \\choiceTF {<mệnh đề a>}{<mệnh đề b>}{<mệnh đề c>}{<mệnh đề d>} \\loigiai{<nếu có>} \\end{ex}`",
    "  (Luôn đủ 4 ngoặc nhọn theo thứ tự a, b, c, d; bỏ nhãn `a)`, `b)`, `c)`, `d)`.)",
    "- **Trả lời ngắn (Phần III):**",
    "  `\\begin{ex} <đề bài> \\shortans{<đáp số nếu có>} \\loigiai{<nếu có>} \\end{ex}`",
    "- **Tự luận (Phần IV):**",
    "  `\\begin{ex} <đề bài> \\loigiai{<nếu có>} \\end{ex}`",
    "",
    answerInstruction,
    "",
    "### Quy tắc bảng biểu & hình vẽ:",
    "- **Bảng số liệu** (tần số, mẫu số liệu ghép nhóm, bảng giá trị): chuyển sang `\\begin{tabular}{|c|...|}\\hline ... \\\\ \\hline \\end{tabular}` chuẩn.",
    `- **Đồ thị hàm số, hình học phẳng/không gian, biểu đồ, bảng biến thiên dạng ảnh:** TUYỆT ĐỐI KHÔNG tự viết mã TikZ. Thay vào đó chèn đúng chú thích \`%[MISSING_IMAGE_PAGE_${primaryPage}]\` (nếu gửi nhiều trang thì dùng đúng số trang chứa hình trong [${pageHintList}]) ngay bên trong khối \`\\begin{ex}...\\end{ex}\` của câu hỏi đó, và đếm tổng số câu thiếu hình vào \`missingImageCount\`.`,
    "",
    "### Quy tắc câu bị ngắt qua 2 trang:",
    "- Nếu đầu trang là phần tiếp nối của một câu hỏi từ trang trước (ví dụ chỉ có các phương án C, D, các mệnh đề c, d, hoặc phần lời giải còn dang dở mà chưa có tiêu đề `Câu ...` mới): đặt phần tiếp nối đó TRƯỚC khối `\\begin{ex}` đầu tiên, bọc giữa `%[CONTINUATION_START]` và `%[CONTINUATION_END]`, đồng thời đặt `startsWithContinuation: true`.",
    "- Nếu câu cuối cùng trên trang bị cắt dở (thiếu phương án, thiếu mệnh đề hoặc lời giải tràn sang trang sau): vẫn đóng `\\end{ex}`, chèn `%[CONTINUED_NEXT_PAGE]` ngay trước `\\end{ex}`, đồng thời đặt `endsIncomplete: true`.",
    "",
    "### Quy tắc công thức & JSON:",
    "- Dùng cú pháp LaTeX tương thích KaTeX: `$...$`, `$$...$$`, `\\dfrac`, `\\frac`, `\\sqrt`, `\\ne`/`\\neq`, `\\le`, `\\ge`, `\\in`, `\\mathbb{R}`, `\\overrightarrow{...}`, `\\begin{aligned}...\\end{aligned}`, `\\begin{cases}...\\end{cases}`.",
    "- Bỏ qua header/footer thừa không thuộc nội dung đề (ví dụ: `Trang 1/4`, `Mã đề ...` lặp lại ở chân trang). Nếu trang có tiêu đề chính của đề thi thì ghi vào `detectedTitle` (còn không để chuỗi rỗng).",
    "- Không bọc `texContent` trong dấu markdown ```latex.",
    `- ${LATEX_JSON_ESCAPE_RULE}`,
  ].join("\n");
}

function parsePagesPayload(body: Record<string, unknown>): {
  pages: PageInputItem[];
  hasAnswerKey: boolean;
} | null {
  const hasAnswerKey = Boolean(body.hasAnswerKey);

  if (Array.isArray(body.pages)) {
    if (body.pages.length < 1 || body.pages.length > MAX_PAGES_PER_REQUEST) {
      return null;
    }
    const pages: PageInputItem[] = [];
    for (const item of body.pages) {
      if (!item || typeof item !== "object") return null;
      const obj = item as Record<string, unknown>;
      const pageNumber = Number(obj.pageNumber);
      const imageBase64 =
        typeof obj.imageBase64 === "string" ? obj.imageBase64.trim() : "";
      if (!Number.isInteger(pageNumber) || pageNumber < 1 || !imageBase64) {
        return null;
      }
      pages.push({
        pageNumber,
        imageBase64,
        mimeType:
          typeof obj.mimeType === "string" ? obj.mimeType.trim() : undefined,
      });
    }
    return { pages, hasAnswerKey };
  }

  const pageNumber = Number(body.pageNumber);
  const imageBase64 =
    typeof body.imageBase64 === "string" ? body.imageBase64.trim() : "";
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || !imageBase64) {
    return null;
  }
  return {
    pages: [
      {
        pageNumber,
        imageBase64,
        mimeType:
          typeof body.mimeType === "string" ? body.mimeType.trim() : undefined,
      },
    ],
    hasAnswerKey,
  };
}

export async function POST(req: NextRequest) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_PAYLOAD_BYTES) {
      return NextResponse.json(
        {
          error:
            "Dung lượng ảnh trang PDF vượt quá giới hạn 3,5 MB. Vui lòng thử lại với ít trang hơn.",
        },
        { status: 413 },
      );
    }
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return NextResponse.json(
      { error: "Không thể đọc dữ liệu yêu cầu." },
      { status: 400 },
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_PAYLOAD_BYTES) {
    return NextResponse.json(
      {
        error:
          "Dung lượng dữ liệu gửi lên vượt quá giới hạn 3,5 MB. Vui lòng giảm số trang mỗi lần gửi.",
      },
      { status: 413 },
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không đúng định dạng JSON." },
      { status: 400 },
    );
  }

  if (!parsedBody || typeof parsedBody !== "object") {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ." },
      { status: 400 },
    );
  }

  const parsedInput = parsePagesPayload(parsedBody as Record<string, unknown>);
  if (!parsedInput) {
    return NextResponse.json(
      {
        error:
          "Vui lòng gửi pageNumber (>= 1) và imageBase64 hợp lệ (tối đa 2 trang mỗi lượt).",
      },
      { status: 400 },
    );
  }

  const { pages, hasAnswerKey } = parsedInput;

  try {
    const inputParts: GeminiInputPart[] = [];
    for (const page of pages) {
      const imagePart = await loadImagePart({
        imageBase64: page.imageBase64,
        mimeType: page.mimeType,
      });
      inputParts.push({
        type: "text",
        text: `Ảnh Trang ${page.pageNumber} của đề thi PDF:`,
      });
      inputParts.push(imagePart);
    }

    const pageNumbers = pages.map((p) => p.pageNumber);
    inputParts.push({
      type: "text",
      text: `Trích xuất toàn bộ câu hỏi và công thức Toán trên ${
        pages.length === 1
          ? `trang ${pageNumbers[0]}`
          : `các trang ${pageNumbers.join(", ")}`
      } sang mã .tex chuẩn ex_test theo đúng schema JSON. Cờ có sẵn đáp án/lời giải: ${
        hasAnswerKey ? "BẬT" : "TẮT"
      }.`,
    });

    const { data, model } = await runStructuredInteraction<ExtractPdfAiPayload>({
      systemInstruction: buildSystemInstruction(pageNumbers, hasAnswerKey),
      input: inputParts,
      schema: EXTRACT_PDF_SCHEMA,
      thinkingLevel: "low",
      maxOutputTokens: 8192,
    });

    const rawTexContent =
      typeof data?.texContent === "string" ? data.texContent : "";
    const repairedTexContent = repairStructuralTexEscapes(rawTexContent);
    const detectedTitle =
      typeof data?.detectedTitle === "string" && data.detectedTitle.trim()
        ? data.detectedTitle.trim()
        : null;
    const missingImageCount = Number.isFinite(Number(data?.missingImageCount))
      ? Math.max(0, Math.round(Number(data?.missingImageCount)))
      : (repairedTexContent.match(/%\[MISSING_IMAGE_PAGE_\d+\]/gi)?.length ?? 0);

    return NextResponse.json({
      pageNumber: pageNumbers[0],
      pageNumbers,
      texContent: repairedTexContent,
      detectedTitle,
      startsWithContinuation: Boolean(data?.startsWithContinuation),
      endsIncomplete: Boolean(data?.endsIncomplete),
      missingImageCount,
      model,
    });
  } catch (err) {
    const { status, message } = toVietnameseAiError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
