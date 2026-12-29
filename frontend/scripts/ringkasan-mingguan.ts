/*
 * Ringkasan angka mingguan Sebut AI, hanya membaca database production.
 * Jalankan dari folder frontend:
 *   npm run ringkasan:mingguan
 * Output angka gabungan ke terminal dan ke ~/Downloads/mandor/sebut-ai/ringkasan/YYYY-MM-DD.txt.
 * Kredensial diambil dari env yang sudah ada (TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN) dan tidak dicetak.
 * Pengecualian opsional: RINGKASAN_ADMIN_USER_IDS dan RINGKASAN_TEST_USER_IDS (daftar ID dipisah koma, tidak dicetak).
 */
import { createClient } from "@libsql/client";
import { computeWeeklySummary, formatWeeklySummary, loadWeeklyData, writeSummaryFile } from "./ringkasan-mingguan-lib";

function parseIdList(raw: string | undefined): string[] {
  return String(raw ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}

async function main() {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  const localFile = Boolean(url?.startsWith("file:"));
  if (!url || (!authToken && !localFile)) {
    console.error("TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN wajib diisi lewat env");
    process.exit(1);
  }

  const db = createClient({ url, authToken: localFile ? undefined : authToken, timeout: 30_000 });
  try {
    const nowMs = Date.now();
    const tx = await db.transaction("read");
    let raw;
    try {
      raw = await loadWeeklyData(tx);
    } finally {
      tx.close();
    }
    const summary = computeWeeklySummary(raw, nowMs, {
      adminCustomerIds: parseIdList(process.env.RINGKASAN_ADMIN_USER_IDS),
      testUserIds: parseIdList(process.env.RINGKASAN_TEST_USER_IDS),
    });
    const text = formatWeeklySummary(summary);
    const file = writeSummaryFile(text, nowMs);
    console.log(text);
    console.log(`Tersimpan: ${file}`);
  } catch (error) {
    console.error(`Gagal membuat ringkasan mingguan: ${error instanceof Error ? error.message : "kesalahan tidak dikenal"}`);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

void main().catch((error) => {
  console.error(`Gagal membuat ringkasan mingguan: ${error instanceof Error ? error.message : "kesalahan tidak dikenal"}`);
  process.exitCode = 1;
});
