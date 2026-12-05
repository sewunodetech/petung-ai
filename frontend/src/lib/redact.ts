/**
 * Stateless one-way PII redaction for transcripts, LLM inputs, and receipt text.
 * Designed to scrub sensitive personal/financial identifiers without touching
 * warung order quantities, rupiah prices, menu names, or dates.
 */

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const NPWP_RE = /(?<!\d)\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}(?!\d)/g;

// Indonesian mobile numbers: 08xx / +628xx / 628xx with 8..12 trailing digits (total 10..14 digits).
const ID_MOBILE_RE = /(?<!\d)(?:\+?62[\s.-]?|0)8(?:[\s.-]?\d){8,12}(?!\d)/g;

// Indonesian landline numbers with explicit area-code parentheses or separator, e.g. (021) 555-1234, 021-5551234, 0274-512345.
const ID_LANDLINE_RE = /(?<!\d)(?:\(0[2-7]\d{1,2}\)\s?\d{3,4}[\s-]?\d{3,4}|0[2-7]\d{1,2}-\d{6,8}|0[2-7]\d{1,2}[\s-]\d{3,4}[\s-]\d{3,4})(?!\d)/g;

// 16-digit card or NIK written in 4x4 groups (e.g. 4532-1234-5678-9012 or 4532 1234 5678 9012).
const CARD_OR_NIK_GROUPED_RE = /(?<!\d)\d{4}(?:[\s-]\d{4}){3}(?!\d)/g;

// Explicit OTP / PIN codes (4..8 digits, optionally space/dash separated).
const OTP_PIN_RE = /\b(kode\s+otp|otp|pin|passcode)(nya)?\b((?:\s+|[:\-]\s*)(?:(?:nya|adalah)(?:\s+|[:\-]\s*))?)(\d(?:[\s-]?\d){3,7})(?!\d)/gi;

// Explicit account / ID keywords followed by spaced/dashed digits (8..20 digits total).
const LABELED_ID_RE = /\b(no\.?\s*rek(?:ening)?|norek|rekening|nik|ktp|npwp|no\.?\s*kartu|virtual\s+account|va)(nya)?\b((?:\s+|[:\-]\s*)(?:(?:nya|ke|nomor|bca|bri|bni|mandiri|bsi|cimb|permata|danamon|btn|seabank|jago)(?:\s+|[:\-]\s*)){0,3})(\d(?:[\s-]?\d){7,19})(?!\d)/gi;

// Contiguous 10..20 digit identifiers (bank account, NIK, unformatted NPWP, card number, meter ID).
const LONG_DIGITS_RE = /(?<!\d)\d{10,20}(?!\d)/g;

export function redactPii(input: string): string {
  if (!input) return input;
  return input
    .replace(EMAIL_RE, "[EMAIL]")
    .replace(NPWP_RE, "[NPWP]")
    .replace(ID_MOBILE_RE, "[TELEPON]")
    .replace(ID_LANDLINE_RE, "[TELEPON]")
    .replace(CARD_OR_NIK_GROUPED_RE, "[NOMOR]")
    .replace(OTP_PIN_RE, (_m, label: string, suffix: string | undefined, sep: string) => `${label}${suffix ?? ""}${sep}[KODE]`)
    .replace(LABELED_ID_RE, (_m, label: string, suffix: string | undefined, sep: string) => `${label}${suffix ?? ""}${sep}[NOMOR]`)
    .replace(LONG_DIGITS_RE, "[NOMOR]");
}
