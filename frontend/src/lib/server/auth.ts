import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { database } from "./db";
import { ApiError, json } from "./http";
import { growthDatabase } from "./growth/db";
import { attributeReferralForNewUser, REFERRAL_COOKIE } from "./growth/referral";
import { getAccessState } from "./growth/access";
import { storeIdForUser } from "./ids";

export const SESSION_COOKIE = "petung_session";
export const OAUTH_COOKIE = "petung_oauth";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OAUTH_TTL_SECONDS = 600;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  picture: string;
}

type Env = Record<string, string | undefined>;

export function isAuthEnabled(env: Env = process.env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}

export function sanitizeNext(raw: string | null | undefined): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) return "/";
  if (trimmed === "/login" || trimmed.startsWith("/login?")) return "/";
  return trimmed;
}

export function requestOrigin(request: Request): string {
  const fwdHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const fwdProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (fwdHost) {
    const proto = fwdProto === "http" || fwdProto === "https"
      ? fwdProto
      : /^(localhost|127\.|[^:]*\.localhost)/.test(fwdHost) ? "http" : "https";
    return `${proto}://${fwdHost}`;
  }
  return new URL(request.url).origin;
}

export function redirectUri(request: Request, env: Env = process.env): string {
  const configured = env.GOOGLE_REDIRECT_URI?.trim();
  if (configured) return configured;
  return `${requestOrigin(request)}/api/auth/google/callback`;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function parseCookies(header: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(value);
  }
  return result;
}

function buildCookie(name: string, value: string, options: {
  maxAge: number;
  secure: boolean;
  domain?: string;
}): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${options.maxAge}`,
  ];
  if (options.secure) parts.push("Secure");
  if (options.domain) parts.push(`Domain=${options.domain}`);
  return parts.join("; ");
}

function cookieDomain(env: Env = process.env): string | undefined {
  const d = env.AUTH_COOKIE_DOMAIN?.trim();
  return d || undefined;
}

function isSecureRequest(request: Request): boolean {
  return requestOrigin(request).startsWith("https://");
}

let schemaReady: Promise<void> | undefined;

export async function ensureAuthTables() {
  const db = await database();
  schemaReady ??= db.batch([
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      picture TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_login_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL
    )`,
    "CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)",
    "CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at)",
  ], "write").then(() => {}).catch((error) => {
    schemaReady = undefined;
    throw error;
  });
  await schemaReady;
  return db;
}

export type LoginAccessMode = "open" | "allowlist";

/** Explicit switch: LOGIN_ACCESS_MODE=open opens login to all verified Google accounts. Empty/invalid -> allowlist. */
export function loginAccessMode(env: Env = process.env): LoginAccessMode {
  return String(env.LOGIN_ACCESS_MODE ?? "").trim().toLowerCase() === "open" ? "open" : "allowlist";
}

/** Allowlist (default): missing/empty ALLOWED_LOGIN_EMAILS denies every account. Open mode ignores the allowlist. */
export function allowedLoginEmails(env: Env = process.env): string[] {
  const raw = env.ALLOWED_LOGIN_EMAILS?.trim();
  if (!raw) return [];
  return raw.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
}

export function isLoginAllowed(email: string | null | undefined, env: Env = process.env): boolean {
  const normalized = String(email ?? "").trim().toLowerCase();
  if (!normalized) return false;
  if (loginAccessMode(env) === "open") return true;
  return allowedLoginEmails(env).includes(normalized);
}

export function isEmailAllowed(email: string, env: Env = process.env): boolean {
  const raw = env.AUTH_ALLOWED_EMAILS?.trim();
  if (!raw) return true;
  const allowed = raw.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) return true;
  return allowed.includes(email.trim().toLowerCase());
}

