import "server-only";
import { randomBytes } from "node:crypto";

export const DAY_MS = 86_400_000;

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString("hex")}`;
}

/** Voucher/referral codes ignore case and all whitespace. */
export function normalizeCode(raw: unknown): string {
  return String(raw ?? "").replace(/\s+/g, "").toUpperCase();
}

export function isValidCode(code: string): boolean {
  return /^[A-Z0-9_-]{2,64}$/.test(code);
}

/** Admin date input: YYYY-MM-DD means start/end of that day in WIB (UTC+7). */
export function normalizeBoundary(raw: unknown, edge: "start" | "end"): string {
  if (typeof raw !== "string") return "";
  const value = raw.trim();
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const time = edge === "start" ? "00:00:00.000" : "23:59:59.999";
    const ms = Date.parse(`${value}T${time}+07:00`);
    if (!Number.isFinite(ms)) return "";
    return new Date(ms).toISOString();
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

export function maskEmail(email: string | null | undefined): string {
  const value = String(email ?? "").trim();
  if (!value) return "";
  const at = value.lastIndexOf("@");
  if (at <= 0) return maskGeneric(value);
  const local = value.slice(0, at);
  const domain = value.slice(at);
  const keep = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, keep)}***${domain}`;
}

export function maskPhone(phone: string | null | undefined): string {
  const value = String(phone ?? "").trim();
  if (!value) return "";
  const digits = value.replace(/\D+/g, "");
  if (digits.length < 6) return maskGeneric(value);
  return `${digits.slice(0, 4)}****${digits.slice(-2)}`;
}

function maskGeneric(value: string): string {
  if (value.length <= 2) return "***";
  return `${value.slice(0, 2)}***`;
}

export function remainingDays(endsAt: string | number | null | undefined, now = Date.now()): number {
  const end = typeof endsAt === "number" ? endsAt : Date.parse(String(endsAt ?? ""));
  if (!Number.isFinite(end) || end <= now) return 0;
  return Math.ceil((end - now) / DAY_MS);
}
