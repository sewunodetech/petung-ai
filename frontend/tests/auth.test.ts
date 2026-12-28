import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { database } from "../src/lib/server/db";
import {
  getSessionUser,
  handleAuthMe,
  handleGoogleCallback,
  handleLogout,
  isLoginAllowed,
  loginAccessMode,
  OAUTH_COOKIE,
  requireSession,
  sanitizeNext,
  SESSION_COOKIE,
  startGoogleOAuth,
} from "../src/lib/server/auth";

const folder = mkdtempSync(path.join(tmpdir(), "petung-auth-"));
Object.assign(process.env, { NODE_ENV: "test" });
process.env.TURSO_DATABASE_URL = `file:${folder}/petung.db`;

const ENV = {
  GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-client-secret",
  ALLOWED_LOGIN_EMAILS: "pemilik@warung.id, proxy@warung.id, shared@warung.id, lama@warung.id, www@warung.id",
};

function extractCookie(response: Response, name: string): string {
  const raw = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  for (const header of raw) {
    const match = header.match(new RegExp(`^${name}=([^;]+)`));
    if (match) return `${name}=${match[1]}`;
  }
  return "";
}

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
});

test("sanitizeNext prevents open redirects and login loops", () => {
  assert.equal(sanitizeNext("/kasir?demo=1"), "/kasir?demo=1");
  assert.equal(sanitizeNext("//evil.com"), "/");
  assert.equal(sanitizeNext("/\\evil.com"), "/");
  assert.equal(sanitizeNext("https://evil.com"), "/");
  assert.equal(sanitizeNext("/login?next=/owner"), "/");
  assert.equal(sanitizeNext(null), "/");
});

test("Google OAuth PKCE flow creates user + session, enforces 401, and revokes on logout", async () => {
  const startReq = new Request("https://petung-ai.vercel.app/api/auth/google?next=%2Fowner");
  const startRes = startGoogleOAuth(startReq, ENV);
  assert.equal(startRes.status, 302);
  const location = new URL(startRes.headers.get("location")!);
  assert.equal(location.origin, "https://accounts.google.com");
  assert.equal(location.searchParams.get("client_id"), ENV.GOOGLE_CLIENT_ID);
  assert.equal(location.searchParams.get("code_challenge_method"), "S256");
  const state = location.searchParams.get("state")!;
  assert.ok(state.length >= 32);
  const oauthCookie = extractCookie(startRes, OAUTH_COOKIE);
  assert.ok(oauthCookie.startsWith(`${OAUTH_COOKIE}=`));

  // State mismatch must be rejected
  const badStateRes = await handleGoogleCallback(
    new Request(`https://petung-ai.vercel.app/api/auth/google/callback?code=abc&state=wrong`, {
      headers: { cookie: oauthCookie },
    }),
    ENV,
  );
  assert.equal(badStateRes.status, 302);
  assert.match(badStateRes.headers.get("location")!, /error=invalid_state/);

  // Happy path callback with mocked Google token & userinfo endpoints
  let capturedVerifier = "";
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      const params = new URLSearchParams(String(init?.body ?? ""));
      capturedVerifier = params.get("code_verifier") ?? "";
      return Response.json({ access_token: "ya29.mock-access-token" });
    }
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
      return Response.json({
        sub: "10987654321",
        email: "Pemilik@Warung.id",
        email_verified: true,
        name: "Bu Sari",
        picture: "https://lh3.googleusercontent.com/avatar.png",
      });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const cbRes = await handleGoogleCallback(
    new Request(`https://petung-ai.vercel.app/api/auth/google/callback?code=valid-code&state=${state}`, {
      headers: { cookie: oauthCookie },
    }),
    ENV,
    mockFetch,
  );
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get("location"), "https://petung-ai.vercel.app/owner");
  assert.ok(capturedVerifier.length >= 32);
  const sessionCookie = extractCookie(cbRes, SESSION_COOKIE);
  assert.ok(sessionCookie.startsWith(`${SESSION_COOKIE}=`));

  // Missing or fake cookie fails requireSession with 401
  await assert.rejects(
    requireSession(new Request("https://petung-ai.vercel.app/api/v1/menu"), ENV),
    (err: { status?: number }) => err.status === 401,
  );
  await assert.rejects(
    requireSession(new Request("https://petung-ai.vercel.app/api/v1/menu", {
      headers: { cookie: `${SESSION_COOKIE}=fake-token-not-in-database-1234567890` },
    }), ENV),
    (err: { status?: number }) => err.status === 401,
  );

  // Valid cookie passes requireSession & /api/auth/me
  const user = await requireSession(new Request("https://petung-ai.vercel.app/api/v1/menu", {
    headers: { cookie: sessionCookie },
  }), ENV);
  assert.deepEqual(user, {
    id: "google:10987654321",
    email: "pemilik@warung.id",
    name: "Bu Sari",
    picture: "https://lh3.googleusercontent.com/avatar.png",
  });

  const meRes = await handleAuthMe(new Request("https://petung-ai.vercel.app/api/auth/me", {
    headers: { cookie: sessionCookie },
  }), ENV);
  const me = await meRes.json() as { authenticated: boolean; authEnabled: boolean; user: { email: string } };
  assert.equal(me.authenticated, true);
  assert.equal(me.authEnabled, true);
  assert.equal(me.user.email, "pemilik@warung.id");

  // Logout revokes the session immediately
  const logoutRes = await handleLogout(new Request("https://petung-ai.vercel.app/api/auth/logout", {
    method: "POST",
    headers: { cookie: sessionCookie },
  }), ENV);
  assert.equal(logoutRes.status, 200);
  await assert.rejects(
    requireSession(new Request("https://petung-ai.vercel.app/api/v1/menu", {
      headers: { cookie: sessionCookie },
    }), ENV),
    (err: { status?: number }) => err.status === 401,
  );
});

