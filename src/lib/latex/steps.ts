import type { QuestionPartType, SolutionStep } from "@/types/database";

function isEscaped(str: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && str[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

function isCommandBoundary(str: string, endIndex: number): boolean {
  if (endIndex >= str.length) return true;
  return !/[a-zA-Z]/.test(str[endIndex]);
}

function matchKeywordAt(str: string, index: number, keyword: string): boolean {
  return (
    str.startsWith(keyword, index) &&
    !isEscaped(str, index) &&
    isCommandBoundary(str, index + keyword.length)
  );
}

/**
 * Chuẩn hóa `solution_steps` từ dữ liệu DB/API (tương thích ngược cả `string[]` lẫn `{ title, content }[]`).
 */
export function normalizeSolutionSteps(
  raw: unknown,
  options?: { keepEmpty?: boolean },
): SolutionStep[] {
  if (!Array.isArray(raw)) return [];
  const keepEmpty = Boolean(options?.keepEmpty);
  const result: SolutionStep[] = [];

  for (const item of raw) {
    if (typeof item === "string") {
      const cleaned = keepEmpty ? item : item.trim();
      if (!keepEmpty && !cleaned) continue;

      const stepHeaderMatch =
        /^(Bước\s+(?:\d+|cuối)\s*[:.-][^\n]{0,80})\n+([\s\S]+)$/i.exec(cleaned) ??
        /^(Mệnh\s*đề\s+[a-d]\)\s*[^\n]{0,40})\n+([\s\S]+)$/i.exec(cleaned);

      if (stepHeaderMatch) {
        result.push({
          title: stepHeaderMatch[1].trim(),
          content: keepEmpty
            ? stepHeaderMatch[2]
            : stepHeaderMatch[2].trim(),
        });
      } else {
        result.push({ title: "", content: cleaned });
      }
      continue;
    }

    if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = item as { title?: unknown; content?: unknown };
      const titleRaw = typeof obj.title === "string" ? obj.title : "";
      const contentRaw = typeof obj.content === "string" ? obj.content : "";
      const title = keepEmpty ? titleRaw : titleRaw.trim();
      const content = keepEmpty ? contentRaw : contentRaw.trim();
      if (!keepEmpty && !title && !content) continue;
      result.push({ title, content });
    }
  }

  return result;
}

/**
 * Ghép tiêu đề và nội dung 1 bước lời giải thành chuỗi văn bản (dùng cho rubric AI chấm tự luận / copy).
 */
export function formatSolutionStepText(step: SolutionStep): string {
  const title = step.title.trim();
  const content = step.content.trim();
  if (title && content) return `${title}\n${content}`;
  return content || title;
}

/**
 * Kiểm tra chuỗi có đóng mở cân bằng mọi cặp công thức / môi trường Toán và thẻ bảng HTML hay không.
 * Theo dõi: `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, `\left...\right`, `\begin{...}...\end{...}`, `<table>...</table>`.
 */
export function hasBalancedMathDelimiters(text: string): boolean {
  if (!text) return true;

  let inDoubleDollar = false;
  let inSingleDollar = false;
  let inParenMath = false;
  let inBracketMath = false;
  let leftRightDepth = 0;
  let envDepth = 0;
  let tableDepth = 0;

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    // HTML table boundaries
    if (ch === "<") {
      if (/^<table\b/i.test(text.slice(i, i + 10))) {
        tableDepth++;
        i += 6;
        continue;
      }
      if (/^<\/table\s*>/i.test(text.slice(i, i + 10))) {
        tableDepth--;
        if (tableDepth < 0) return false;
        i += 8;
        continue;
      }
    }

    // \begin{...} / \end{...}
    if (ch === "\\" && !isEscaped(text, i)) {
      if (text.startsWith("\\begin{", i)) {
        envDepth++;
        i += 7;
        continue;
      }
      if (text.startsWith("\\end{", i)) {
        envDepth--;
        if (envDepth < 0) return false;
        i += 5;
        continue;
      }
      if (matchKeywordAt(text, i, "\\left")) {
        leftRightDepth++;
        i += 5;
        continue;
      }
      if (matchKeywordAt(text, i, "\\right")) {
        leftRightDepth--;
        if (leftRightDepth < 0) return false;
        i += 6;
        continue;
      }
      if (!inSingleDollar && !inDoubleDollar && !inBracketMath) {
        if (text.startsWith("\\(", i)) {
          if (inParenMath) return false;
          inParenMath = true;
          i += 2;
          continue;
        }
        if (text.startsWith("\\)", i)) {
          if (!inParenMath) return false;
          inParenMath = false;
          i += 2;
          continue;
        }
      }
      if (!inSingleDollar && !inDoubleDollar && !inParenMath) {
        if (text.startsWith("\\[", i)) {
          if (inBracketMath) return false;
          inBracketMath = true;
          i += 2;
          continue;
        }
        if (text.startsWith("\\]", i)) {
          if (!inBracketMath) return false;
          inBracketMath = false;
          i += 2;
          continue;
        }
      }
      // Skip escaped char (e.g. \$, \\, \{)
      i += 2;
      continue;
    }

    if (ch === "$" && !inParenMath && !inBracketMath && !isEscaped(text, i)) {
      if (text[i + 1] === "$" && !inSingleDollar) {
        inDoubleDollar = !inDoubleDollar;
        i += 2;
        continue;
      }
      if (!inDoubleDollar) {
        inSingleDollar = !inSingleDollar;
        i += 1;
        continue;
      }
    }

    i++;
  }

  return (
    !inDoubleDollar &&
    !inSingleDollar &&
    !inParenMath &&
    !inBracketMath &&
    leftRightDepth === 0 &&
    envDepth === 0 &&
    tableDepth === 0
  );
}

