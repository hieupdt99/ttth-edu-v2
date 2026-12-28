import { parseId6 } from "@/lib/curriculum/kntt";
import type {
  DifficultyLevel,
  McqOptions,
  QuestionPartType,
  SolutionStep,
  TrueFalseOption,
} from "@/types/database";
import {
  splitSolutionQuick,
  normalizeSolutionSteps,
  formatSolutionStepText,
  hasBalancedMathDelimiters,
  findSafeSplitIndex,
  repairUnbalancedSteps,
} from "./steps";

export {
  splitSolutionQuick,
  normalizeSolutionSteps,
  formatSolutionStepText,
  hasBalancedMathDelimiters,
  findSafeSplitIndex,
  repairUnbalancedSteps,
};

export interface ParsedTexQuestion {
  orderIndex: number;
  partType: QuestionPartType;
  maxPoints: number;
  stem: string;
  options: McqOptions | TrueFalseOption[] | null;
  correctAnswer: string | null;
  rawSolution: string | null;
  solutionSteps: SolutionStep[];
  id6Code: string | null;
  topicCode: string | null;
  difficulty: DifficultyLevel | null;
  warnings: string[];
  rawTex: string;
  needsImage: boolean;
  missingImagePage: number | null;
}

export interface ParsedTexExam {
  title: string | null;
  questions: ParsedTexQuestion[];
  counts: {
    mcq: number;
    true_false: number;
    short_answer: number;
    essay: number;
    total: number;
  };
  warnings: string[];
}

interface BalancedSlice {
  content: string;
  startIndex: number;
  endIndex: number;
}

const DEFAULT_POINTS: Record<QuestionPartType, number> = {
  mcq: 0.25,
  true_false: 1,
  short_answer: 0.5,
  essay: 1,
};

const ID6_CANDIDATE_REGEX = /\[([012][DHX][1-9]\d{2}[BHV])\]/gi;