test("maintenance allowlist rejects unlisted callback accounts with the friendly message code", async () => {
  assert.equal(isLoginAllowed("pemilik@warung.id", ENV), true);
  assert.equal(isLoginAllowed(" PEMILIK@warung.id ", ENV), true);
  assert.equal(isLoginAllowed("other@warung.id", ENV), false);
  assert.equal(isLoginAllowed("pemilik@warung.id", { ...ENV, ALLOWED_LOGIN_EMAILS: "" }), false);
  assert.equal(isLoginAllowed("pemilik@warung.id", { GOOGLE_CLIENT_ID: ENV.GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: ENV.GOOGLE_CLIENT_SECRET }), false);

  const startRes = startGoogleOAuth(new Request("https://www.sebut.id/api/auth/google"), ENV);
  const state = new URL(startRes.headers.get("location")!).searchParams.get("state")!;
  const oauthCookie = extractCookie(startRes, OAUTH_COOKIE);
  const cbRes = await handleGoogleCallback(
    new Request(`https://www.sebut.id/api/auth/google/callback?code=other&state=${state}`, {
      headers: { cookie: oauthCookie },
    }),
    ENV,
    async (input) => {
      if (String(input).includes("/token")) return Response.json({ access_token: "ya29.other" });
      return Response.json({ sub: "777000111", email: "other@warung.id", email_verified: true, name: "Orang Lain" });
    },
  );
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get("location"), "https://www.sebut.id/login?error=not_allowed");
  assert.equal(extractCookie(cbRes, SESSION_COOKIE), "");
  const db = await (await import("../src/lib/server/db")).database();
  const created = await db.execute("SELECT count(*) n FROM users WHERE email='other@warung.id'");
  assert.equal(Number(created.rows[0].n), 0);
});

