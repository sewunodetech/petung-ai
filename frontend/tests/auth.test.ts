import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { database } from "../src/lib/server/db";
import {
  handleAuthMe,
  handleGoogleCallback,
  handleLogout,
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

test("AUTH_ALLOWED_EMAILS blocks unlisted Google accounts", async () => {
  const restrictedEnv = { ...ENV, AUTH_ALLOWED_EMAILS: "owner@petung.id, admin@petung.id" };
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
