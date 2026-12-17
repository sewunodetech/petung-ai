"use client";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  picture: string;
}

export interface AuthState {
  authenticated: boolean;
  authEnabled: boolean;
  user: AuthUser | null;
}

export async function fetchAuthMe(): Promise<AuthState> {
  const res = await fetch("/api/auth/me", { cache: "no-store" });
  if (!res.ok) return { authenticated: false, authEnabled: false, user: null };
  return res.json() as Promise<AuthState>;
}

export async function logoutAndRedirect(to = "/login") {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  window.location.assign(to);
}