test("maintenance allowlist rejects old sessions without deleting rows and empty env denies all", async () => {
  const startRes = startGoogleOAuth(new Request("https://www.sebut.id/api/auth/google"), ENV);
  const state = new URL(startRes.headers.get("location")!).searchParams.get("state")!;
  const oauthCookie = extractCookie(startRes, OAUTH_COOKIE);
  const cbRes = await handleGoogleCallback(
    new Request(`https://www.sebut.id/api/auth/google/callback?code=old&state=${state}`, {
      headers: { cookie: oauthCookie },
    }),
    ENV,
    async (input) => {
      if (String(input).includes("/token")) return Response.json({ access_token: "ya29.old" });
      return Response.json({ sub: "888000222", email: "lama@warung.id", email_verified: true, name: "Akun Lama" });
    },
  );
  const cookie = extractCookie(cbRes, SESSION_COOKIE);
  assert.ok(cookie.startsWith(`${SESSION_COOKIE}=`));
  const meAllowed = await handleAuthMe(new Request("https://www.sebut.id/api/auth/me", { headers: { cookie } }), ENV);
  assert.equal((await meAllowed.json() as { authenticated: boolean }).authenticated, true);

  const removedEnv = { ...ENV, ALLOWED_LOGIN_EMAILS: "someone.else@warung.id" };
  const req = new Request("https://www.sebut.id/api/v1/transactions", { headers: { cookie } });
  assert.equal(await getSessionUser(req, removedEnv), null);
  await assert.rejects(requireSession(req, removedEnv), (err: { status?: number }) => err.status === 401);
  const meBlocked = await handleAuthMe(new Request("https://www.sebut.id/api/auth/me", { headers: { cookie } }), removedEnv);
  const meJson = await meBlocked.json() as { authenticated: boolean; user: unknown };
  assert.equal(meJson.authenticated, false);
  assert.equal(meJson.user, null);
  // Old session row stays in the database; it is only ignored.
  const db = await (await import("../src/lib/server/db")).database();
  const sessions = await db.execute("SELECT count(*) n FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.email='lama@warung.id'");
  assert.ok(Number(sessions.rows[0].n) >= 1);

  const emptyEnv = { GOOGLE_CLIENT_ID: ENV.GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: ENV.GOOGLE_CLIENT_SECRET };
  await assert.rejects(requireSession(req, emptyEnv), (err: { status?: number }) => err.status === 401);
  const startEmpty = startGoogleOAuth(new Request("https://www.sebut.id/api/auth/google"), emptyEnv);
  assert.equal(startEmpty.status, 302);
  assert.equal(startEmpty.headers.get("location"), "https://www.sebut.id/login?error=not_allowed");
  assert.equal(await getSessionUser(req, emptyEnv), null);
});

