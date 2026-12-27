import "server-only";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { adminDatabase } from "./db";

export type AdminRole = "super_admin" | "analyst";
export type AdminUser = { id: string; username: string; displayName: string; role: AdminRole };

export const ADMIN_COOKIE = "sebut_admin_session";
const SESSION_HOURS = 12;

export function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string) {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = scryptSync(password, Buffer.from(salt, "base64"), expected.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(actual, expected);
}

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
// verified against when the username is unknown, so response time does not reveal valid usernames
const DUMMY_HASH = hashPassword(randomBytes(12).toString("hex"));

export async function createAdminUser(username: string, password: string, role: AdminRole, displayName = "") {
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new Error("username admin tidak valid");
  if (password.length < 12) throw new Error("password admin minimal 12 karakter");
  const db = await adminDatabase();
  const id = `adm_${randomBytes(8).toString("hex")}`;
  await db.execute({
    sql: `INSERT INTO admin_users(id,username,display_name,password_hash,role,created_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash, role=excluded.role, display_name=excluded.display_name, disabled=0`,
    args: [id, username, displayName, hashPassword(password), role, new Date().toISOString()],
  });
}

/* In-memory login throttle: 8 failures per IP+username per 15 minutes. */
const failures = new Map<string, { count: number; until: number }>();
export function loginThrottled(key: string, now = Date.now()) {
  const entry = failures.get(key);
  return Boolean(entry && entry.until > now && entry.count >= 8);
}
function noteFailure(key: string, now = Date.now()) {
  const entry = failures.get(key);
  if (!entry || entry.until <= now) failures.set(key, { count: 1, until: now + 15 * 60_000 });
  else entry.count++;
}

function safeTextEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

/** Optional owner-managed login from Vercel env. Empty/short ADMIN_PASSWORD keeps admin login closed. */
function envAdminCredentials(env: Record<string, string | undefined>): { username: string; password: string } | null {
  const password = env.ADMIN_PASSWORD ?? "";
  if (password.length < 12) return null;
  const username = (env.ADMIN_USERNAME || "admin").trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) return null;
  return { username, password };
}

/** Returns a raw session token on success, null otherwise. */
export async function login(username: string, password: string, ip: string, env: Record<string, string | undefined> = process.env): Promise<{ token: string; user: AdminUser } | null> {
  const key = `${ip}|${username}`;
  if (loginThrottled(key)) return null;
  const db = await adminDatabase();
  let row = (await db.execute({ sql: "SELECT * FROM admin_users WHERE username=? AND disabled=0", args: [username] })).rows[0];
  let ok = verifyPassword(password, row ? String(row.password_hash) : DUMMY_HASH) && Boolean(row);
  if (!ok) {
    const envLogin = envAdminCredentials(env);
    if (envLogin && username === envLogin.username && safeTextEqual(password, envLogin.password)) {
      let envRow = (await db.execute({ sql: "SELECT * FROM admin_users WHERE username=? AND disabled=0", args: [username] })).rows[0];
      if (!envRow) {
        // The env password stays the gate: store only an unusable random hash in the DB.
        await db.execute({
          sql: "INSERT OR IGNORE INTO admin_users(id,username,display_name,password_hash,role,disabled,created_at) VALUES (?,?,?,?,?,0,?)",
          args: [`adm_${randomBytes(8).toString("hex")}`, username, "Admin Owner", hashPassword(randomBytes(24).toString("hex")), "super_admin", new Date().toISOString()],
        });
        envRow = (await db.execute({ sql: "SELECT * FROM admin_users WHERE username=? AND disabled=0", args: [username] })).rows[0];
      }
      if (envRow) { row = envRow; ok = true; }
    }
  }
  if (!ok || !row) {
    noteFailure(key);
    return null;
  }
  failures.delete(key);
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await db.batch([
    { sql: "DELETE FROM admin_sessions WHERE expires_at < ?", args: [now.toISOString()] },
    {
      sql: "INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)",
      args: [tokenHash(token), String(row.id), now.toISOString(), new Date(now.getTime() + SESSION_HOURS * 3600_000).toISOString()],
    },
  ], "write");
  const user = toUser(row);
  await audit(user, "login", "", ip);
  return { token, user };
}

export async function logout(token: string | undefined) {
  if (!token) return;
  await (await adminDatabase()).execute({ sql: "DELETE FROM admin_sessions WHERE token_hash=?", args: [tokenHash(token)] });
}

export async function sessionUser(token: string | undefined): Promise<AdminUser | null> {
  if (!token || token.length > 100) return null;
  const db = await adminDatabase();
  const row = (await db.execute({
    sql: `SELECT u.* FROM admin_sessions s JOIN admin_users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at > ? AND u.disabled=0`,
    args: [tokenHash(token), new Date().toISOString()],
  })).rows[0];
  return row ? toUser(row) : null;
}

function toUser(row: Record<string, unknown>): AdminUser {
  return { id: String(row.id), username: String(row.username), displayName: String(row.display_name || row.username), role: row.role as AdminRole };
}

export const isSuper = (user: AdminUser | null | undefined) => user?.role === "super_admin";

/**
 * Append an entry to the audit log. Callers write this BEFORE returning
 * per-user data: if the write throws, the data is not shown.
 */
export async function audit(user: AdminUser, action: string, target = "", ip = "") {
  await (await adminDatabase()).execute({
    sql: "INSERT INTO access_log(at,admin_id,admin_username,action,target,ip) VALUES (?,?,?,?,?,?)",
    args: [new Date().toISOString(), user.id, user.username, action.slice(0, 80), target.slice(0, 200), ip.slice(0, 64)],
  });
}

export function clientIp(headers: Headers) {
  return (headers.get("x-forwarded-for")?.split(",")[0] || headers.get("x-real-ip") || "").trim().slice(0, 64);
}

export function readCookie(headers: Headers, name: string) {
  const raw = headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export function sessionCookie(token: string, maxAge = SESSION_HOURS * 3600) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}
