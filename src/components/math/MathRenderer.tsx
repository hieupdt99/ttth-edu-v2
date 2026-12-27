"use client";

import React, { useMemo } from "react";
import katex from "katex";
import { repairLatexJsonEscapes } from "@/lib/latex/repair";

const KATEX_VN_MACROS: Record<string, string> = {
  "\\tg": "\\tan",
  "\\cotg": "\\cot",
  "\\arctg": "\\arctan",
  "\\arccotg": "\\operatorname{arccot}",
  "\\R": "\\mathbb{R}",
  "\\N": "\\mathbb{N}",
  "\\Z": "\\mathbb{Z}",
  "\\Q": "\\mathbb{Q}",
};

export interface MathRendererProps {
  content: string;
  className?: string;
}

const ALLOWED_TAGS = new Set([
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "colgroup",
  "col",
  "strong",
  "em",
  "b",
  "i",
  "u",
  "sup",
  "sub",
  "br",
]);

const VOID_TAGS = new Set(["br", "col"]);

const ALLOWED_ATTRS = new Set(["class", "colspan", "rowspan"]);

const BLOCK_TAGS = new Set(["table", "thead", "tbody", "tr", "colgroup"]);

interface HtmlElementNode {
  type: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
}

interface HtmlTextNode {
  type: "text";
  value: string;
}

type HtmlNode = HtmlElementNode | HtmlTextNode;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, "\u00a0")
    .replace(/&amp;/g, "&");
}

function sanitizeAttrs(rawAttrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;

  while ((match = attrRegex.exec(rawAttrStr)) !== null) {
    const name = match[1].toLowerCase();
    if (!ALLOWED_ATTRS.has(name)) continue;
    const rawVal = match[2] ?? match[3] ?? match[4] ?? "";

    if (name === "class") {
      const safeClasses = rawVal
        .split(/\s+/)
        .filter((token) => /^[a-zA-Z0-9_-]+$/.test(token))
        .join(" ");
      if (safeClasses) {
        attrs.className = safeClasses;
      }
    } else if (name === "colspan" || name === "rowspan") {
      const parsed = parseInt(rawVal, 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100) {
        attrs[name === "colspan" ? "colSpan" : "rowSpan"] = String(parsed);
      }
    }
  }

  return attrs;
}

/**
 * Pure-TS HTML tokenizer/tree builder (an toàn cho SSR + hydration, không dùng DOMParser).
 * Chỉ giữ lại các thẻ bảng/inline an toàn và các thuộc tính class, colspan, rowspan.
 */
function parseSafeHtml(html: string, respectMathDelimiters = false): HtmlNode[] {
  const root: HtmlElementNode = {
    type: "element",
    tag: "root",
    attrs: {},
    children: [],
  };
  const stack: HtmlElementNode[] = [root];
  const tagRegex = /<!--[\s\S]*?-->|<\/?\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  // Precompute exact math spans when requested so e.g. $a<b>c$ or \(a<b>c\) is never parsed as <b>
  const mathRanges: Array<[number, number]> = [];
  if (respectMathDelimiters) {
    const segs = tokenizeMath(html);
    for (const seg of segs) {
      if (seg.type === "inline-math" || seg.type === "display-math") {
        mathRanges.push([seg.start, seg.end]);
      }
    }
  }

  const isInsideMath = (index: number): boolean => {
    for (const [start, end] of mathRanges) {
      if (index >= start && index < end) return true;
    }
    return false;
  };

  while ((match = tagRegex.exec(html)) !== null) {
    if (respectMathDelimiters && isInsideMath(match.index)) {
      continue;
    }

    if (match.index > lastIndex) {
      const textVal = html.slice(lastIndex, match.index);
      if (textVal) {
        stack[stack.length - 1].children.push({
          type: "text",
          value: textVal,
        });
      }
    }

    const fullTag = match[0];
    if (fullTag.startsWith("<!--")) {
      lastIndex = tagRegex.lastIndex;
      continue;
    }

    const tagName = match[1].toLowerCase();
    const isClosing = fullTag.startsWith("</");
    const isSelfClosing = fullTag.endsWith("/>") || VOID_TAGS.has(tagName);
    const rawAttrs = match[2] ?? "";

    if (!ALLOWED_TAGS.has(tagName)) {
      // Strip disallowed tags safely without executing anything
      lastIndex = tagRegex.lastIndex;
      continue;
    }

    if (isClosing) {
      // Pop back to the matching opening tag if present
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === tagName) {
          stack.length = i;
          break;
        }
      }
    } else {
      const node: HtmlElementNode = {
        type: "element",
        tag: tagName,
        attrs: sanitizeAttrs(rawAttrs),
        children: [],
      };
      stack[stack.length - 1].children.push(node);
      if (!isSelfClosing) {
        stack.push(node);
      }
    }

    lastIndex = tagRegex.lastIndex;
  }

  if (lastIndex < html.length) {
    const tail = html.slice(lastIndex);
    if (tail) {
      stack[stack.length - 1].children.push({
        type: "text",
        value: tail,
      });
    }
  }

  return root.children;
}

