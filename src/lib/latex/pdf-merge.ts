export interface ExtractedPdfPageResult {
  pageNumber: number;
  texContent: string;
  detectedTitle?: string | null;
  startsWithContinuation?: boolean;
  endsIncomplete?: boolean;
}

const CODE_FENCE_REGEX = /^```(?:latex|tex|plaintext)?\s*([\s\S]*?)\s*```$/i;
const CONTINUED_NEXT_PAGE_REGEX = /%\[CONTINUED_NEXT_PAGE\]/gi;
const CONTINUATION_BLOCK_REGEX =
  /%\[CONTINUATION_START\]([\s\S]*?)%\[CONTINUATION_END\]/i;
const MISSING_IMAGE_PLACEHOLDER_REGEX = /%\[MISSING_IMAGE_PAGE(?:_(\d+|pageNumber|<pageNumber>))?\]/gi;
const NON_STEM_START_REGEX =
  /^\s*(?:\\choiceTF\b|\\choice\b|\\shortans\b|\\loigiai\b)/;

function stripMarkdownFence(raw: string): string {
  const trimmed = raw.trim();
  const match = CODE_FENCE_REGEX.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

function normalizeMissingImageMarkers(tex: string, pageNumber: number): string {
  return tex.replace(MISSING_IMAGE_PLACEHOLDER_REGEX, (_match, rawPage?: string) => {
    const parsed = rawPage ? Number.parseInt(rawPage, 10) : Number.NaN;
    const resolvedPage =
      Number.isInteger(parsed) && parsed >= 1 ? parsed : pageNumber;
    return `%[MISSING_IMAGE_PAGE_${resolvedPage}]`;
  });
}

function appendInsideLastExBlock(accumulated: string, fragment: string): string {
  const cleanedAcc = accumulated.replace(CONTINUED_NEXT_PAGE_REGEX, "").trimEnd();
  const cleanedFrag = fragment.trim();
  if (!cleanedFrag) return cleanedAcc;

  const lastEndIdx = cleanedAcc.lastIndexOf("\\end{ex}");
  if (lastEndIdx === -1) {
    return `${cleanedAcc}\n${cleanedFrag}`.trim();
  }

  const before = cleanedAcc.slice(0, lastEndIdx).trimEnd();
  const after = cleanedAcc.slice(lastEndIdx);
  return `${before}\n${cleanedFrag}\n${after}`;
}

function splitFirstExBlock(tex: string): {
  prefix: string;
  firstBody: string | null;
  remainder: string;
} {
  const beginToken = "\\begin{ex}";
  const endToken = "\\end{ex}";
  const beginIdx = tex.indexOf(beginToken);
  if (beginIdx === -1) {
    return { prefix: tex.trim(), firstBody: null, remainder: "" };
  }

  const prefix = tex.slice(0, beginIdx).trim();
  const afterBegin = beginIdx + beginToken.length;
  const endIdx = tex.indexOf(endToken, afterBegin);
  if (endIdx === -1) {
    return { prefix, firstBody: null, remainder: tex.slice(beginIdx).trim() };
  }

  return {
    prefix,
    firstBody: tex.slice(afterBegin, endIdx).trim(),
    remainder: tex.slice(endIdx + endToken.length).trim(),
  };
}

function shouldMergePrefixIntoPrevious(
  prefix: string,
  page: ExtractedPdfPageResult,
  prevEndedIncomplete: boolean,
): boolean {
  if (!prefix) return false;
  if (CONTINUATION_BLOCK_REGEX.test(prefix)) return true;
  if (NON_STEM_START_REGEX.test(prefix)) return true;
  if (page.startsWithContinuation) return true;
  if (prevEndedIncomplete && !/\\section\*?\{|\\title\{/.test(prefix)) {
    return true;
  }
  return false;
}

/**
 * Ghép mã `.tex` trích xuất từ nhiều trang PDF theo đúng thứ tự trang,
 * tự động chuẩn hóa `%[MISSING_IMAGE_PAGE_<N>]` và nối mượt câu hỏi bị ngắt qua 2 trang.
 */
export function mergeExtractedPdfPages(pages: ExtractedPdfPageResult[]): {
  mergedTex: string;
  title: string | null;
} {
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);

  let detectedTitle: string | null = null;
  for (const page of sorted) {
    const candidate = page.detectedTitle?.trim();
    if (candidate) {
      detectedTitle = candidate;
      break;
    }
  }

  let merged = "";
  let prevEndedIncomplete = false;

  for (const page of sorted) {
    const rawClean = stripMarkdownFence(page.texContent ?? "").replace(/\r\n/g, "\n");
    if (!rawClean) {
      continue;
    }

    let pageTex = normalizeMissingImageMarkers(rawClean, page.pageNumber);
    const hasContinuedMarker = /%\[CONTINUED_NEXT_PAGE\]/i.test(pageTex);

    if (!merged) {
      pageTex = pageTex
        .replace(CONTINUATION_BLOCK_REGEX, "$1")
        .replace(CONTINUED_NEXT_PAGE_REGEX, "")
        .trim();
      merged = pageTex;
      prevEndedIncomplete = Boolean(page.endsIncomplete || hasContinuedMarker);
      continue;
    }

    const { prefix, firstBody, remainder } = splitFirstExBlock(pageTex);

    // 1. Check for continuation fragment BEFORE the first \begin{ex}
    if (shouldMergePrefixIntoPrevious(prefix, page, prevEndedIncomplete)) {
      const unwrappedPrefix = prefix
        .replace(CONTINUATION_BLOCK_REGEX, (_m, inner: string) => inner.trim())
        .trim();
      merged = appendInsideLastExBlock(merged, unwrappedPrefix);

      if (firstBody !== null) {
        if (
          (prevEndedIncomplete || page.startsWithContinuation) &&
          NON_STEM_START_REGEX.test(firstBody)
        ) {
          merged = appendInsideLastExBlock(merged, firstBody);
          if (remainder) {
            merged = `${merged.replace(CONTINUED_NEXT_PAGE_REGEX, "").trimEnd()}\n\n${remainder}`;
          }
        } else {
          const rebuilt = `\\begin{ex}\n${firstBody}\n\\end{ex}${remainder ? `\n\n${remainder}` : ""}`;
          merged = `${merged.replace(CONTINUED_NEXT_PAGE_REGEX, "").trimEnd()}\n\n${rebuilt}`;
        }
      } else if (remainder) {
        merged = `${merged.replace(CONTINUED_NEXT_PAGE_REGEX, "").trimEnd()}\n\n${remainder}`;
      }
    } else if (
      (prevEndedIncomplete || page.startsWithContinuation) &&
      firstBody !== null &&
      NON_STEM_START_REGEX.test(firstBody)
    ) {
      // 2. First \begin{ex} on the new page has no stem (only \choice/\choiceTF/\shortans/\loigiai)
      merged = appendInsideLastExBlock(merged, firstBody);
      if (remainder) {
        merged = `${merged.replace(CONTINUED_NEXT_PAGE_REGEX, "").trimEnd()}\n\n${remainder}`;
      }
    } else {
      merged = `${merged.replace(CONTINUED_NEXT_PAGE_REGEX, "").trimEnd()}\n\n${pageTex.replace(CONTINUATION_BLOCK_REGEX, "$1").trim()}`;
    }

    prevEndedIncomplete = Boolean(page.endsIncomplete || hasContinuedMarker);
  }

  merged = merged.replace(CONTINUED_NEXT_PAGE_REGEX, "").replace(/\n{3,}/g, "\n\n").trim();

  if (
    detectedTitle &&
    !/\\(?:section|title)\b/.test(merged.slice(0, Math.max(0, merged.indexOf("\\begin{ex}") === -1 ? merged.length : merged.indexOf("\\begin{ex}"))))
  ) {
    merged = `\\section*{${detectedTitle}}\n\n${merged}`.trim();
  }

  return { mergedTex: merged, title: detectedTitle };
}
