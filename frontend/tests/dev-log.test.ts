import assert from "node:assert/strict";
import { test } from "node:test";
import { appendDevLog, clearDevLogs, getDevLogs, isDevMode, setDevMode } from "../src/lib/dev-log";

function installMockWindow() {
  const storage = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
    removeItem: (k: string) => { storage.delete(k); },
  };
  const mockWindow = {
    location: { search: "" },
    dispatchEvent: () => true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  Object.assign(globalThis, { window: mockWindow, localStorage: mockLocalStorage });
  return () => {
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).localStorage;
  };
}

test("dev-log only records when Dev Mode is enabled and caps stored entries", () => {
  const cleanup = installMockWindow();
  try {
    assert.equal(isDevMode(), false);
    appendDevLog({ stage: "transcribe", status: "ok", transcript: "ignored when off" });
    assert.equal(getDevLogs().length, 0);

    setDevMode(true);
    assert.equal(isDevMode(), true);
    appendDevLog({ stage: "transcribe", status: "dropped", droppedText: "Terima kasih telah menonton", outcome: "halusinasi" });
    appendDevLog({
      stage: "ai",
      screen: "catat",
      status: "ignored",
      transcript: "halo bu",
      aiResult: { summary: "Bukan transaksi", items: [], unmatched: [] },
      outcome: "bukan transaksi",
    });
    const logs = getDevLogs();
    assert.equal(logs.length, 2);
    assert.equal(logs[0].stage, "ai");
    assert.equal(logs[1].droppedText, "Terima kasih telah menonton");

    clearDevLogs();
    assert.equal(getDevLogs().length, 0);
    setDevMode(false);
    assert.equal(isDevMode(), false);
  } finally {
    cleanup();
  }
});