/**
 * Tạo mảng mask đánh dấu các vị trí an toàn để tách câu/bước:
 * - `1`: nằm hoàn toàn ngoài `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, `\left...\right`, `\begin{...}...\end{...}`, `<table>...</table>`
 * - `0`: nằm bên trong hoặc tại ký tự mở/đóng khối công thức / bảng.
 */
export function computeTopLevelMask(text: string): Uint8Array {
  const mask = new Uint8Array(text.length);
  mask.fill(1);

  let inDoubleDollar = false;
  let inSingleDollar = false;
  let inParenMath = false;
  let inBracketMath = false;
  let leftRightDepth = 0;
  let envDepth = 0;
  let tableDepth = 0;

  let i = 0;
  while (i < text.length) {
    const insideProtected =
      inDoubleDollar ||
      inSingleDollar ||
      inParenMath ||
      inBracketMath ||
      leftRightDepth > 0 ||
      envDepth > 0 ||
      tableDepth > 0;

    const ch = text[i];

    // <table> ... </table>
    if (ch === "<") {
      if (/^<table\b/i.test(text.slice(i, i + 10))) {
        tableDepth++;
        const closeTag = text.indexOf(">", i);
        const end = closeTag !== -1 ? closeTag + 1 : i + 6;
        for (let k = i; k < end && k < text.length; k++) mask[k] = 0;
        i = end;
        continue;
      }
      if (/^<\/table\s*>/i.test(text.slice(i, i + 12))) {
        const closeTag = text.indexOf(">", i);
        const end = closeTag !== -1 ? closeTag + 1 : i + 8;
        for (let k = i; k < end && k < text.length; k++) mask[k] = 0;
        tableDepth = Math.max(0, tableDepth - 1);
        i = end;
        continue;
      }
    }

    if (ch === "\\" && !isEscaped(text, i)) {
      if (text.startsWith("\\begin{", i)) {
        const closeBrace = text.indexOf("}", i + 7);
        const end = closeBrace !== -1 ? closeBrace + 1 : i + 7;
        envDepth++;
        for (let k = i; k < end && k < text.length; k++) mask[k] = 0;
        i = end;
        continue;
      }
      if (text.startsWith("\\end{", i)) {
        const closeBrace = text.indexOf("}", i + 5);
        const end = closeBrace !== -1 ? closeBrace + 1 : i + 5;
        for (let k = i; k < end && k < text.length; k++) mask[k] = 0;
        envDepth = Math.max(0, envDepth - 1);
        i = end;
        continue;
      }
      if (matchKeywordAt(text, i, "\\left")) {
        leftRightDepth++;
        for (let k = i; k < i + 5 && k < text.length; k++) mask[k] = 0;
        i += 5;
        continue;
      }
      if (matchKeywordAt(text, i, "\\right")) {
        for (let k = i; k < i + 6 && k < text.length; k++) mask[k] = 0;
        leftRightDepth = Math.max(0, leftRightDepth - 1);
        i += 6;
        continue;
      }
      if (!inSingleDollar && !inDoubleDollar && !inBracketMath) {
        if (text.startsWith("\\(", i) && !inParenMath) {
          inParenMath = true;
          mask[i] = 0;
          if (i + 1 < text.length) mask[i + 1] = 0;
          i += 2;
          continue;
        }
        if (text.startsWith("\\)", i) && inParenMath) {
          mask[i] = 0;
          if (i + 1 < text.length) mask[i + 1] = 0;
          inParenMath = false;
          i += 2;
          continue;
        }
      }
      if (!inSingleDollar && !inDoubleDollar && !inParenMath) {
        if (text.startsWith("\\[", i) && !inBracketMath) {
          inBracketMath = true;
          mask[i] = 0;
          if (i + 1 < text.length) mask[i + 1] = 0;
          i += 2;
          continue;
        }
        if (text.startsWith("\\]", i) && inBracketMath) {
          mask[i] = 0;
          if (i + 1 < text.length) mask[i + 1] = 0;
          inBracketMath = false;
          i += 2;
          continue;
        }
      }

      if (insideProtected) {
        mask[i] = 0;
        if (i + 1 < text.length) mask[i + 1] = 0;
      }
      i += 2;
      continue;
    }

    if (ch === "$" && !inParenMath && !inBracketMath && !isEscaped(text, i)) {
      if (text[i + 1] === "$" && !inSingleDollar) {
        mask[i] = 0;
        mask[i + 1] = 0;
        inDoubleDollar = !inDoubleDollar;
        i += 2;
        continue;
      }
      if (!inDoubleDollar) {
        mask[i] = 0;
        inSingleDollar = !inSingleDollar;
        i += 1;
        continue;
      }
    }

    if (insideProtected) {
      mask[i] = 0;
    }
    i++;
  }

  return mask;
}