export async function getSessionUser(request: Request, env: Env = process.env): Promise<AuthUser | null> {
  const cookies = parseCookies(request.headers.get("cookie"));
  const token = cookies[SESSION_COOKIE];
  if (!token || token.length < 32) return null;
  const db = await ensureAuthTables();
  const hash = sha256Hex(token);
  const res = await db.execute({
    sql: `SELECT u.id, u.email, u.name, u.picture, s.expires_at
          FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ? LIMIT 1`,
    args: [hash],
  });
  const row = res.rows[0];
  if (!row) return null;
  const expiresAt = Number(row.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    await db.execute({ sql: "DELETE FROM sessions WHERE token_hash = ?", args: [hash] }).catch(() => {});
    return null;
  }
  // Old sessions of accounts outside the maintenance allowlist stop working immediately,
  // without deleting their session rows. Empty allowlist denies everyone.
  if (!isLoginAllowed(String(row.email ?? ""), env)) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name ?? ""),
    picture: String(row.picture ?? ""),
  };
}

/** Enforces a valid Google session on protected API routes whenever Google OAuth is configured. */
export async function requireSession(request: Request, env: Env = process.env): Promise<AuthUser | null> {
  if (!isAuthEnabled(env)) return null;
  const user = await getSessionUser(request, env);
  if (!user) throw new ApiError(401, "Silakan login dengan akun Google terlebih dahulu.");
  return user;
}

