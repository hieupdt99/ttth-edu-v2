export const USERNAME_REGEX = /^[a-z0-9][a-z0-9._-]{1,49}$/;
export const MAX_LOGIN_IDENTIFIER_LENGTH = 120;
export const MAX_LOGIN_PASSWORD_LENGTH = 128;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidUsername(username: string): boolean {
  return USERNAME_REGEX.test(username);
}

export function studentUsernameToEmail(username: string): string {
  return `${normalizeUsername(username)}@ttth.edu.vn`;
}

export function stripVietnameseDiacritics(input: string): string {
  return input
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Chuẩn hóa tên lớp thành mã lớp ngắn gọn:
 * "Toán 12N" -> "12n", "Lớp 10H" -> "10h", "Toán lớp 11A1" -> "11a1"
 */
export function classNameToCode(className: string): string {
  const cleaned = stripVietnameseDiacritics(className)
    .toLowerCase()
    .trim()
    .replace(/^(?:(?:toan|lop)\s+)+/i, "")
    .replace(/[^a-z0-9]+/g, "");
  return cleaned;
}

/**
 * Lấy chữ cái đầu của từng từ trong họ và tên sau khi chuẩn hóa bỏ dấu:
 * "Nguyễn Văn Vinh" -> "nvv", "Đặng Minh Đức" -> "dmd"
 */
export function fullNameToInitials(fullName: string): string {
  const cleaned = stripVietnameseDiacritics(fullName)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s]+/g, " ");
  const parts = cleaned.split(/\s+/).filter(Boolean);
  return parts.map((p) => p[0]).join("");
}

/**
 * Sinh username cơ sở theo quy tắc: <ma_lop>-<viet_tat_ho_ten>
 * VD: Nguyễn Văn Vinh (Toán 12N) -> "12n-nvv"
 */
export function generateBaseStudentUsername(
  className: string,
  fullName: string,
): string {
  const initials = fullNameToInitials(fullName);
  if (!initials) return "";
  const classCode = classNameToCode(className);
  if (!classCode) return initials;
  return `${classCode}-${initials}`;
}

/**
 * Chống trùng tự động bằng hậu tố số tăng dần:
 * "12n-nvv" -> "12n-nvv2" -> "12n-nvv3" ...
 */
export function deduplicateUsername(base: string, used: Set<string>): string {
  const normalizedBase = normalizeUsername(base);
  if (!normalizedBase) return "";
  if (!used.has(normalizedBase)) return normalizedBase;
  let n = 2;
  while (used.has(`${normalizedBase}${n}`)) {
    n += 1;
  }
  return `${normalizedBase}${n}`;
}