/**
 * Tìm vị trí tách đôi an toàn (không bao giờ cắt ngang công thức Toán hoặc bảng HTML).
 * Trả `-1` nếu toàn bộ chuỗi là 1 khối toán không thể tách.
 */
export function findSafeSplitIndex(
  text: string,
  preferredIndex?: number,
): number {
  const len = text.length;
  if (len < 2) return -1;

  const mask = computeTopLevelMask(text);

  // Kiểm tra vị trí `idx` có phải ranh giới giữa hai phía không nằm giữa khối toán hay không.
  // An toàn nếu chính mask[idx] === 1 HOẶC idx nằm sát sau ký tự đóng khối và trước ký tự không thuộc khối.
  const isSafeBoundary = (idx: number): boolean => {
    if (idx <= 0 || idx >= len) return false;
    return mask[idx] === 1;
  };

  if (
    typeof preferredIndex === "number" &&
    preferredIndex > 0 &&
    preferredIndex < len
  ) {
    if (isSafeBoundary(preferredIndex)) {
      return preferredIndex;
    }
    // Con trỏ đang nằm trong công thức Toán -> đẩy ra ranh giới an toàn gần nhất
    let left = preferredIndex - 1;
    while (left > 0 && mask[left] === 0) left--;
    let right = preferredIndex + 1;
    while (right < len && mask[right] === 0) right++;

    const leftValid = left > 0 && mask[left] === 1;
    const rightValid = right < len && mask[right] === 1;

    if (leftValid && rightValid) {
      // Ưu tiên ngay sau dấu đóng công thức nếu khoảng cách không xa hơn quá nhiều
      return right - preferredIndex <= preferredIndex - left + 4 ? right : left;
    }
    if (rightValid) return right;
    if (leftValid) return left;
    return -1;
  }

  const mid = Math.floor(len / 2);

  // 1. Ưu tiên ký tự xuống dòng top-level gần giữa chuỗi nhất
  let bestNewline = -1;
  let bestNewlineDist = Infinity;
  for (let i = 1; i < len - 1; i++) {
    if (text[i] === "\n" && mask[i] === 1) {
      const dist = Math.abs(i - mid);
      if (dist < bestNewlineDist) {
        bestNewlineDist = dist;
        bestNewline = i;
      }
    }
  }
  if (bestNewline !== -1) return bestNewline;

  // 2. Ưu tiên dấu chấm/chấm phẩy top-level theo sau bởi khoảng trắng
  let bestPunct = -1;
  let bestPunctDist = Infinity;
  for (let i = 1; i < len - 2; i++) {
    if (
      (text[i] === "." || text[i] === ";") &&
      mask[i] === 1 &&
      /\s/.test(text[i + 1]) &&
      mask[i + 1] === 1
    ) {
      const dist = Math.abs(i + 1 - mid);
      if (dist < bestPunctDist) {
        bestPunctDist = dist;
        bestPunct = i + 1;
      }
    }
  }
  if (bestPunct !== -1) return bestPunct;

  // 3. Fallback khoảng trắng top-level gần giữa chuỗi nhất
  let bestSpace = -1;
  let bestSpaceDist = Infinity;
  for (let i = 1; i < len - 1; i++) {
    if (/\s/.test(text[i]) && mask[i] === 1) {
      const dist = Math.abs(i - mid);
      if (dist < bestSpaceDist) {
        bestSpaceDist = dist;
        bestSpace = i;
      }
    }
  }
  return bestSpace;
}

