import "server-only";
import { database } from "./db";
import { ApiError, fields, object } from "./http";

export interface ServerProfile {
  name: string;
  openingTime: string;
  closingTime: string;
  whatsappNumber: string;
  onboardingComplete: boolean;
  updatedAt: string;
}

const KEY = "store_profile";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
let ready: Promise<void> | undefined;

/* Separate from schema_ready_v1 so existing databases get the table on first use. */
async function db() {
  const client = await database();
  ready ??= client.execute(`CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL CHECK(json_valid(value) AND json_type(value) = 'object'),
    updated_at TEXT NOT NULL
  )`).then(() => undefined).catch((error) => { ready = undefined; throw error; });
  await ready;
  return client;
}

export async function getProfile(): Promise<ServerProfile | null> {
  const res = await (await db()).execute({ sql: "SELECT value FROM settings WHERE key=?", args: [KEY] });
  if (!res.rows.length) return null;
  return JSON.parse(String(res.rows[0].value)) as ServerProfile;
}

export async function saveProfile(raw: unknown): Promise<ServerProfile> {
  const body = object(raw);
  fields(body, ["name", "openingTime", "closingTime", "whatsappNumber", "onboardingComplete", "completedAt"]);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 100) throw new ApiError(400, "name wajib diisi, maksimal 100 karakter");
  for (const k of ["openingTime", "closingTime"] as const) {
    if (typeof body[k] !== "string" || !TIME.test(body[k] as string)) throw new ApiError(400, `${k} harus format HH:MM`);
  }
  const wa = body.whatsappNumber ?? "";
  if (typeof wa !== "string" || wa.length > 30) throw new ApiError(400, "whatsappNumber maksimal 30 karakter");
  const profile: ServerProfile = {
    name, openingTime: body.openingTime as string, closingTime: body.closingTime as string,
    whatsappNumber: wa.trim(), onboardingComplete: body.onboardingComplete !== false, updatedAt: new Date().toISOString(),
  };
  await (await db()).execute({
    sql: "INSERT INTO settings(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
    args: [KEY, JSON.stringify(profile), profile.updatedAt],
  });
  return profile;
}