test("OAuth on www.sebut.id uses the registered www callback, host-only cookie and redirects back to www", async () => {
  const proxied = { "x-forwarded-host": "www.sebut.id", "x-forwarded-proto": "https" };
  const startRes = startGoogleOAuth(new Request("http://internal/api/auth/google?next=%2Fkasir", { headers: proxied }), ENV);
  assert.equal(startRes.status, 302);
  const authUrl = new URL(startRes.headers.get("location")!);
  assert.equal(authUrl.searchParams.get("redirect_uri"), "https://www.sebut.id/api/auth/google/callback");
  const origin = new URL(authUrl.origin);
  assert.equal(origin.hostname, "accounts.google.com");
  const state = authUrl.searchParams.get("state")!;
  const oauthCookie = extractCookie(startRes, OAUTH_COOKIE);
  const oauthHeader = (startRes.headers.getSetCookie?.() ?? [startRes.headers.get("set-cookie") ?? ""]).find((value) => value.startsWith(`${OAUTH_COOKIE}=`))!;
  assert.match(oauthHeader, /; Secure/);
  assert.doesNotMatch(oauthHeader, /Domain=/);
  assert.ok(!startRes.headers.get("location")!.includes("petung-ai"));

  let tokenBody = "";
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      tokenBody = String(init?.body ?? "");
      return Response.json({ access_token: "ya29.www-token" });
    }
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
      return Response.json({ sub: "555000333", email: "www@warung.id", email_verified: true, name: "WWW User", picture: "" });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const cbRes = await handleGoogleCallback(
    new Request(`http://internal/api/auth/google/callback?code=www-code&state=${state}`, {
      headers: { ...proxied, cookie: oauthCookie },
    }),
    ENV,
    mockFetch,
  );
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get("location"), "https://www.sebut.id/kasir");
  assert.equal(new URLSearchParams(tokenBody).get("redirect_uri"), "https://www.sebut.id/api/auth/google/callback");
  const sessionHeader = (cbRes.headers.getSetCookie?.() ?? [cbRes.headers.get("set-cookie") ?? ""]).find((value) => value.startsWith(`${SESSION_COOKIE}=`))!;
  assert.match(sessionHeader, /; Secure/);
  assert.match(sessionHeader, /; HttpOnly/);
  assert.match(sessionHeader, /; SameSite=Lax/);
  assert.doesNotMatch(sessionHeader, /Domain=/);
  const sessionCookie = extractCookie(cbRes, SESSION_COOKIE);

  const meRes = await handleAuthMe(new Request("https://www.sebut.id/api/auth/me", { headers: { cookie: sessionCookie } }), ENV);
  const me = await meRes.json() as { authenticated: boolean; user?: { email?: string } };
  assert.equal(me.authenticated, true);
  assert.equal(me.user?.email, "www@warung.id");
});

test("OAuth behind the app.sebut.id proxy uses the public callback, secure host cookie and post-login redirect", async () => {
  const proxied = {
    "x-forwarded-host": "app.sebut.id",
    "x-forwarded-proto": "https",
  };
  const startRes = startGoogleOAuth(new Request("http://internal/api/auth/google?next=%2Fkasir", { headers: proxied }), ENV);
  assert.equal(startRes.status, 302);
  const authUrl = new URL(startRes.headers.get("location")!);
  assert.equal(authUrl.searchParams.get("redirect_uri"), "https://app.sebut.id/api/auth/google/callback");
  const state = authUrl.searchParams.get("state")!;
  const oauthCookie = extractCookie(startRes, OAUTH_COOKIE);
  const oauthHeader = (startRes.headers.getSetCookie?.() ?? [startRes.headers.get("set-cookie") ?? ""]).find((value) => value.startsWith(`${OAUTH_COOKIE}=`))!;
  assert.match(oauthHeader, /; Secure/);
  assert.doesNotMatch(oauthHeader, /Domain=/);

  let tokenBody = "";
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      tokenBody = String(init?.body ?? "");
      return Response.json({ access_token: "ya29.proxy-token" });
    }
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
      return Response.json({
        sub: "555000111",
        email: "proxy@warung.id",
        email_verified: true,
        name: "Proxy User",
        picture: "",
      });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const cbRes = await handleGoogleCallback(
    new Request(`http://internal/api/auth/google/callback?code=proxy-code&state=${state}`, {
      headers: { ...proxied, cookie: oauthCookie },
    }),
    ENV,
    mockFetch,
  );
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get("location"), "https://app.sebut.id/kasir");
  assert.equal(new URLSearchParams(tokenBody).get("redirect_uri"), "https://app.sebut.id/api/auth/google/callback");
  const sessionHeader = (cbRes.headers.getSetCookie?.() ?? [cbRes.headers.get("set-cookie") ?? ""]).find((value) => value.startsWith(`${SESSION_COOKIE}=`))!;
  assert.match(sessionHeader, /; Secure/);
  assert.match(sessionHeader, /; HttpOnly/);
  assert.match(sessionHeader, /; SameSite=Lax/);
  assert.doesNotMatch(sessionHeader, /Domain=/);
  const sessionCookie = extractCookie(cbRes, SESSION_COOKIE);

  // A second flow with AUTH_COOKIE_DOMAIN shares the session with *.sebut.id hosts.
  const sharedEnv = { ...ENV, AUTH_COOKIE_DOMAIN: ".sebut.id" };
  const sharedStart = startGoogleOAuth(new Request("http://internal/api/auth/google", { headers: proxied }), sharedEnv);
  const sharedState = new URL(sharedStart.headers.get("location")!).searchParams.get("state")!;
  const sharedOauth = extractCookie(sharedStart, OAUTH_COOKIE);
  const sharedCb = await handleGoogleCallback(
    new Request(`http://internal/api/auth/google/callback?code=shared&state=${sharedState}`, {
      headers: { ...proxied, cookie: sharedOauth },
    }),
    sharedEnv,
    async (input) => {
      if (String(input).includes("/token")) return Response.json({ access_token: "ya29.shared" });
      return Response.json({ sub: "555000222", email: "shared@warung.id", email_verified: true, name: "Shared User" });
    },
  );
  const sharedHeader = (sharedCb.headers.getSetCookie?.() ?? [sharedCb.headers.get("set-cookie") ?? ""]).find((value) => value.startsWith(`${SESSION_COOKIE}=`))!;
  assert.match(sharedHeader, /; Domain=\.sebut\.id/);

  const logoutRes = await handleLogout(new Request("http://internal/api/auth/logout", {
    method: "POST",
    headers: { ...proxied, cookie: sessionCookie },
  }), ENV);
  const cleared = (logoutRes.headers.getSetCookie?.() ?? [logoutRes.headers.get("set-cookie") ?? ""]).find((value) => value.startsWith(`${SESSION_COOKIE}=`))!;
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /; Secure/);
});