/**
 * Tự động gộp các bước liền kề nếu phát hiện dấu công thức/môi trường Toán chưa cân bằng.
 * Nếu vẫn không thể cân bằng, fallback an toàn về 1 bước chứa nguyên văn lời giải gốc.
 */
export function repairUnbalancedSteps(
  steps: SolutionStep[],
  fallbackRaw: string,
  _partType?: QuestionPartType,
): SolutionStep[] {
  const cleaned = normalizeSolutionSteps(steps);
  if (cleaned.length === 0) {
    const raw = fallbackRaw.trim();
    return raw ? [{ title: "", content: raw }] : [];
  }

  const merged: SolutionStep[] = [];
  let i = 0;

  while (i < cleaned.length) {
    let cur: SolutionStep = { ...cleaned[i] };
    while (!hasBalancedMathDelimiters(cur.content) && i + 1 < cleaned.length) {
      i++;
      const next = cleaned[i];
      cur = {
        title: cur.title || next.title,
        content: `${cur.content}\n${next.content}`.trim(),
      };
    }
    merged.push(cur);
    i++;
  }

  const allBalanced = merged.every((s) => hasBalancedMathDelimiters(s.content));
  if (!allBalanced) {
    const raw = fallbackRaw.trim();
    return raw ? [{ title: "", content: raw }] : [];
  }

  return merged;
}

const ABBREVIATIONS_BEFORE_DOT = new Set([
  "vd",
  "tp",
  "gv",
  "hs",
  "gs",
  "ts",
  "ths",
  "stt",
  "tr",
  "bt",
]);

function isLikelyStepSentenceStart(afterDot: string): boolean {
  const trimmed = afterDot.trimStart();
  if (!trimmed) return false;
  // Bắt đầu bằng chữ cái in hoa (tiếng Việt hoặc Latin) hoặc dấu hiệu chuyển ý rõ
  return (
    /^(?:Ta\s+có|Suy\s+ra|Do\s+đó|Khi\s+đó|Vậy|Tính|Thay|Xét|Chọn|Kết\s+luận|Vì|Từ|Đặt|Gọi|Áp\s+dụng|Giải|Tìm|Kiểm\s+tra|Lập|Bằng|Sở\s+dĩ|Mặt\s+khác|Với|Trên|Theo|Ta\s+thấy|Do\s+vậy|Như\s+vậy|Dựa\s+vào)\b/u.test(
      trimmed,
    ) ||
    /^[A-ZÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬĐÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴ]/.test(
      trimmed,
    )
  );
}

function isAbbreviationAt(text: string, dotIndex: number): boolean {
  let start = dotIndex - 1;
  while (start >= 0 && /[a-zA-Z]/.test(text[start])) start--;
  const word = text.slice(start + 1, dotIndex).toLowerCase();
  if (!word) return false;
  if (ABBREVIATIONS_BEFORE_DOT.has(word)) return true;
  if (/^\d+$/.test(text.slice(start + 1, dotIndex))) return true;
  return false;
}