function isEscaped(str: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && str[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

function skipWhitespaceAndComments(str: string, index: number): number {
  let i = index;
  while (i < str.length) {
    const ch = str[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (ch === "%" && !isEscaped(str, i)) {
      while (i < str.length && str[i] !== "\n") {
        i++;
      }
      continue;
    }
    break;
  }
  return i;
}

function isCommandBoundary(str: string, endIndex: number): boolean {
  if (endIndex >= str.length) return true;
  return !/[a-zA-Z]/.test(str[endIndex]);
}

function findMatchingDelimiter(
  str: string,
  openIndex: number,
  openChar: string,
  closeChar: string
): number {
  let depth = 0;
  let i = openIndex;

  while (i < str.length) {
    const ch = str[i];

    if (ch === "%" && !isEscaped(str, i)) {
      while (i < str.length && str[i] !== "\n") {
        i++;
      }
      continue;
    }

    if (ch === "\\" && i + 1 < str.length) {
      i += 2;
      continue;
    }

    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
    i++;
  }

  return -1;
}

function readBalancedGroup(
  str: string,
  startIndex: number
): BalancedSlice | null {
  const i = skipWhitespaceAndComments(str, startIndex);
  if (i >= str.length || str[i] !== "{") {
    return null;
  }
  const closeIndex = findMatchingDelimiter(str, i, "{", "}");
  if (closeIndex === -1) {
    return null;
  }
  return {
    content: str.slice(i + 1, closeIndex),
    startIndex: i,
    endIndex: closeIndex + 1,
  };
}

function readOptionalBracket(
  str: string,
  startIndex: number
): BalancedSlice | null {
  let i = startIndex;
  while (
    i < str.length &&
    (str[i] === " " || str[i] === "\t" || str[i] === "\r" || str[i] === "\n")
  ) {
    i++;
  }
  if (i >= str.length || str[i] !== "[") {
    return null;
  }

  // Track nested {} inside [] so e.g. [\text{a}] works cleanly.
  let bracketDepth = 0;
  let braceDepth = 0;
  for (let j = i; j < str.length; j++) {
    const ch = str[j];
    if (ch === "\\" && j + 1 < str.length) {
      j++;
      continue;
    }
    if (ch === "%" && !isEscaped(str, j)) {
      while (j < str.length && str[j] !== "\n") {
        j++;
      }
      continue;
    }
    if (ch === "{") {
      braceDepth++;
    } else if (ch === "}" && braceDepth > 0) {
      braceDepth--;
    } else if (braceDepth === 0) {
      if (ch === "[") {
        bracketDepth++;
      } else if (ch === "]") {
        bracketDepth--;
        if (bracketDepth === 0) {
          return {
            content: str.slice(i + 1, j),
            startIndex: i,
            endIndex: j + 1,
          };
        }
      }
    }
  }
  return null;
}

function stripLatexComments(str: string): string {
  const lines = str.split("\n");
  return lines
    .map((line) => {
      for (let i = 0; i < line.length; i++) {
        if (line[i] === "%" && !isEscaped(line, i)) {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join("\n");
}

function extractValidId6(text: string): string | null {
  ID6_CANDIDATE_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ID6_CANDIDATE_REGEX.exec(text)) !== null) {
    const parsed = parseId6(match[1]);
    if (parsed) {
      return parsed.id6;
    }
  }
  return null;
}

function findMatchingEnvironmentEnd(
  str: string,
  envName: string,
  contentStart: number
): { contentEnd: number; endIndex: number } | null {
  const beginToken = `\\begin{${envName}}`;
  const endToken = `\\end{${envName}}`;
  let depth = 1;
  let i = contentStart;

  while (i < str.length) {
    if (str[i] === "%" && !isEscaped(str, i)) {
      while (i < str.length && str[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (str.startsWith(beginToken, i) && !isEscaped(str, i)) {
      depth++;
      i += beginToken.length;
      continue;
    }
    if (str.startsWith(endToken, i) && !isEscaped(str, i)) {
      depth--;
      if (depth === 0) {
        return { contentEnd: i, endIndex: i + endToken.length };
      }
      i += endToken.length;
      continue;
    }
    i++;
  }

  return null;
}

function findCommandAtTopLevel(
  str: string,
  command: string,
  fromIndex = 0
): number {
  let i = fromIndex;
  while (i < str.length) {
    if (str[i] === "%" && !isEscaped(str, i)) {
      while (i < str.length && str[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (str.startsWith(command, i) && !isEscaped(str, i)) {
      const after = i + command.length;
      if (isCommandBoundary(str, after)) {
        return i;
      }
    }
    i++;
  }
  return -1;
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function splitTopLevelRows(body: string): string[] {
  const rows: string[] = [];
  let braceDepth = 0;
  let envDepth = 0;
  let inMathSingle = false;
  let inMathDouble = false;
  let inMathParen = false;
  let inMathBracket = false;
  let start = 0;
  let i = 0;

  while (i < body.length) {
    const ch = body[i];

    if (ch === "%" && !isEscaped(body, i)) {
      while (i < body.length && body[i] !== "\n") i++;
      continue;
    }

    if (body.startsWith("\\begin{", i) && !isEscaped(body, i)) {
      envDepth++;
      i += 7;
      continue;
    }
    if (body.startsWith("\\end{", i) && !isEscaped(body, i) && envDepth > 0) {
      envDepth--;
      i += 5;
      continue;
    }

    if (ch === "$" && !isEscaped(body, i) && !inMathParen && !inMathBracket) {
      if (body[i + 1] === "$" && !inMathSingle) {
        inMathDouble = !inMathDouble;
        i += 2;
        continue;
      }
      if (!inMathDouble) {
        inMathSingle = !inMathSingle;
      }
      i++;
      continue;
    }

    if (!inMathSingle && !inMathDouble && !inMathBracket) {
      if (body.startsWith("\\(", i) && !isEscaped(body, i) && !inMathParen) {
        inMathParen = true;
        i += 2;
        continue;
      }
      if (body.startsWith("\\)", i) && !isEscaped(body, i) && inMathParen) {
        inMathParen = false;
        i += 2;
        continue;
      }
    }

    if (!inMathSingle && !inMathDouble && !inMathParen) {
      if (body.startsWith("\\[", i) && !isEscaped(body, i) && !inMathBracket) {
        inMathBracket = true;
        i += 2;
        continue;
      }
      if (body.startsWith("\\]", i) && !isEscaped(body, i) && inMathBracket) {
        inMathBracket = false;
        i += 2;
        continue;
      }
    }

    if (ch === "{" && !isEscaped(body, i)) {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === "}" && !isEscaped(body, i) && braceDepth > 0) {
      braceDepth--;
      i++;
      continue;
    }

    if (
      braceDepth === 0 &&
      envDepth === 0 &&
      !inMathSingle &&
      !inMathDouble &&
      !inMathParen &&
      !inMathBracket &&
      ch === "\\" &&
      body[i + 1] === "\\" &&
      !isEscaped(body, i)
    ) {
      rows.push(body.slice(start, i));
      let next = i + 2;
      if (body[next] === "*") {
        next++;
      }
      const opt = readOptionalBracket(body, next);
      if (opt) {
        next = opt.endIndex;
      }
      start = next;
      i = next;
      continue;
    }

    i++;
  }

  rows.push(body.slice(start));
  return rows;
}

function splitTopLevelCells(row: string): string[] {
  const cells: string[] = [];
  let braceDepth = 0;
  let envDepth = 0;
  let inMathSingle = false;
  let inMathDouble = false;
  let inMathParen = false;
  let inMathBracket = false;
  let start = 0;
  let i = 0;

  while (i < row.length) {
    const ch = row[i];

    if (row.startsWith("\\begin{", i) && !isEscaped(row, i)) {
      envDepth++;
      i += 7;
      continue;
    }
    if (row.startsWith("\\end{", i) && !isEscaped(row, i) && envDepth > 0) {
      envDepth--;
      i += 5;
      continue;
    }

    if (ch === "$" && !isEscaped(row, i) && !inMathParen && !inMathBracket) {
      if (row[i + 1] === "$" && !inMathSingle) {
        inMathDouble = !inMathDouble;
        i += 2;
        continue;
      }
      if (!inMathDouble) {
        inMathSingle = !inMathSingle;
      }
      i++;
      continue;
    }

    if (!inMathSingle && !inMathDouble && !inMathBracket) {
      if (row.startsWith("\\(", i) && !isEscaped(row, i) && !inMathParen) {
        inMathParen = true;
        i += 2;
        continue;
      }
      if (row.startsWith("\\)", i) && !isEscaped(row, i) && inMathParen) {
        inMathParen = false;
        i += 2;
        continue;
      }
    }

    if (!inMathSingle && !inMathDouble && !inMathParen) {
      if (row.startsWith("\\[", i) && !isEscaped(row, i) && !inMathBracket) {
        inMathBracket = true;
        i += 2;
        continue;
      }
      if (row.startsWith("\\]", i) && !isEscaped(row, i) && inMathBracket) {
        inMathBracket = false;
        i += 2;
        continue;
      }
    }

    if (ch === "{" && !isEscaped(row, i)) {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === "}" && !isEscaped(row, i) && braceDepth > 0) {
      braceDepth--;
      i++;
      continue;
    }

    if (
      ch === "&" &&
      !isEscaped(row, i) &&
      braceDepth === 0 &&
      envDepth === 0 &&
      !inMathSingle &&
      !inMathDouble &&
      !inMathParen &&
      !inMathBracket
    ) {
      cells.push(row.slice(start, i));
      start = i + 1;
    }

    i++;
  }

  cells.push(row.slice(start));
  return cells;
}

function stripTableRules(row: string): string {
  let result = row;
  // Remove simple rule commands
  result = result.replace(
    /\\(?:hline|toprule|midrule|bottomrule|addlinespace)\b/g,
    ""
  );
  // Remove brace-argument rule/color commands cleanly
  const commandsWithOneArg = [
    "\\cline",
    "\\rowcolor",
    "\\cellcolor",
    "\\arrayrulecolor",
  ];
  for (const cmd of commandsWithOneArg) {
    let idx = findCommandAtTopLevel(result, cmd, 0);
    while (idx !== -1) {
      let end = idx + cmd.length;
      const opt = readOptionalBracket(result, end);
      if (opt) end = opt.endIndex;
      const grp = readBalancedGroup(result, end);
      if (!grp) break;
      result = result.slice(0, idx) + result.slice(grp.endIndex);
      idx = findCommandAtTopLevel(result, cmd, idx);
    }
  }
  // Remove \cmidrule(lr){1-2}
  result = result.replace(/\\cmidrule(?:\([^)]*\))?\{[^{}]*\}/g, "");
  return result;
}

function parseTabularCell(rawCell: string): {
  content: string;
  colspan: number;
  rowspan: number;
} {
  let content = rawCell.trim();
  let colspan = 1;
  let rowspan = 1;

  // Support \multicolumn{cols}{align}{content} (may wrap \multirow inside)
  const mcMatch = /^\\multicolumn\b/.exec(content);
  if (mcMatch) {
    let pos = mcMatch[0].length;
    const colsGrp = readBalancedGroup(content, pos);
    const alignGrp = colsGrp ? readBalancedGroup(content, colsGrp.endIndex) : null;
    const bodyGrp = alignGrp ? readBalancedGroup(content, alignGrp.endIndex) : null;
    if (colsGrp && alignGrp && bodyGrp) {
      const parsedCols = parseInt(colsGrp.content.trim(), 10);
      if (Number.isFinite(parsedCols) && parsedCols > 1) {
        colspan = Math.min(parsedCols, 100);
      }
      content = bodyGrp.content.trim();
    }
  }

  // Support \multirow[vpos]{rows}{width}{content}
  const mrMatch = /^\\multirow\b/.exec(content);
  if (mrMatch) {
    let pos = mrMatch[0].length;
    const opt = readOptionalBracket(content, pos);
    if (opt) pos = opt.endIndex;
    const rowsGrp = readBalancedGroup(content, pos);
    const widthGrp = rowsGrp ? readBalancedGroup(content, rowsGrp.endIndex) : null;
    const bodyGrp = widthGrp ? readBalancedGroup(content, widthGrp.endIndex) : null;
    if (rowsGrp && widthGrp && bodyGrp) {
      const parsedRows = parseInt(rowsGrp.content.trim(), 10);
      if (Number.isFinite(parsedRows) && parsedRows > 1) {
        rowspan = Math.min(parsedRows, 100);
      }
      content = bodyGrp.content.trim();
    }
  }

  // Strip stray \centering or \arraybackslash inside cells
  content = content.replace(/\\(?:centering|arraybackslash|raggedright|raggedleft)\b/g, "");
  // Convert nested \hoac / \heva if present inside cell
  content = convertBranchCommands(content);
  // Collapse internal whitespace/newlines so table remains strictly single-line
  content = content.replace(/\r?\n+/g, " ").replace(/\s{2,}/g, " ").trim();

  return { content, colspan, rowspan };
}

function renderCellContentToSafeHtml(rawCellText: string): string {
  // Convert \textbf/\textit/\underline outside math inside table cell,
  // while escaping <, >, & safely for HTML.
  const segments = splitByMathSegments(rawCellText);
  return segments
    .map((seg) => {
      if (seg.isMath) {
        return escapeHtmlText(seg.text);
      }
      let txt = seg.text;
      // Convert basic text formatting commands safely to allowed inline tags
      txt = convertInlineTextCommands(txt, escapeHtmlText);
      return txt;
    })
    .join("");
}

function convertInlineTextCommands(
  text: string,
  escapeFn: (s: string) => string
): string {
  const tagMap: Record<string, string> = {
    "\\textbf": "strong",
    "\\textit": "em",
    "\\emph": "em",
    "\\underline": "u",
  };

  let out = "";
  let i = 0;

  while (i < text.length) {
    let matchedCmd: string | null = null;
    for (const cmd of Object.keys(tagMap)) {
      if (
        text.startsWith(cmd, i) &&
        !isEscaped(text, i) &&
        isCommandBoundary(text, i + cmd.length)
      ) {
        matchedCmd = cmd;
        break;
      }
    }

    if (matchedCmd) {
      const grp = readBalancedGroup(text, i + matchedCmd.length);
      if (grp) {
        const tag = tagMap[matchedCmd];
        const inner = convertInlineTextCommands(grp.content, escapeFn);
        out += `<${tag}>${inner}</${tag}>`;
        i = grp.endIndex;
        continue;
      }
    }

    out += escapeFn(text[i]);
    i++;
  }

  return out;
}

/**
 * Chuyển đổi mọi `\begin{tabular}...\end{tabular}` thành HTML `<table class="exam-table">...</table>`
 * trên **1 dòng liên tục**, không chứa `\n` hay `<br>` giữa các thẻ bảng, đồng thời cắt sạch
 * các dòng trống thừa ngay trước và sau bảng.
 */
export function convertTabularToHtml(tex: string): string {
  if (!tex || !tex.includes("\\begin{tabular}")) {
    return tex;
  }

  const beginToken = "\\begin{tabular}";
  let result = "";
  let cursor = 0;

  while (cursor < tex.length) {
    const startIdx = tex.indexOf(beginToken, cursor);
    if (startIdx === -1) {
      result += tex.slice(cursor);
      break;
    }

    if (isEscaped(tex, startIdx)) {
      result += tex.slice(cursor, startIdx + beginToken.length);
      cursor = startIdx + beginToken.length;
      continue;
    }

    // Trim trailing horizontal spaces and excess blank lines right before the table
    const beforeRaw = tex.slice(cursor, startIdx);
    const beforeTrimmed = beforeRaw.replace(/[ \t]*\r?\n[ \t\r\n]*$/, "");
    result += beforeTrimmed;
    const hadNewlineBefore = beforeTrimmed.length < beforeRaw.length;
    if (result.length > 0 && hadNewlineBefore) {
      result += "\n";
    }

    let pos = startIdx + beginToken.length;
    const posOpt = readOptionalBracket(tex, pos);
    if (posOpt) pos = posOpt.endIndex;
    const colSpec = readBalancedGroup(tex, pos);
    if (!colSpec) {
      result += beginToken;
      cursor = startIdx + beginToken.length;
      continue;
    }

    const envEnd = findMatchingEnvironmentEnd(tex, "tabular", colSpec.endIndex);
    if (!envEnd) {
      result += tex.slice(startIdx);
      break;
    }

    const body = tex.slice(colSpec.endIndex, envEnd.contentEnd);
    const rawRows = splitTopLevelRows(body);

    const parsedRows: Array<Array<{ content: string; colspan: number; rowspan: number }>> = [];
    for (const rawRow of rawRows) {
      const cleanedRow = stripTableRules(rawRow).trim();
      if (!cleanedRow) continue;
      const rawCells = splitTopLevelCells(cleanedRow);
      const parsedCells = rawCells.map((cell) => parseTabularCell(cell));
      if (parsedCells.length > 0) {
        parsedRows.push(parsedCells);
      }
    }

    // Skip phantom cells consumed by a previous row's rowspan (if any)
    // and build single-line HTML table without any \n or <br>.
    let html = '<table class="exam-table">';
    if (parsedRows.length > 0) {
      const useHeader = parsedRows.length >= 2;
      const buildRowHtml = (
        cells: Array<{ content: string; colspan: number; rowspan: number }>,
        tag: "th" | "td"
      ): string => {
        const inner = cells
          .map((cell) => {
            const attrs: string[] = [];
            if (cell.colspan > 1) attrs.push(`colspan="${cell.colspan}"`);
            if (cell.rowspan > 1) attrs.push(`rowspan="${cell.rowspan}"`);
            const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
            return `<${tag}${attrStr}>${renderCellContentToSafeHtml(cell.content)}</${tag}>`;
          })
          .join("");
        return `<tr>${inner}</tr>`;
      };

      if (useHeader) {
        html += `<thead>${buildRowHtml(parsedRows[0], "th")}</thead>`;
        html += `<tbody>${parsedRows
          .slice(1)
          .map((row) => buildRowHtml(row, "td"))
          .join("")}</tbody>`;
      } else {
        html += `<tbody>${buildRowHtml(parsedRows[0], "td")}</tbody>`;
      }
    }
    html += "</table>";

    result += html;

    // Trim excess blank lines immediately after the table
    const afterSlice = tex.slice(envEnd.endIndex);
    const leadingAfterMatch = /^[ \t]*\r?\n[ \t\r\n]*/.exec(afterSlice);
    if (leadingAfterMatch) {
      const remainderIdx = envEnd.endIndex + leadingAfterMatch[0].length;
      if (remainderIdx < tex.length) {
        result += "\n";
      }
      cursor = remainderIdx;
    } else {
      cursor = envEnd.endIndex;
    }
  }

  return result;
}

/**
 * Tách chuỗi thành các đoạn math ($...$, $$...$$, \(...\), \[...\]) và text thường.
 * Dùng để bảo vệ công thức KaTeX (như \ne, \neq, \sqrt, \frac, \textbf trong math) khi dọn text.
 */
function splitByMathSegments(
  input: string
): Array<{ text: string; isMath: boolean }> {
  const segments: Array<{ text: string; isMath: boolean }> = [];
  let textStart = 0;
  let i = 0;

  const pushText = (end: number) => {
    if (end > textStart) {
      segments.push({ text: input.slice(textStart, end), isMath: false });
    }
  };

  while (i < input.length) {
    // Display math $$...$$
    if (
      input[i] === "$" &&
      input[i + 1] === "$" &&
      !isEscaped(input, i)
    ) {
      let j = i + 2;
      let found = -1;
      while (j < input.length - 1) {
        if (input[j] === "$" && input[j + 1] === "$" && !isEscaped(input, j)) {
          found = j;
          break;
        }
        j++;
      }
      if (found !== -1) {
        pushText(i);
        segments.push({ text: input.slice(i, found + 2), isMath: true });
        i = found + 2;
        textStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Inline math $...$
    if (input[i] === "$" && !isEscaped(input, i)) {
      let j = i + 1;
      let found = -1;
      while (j < input.length) {
        if (input[j] === "$" && !isEscaped(input, j)) {
          found = j;
          break;
        }
        j++;
      }
      if (found !== -1) {
        pushText(i);
        segments.push({ text: input.slice(i, found + 1), isMath: true });
        i = found + 1;
        textStart = i;
        continue;
      }
      i++;
      continue;
    }

    // Display math \[...\]
    if (input.startsWith("\\[", i) && !isEscaped(input, i)) {
      let j = i + 2;
      let found = -1;
      while (j < input.length - 1) {
        if (input.startsWith("\\]", j) && !isEscaped(input, j)) {
          found = j;
          break;
        }
        j++;
      }
      if (found !== -1) {
        pushText(i);
        segments.push({ text: input.slice(i, found + 2), isMath: true });
        i = found + 2;
        textStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Inline math \(...\)
    if (input.startsWith("\\(", i) && !isEscaped(input, i)) {
      let j = i + 2;
      let found = -1;
      while (j < input.length - 1) {
        if (input.startsWith("\\)", j) && !isEscaped(input, j)) {
          found = j;
          break;
        }
        j++;
      }
      if (found !== -1) {
        pushText(i);
        segments.push({ text: input.slice(i, found + 2), isMath: true });
        i = found + 2;
        textStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    i++;
  }

  pushText(input.length);
  return segments;
}

/**
 * Chuyển đổi `\hoac{...}` -> `\left[\begin{aligned}...\end{aligned}\right.`
 * và `\heva{...}` -> `\left\{\begin{aligned}...\end{aligned}\right.`
 * theo cách cân bằng dấu ngoặc (an toàn khi lồng nhau).
 */
function convertBranchCommands(input: string): string {
  let out = "";
  let i = 0;

  while (i < input.length) {
    const isHoac =
      input.startsWith("\\hoac", i) &&
      !isEscaped(input, i) &&
      isCommandBoundary(input, i + 5);
    const isHeva =
      input.startsWith("\\heva", i) &&
      !isEscaped(input, i) &&
      isCommandBoundary(input, i + 5);

    if (isHoac || isHeva) {
      const grp = readBalancedGroup(input, i + 5);
      if (grp) {
        const innerConverted = convertBranchCommands(grp.content.trim());
        const normalizedRows = innerConverted
          .replace(/^&\s*/, "")
          .replace(/\\\\\s*(?!&)/g, "\\\\ &");
        const alignPrefix = innerConverted.includes("&")
          ? innerConverted
          : `&${normalizedRows}`;
        const delimiter = isHoac ? "[" : "\\{";
        out += `\\left${delimiter}\\begin{aligned}${alignPrefix}\\end{aligned}\\right.`;
        i = grp.endIndex;
        continue;
      }
    }

    out += input[i];
    i++;
  }

  return out;
}

/**
 * Xử lý `\immini[opt]{text}{graphic}` -> giữ lại `text`, lược bỏ TikZ/graphic gọn gàng.
 */
function stripImmini(
  input: string,
  warnings: string[]
): string {
  let out = "";
  let i = 0;

  while (i < input.length) {
    if (
      input.startsWith("\\immini", i) &&
      !isEscaped(input, i) &&
      isCommandBoundary(input, i + 7)
    ) {
      let pos = i + 7;
      const opt = readOptionalBracket(input, pos);
      if (opt) pos = opt.endIndex;
      const textGrp = readBalancedGroup(input, pos);
      const graphicGrp = textGrp
        ? readBalancedGroup(input, textGrp.endIndex)
        : null;

      if (textGrp && graphicGrp) {
        const preservedText = stripImmini(textGrp.content, warnings).trim();
        const graphicClean = graphicGrp.content.trim();
        if (graphicClean.length > 0) {
          warnings.push(
            "Đã lược bỏ hình vẽ TikZ/đồ họa trong \\immini (có thể dán ảnh thủ công)."
          );
        }
        out += preservedText;
        i = graphicGrp.endIndex;
        continue;
      }
    }

    out += input[i];
    i++;
  }

  return out;
}

function stripTikzAndGraphics(input: string, warnings: string[]): string {
  let out = input;

  // Remove \begin{tikzpicture}...\end{tikzpicture}
  const beginToken = "\\begin{tikzpicture}";
  let cursor = 0;
  let rebuilt = "";
  let removedTikz = false;

  while (cursor < out.length) {
    const startIdx = out.indexOf(beginToken, cursor);
    if (startIdx === -1) {
      rebuilt += out.slice(cursor);
      break;
    }
    if (isEscaped(out, startIdx)) {
      rebuilt += out.slice(cursor, startIdx + beginToken.length);
      cursor = startIdx + beginToken.length;
      continue;
    }
    const envEnd = findMatchingEnvironmentEnd(
      out,
      "tikzpicture",
      startIdx + beginToken.length
    );
    if (!envEnd) {
      rebuilt += out.slice(cursor);
      break;
    }
    rebuilt += out.slice(cursor, startIdx).replace(/[ \t]*\r?\n[ \t\r\n]*$/, "");
    removedTikz = true;
    const after = out.slice(envEnd.endIndex);
    const trailingMatch = /^[ \t]*\r?\n[ \t\r\n]*/.exec(after);
    if (trailingMatch) {
      const nextPos = envEnd.endIndex + trailingMatch[0].length;
      if (nextPos < out.length && rebuilt.length > 0) {
        rebuilt += "\n";
      }
      cursor = nextPos;
    } else {
      cursor = envEnd.endIndex;
    }
  }

  if (removedTikz) {
    warnings.push(
      "Đã lược bỏ hình vẽ TikZ (có thể dán ảnh minh họa từ Clipboard)."
    );
  }
  out = rebuilt;

  // Remove standalone \includegraphics[...]{...}
  let gIdx = findCommandAtTopLevel(out, "\\includegraphics", 0);
  while (gIdx !== -1) {
    let end = gIdx + "\\includegraphics".length;
    const opt = readOptionalBracket(out, end);
    if (opt) end = opt.endIndex;
    const grp = readBalancedGroup(out, end);
    if (!grp) break;
    warnings.push(
      "Đã lược bỏ lệnh \\includegraphics (có thể dán ảnh minh họa từ Clipboard)."
    );
    out = out.slice(0, gIdx) + out.slice(grp.endIndex);
    gIdx = findCommandAtTopLevel(out, "\\includegraphics", gIdx);
  }

  // Remove empty \begin{center}...\end{center} wrappers left behind
  out = out.replace(/\\begin\{center\}\s*\\end\{center\}/g, "");
  // Unwrap non-empty \begin{center}...\end{center}
  out = out.replace(/\\begin\{center\}/g, "\n").replace(/\\end\{center\}/g, "\n");

  return out;
}

function convertListEnvironments(input: string): string {
  let out = input;

  // \begin{itemchoice}...\end{itemchoice} -> a) ... b) ... c) ... d) ...
  const labels = ["a", "b", "c", "d", "e", "f"];
  const icBegin = "\\begin{itemchoice}";
  while (out.includes(icBegin)) {
    const startIdx = out.indexOf(icBegin);
    const envEnd = findMatchingEnvironmentEnd(
      out,
      "itemchoice",
      startIdx + icBegin.length
    );
    if (!envEnd) break;
    const body = out.slice(startIdx + icBegin.length, envEnd.contentEnd);
    const items = body.split(/\\itemch\b/).map((s) => s.trim()).filter(Boolean);
    const formatted = items
      .map((item, idx) => `${labels[idx] ?? idx + 1}) ${item}`)
      .join("\n");
    out = `${out.slice(0, startIdx)}\n${formatted}\n${out.slice(envEnd.endIndex)}`;
  }

  // \begin{itemize}...\end{itemize}
  const ulBegin = "\\begin{itemize}";
  while (out.includes(ulBegin)) {
    const startIdx = out.indexOf(ulBegin);
    const envEnd = findMatchingEnvironmentEnd(
      out,
      "itemize",
      startIdx + ulBegin.length
    );
    if (!envEnd) break;
    const body = out.slice(startIdx + ulBegin.length, envEnd.contentEnd);
    const items = body.split(/\\item\b/).map((s) => s.trim()).filter(Boolean);
    const formatted = items.map((item) => `- ${item}`).join("\n");
    out = `${out.slice(0, startIdx)}\n${formatted}\n${out.slice(envEnd.endIndex)}`;
  }

  // \begin{enumerate}...\end{enumerate}
  const olBegin = "\\begin{enumerate}";
  while (out.includes(olBegin)) {
    const startIdx = out.indexOf(olBegin);
    const opt = readOptionalBracket(out, startIdx + olBegin.length);
    const contentStart = opt ? opt.endIndex : startIdx + olBegin.length;
    const envEnd = findMatchingEnvironmentEnd(out, "enumerate", contentStart);
    if (!envEnd) break;
    const body = out.slice(contentStart, envEnd.contentEnd);
    const items = body.split(/\\item\b/).map((s) => s.trim()).filter(Boolean);
    const formatted = items.map((item, idx) => `${idx + 1}. ${item}`).join("\n");
    out = `${out.slice(0, startIdx)}\n${formatted}\n${out.slice(envEnd.endIndex)}`;
  }

  return out;
}

function cleanTextOutsideMath(input: string): string {
  // Split around tables too so we never inject newlines or modify HTML table markup
  const parts = input.split(/(<table class="exam-table">.*?<\/table>)/g);

  return parts
    .map((part) => {
      if (part.startsWith('<table class="exam-table">')) {
        return part;
      }

      const segments = splitByMathSegments(part);
      return segments
        .map((seg) => {
          if (seg.isMath) {
            // NEVER alter \ne, \neq, \sqrt, \frac, etc. inside math!
            return seg.text;
          }

          let txt = seg.text;
          txt = txt.replace(/\\(?:noindent|centering|allowdisplaybreaks|medskip|bigskip|smallskip)\b/g, "");
          txt = txt.replace(/\\(?:newline|linebreak)\b/g, "\n");
          // Convert line breaks \\ outside math/tables to newline
          txt = txt.replace(/\\\\(?:\*)?(?:\[[^\]]*\])?/g, "\n");
          // Normalize LaTeX non-breaking space ~
          txt = txt.replace(/(?<!\\)~/g, " ");
          // Convert \textbf/\textit/\underline outside math to safe HTML tags
          txt = convertInlineTextCommands(txt, (s) => s);
          return txt;
        })
        .join("");
    })
    .join("");
}

function normalizeWhitespaceAroundTables(input: string): string {
  let out = input.replace(/\r\n/g, "\n");
  // Trim blank lines immediately before/after tables
  out = out.replace(/[ \t]*\n{2,}(<table class="exam-table">)/g, "\n$1");
  out = out.replace(/(<\/table>)[ \t]*\n{2,}/g, "$1\n");
  // Collapse 3+ consecutive newlines in normal text
  out = out.replace(/\n{3,}/g, "\n\n");
  // Remove leading/trailing whitespace
  return out.trim();
}

function cleanLatexFragment(raw: string, warnings: string[]): string {
  let text = stripLatexComments(raw);
  text = stripImmini(text, warnings);
  text = stripTikzAndGraphics(text, warnings);
  text = convertListEnvironments(text);
  text = convertBranchCommands(text);
  text = convertTabularToHtml(text);
  text = cleanTextOutsideMath(text);
  text = normalizeWhitespaceAroundTables(text);
  return text;
}

function stripTrueMarker(optionRaw: string): { isTrue: boolean; text: string } {
  let isTrue = false;
  let text = optionRaw;

  const trueMatch = /\\True\b/.exec(text);
  if (trueMatch && !isEscaped(text, trueMatch.index)) {
    isTrue = true;
    text = text.replace(/\\True\b\s*/, "");
  }

  return { isTrue, text };
}

function normalizeShortAnswer(raw: string): string {
  let ans = stripLatexComments(raw).trim();
  // Strip outer $...$ if present
  if (ans.startsWith("$") && ans.endsWith("$") && ans.length >= 2) {
    ans = ans.slice(1, -1).trim();
  }
  // Convert Vietnamese TeX decimal comma {,} -> ,
  ans = ans.replace(/\{,\}/g, ",").replace(/\\,/g, "");
  return ans.trim();
}

function extractTitle(preambleAndBody: string): string | null {
  const titleIdx = findCommandAtTopLevel(preambleAndBody, "\\title", 0);
  if (titleIdx !== -1) {
    const grp = readBalancedGroup(preambleAndBody, titleIdx + 6);
    if (grp) {
      const cleaned = stripLatexComments(grp.content)
        .replace(/\\[a-zA-Z]+\s*/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned) return cleaned;
    }
  }

  const firstExIdx = preambleAndBody.indexOf("\\begin{ex}");
  const headerSlice =
    firstExIdx !== -1 ? preambleAndBody.slice(0, firstExIdx) : preambleAndBody;

  const sectionMatch = /\\section\*?\{([^{}]+)\}/.exec(headerSlice);
  if (sectionMatch?.[1]?.trim()) {
    return sectionMatch[1].trim();
  }

  const boldExamMatch = /\\textbf\{([^{}]*(?:ĐỀ|Đề|KIỂM TRA|Kiểm tra|THI THỬ|Thi thử)[^{}]*)\}/.exec(
    headerSlice
  );
  if (boldExamMatch?.[1]?.trim()) {
    return boldExamMatch[1].trim();
  }

  return null;
}

const MISSING_IMAGE_PAGE_REGEX = /%\[MISSING_IMAGE_PAGE_(\d+)\]/i;

const MISSING_IMAGE_TEX_PATTERN =
  /\\immini\b|\\begin\{tikzpicture\}|\\includegraphics\b|%\[MISSING_IMAGE_PAGE_\d+\]/i;

const MISSING_IMAGE_TEXT_PATTERNS: RegExp[] = [
  /hình\s*(?:vẽ\s*)?(?:bên|dưới|trên|sau|minh\s*họa|\d)/i,
  /đồ\s*thị\s*(?:là\s*đường\s*cong\s*)?như\s*hình/i,
  /như\s*hình\s*(?:vẽ|bên|dưới|trên|sau)?/i,
  /quan\s*sát\s*(?:hình|đồ\s*thị)/i,
  /hình\s*vẽ\s*(?:bên|sau|dưới|trên)?/i,
];

/**
 * Đọc số trang PDF gốc được AI đánh dấu qua chú thích `%[MISSING_IMAGE_PAGE_<N>]`.
 */
export function extractMissingImagePage(rawBlockTex?: string | null): number | null {
  if (!rawBlockTex) return null;
  const match = MISSING_IMAGE_PAGE_REGEX.exec(rawBlockTex);
  if (!match) return null;
  const page = Number.parseInt(match[1], 10);
  return Number.isInteger(page) && page >= 1 ? page : null;
}

/**
 * Phát hiện câu hỏi có nhắc tới hình vẽ / đồ thị hoặc chứa `\immini`/`tikzpicture`/`\includegraphics`
 * mà chưa có ảnh đính kèm (`image_url`).
 */
export function detectMissingImage(
  question: {
    stem: string;
    image_url: string | null;
    options?: McqOptions | TrueFalseOption[] | null;
  },
  rawBlockTex?: string | null,
): boolean {
  if (question.image_url && question.image_url.trim()) return false;

  if (rawBlockTex && MISSING_IMAGE_TEX_PATTERN.test(rawBlockTex)) {
    return true;
  }

  const optionsText = Array.isArray(question.options)
    ? question.options.map((o) => o.text).join(" ")
    : question.options
      ? `${question.options.A} ${question.options.B} ${question.options.C} ${question.options.D}`
      : "";
  const combined = `${question.stem}\n${optionsText}`;

  if (MISSING_IMAGE_TEX_PATTERN.test(combined)) {
    return true;
  }

  return MISSING_IMAGE_TEXT_PATTERNS.some((pattern) => pattern.test(combined));
}

/**
 * Trích xuất nguyên văn danh sách từng khối `\begin{ex}...\end{ex}` khớp đúng thứ tự với `parseTexExam`.
 */
export function extractRawExBlocks(rawTex: string): string[] {
  const normalizedInput = (rawTex ?? "").replace(/\r\n/g, "\n");
  const blocks: string[] = [];
  const beginToken = "\\begin{ex}";
  let cursor = 0;

  while (cursor < normalizedInput.length) {
    const startIdx = normalizedInput.indexOf(beginToken, cursor);
    if (startIdx === -1) break;
    if (isEscaped(normalizedInput, startIdx)) {
      cursor = startIdx + beginToken.length;
      continue;
    }
    const envEnd = findMatchingEnvironmentEnd(
      normalizedInput,
      "ex",
      startIdx + beginToken.length,
    );
    if (!envEnd) break;
    blocks.push(normalizedInput.slice(startIdx, envEnd.endIndex));
    cursor = envEnd.endIndex;
  }

  return blocks;
}

/**
 * Tái tạo mã `.tex` chuẩn `ex_test` từ danh sách câu hỏi hiện tại (fallback khi chưa có `source_tex`).
 */
export function reconstructTexFromQuestions(
  questions: Array<{
    part_type: QuestionPartType;
    id6_code: string | null;
    stem: string;
    options: McqOptions | TrueFalseOption[] | null;
    correct_answer: string | null;
    raw_solution: string | null;
  }>,
  title?: string,
): string {
  const lines: string[] = [];
  if (title?.trim()) {
    lines.push(`\\section*{${title.trim()}}`, "");
  }

  questions.forEach((q, idx) => {
    const idComment = q.id6_code ? `%[${q.id6_code}] Câu ${idx + 1}` : `% Câu ${idx + 1}`;
    lines.push(idComment);
    lines.push("\\begin{ex}");
    if (q.stem.trim()) {
      lines.push(q.stem.trim());
    }

    if (q.part_type === "mcq") {
      const opts =
        q.options && !Array.isArray(q.options)
          ? q.options
          : { A: "", B: "", C: "", D: "" };
      const correct = q.correct_answer?.trim().toUpperCase();
      lines.push("\\choice");
      for (const key of ["A", "B", "C", "D"] as const) {
        const prefix = correct === key ? "\\True " : "";
        lines.push(`{${prefix}${opts[key] ?? ""}}`);
      }
    } else if (q.part_type === "true_false") {
      const opts = Array.isArray(q.options) ? q.options : [];
      lines.push("\\choiceTF");
      for (const id of ["a", "b", "c", "d"] as const) {
        const item = opts.find((o) => o.id === id);
        const prefix = item?.answer ? "\\True " : "";
        lines.push(`{${prefix}${item?.text ?? ""}}`);
      }
    } else if (q.part_type === "short_answer") {
      lines.push(`\\shortans{${q.correct_answer ?? ""}}`);
    }

    if (q.raw_solution?.trim()) {
      lines.push("\\loigiai{");
      lines.push(q.raw_solution.trim());
      lines.push("}");
    }

    lines.push("\\end{ex}", "");
  });

  return lines.join("\n").trim();
}

/**
 * Parse toàn bộ đề thi `.tex` (chuẩn `ex_test`), hỗ trợ đầy đủ 4 dạng câu hỏi:
 * `mcq` (`\choice`), `true_false` (`\choiceTF`), `short_answer` (`\shortans`), và `essay`.
 */
export function parseTexExam(rawTex: string): ParsedTexExam {
  const globalWarnings: string[] = [];
  const normalizedInput = (rawTex ?? "").replace(/\r\n/g, "\n");

  if (!normalizedInput.trim()) {
    return {
      title: null,
      questions: [],
      counts: { mcq: 0, true_false: 0, short_answer: 0, essay: 0, total: 0 },
      warnings: ["Nội dung file .tex trống."],
    };
  }

  const title = extractTitle(normalizedInput);
  const questions: ParsedTexQuestion[] = [];
  const beginToken = "\\begin{ex}";
  let cursor = 0;
  let orderIndex = 0;

  while (cursor < normalizedInput.length) {
    const startIdx = normalizedInput.indexOf(beginToken, cursor);
    if (startIdx === -1) {
      break;
    }
    if (isEscaped(normalizedInput, startIdx)) {
      cursor = startIdx + beginToken.length;
      continue;
    }

    // Look for ID6 comment on the line immediately preceding \begin{ex}
    const prevContextStart = Math.max(0, startIdx - 120);
    const prevContext = normalizedInput.slice(prevContextStart, startIdx);
    const prevLines = prevContext.split("\n");
    const immediatePrefix = prevLines.slice(-2).join("\n");

    const envEnd = findMatchingEnvironmentEnd(
      normalizedInput,
      "ex",
      startIdx + beginToken.length
    );

    if (!envEnd) {
      globalWarnings.push(
        `Câu #${orderIndex + 1}: Không tìm thấy \\end{ex} tương ứng.`
      );
      break;
    }

    const rawBody = normalizedInput.slice(
      startIdx + beginToken.length,
      envEnd.contentEnd
    );
    cursor = envEnd.endIndex;
    orderIndex++;

    const qWarnings: string[] = [];

    // 1. Extract ID6 from inside the first part of rawBody (including %[2D101B]) or preceding line
    const firstChunk = rawBody.slice(0, 200);
    const id6Code = extractValidId6(firstChunk) ?? extractValidId6(immediatePrefix);
    const parsedId6 = id6Code ? parseId6(id6Code) : null;

    // 2. Strip optional [source] right after \begin{ex}
    let bodyWithoutComments = rawBody;
    const afterBeginOpt = readOptionalBracket(bodyWithoutComments, 0);
    if (afterBeginOpt) {
      bodyWithoutComments = bodyWithoutComments.slice(afterBeginOpt.endIndex);
    }

    // 3. Strip LaTeX comments AFTER extracting ID6
    bodyWithoutComments = stripLatexComments(bodyWithoutComments);

    // 4. Extract \loigiai{...} (brace-balanced)
    let rawSolution: string | null = null;
    const loigiaiIdx = findCommandAtTopLevel(bodyWithoutComments, "\\loigiai", 0);
    if (loigiaiIdx !== -1) {
      const lgGrp = readBalancedGroup(
        bodyWithoutComments,
        loigiaiIdx + "\\loigiai".length
      );
      if (lgGrp) {
        rawSolution = cleanLatexFragment(lgGrp.content, qWarnings);
        bodyWithoutComments =
          bodyWithoutComments.slice(0, loigiaiIdx) +
          bodyWithoutComments.slice(lgGrp.endIndex);
      } else {
        qWarnings.push(`Câu ${orderIndex}: Không đọc được ngoặc nhọn của \\loigiai.`);
      }
    }

    // 5. Detect question type and parse options / answer
    let partType: QuestionPartType = "essay";
    let options: McqOptions | TrueFalseOption[] | null = null;
    let correctAnswer: string | null = null;
    let stemRaw = bodyWithoutComments;

    const choiceTFIdx = findCommandAtTopLevel(bodyWithoutComments, "\\choiceTF", 0);
    const choiceIdx = findCommandAtTopLevel(bodyWithoutComments, "\\choice", 0);
    const shortAnsIdx = findCommandAtTopLevel(bodyWithoutComments, "\\shortans", 0);

    if (choiceTFIdx !== -1) {
      partType = "true_false";
      let pos = choiceTFIdx + "\\choiceTF".length;
      const optArg = readOptionalBracket(bodyWithoutComments, pos);
      if (optArg) pos = optArg.endIndex;

      const tfIds: Array<"a" | "b" | "c" | "d"> = ["a", "b", "c", "d"];
      const tfOptions: TrueFalseOption[] = [];
      let endPos = pos;

      for (let k = 0; k < 4; k++) {
        const grp = readBalancedGroup(bodyWithoutComments, endPos);
        if (!grp) {
          qWarnings.push(
            `Câu ${orderIndex}: \\choiceTF thiếu ý ${tfIds[k]}) (chỉ tìm thấy ${k}/4).`
          );
          tfOptions.push({ id: tfIds[k], text: "", answer: false });
          continue;
        }
        const { isTrue, text } = stripTrueMarker(grp.content);
        tfOptions.push({
          id: tfIds[k],
          text: cleanLatexFragment(text, qWarnings),
          answer: isTrue,
        });
        endPos = grp.endIndex;
      }

      options = tfOptions;
      correctAnswer = null;
      stemRaw =
        bodyWithoutComments.slice(0, choiceTFIdx) +
        bodyWithoutComments.slice(endPos);
    } else if (choiceIdx !== -1) {
      partType = "mcq";
      let pos = choiceIdx + "\\choice".length;
      const optArg = readOptionalBracket(bodyWithoutComments, pos);
      if (optArg) pos = optArg.endIndex;

      const mcqKeys: Array<keyof McqOptions> = ["A", "B", "C", "D"];
      const mcqOpts: McqOptions = { A: "", B: "", C: "", D: "" };
      let endPos = pos;

      for (let k = 0; k < 4; k++) {
        const grp = readBalancedGroup(bodyWithoutComments, endPos);
        if (!grp) {
          qWarnings.push(
            `Câu ${orderIndex}: \\choice thiếu phương án ${mcqKeys[k]} (chỉ tìm thấy ${k}/4).`
          );
          continue;
        }
        const { isTrue, text } = stripTrueMarker(grp.content);
        if (isTrue) {
          if (correctAnswer) {
            qWarnings.push(
              `Câu ${orderIndex}: Có nhiều hơn 1 đáp án \\True trong \\choice.`
            );
          } else {
            correctAnswer = mcqKeys[k];
          }
        }
        mcqOpts[mcqKeys[k]] = cleanLatexFragment(text, qWarnings);
        endPos = grp.endIndex;
      }

      if (!correctAnswer) {
        qWarnings.push(
          `Câu ${orderIndex}: Chưa xác định đáp án đúng (thiếu \\True).`
        );
      }

      options = mcqOpts;
      stemRaw =
        bodyWithoutComments.slice(0, choiceIdx) +
        bodyWithoutComments.slice(endPos);
    } else if (shortAnsIdx !== -1) {
      partType = "short_answer";
      let pos = shortAnsIdx + "\\shortans".length;
      const optArg = readOptionalBracket(bodyWithoutComments, pos);
      if (optArg) pos = optArg.endIndex;

      const grp = readBalancedGroup(bodyWithoutComments, pos);
      if (grp) {
        correctAnswer = normalizeShortAnswer(grp.content);
        pos = grp.endIndex;
      } else {
        qWarnings.push(
          `Câu ${orderIndex}: Không đọc được đáp án trong \\shortans.`
        );
      }

      options = null;
      stemRaw =
        bodyWithoutComments.slice(0, shortAnsIdx) +
        bodyWithoutComments.slice(pos);
    } else {
      partType = "essay";
      options = null;
      correctAnswer = null;
    }

    const stem = cleanLatexFragment(stemRaw, qWarnings);
    const solutionSteps = rawSolution
      ? splitSolutionQuick(rawSolution, partType)
      : [];
    const rawTexBlock = normalizedInput.slice(startIdx, envEnd.endIndex);
    const missingImagePage = extractMissingImagePage(rawTexBlock);
    const needsImage = detectMissingImage(
      { stem, image_url: null, options },
      rawTexBlock,
    );

    // Deduplicate identical warnings on the same question
    const uniqueWarnings = Array.from(new Set(qWarnings));

    questions.push({
      orderIndex,
      partType,
      maxPoints: DEFAULT_POINTS[partType],
      stem,
      options,
      correctAnswer,
      rawSolution: rawSolution && rawSolution.length > 0 ? rawSolution : null,
      solutionSteps,
      id6Code: parsedId6 ? parsedId6.id6 : null,
      topicCode: parsedId6 ? parsedId6.topicCode : null,
      difficulty: parsedId6 ? parsedId6.difficulty : null,
      warnings: uniqueWarnings,
      rawTex: rawTexBlock,
      needsImage,
      missingImagePage,
    });
  }

  const counts = {
    mcq: 0,
    true_false: 0,
    short_answer: 0,
    essay: 0,
    total: questions.length,
  };

  for (const q of questions) {
    counts[q.partType]++;
  }

  if (questions.length === 0) {
    globalWarnings.push("Không tìm thấy khối \\begin{ex}...\\end{ex} nào trong file.");
  }

  return {
    title,
    questions,
    counts,
    warnings: globalWarnings,
  };
}
