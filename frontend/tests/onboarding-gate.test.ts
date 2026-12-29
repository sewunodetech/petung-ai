import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.join(import.meta.dirname, "..");
const gateSource = readFileSync(path.join(root, "src/components/OnboardingGate.tsx"), "utf8");

test("OnboardingGate menampilkan setup dan mengembalikan state first saat akses berubah dari none ke active", async () => {
  const mod = await import("../src/lib/onboarding-gate").catch(() => null);
  assert.ok(mod, "helper keputusan onboarding-gate tersedia");
  if (!mod) return;
  // Kondisi awal pengguna baru: belum aktif, onboarding belum selesai.
  assert.equal(mod.initialOnboardingAction({ loaded: true, accessStatus: "none", storedComplete: false }), "done");
  // Setelah voucher dipakai dalam sesi yang sama: akses aktif, profil belum lengkap.
  assert.equal(mod.initialOnboardingAction({ loaded: true, accessStatus: "active", storedComplete: false }), "hydrate");
  assert.equal(mod.afterHydrationAction({ onboardingComplete: false, name: "" }), "setup");
  assert.equal(mod.petungStateForAction("setup"), "first");
  assert.equal(mod.petungStateForAction("done"), "configured");
  // Toko yang sudah selesai diatur tidak boleh melihat setup lagi.
  assert.equal(mod.initialOnboardingAction({ loaded: true, accessStatus: "active", storedComplete: true }), "done");
  assert.equal(mod.afterHydrationAction({ onboardingComplete: true, name: "Warung Lama" }), "done");
});

test("OnboardingGate memakai keputusan gate dan menulis petungState first saat setup tampil", () => {
  assert.match(gateSource, /initialOnboardingAction/);
  assert.match(gateSource, /afterHydrationAction/);
  assert.match(gateSource, /petungStateForAction/);
  assert.match(gateSource, /dataset\.petungState/);
});