function splitBySentenceBoundaries(text: string): string[] {
  const mask = computeTopLevelMask(text);
  const parts: string[] = [];
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    if (text[i] === "." && mask[i] === 1 && !isAbbreviationAt(text, i)) {
      const rest = text.slice(i + 1);
      if (
        rest.length > 0 &&
        /^[ \t]+/.test(rest) &&
        isLikelyStepSentenceStart(rest)
      ) {
        const piece = text.slice(start, i + 1).trim();
        if (piece.length >= 12) {
          parts.push(piece);
          // Skip leading horizontal spaces after dot
          let nextStart = i + 1;
          while (nextStart < text.length && /[ \t]/.test(text[nextStart])) {
            nextStart++;
          }
          start = nextStart;
          i = nextStart - 1;
        }
      }
    }
  }

  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function extractInlineTitle(raw: string): { title: string; content: string } {
  const trimmed = raw.trim();

  // "Bước 1: ..." / "Bước cuối: ..."
  const stepMatch = /^(Bước\s+(?:\d+|cuối)(?:\s*[:.-]\s*[^\n.]{0,60})?)\s*[:.-]?\s*\n?([\s\S]*)$/i.exec(
    trimmed,
  );
  if (stepMatch && stepMatch[2].trim()) {
    const rawHeader = stepMatch[1].trim().replace(/[:.-]+$/, "");
    return {
      title: rawHeader,
      content: stepMatch[2].trim(),
    };
  }

  // "a) ..." / "Ý a) ..." / "Mệnh đề a) ..."
  const tfMatch = /^(?:Mệnh\s*đề\s+|Ý\s+)?([a-d])\)\s*([\s\S]*)$/i.exec(trimmed);
  if (tfMatch && tfMatch[2].trim()) {
    return {
      title: `Mệnh đề ${tfMatch[1].toLowerCase()})`,
      content: tfMatch[2].trim(),
    };
  }

  return { title: "", content: trimmed };
}

function assignDefaultTitles(rawChunks: string[]): SolutionStep[] {
  if (rawChunks.length === 0) return [];
  if (rawChunks.length === 1) {
    const { title, content } = extractInlineTitle(rawChunks[0]);
    return [{ title, content }];
  }

  return rawChunks.map((chunk, idx) => {
    const { title, content } = extractInlineTitle(chunk);
    if (title) return { title, content };

    const isLast = idx === rawChunks.length - 1;
    if (
      isLast &&
      /^(?:Vậy|Kết\s+luận|Chọn|Do\s+đó|Suy\s+ra|Do\s+vậy|Như\s+vậy)\b/iu.test(
        content,
      )
    ) {
      return { title: "Bước cuối: Kết luận", content };
    }
    return { title: `Bước ${idx + 1}`, content };
  });
}

function trySplitTrueFalseClauses(text: string): SolutionStep[] | null {
  const mask = computeTopLevelMask(text);
  const clauseRegex = /^(?:Mệnh\s*đề\s+|Ý\s+)?([a-d])[).:]\s*/i;
  const markers: Array<{ index: number; letter: string; matchLen: number }> = [];

  let lineStart = 0;
  while (lineStart < text.length) {
    const nl = text.indexOf("\n", lineStart);
    const lineEnd = nl === -1 ? text.length : nl;

    // Leading whitespace offset
    let firstNonSpace = lineStart;
    while (
      firstNonSpace < lineEnd &&
      (text[firstNonSpace] === " " || text[firstNonSpace] === "\t")
    ) {
      firstNonSpace++;
    }

    if (firstNonSpace < lineEnd && mask[firstNonSpace] === 1) {
      const m = clauseRegex.exec(text.slice(firstNonSpace, lineEnd));
      if (m) {
        markers.push({
          index: firstNonSpace,
          letter: m[1].toLowerCase(),
          matchLen: m[0].length,
        });
      }
    }

    if (nl === -1) break;
    lineStart = nl + 1;
  }

  // Only treat as true/false clause split when at least 2 distinct clause letters exist
  const uniqueLetters = new Set(markers.map((m) => m.letter));
  if (uniqueLetters.size < 2) return null;

  const steps: SolutionStep[] = [];
  const preamble = text.slice(0, markers[0].index).trim();
  if (preamble) {
    steps.push({ title: "Phân tích đề bài", content: preamble });
  }

  for (let i = 0; i < markers.length; i++) {
    const cur = markers[i];
    const nextStart = i + 1 < markers.length ? markers[i + 1].index : text.length;
    const content = text.slice(cur.index + cur.matchLen, nextStart).trim();
    if (content) {
      steps.push({
        title: `Mệnh đề ${cur.letter})`,
        content,
      });
    }
  }

  return steps.length >= 2 ? steps : null;
}

/**
 * Tách nhanh lời giải (0đ) tôn trọng tuyệt đối ranh giới công thức Toán:
 * `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, `\left...\right`, `\begin{aligned}...\end{aligned}`, `<table>...</table>`.
 */