export function startGoogleOAuth(request: Request, env: Env = process.env): Response {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const origin = requestOrigin(request);
  if (!clientId || !clientSecret) {
    return Response.redirect(`${origin}/login?error=not_configured`, 302);
  }
  if (loginAccessMode(env) === "allowlist" && !allowedLoginEmails(env).length) {
    const headers = new Headers({ Location: `${origin}/login?error=not_allowed`, "Cache-Control": "no-store" });
    return new Response(null, { status: 302, headers });
  }
  const url = new URL(request.url);
  const next = sanitizeNext(url.searchParams.get("next"));
  const state = randomBytes(24).toString("hex");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = pkceChallenge(verifier);
  const oauthPayload = Buffer.from(JSON.stringify({ state, verifier, next })).toString("base64url");

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri(request, env));
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("prompt", "select_account");

  const headers = new Headers({
    Location: authUrl.toString(),
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", buildCookie(OAUTH_COOKIE, oauthPayload, {
    maxAge: OAUTH_TTL_SECONDS,
    secure: isSecureRequest(request),
    domain: cookieDomain(env),
  }));
  return new Response(null, { status: 302, headers });
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export async function handleGoogleCallback(
  request: Request,
  env: Env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const origin = requestOrigin(request);
  const secure = isSecureRequest(request);
  const domain = cookieDomain(env);
  const clearOAuthCookie = buildCookie(OAUTH_COOKIE, "", { maxAge: 0, secure, domain });

  const fail = (code: string) => {
    const headers = new Headers({ Location: `${origin}/login?error=${encodeURIComponent(code)}`, "Cache-Control": "no-store" });
    headers.append("Set-Cookie", clearOAuthCookie);
    return new Response(null, { status: 302, headers });
  };

  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return fail("not_configured");

  const url = new URL(request.url);
  if (url.searchParams.get("error")) return fail("cancelled");
  const code = url.searchParams.get("code")?.trim();
  const state = url.searchParams.get("state")?.trim();
  if (!code || !state) return fail("invalid_callback");

  const cookies = parseCookies(request.headers.get("cookie"));
  const rawOAuth = cookies[OAUTH_COOKIE];
  if (!rawOAuth) return fail("expired_state");

  let parsed: { state?: string; verifier?: string; next?: string };
  try {
    parsed = JSON.parse(Buffer.from(rawOAuth, "base64url").toString("utf8"));
  } catch {
    return fail("invalid_state");
  }
  if (!parsed.state || !parsed.verifier || !safeEqual(parsed.state, state)) {
    return fail("invalid_state");
  }

  let tokenData: { access_token?: string };
  try {
    const tokenRes = await fetcher("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri(request, env),
        grant_type: "authorization_code",
        code_verifier: parsed.verifier,
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!tokenRes.ok) return fail("token_exchange_failed");
    tokenData = await tokenRes.json() as { access_token?: string };
  } catch {
    return fail("token_exchange_failed");
  }
  if (!tokenData.access_token) return fail("token_exchange_failed");

  let profile: { sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string };
  try {
    const userRes = await fetcher("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!userRes.ok) return fail("userinfo_failed");
    profile = await userRes.json() as typeof profile;
  } catch {
    return fail("userinfo_failed");
  }

  const sub = typeof profile.sub === "string" ? profile.sub.trim() : "";
  const email = typeof profile.email === "string" ? profile.email.trim().toLowerCase() : "";
  if (!sub || !email || profile.email_verified !== true) return fail("unverified_email");
  if (!isLoginAllowed(email, env)) return fail("not_allowed");
  if (!isEmailAllowed(email, env)) return fail("unauthorized_email");

  const userId = `google:${sub}`;
  const name = typeof profile.name === "string" ? profile.name.trim().slice(0, 120) : "";
  const picture = typeof profile.picture === "string" && /^https:\/\//i.test(profile.picture)
    ? profile.picture.trim().slice(0, 500)
    : "";

  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const sessionToken = randomBytes(32).toString("base64url");
  const tokenHash = sha256Hex(sessionToken);
  const expiresAt = nowMs + SESSION_TTL_MS;

  const db = await ensureAuthTables();
  // Ensure growth tables/legacy exemptions exist before a new account row is inserted.
  await growthDatabase().catch(() => undefined);
  const existingUser = await db.execute({ sql: "SELECT 1 FROM users WHERE id = ? LIMIT 1", args: [userId] });
  const isNewUser = existingUser.rows.length === 0;
  await db.batch([
    {
      sql: `INSERT INTO users (id, email, name, picture, created_at, last_login_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              email = excluded.email,
              name = excluded.name,
              picture = excluded.picture,
              last_login_at = excluded.last_login_at`,
      args: [userId, email, name, picture, nowIso, nowIso],
    },
    {
      sql: "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      args: [tokenHash, userId, expiresAt, nowIso],
    },
    {
      sql: "DELETE FROM sessions WHERE expires_at <= ?",
      args: [nowMs],
    },
  ], "write");

  if (isNewUser) {
    const refCode = cookies[REFERRAL_COOKIE];
    if (refCode) await attributeReferralForNewUser(userId, refCode).catch(() => undefined);
  }

  const next = sanitizeNext(parsed.next);
  let destination = next;
  try {
    const access = await getAccessState({ storeId: storeIdForUser(userId), userId }, nowMs);
    if (access.status === "none") destination = "/voucher";
  } catch {
    destination = "/voucher";
  }
  const headers = new Headers({
    Location: `${origin}${destination}`,
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", clearOAuthCookie);
  headers.append("Set-Cookie", buildCookie(REFERRAL_COOKIE, "", { maxAge: 0, secure, domain: undefined }));
  headers.append("Set-Cookie", buildCookie(SESSION_COOKIE, sessionToken, {
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
    secure,
    domain,
  }));
  return new Response(null, { status: 302, headers });
}

export async function handleAuthMe(request: Request, env: Env = process.env): Promise<Response> {
  const authEnabled = isAuthEnabled(env);
  try {
    const user = await getSessionUser(request, env);
    return json({ authenticated: Boolean(user), authEnabled, user });
  } catch {
    return json({ authenticated: false, authEnabled, user: null });
  }
}

export async function handleLogout(request: Request, env: Env = process.env): Promise<Response> {
  const cookies = parseCookies(request.headers.get("cookie"));
  const token = cookies[SESSION_COOKIE];
  if (token) {
    try {
      const db = await ensureAuthTables();
      await db.execute({ sql: "DELETE FROM sessions WHERE token_hash = ?", args: [sha256Hex(token)] });
    } catch {}
  }
  const headers = new Headers({ "Cache-Control": "no-store", "Content-Type": "application/json" });
  headers.append("Set-Cookie", buildCookie(SESSION_COOKIE, "", {
    maxAge: 0,
    secure: isSecureRequest(request),
    domain: cookieDomain(env),
  }));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
