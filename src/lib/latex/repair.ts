function isEscaped(str: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && str[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

const BACKSPACE_CMD_REGEX =
  /\u0008(egin|eta|ar|inom|oxed|ig[glr]*|ullet|ackslash|oldsymbol|f|m)(?![a-zA-Z])/g;
const FORMFEED_CMD_REGEX = /\u000C(rac|orall|lat|rown)(?![a-zA-Z])/g;
const CR_CMD_REGEX =
  /\r(ightarrow|ight|Rightarrow|ho|angle|ceil|floor)(?![a-zA-Z])/g;
const TAB_CMD_REGEX =
  /\t(ext[a-z]*|imes|o|an|heta|riangle[a-z]*|au|ilde|op|g)(?![a-zA-Z])/g;
const LF_CMD_REGEX =
  /\r?\n(eq|otin|ot|abla|u|leq|geq|mid|parallel|subseteq|supseteq|subset|supset)(?![a-zA-Z])/g;
const LF_NE_INLINE_REGEX = /\r?\ne(?![a-zA-Z])/g;
const LF_NE_DISPLAY_REGEX = /([^\s\\&])\r?\ne(?![a-zA-Z])/g;

function repairInsideMath(mathContent: string, isDisplay: boolean): string {
  if (!mathContent) return mathContent;

  let out = mathContent;
  out = out.replace(BACKSPACE_CMD_REGEX, (_m, cmd: string) => `\\b${cmd}`);
  out = out.replace(FORMFEED_CMD_REGEX, (_m, cmd: string) => `\\f${cmd}`);
  out = out.replace(CR_CMD_REGEX, (_m, cmd: string) => `\\r${cmd}`);
  out = out.replace(TAB_CMD_REGEX, (_m, cmd: string) => `\\t${cmd}`);
  out = out.replace(LF_CMD_REGEX, (_m, cmd: string) => `\\n${cmd}`);

  if (isDisplay) {
    // In display math (e.g. aligned), only restore \ne when not at the start of a fresh line / after \\ or &
    out = out.replace(LF_NE_DISPLAY_REGEX, (_m, prev: string) => `${prev}\\ne`);
  } else {
    out = out.replace(LF_NE_INLINE_REGEX, () => "\\ne");
  }

  return out;
}

/**
 * Tự động phát hiện và khôi phục các lệnh LaTeX bị `JSON.parse` nuốt dấu `\`
 * (biến thành `\u0008`, `\u000C`, `\r`, `\t`, `\n`), **chỉ bên trong vùng công thức**
 * (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`).
 *
 * Ví dụ: `$x-5\neq 0$` bị nuốt thành `$x-5\neq 0$` (`x-5` + LF + `eq 0`) sẽ được
 * khôi phục an toàn thành `$x-5\neq 0$`.
 */
export function repairLatexJsonEscapes(input: string): string {
  if (!input) return input;
  // Fast path: no control characters that JSON escape swallowing produces
  if (!/[\u0008\u000C\r\t\n]/.test(input)) {
    return input;
  }

  let out = "";
  let textStart = 0;
  let i = 0;

  const flushText = (end: number) => {
    if (end > textStart) {
      out += input.slice(textStart, end);
    }
  };

  while (i < input.length) {
    // Display math: $$...$$
    if (input[i] === "$" && input[i + 1] === "$" && !isEscaped(input, i)) {
      let j = i + 2;
      let closeIdx = -1;
      while (j < input.length - 1) {
        if (input[j] === "$" && input[j + 1] === "$" && !isEscaped(input, j)) {
          closeIdx = j;
          break;
        }
        j++;
      }
      if (closeIdx !== -1) {
        flushText(i);
        const body = input.slice(i + 2, closeIdx);
        out += `$$${repairInsideMath(body, true)}$$`;
        i = closeIdx + 2;
        textStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Inline math: $...$
    if (input[i] === "$" && !isEscaped(input, i)) {
      let j = i + 1;
      let closeIdx = -1;
      while (j < input.length) {
        if (input[j] === "$" && !isEscaped(input, j)) {
          closeIdx = j;
          break;
        }
        j++;
      }
      if (closeIdx !== -1) {
        flushText(i);
        const body = input.slice(i + 1, closeIdx);
        out += `$${repairInsideMath(body, false)}$`;
        i = closeIdx + 1;
        textStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    // Display math: \[...\]
    if (input.startsWith("\\[", i) && !isEscaped(input, i)) {
      let j = i + 2;
      let closeIdx = -1;
      while (j < input.length - 1) {
        if (input.startsWith("\\]", j) && !isEscaped(input, j)) {
          closeIdx = j;
          break;
        }
        j++;
      }
      if (closeIdx !== -1) {
        flushText(i);
        const body = input.slice(i + 2, closeIdx);
        out += `\\[${repairInsideMath(body, true)}\\]`;
        i = closeIdx + 2;
        textStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Inline math: \(...\)
    if (input.startsWith("\\(", i) && !isEscaped(input, i)) {
      let j = i + 2;
      let closeIdx = -1;
      while (j < input.length - 1) {
        if (input.startsWith("\\)", j) && !isEscaped(input, j)) {
          closeIdx = j;
          break;
        }
        j++;
      }
      if (closeIdx !== -1) {
        flushText(i);
        const body = input.slice(i + 2, closeIdx);
        out += `\\(${repairInsideMath(body, false)}\\)`;
        i = closeIdx + 2;
        textStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    i++;
  }

  flushText(input.length);
  return out;
}

/**
 * Đệ quy áp dụng `repairLatexJsonEscapes` lên mọi chuỗi bên trong JSON object/array.
 * An toàn với mọi trường dữ liệu vì chỉ chỉnh sửa bên trong vùng `$...$`/`$$...$$`/`\(...\)`/`\[...\]`.
 */
export function repairLatexDeep<T>(value: T): T {
  if (typeof value === "string") {
    return repairLatexJsonEscapes(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => repairLatexDeep(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = repairLatexDeep(v);
    }
    return out as T;
  }
  return value;
}