test("LOGIN_ACCESS_MODE: empty or invalid stays allowlist; open allows any verified Google account", async () => {
  assert.equal(loginAccessMode({}), "allowlist");
  assert.equal(loginAccessMode({ LOGIN_ACCESS_MODE: "" }), "allowlist");
  assert.equal(loginAccessMode({ LOGIN_ACCESS_MODE: "OPEN " }), "open");
  assert.equal(loginAccessMode({ LOGIN_ACCESS_MODE: "yes" }), "allowlist");
  assert.equal(loginAccessMode({ LOGIN_ACCESS_MODE: "allowlist" }), "allowlist");

  const openEnv = { GOOGLE_CLIENT_ID: ENV.GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: ENV.GOOGLE_CLIENT_SECRET, LOGIN_ACCESS_MODE: "open", ALLOWED_LOGIN_EMAILS: "" };
  assert.equal(isLoginAllowed("siapa.saja@gmail.com", openEnv), true);
  assert.equal(isLoginAllowed("", openEnv), false);
  assert.equal(isLoginAllowed("siapa.saja@gmail.com", { ...openEnv, LOGIN_ACCESS_MODE: "salah" }), false);
  assert.equal(isLoginAllowed("siapa.saja@gmail.com", { ...openEnv, LOGIN_ACCESS_MODE: "" }), false);

  // Start login: open mode does not reject an empty allowlist; allowlist mode still does.
  const startOpen = startGoogleOAuth(new Request("https://www.sebut.id/api/auth/google?next=%2Fkasir"), openEnv);
  assert.equal(startOpen.status, 302);
  assert.equal(new URL(startOpen.headers.get("location")!).hostname, "accounts.google.com");
  const startClosed = startGoogleOAuth(new Request("https://www.sebut.id/api/auth/google"), { ...openEnv, LOGIN_ACCESS_MODE: "allowlist" });
  assert.equal(startClosed.headers.get("location"), "https://www.sebut.id/login?error=not_allowed");

  const startDefault = startGoogleOAuth(new Request("https://www.sebut.id/api/auth/google"), openEnv);
  const defaultState = new URL(startDefault.headers.get("location")!).searchParams.get("state")!;
  const defaultOauth = extractCookie(startDefault, OAUTH_COOKIE);
  const defaultRes = await handleGoogleCallback(
    new Request(`https://www.sebut.id/api/auth/google/callback?code=default&state=${defaultState}`, { headers: { cookie: defaultOauth } }),
    openEnv,
    async (input) => {
      if (String(input).includes("/token")) return Response.json({ access_token: "ya29.default" });
      return Response.json({ sub: "555000999", email: "default.baru@warung.id", email_verified: true, name: "Default User" });
    },
  );
  assert.equal(defaultRes.headers.get("location"), "https://www.sebut.id/kasir", "login without next lands on /kasir");

  // Open callback: any verified Google email works, unverified is still rejected.
  const runCallback = async (env: typeof openEnv, email: string, verified: boolean) => {
    const start = startGoogleOAuth(new Request("https://www.sebut.id/api/auth/google?next=%2Fkasir"), env);
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const oauth = extractCookie(start, OAUTH_COOKIE);
    return handleGoogleCallback(
      new Request(`https://www.sebut.id/api/auth/google/callback?code=open&state=${state}`, { headers: { cookie: oauth } }),
      env,
      async (input) => {
        if (String(input).includes("/token")) return Response.json({ access_token: "ya29.open" });
        return Response.json({ sub: `open-${email}`, email, email_verified: verified, name: "Open User" });
      },
    );
  };
  const okRes = await runCallback(openEnv, "bebas.baru@warung.id", true);
  assert.equal(okRes.status, 302);
  assert.equal(okRes.headers.get("location"), "https://www.sebut.id/kasir");
  const openCookie = extractCookie(okRes, SESSION_COOKIE);
  assert.ok(openCookie.startsWith(`${SESSION_COOKIE}=`));
  const meOpen = await handleAuthMe(new Request("https://www.sebut.id/api/auth/me", { headers: { cookie: openCookie } }), openEnv);
  assert.equal((await meOpen.json() as { authenticated: boolean }).authenticated, true);
  // Existing session remains valid in open mode... and is blocked again if the mode is invalid/allowlist without that email.
  assert.equal(await getSessionUser(new Request("https://www.sebut.id/api/auth/me", { headers: { cookie: openCookie } }), openEnv) !== null, true);
  assert.equal(await getSessionUser(new Request("https://www.sebut.id/api/auth/me", { headers: { cookie: openCookie } }), { ...openEnv, LOGIN_ACCESS_MODE: "" }), null);
  const badRes = await runCallback(openEnv, "belum.verifikasi@warung.id", false);
  assert.equal(badRes.headers.get("location"), "https://www.sebut.id/login?error=unverified_email");
});

test("AUTH_ALLOWED_EMAILS blocks unlisted Google accounts", async () => {
  const restrictedEnv = { ...ENV, ALLOWED_LOGIN_EMAILS: "owner@petung.id, admin@petung.id, stranger@gmail.com", AUTH_ALLOWED_EMAILS: "owner@petung.id, admin@petung.id" };
  const startRes = startGoogleOAuth(new Request("http://localhost:3107/api/auth/google"), restrictedEnv);
  const state = new URL(startRes.headers.get("location")!).searchParams.get("state")!;
  const oauthCookie = extractCookie(startRes, OAUTH_COOKIE);

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/token")) return Response.json({ access_token: "ya29.test" });
    return Response.json({ sub: "999", email: "stranger@gmail.com", email_verified: true, name: "Stranger" });
  };

  const cbRes = await handleGoogleCallback(
    new Request(`http://localhost:3107/api/auth/google/callback?code=c&state=${state}`, {
      headers: { cookie: oauthCookie },
    }),
    restrictedEnv,
    mockFetch,
  );
  assert.equal(cbRes.status, 302);
  assert.match(cbRes.headers.get("location")!, /error=unauthorized_email/);
});