export function splitSolutionQuick(
  rawSolution: string,
  partType?: QuestionPartType,
): SolutionStep[] {
  if (!rawSolution || !rawSolution.trim()) {
    return [];
  }

  const normalized = rawSolution.replace(/\r\n/g, "\n").trim();

  // 1. Ưu tiên tách theo từng mệnh đề a), b), c), d) nếu là câu Đúng/Sai hoặc có >= 2 mốc đầu dòng a/b/c/d
  const tfSteps = trySplitTrueFalseClauses(normalized);
  if (tfSteps && (partType === "true_false" || tfSteps.length >= 2)) {
    return repairUnbalancedSteps(tfSteps, normalized, partType);
  }

  // 2. Tách theo dòng trống, mốc đầu dòng hoặc dòng bảng `<table>` CHỈ ở vị trí top-level
  const mask = computeTopLevelMask(normalized);
  const blocks: string[] = [];
  let bufStart = 0;

  const stepBoundaryRegex =
    /^(?:Bước\s+(?:\d+|cuối)\s*[:.)]|Ý\s+[a-d]\s*[:.)]|Mệnh\s*đề\s+[a-d]\s*[:.)]|[a-d]\)\s|\+\s)/i;

  let pos = 0;
  let prevLineEmpty = false;

  while (pos < normalized.length) {
    const nl = normalized.indexOf("\n", pos);
    const lineEnd = nl === -1 ? normalized.length : nl;
    const line = normalized.slice(pos, lineEnd);
    const trimmed = line.trim();
    const firstNonSpace = pos + line.search(/\S|$/);
    const isLineTopLevel =
      pos < normalized.length && (trimmed === "" ? mask[pos] === 1 : mask[firstNonSpace] === 1);

    if (!trimmed) {
      if (mask[pos] === 1) {
        const chunk = normalized.slice(bufStart, pos).trim();
        if (chunk) blocks.push(chunk);
        bufStart = nl === -1 ? normalized.length : nl + 1;
        prevLineEmpty = true;
      }
    } else {
      const isTableLine = /^<table\b/i.test(trimmed);
      const isBoundary =
        isLineTopLevel &&
        !prevLineEmpty &&
        pos > bufStart &&
        (stepBoundaryRegex.test(trimmed) || isTableLine);

      if (isBoundary) {
        const chunk = normalized.slice(bufStart, pos).trim();
        if (chunk) blocks.push(chunk);
        bufStart = pos;
      }
      prevLineEmpty = false;
    }

    if (nl === -1) break;
    pos = nl + 1;
  }

  const remainder = normalized.slice(bufStart).trim();
  if (remainder) blocks.push(remainder);

  // 3. Nếu chỉ ra 1 khối có nhiều dòng top-level -> tách theo xuống dòng top-level
  let finalChunks = blocks;
  if (finalChunks.length === 1 && !/<table\b/i.test(finalChunks[0])) {
    const only = finalChunks[0];
    if (only.includes("\n")) {
      const onlyMask = computeTopLevelMask(only);
      const lineChunks: string[] = [];
      let start = 0;
      for (let i = 0; i < only.length; i++) {
        if (only[i] === "\n" && onlyMask[i] === 1) {
          const piece = only.slice(start, i).trim();
          if (piece) lineChunks.push(piece);
          start = i + 1;
        }
      }
      const tail = only.slice(start).trim();
      if (tail) lineChunks.push(tail);
      if (lineChunks.length > 1) {
        finalChunks = lineChunks;
      }
    }
  }

  // 4. Nếu vẫn chỉ ra 1 đoạn dài (nhiều câu trên 1 dòng) -> tách theo dấu chấm top-level
  if (
    finalChunks.length === 1 &&
    !/<table\b/i.test(finalChunks[0]) &&
    finalChunks[0].length > 50
  ) {
    const sentenceChunks = splitBySentenceBoundaries(finalChunks[0]);
    if (sentenceChunks.length >= 2) {
      // Nếu quá nhiều câu (> 5), gộp bớt các câu liền kề cho cân đối 2-5 bước
      while (sentenceChunks.length > 5) {
        sentenceChunks[sentenceChunks.length - 2] = `${
          sentenceChunks[sentenceChunks.length - 2]
        } ${sentenceChunks[sentenceChunks.length - 1]}`;
        sentenceChunks.pop();
      }
      finalChunks = sentenceChunks;
    }
  }

  const steps = assignDefaultTitles(finalChunks);
  return repairUnbalancedSteps(steps, normalized, partType);
}
