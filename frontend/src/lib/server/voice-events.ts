import "server-only";
import { createHash } from "node:crypto";
import { database } from "./db";
import { ApiError, errorResponse, fields, json, readJSON } from "./http";
import { redactPii } from "../redact";
import { outcomes } from "../voice-events";
import { serializeWrite } from "./store";
import { resolveStoreContext } from "./tenancy";
import { assertAccessAllowed } from "./growth/access";

const ttl = 7 * 86400000;
let windowStart = 0;
let requests = 0;
let ready: Promise<void> | undefined;
export async function ensureVoiceEvents() {
  const db = await database();
  ready ??= (async () => {
    await db.execute(`CREATE TABLE IF NOT EXISTS voice_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      device TEXT NOT NULL, id TEXT NOT NULL, created_at INTEGER NOT NULL,
      stage TEXT NOT NULL CHECK(stage IN ('stt','batch')),
      status TEXT NOT NULL CHECK(status IN ('transcribed','filtered','ignored','failed','pending','confirmed','duplicate')),
      payload TEXT NOT NULL CHECK(json_valid(payload) AND json_type(payload)='object'),
      correction TEXT NOT NULL DEFAULT '', corrected_at INTEGER,
      store_id TEXT NOT NULL DEFAULT '', user_id TEXT NOT NULL DEFAULT '',
      UNIQUE(device,id))`);
    const cols = new Set((await db.execute("PRAGMA table_info(voice_events)")).rows.map((row) => String(row.name)));
    if (!cols.has("store_id")) await db.execute("ALTER TABLE voice_events ADD COLUMN store_id TEXT NOT NULL DEFAULT ''");
    if (!cols.has("user_id")) await db.execute("ALTER TABLE voice_events ADD COLUMN user_id TEXT NOT NULL DEFAULT ''");
    await db.batch([
      "CREATE INDEX IF NOT EXISTS voice_events_device ON voice_events(device,seq DESC)",
      "CREATE INDEX IF NOT EXISTS voice_events_expiry ON voice_events(created_at)",
      "CREATE INDEX IF NOT EXISTS voice_events_store ON voice_events(store_id, device, seq DESC)",
    ], "write");
  })().catch((error) => { ready = undefined; throw error; });
  await ready;
  return db;
}

function invalid(): never { throw new ApiError(400, "Data riwayat tidak valid"); }
function identifier(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{8,90}$/.test(value)) invalid();
  return value;
}
function clean(value: unknown, limit: number) {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > limit) invalid();
  return redactPii(value.trim()).slice(0, limit);
}
function ms(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 3600000) invalid();
  return value;
}
function payload(body: Record<string, unknown>) {
  fields(body, ["id","status","stage","raw","transcript","summary","reason","provider","vad","durationMs","latencyMs","clips","cut","interpretation"]);
  const { status, stage, clips = [] } = body;
  if (stage !== "batch" && stage !== "stt") invalid();
  if (typeof status !== "string" || !Object.hasOwn(outcomes, status)) invalid();
  if (!Array.isArray(clips) || clips.length > 100) invalid();
  if (body.cut !== undefined && !["pause","limit","stop"].includes(String(body.cut))) invalid();
  return [identifier(body.id), stage, status, JSON.stringify({
    raw: clean(body.raw, 4000), transcript: clean(body.transcript, 4000), summary: clean(body.summary, 1000),
    reason: clean(body.reason, 160), provider: clean(body.provider, 80), vad: clean(body.vad, 24),
    durationMs: ms(body.durationMs), latencyMs: ms(body.latencyMs), clips: clips.map(identifier),
    cut: clean(body.cut, 10), interpretation: clean(body.interpretation, 1500),
  })] as const;
}

export async function voiceEvents(req: Request) {
  try {
    const ctx = await resolveStoreContext(req);
    await assertAccessAllowed(ctx, req.method === "GET" ? "read" : "write");
    const url = new URL(req.url);
    const key = req.headers.get("x-voice-key") || "";
    const origin = req.headers.get("origin");
    const site = req.headers.get("sec-fetch-site");
    if ((origin && origin !== url.origin) || (site && !["same-origin","none"].includes(site))
      || !/^[a-f0-9]{64}$/.test(key)) throw new ApiError(403, "Akses riwayat ditolak");
    const device = createHash("sha256").update(`${ctx.storeId}:${ctx.userId}:${key}`).digest("hex");
    const now = Date.now();
    // Bound aggregate API load even when a caller rotates the browser key.
    if (now - windowStart >= 60_000) { windowStart = now; requests = 0; }
    if (++requests > 600) throw new ApiError(429, "Terlalu banyak permintaan riwayat", "60");
    const db = await ensureVoiceEvents();
    const prune = { sql: "DELETE FROM voice_events WHERE created_at <= ?", args: [now - ttl] };
    if (req.method === "GET") {
      const before = Number(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER);
      if (!Number.isSafeInteger(before) || before < 1) invalid();
      const [, rows] = await serializeWrite(() => db.batch([prune, {
        sql: "SELECT seq,id,created_at,stage,status,payload,correction FROM voice_events WHERE store_id=? AND user_id=? AND device=? AND seq<? ORDER BY seq DESC LIMIT 21",
        args: [ctx.storeId, ctx.userId, device, before],
      }], "write"));
      const events = rows.rows.slice(0, 20).map(r => ({
        ...JSON.parse(String(r.payload)), id: r.id, stage: r.stage, status: r.status,
        createdAt: Number(r.created_at), correction: r.correction,
      }));
      return json({ events, next: rows.rows.length > 20 ? Number(rows.rows[19].seq) : undefined });
    }
    if (req.method === "DELETE") {
      await serializeWrite(() => db.execute({
        sql: "DELETE FROM voice_events WHERE store_id=? AND user_id=? AND device=?",
        args: [ctx.storeId, ctx.userId, device],
      }));
      return json({ events: [] });
    }
    const body = await readJSON(req);
    if (req.method === "PATCH") {
      fields(body, ["id", "correction"]);
      const correction = clean(body.correction, 1500);
      if (!correction) invalid();
      const result = await serializeWrite(() => db.execute({
        sql: "UPDATE voice_events SET correction=?,corrected_at=? WHERE store_id=? AND user_id=? AND device=? AND id=? AND created_at>?",
        args: [correction, now, ctx.storeId, ctx.userId, device, identifier(body.id), now - ttl],
      }));
      if (!result.rowsAffected) throw new ApiError(404, "Riwayat tidak ditemukan");
      return json({ correction });
    }
    if (req.method !== "POST") invalid();
    const data = payload(body);
    await serializeWrite(() => db.batch([prune, {
      sql: `INSERT INTO voice_events(store_id,user_id,device,created_at,id,stage,status,payload) VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(device,id) DO UPDATE SET status=excluded.status,
          payload=json_set(voice_events.payload, '$.reason',json_extract(excluded.payload,'$.reason'))
        WHERE voice_events.store_id=excluded.store_id AND voice_events.user_id=excluded.user_id
          AND voice_events.status IN ('failed','ignored','filtered') AND excluded.status IN ('pending','confirmed')`,
      args: [ctx.storeId, ctx.userId, device, now, ...data],
    }], "write"));
    return json({ events: [] });
  } catch (error) { return errorResponse(error, req.signal); }
}