function isEscapedChar(str: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && str[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

interface MathSegment {
  type: "text" | "inline-math" | "display-math";
  value: string;
  start: number;
  end: number;
}

function tokenizeMath(input: string): MathSegment[] {
  const segments: MathSegment[] = [];
  let textStart = 0;
  let i = 0;

  const pushText = (end: number) => {
    if (end > textStart) {
      segments.push({
        type: "text",
        value: input.slice(textStart, end),
        start: textStart,
        end,
      });
    }
  };

  while (i < input.length) {
    // Display math: $$...$$
    if (input[i] === "$" && input[i + 1] === "$" && !isEscapedChar(input, i)) {
      let j = i + 2;
      let closeIdx = -1;
      while (j < input.length - 1) {
        if (
          input[j] === "$" &&
          input[j + 1] === "$" &&
          !isEscapedChar(input, j)
        ) {
          closeIdx = j;
          break;
        }
        j++;
      }
      if (closeIdx !== -1) {
        pushText(i);
        segments.push({
          type: "display-math",
          value: input.slice(i + 2, closeIdx),
          start: i,
          end: closeIdx + 2,
        });
        i = closeIdx + 2;
        textStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Inline math: $...$
    if (input[i] === "$" && !isEscapedChar(input, i)) {
      let j = i + 1;
      let closeIdx = -1;
      while (j < input.length) {
        if (input[j] === "$" && !isEscapedChar(input, j)) {
          closeIdx = j;
          break;
        }
        j++;
      }
      if (closeIdx !== -1) {
        pushText(i);
        segments.push({
          type: "inline-math",
          value: input.slice(i + 1, closeIdx),
          start: i,
          end: closeIdx + 1,
        });
        i = closeIdx + 1;
        textStart = i;
        continue;
      }
      i++;
      continue;
    }

    // Display math: \[...\]
    if (input.startsWith("\\[", i) && !isEscapedChar(input, i)) {
      let j = i + 2;
      let closeIdx = -1;
      while (j < input.length - 1) {
        if (input.startsWith("\\]", j) && !isEscapedChar(input, j)) {
          closeIdx = j;
          break;
        }
        j++;
      }
      if (closeIdx !== -1) {
        pushText(i);
        segments.push({
          type: "display-math",
          value: input.slice(i + 2, closeIdx),
          start: i,
          end: closeIdx + 2,
        });
        i = closeIdx + 2;
        textStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Inline math: \(...\)
    if (input.startsWith("\\(", i) && !isEscapedChar(input, i)) {
      let j = i + 2;
      let closeIdx = -1;
      while (j < input.length - 1) {
        if (input.startsWith("\\)", j) && !isEscapedChar(input, j)) {
          closeIdx = j;
          break;
        }
        j++;
      }
      if (closeIdx !== -1) {
        pushText(i);
        segments.push({
          type: "inline-math",
          value: input.slice(i + 2, closeIdx),
          start: i,
          end: closeIdx + 2,
        });
        i = closeIdx + 2;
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

function renderKatexHtml(latex: string, displayMode: boolean): string {
  return katex.renderToString(latex, {
    displayMode,
    throwOnError: false,
    strict: "ignore",
    macros: { ...KATEX_VN_MACROS },
  });
}

function renderTextWithLineBreaks(
  text: string,
  keyPrefix: string
): React.ReactNode[] {
  const unescapedDollar = text.replace(/\\\$/g, "$");
  const lines = unescapedDollar.split("\n");
  const nodes: React.ReactNode[] = [];

  lines.forEach((line, idx) => {
    if (idx > 0) {
      nodes.push(<br key={`${keyPrefix}-br-${idx}`} />);
    }
    if (line.length > 0) {
      nodes.push(line);
    }
  });

  return nodes;
}

function renderMathAndText(
  rawText: string,
  keyPrefix: string,
  options: { allowLineBreaks: boolean; decodeEntities: boolean }
): React.ReactNode[] {
  const source = options.decodeEntities ? decodeHtmlEntities(rawText) : rawText;
  const segments = tokenizeMath(source);
  const out: React.ReactNode[] = [];

  segments.forEach((seg, idx) => {
    const key = `${keyPrefix}-m-${idx}`;
    if (seg.type === "display-math") {
      const html = renderKatexHtml(seg.value, true);
      out.push(
        <div
          key={key}
          className="math-display-scroll"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    } else if (seg.type === "inline-math") {
      const html = renderKatexHtml(seg.value, false);
      out.push(
        <span
          key={key}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    } else {
      let txt = seg.value;
      // Avoid extra blank lines right before/after display math blocks
      if (idx > 0 && segments[idx - 1].type === "display-math") {
        txt = txt.replace(/^[ \t]*\n/, "");
      }
      if (
        idx < segments.length - 1 &&
        segments[idx + 1].type === "display-math"
      ) {
        txt = txt.replace(/\n[ \t]*$/, "");
      }

      if (options.allowLineBreaks) {
        out.push(...renderTextWithLineBreaks(txt, key));
      } else {
        out.push(txt.replace(/\\\$/g, "$"));
      }
    }
  });

  return out;
}

function renderSafeHtmlNodes(
  nodes: HtmlNode[],
  keyPrefix: string,
  inTableContext: boolean,
  decodeEntities: boolean
): React.ReactNode[] {
  const rendered: React.ReactNode[] = [];

  nodes.forEach((node, idx) => {
    const key = `${keyPrefix}-h-${idx}`;

    if (node.type === "text") {
      // Never inject text whitespace / <br> directly between table structure tags
      if (inTableContext) {
        if (!node.value.trim()) {
          return;
        }
      }
      rendered.push(
        ...renderMathAndText(node.value, key, {
          allowLineBreaks: !inTableContext,
          decodeEntities,
        })
      );
      return;
    }

    const { tag, attrs, children } = node;
    const isBlockTableNode = BLOCK_TAGS.has(tag);

    const reactProps: Record<string, unknown> = { key };
    if (attrs.className) reactProps.className = attrs.className;
    if (attrs.colSpan) reactProps.colSpan = Number(attrs.colSpan);
    if (attrs.rowSpan) reactProps.rowSpan = Number(attrs.rowSpan);

    if (tag === "table") {
      const tableClass = attrs.className
        ? `exam-table ${attrs.className}`.trim()
        : "exam-table";
      // Deduplicate class name if already exam-table
      const uniqueClass = Array.from(new Set(tableClass.split(/\s+/))).join(" ");
      rendered.push(
        <div key={`${key}-wrap`} className="my-3 overflow-x-auto">
          <table className={uniqueClass}>
            {renderSafeHtmlNodes(children, key, true, true)}
          </table>
        </div>
      );
      return;
    }

    if (VOID_TAGS.has(tag)) {
      if (tag === "br" && inTableContext) {
        return;
      }
      rendered.push(React.createElement(tag, reactProps));
      return;
    }

    const childInTableContext =
      isBlockTableNode && tag !== "th" && tag !== "td";
    rendered.push(
      React.createElement(
        tag,
        reactProps,
        renderSafeHtmlNodes(children, key, childInTableContext, decodeEntities)
      )
    );
  });

  return rendered;
}

function normalizeTableBoundaries(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]*\n+(?=\s*<table\b)/gi, "")
    .replace(/(<\/table>)[ \t]*\n+/gi, "$1");
}

function splitTopLevelTables(
  input: string
): Array<{ type: "table" | "content"; value: string }> {
  const parts: Array<{ type: "table" | "content"; value: string }> = [];
  const tableRegex = /<table\b[^>]*>[\s\S]*?<\/table>/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tableRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      parts.push({
        type: "content",
        value: input.slice(lastIndex, match.index),
      });
    }
    // Strip any newlines or <br> inside the table block defensively
    const compactTable = match[0]
      .replace(/\r?\n+/g, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/>\s+</g, "><");
    parts.push({ type: "table", value: compactTable });
    lastIndex = tableRegex.lastIndex;
  }

  if (lastIndex < input.length) {
    parts.push({ type: "content", value: input.slice(lastIndex) });
  }

  return parts;
}

export function MathRenderer({ content, className }: MathRendererProps) {
  const rendered = useMemo(() => {
    if (!content) return null;

    const repaired = repairLatexJsonEscapes(content);
    const normalized = normalizeTableBoundaries(repaired);
    const parts = splitTopLevelTables(normalized);
    const nodes: React.ReactNode[] = [];

    parts.forEach((part, idx) => {
      const key = `mr-${idx}`;
      if (part.type === "table") {
        const parsedNodes = parseSafeHtml(part.value, true);
        nodes.push(...renderSafeHtmlNodes(parsedNodes, key, true, true));
      } else {
        // Trim stray leading/trailing newlines adjacent to tables
        let textPart = part.value;
        if (idx > 0 && parts[idx - 1].type === "table") {
          textPart = textPart.replace(/^(?:\s|<br\s*\/?>)+/i, "");
        }
        if (idx < parts.length - 1 && parts[idx + 1].type === "table") {
          textPart = textPart.replace(/(?:\s|<br\s*\/?>)+$/i, "");
        }
        if (!textPart) return;

        // If textPart contains inline safe HTML tags (strong, em, b, i, u, sup, sub, br),
        // parse them through the safe HTML tree builder while preserving math spans.
        const hasInlineHtml = /<\/?(?:strong|em|b|i|u|sup|sub|br)\b[^>]*>/i.test(
          textPart
        );
        if (hasInlineHtml) {
          const parsedNodes = parseSafeHtml(textPart, true);
          nodes.push(...renderSafeHtmlNodes(parsedNodes, key, false, false));
        } else {
          nodes.push(
            ...renderMathAndText(textPart, key, {
              allowLineBreaks: true,
              decodeEntities: false,
            })
          );
        }
      }
    });

    return nodes;
  }, [content]);

  if (!content) return null;

  return <div className={className}>{rendered}</div>;
}

export default MathRenderer;
