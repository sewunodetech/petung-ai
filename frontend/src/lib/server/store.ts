import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { InValue, Row } from "@libsql/client";
import type { Summary, SummaryRange, Transaction } from "../api/types";
import { getMenu } from "./menu";
import { database } from "./db";
import { rewardReferralForFirstTransaction } from "./growth/referral";
import type { StoreContext } from "./tenancy";
import { MAX_VOICE_ENTRIES, voiceBatchKeys, voiceEntryKey, type VoiceSaveResult } from "../api/voice-submission";
import { ApiError, fields, object } from "./http";
import { text, timeKey, txFields, txTypes, validateTransaction } from "./validation";

const columns = "id, type, at, items, total, source, note, transcript, payment_method, created_at, review_status, unmatched, is_demo, batch_id, batch_summary, catalog, store_id, user_id";
const listColumns = "id, type, at, items, total, source, note, transcript, payment_method, created_at, review_status, unmatched, is_demo, batch_id, batch_summary";
const idPattern = /^[a-f0-9]{32}$/;

import { serializeWrite } from "./write-queue";
export { serializeWrite };

function decode(row: Row): Transaction {
  return {
    id: String(row.id), createdAt: String(row.created_at || row.at), type: row.type as Transaction["type"], at: String(row.at),
    items: JSON.parse(String(row.items)), total: Number(row.total), source: row.source as Transaction["source"],
    ...(row.note ? { note: String(row.note) } : {}),
    ...(row.transcript ? { transcript: String(row.transcript) } : {}),
    ...(row.payment_method ? { paymentMethod: row.payment_method as Transaction["paymentMethod"] } : {}),
    ...(row.review_status ? { reviewStatus: row.review_status as Transaction["reviewStatus"] } : {}),
    ...(String(row.unmatched || "[]") !== "[]" ? { unmatched: JSON.parse(String(row.unmatched)) } : {}),
    ...(Number(row.is_demo) ? { isDemo: true } : {}),
    ...(row.batch_id ? { batchId: String(row.batch_id) } : {}),
    ...(row.batch_summary ? { batchSummary: String(row.batch_summary) } : {}),
    ...(String(row.catalog || "[]") !== "[]" ? { catalog: JSON.parse(String(row.catalog)) } : {}),
  };
}

function values(tx: Transaction, ctx: StoreContext): InValue[] {
  return [tx.id, tx.type, tx.at, JSON.stringify(tx.items), tx.total, tx.source,
    tx.note ?? "", tx.transcript ?? "", tx.paymentMethod ?? "", tx.createdAt,
    tx.reviewStatus ?? "", JSON.stringify(tx.unmatched ?? []), tx.isDemo ? 1 : 0,
    tx.batchId ?? "", tx.batchSummary ?? "", JSON.stringify(tx.catalog ?? []),
    ctx.storeId, ctx.userId, timeKey(tx.at)];
}

const batchTransactionId = (storeId: string, key: string) =>
  createHash("sha256").update(`${storeId}:${key}`).digest("hex").slice(0, 32);

// A single write transaction serializes overlapping retries across Next.js instances.
export async function saveVoiceBatch(ctx: StoreContext, body: Record<string, unknown>): Promise<VoiceSaveResult> {
  fields(body, ["batchId", "at", "transcript", "catalog", "entries"]);
  const root = text(body.batchId, 97);
  const entries = body.entries;
  if (!root.trim() || !Array.isArray(entries) || !entries.length || entries.length > MAX_VOICE_ENTRIES) {
    throw new ApiError(400, "Batch suara tidak valid");
  }
  const prepared = entries.map((raw, index) => {
    const entry = object(raw);
    fields(entry, ["type", "items", "note", "paymentMethod", "reviewStatus", "unmatched", "batchSummary"]);
    if (entry.type !== "sale" && entry.type !== "staff_meal") throw new ApiError(400, "Tipe transaksi suara tidak valid");
    if (entry.reviewStatus !== "confirmed" && entry.reviewStatus !== "pending") throw new ApiError(400, "Status transaksi suara tidak valid");
    const batchId = voiceEntryKey(root, index);
    const tx = validateTransaction({
      ...entry, batchId, source: "voice", at: body.at, transcript: body.transcript,
      catalog: body.catalog ?? [],
    }, []);
    return { ...tx, id: batchTransactionId(ctx.storeId, batchId), createdAt: new Date().toISOString() };
  });

  const result = await serializeWrite(async () => {
    const db = await database();
    const write = await db.transaction("write");
    try {
      const ids = voiceBatchKeys(root).map((key) => batchTransactionId(ctx.storeId, key));
      const existing = await write.execute({
        sql: `SELECT ${listColumns} FROM transactions WHERE store_id=? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY length(batch_id), batch_id`,
        args: [ctx.storeId, ...ids],
      });
      if (existing.rows.length) {
        await write.commit();
        return { transactions: existing.rows.map(decode), replayed: true };
      }
      const statements = prepared.map((tx) => {
        const args = values(tx, ctx);
        return { sql: `INSERT INTO transactions (${columns}, at_utc) VALUES (${args.map(() => "?").join(",")})`, args };
      });
      await write.batch(statements);
      await write.commit();
      return { transactions: prepared.map(({ catalog: _, ...tx }) => tx), replayed: false };
    } finally {
      write.close();
    }
  });
  if (!result.replayed) {
    await rewardReferralForFirstTransaction(ctx).catch((error) => {
      console.error("referral reward failed", error instanceof Error ? error.name : "unknown");
    });
  }
  return result;
}

export async function createTransaction(ctx: StoreContext, body: Record<string, unknown>) {
  const created = await serializeWrite(async () => {
    const menu = await getMenu(ctx, { fresh: true, includeArchived: true });
    const validated = validateTransaction(body, menu);
    const tx: Transaction = {
      ...validated,
      id: validated.batchId ? batchTransactionId(ctx.storeId, validated.batchId) : randomBytes(16).toString("hex"),
      createdAt: new Date().toISOString(),
    };
    const db = await database();
    const args = values(tx, ctx);
    const placeholders = args.map(() => "?").join(",");
    if (tx.batchId) {
      await db.execute({
        sql: `INSERT INTO transactions (${columns}, at_utc) VALUES (${placeholders}) ON CONFLICT(id) DO NOTHING`,
        args,
      });
      const existing = await db.execute({
        sql: `SELECT ${columns} FROM transactions WHERE id = ? AND store_id = ?`,
        args: [tx.id, ctx.storeId],
      });
      if (!existing.rows.length) throw new ApiError(409, "ID transaksi bentrok; coba lagi");
      return decode(existing.rows[0]);
    }
    await db.execute({ sql: `INSERT INTO transactions (${columns}, at_utc) VALUES (${placeholders})`, args });
    return tx;
  });
  await rewardReferralForFirstTransaction(ctx).catch((error) => {
    console.error("referral reward failed", error instanceof Error ? error.name : "unknown");
  });
  return created;
}

export async function patchTransaction(ctx: StoreContext, id: string, patch: Record<string, unknown>) {
  return serializeWrite(async () => {
    if (!idPattern.test(id)) throw new ApiError(404, "transaksi tidak ditemukan");
    fields(patch, txFields);
    if (!Object.keys(patch).length || Object.values(patch).some((value) => value === null)) {
      throw new ApiError(400, "patch wajib diisi dan field tidak boleh null");
    }
    const menu = patch.items === undefined ? [] : await getMenu(ctx, { fresh: true, includeArchived: true });
    const db = await database();
    const transaction = await db.transaction("write");
    try {
      const result = await transaction.execute({
        sql: `SELECT ${columns} FROM transactions WHERE id = ? AND store_id = ?`,
        args: [id, ctx.storeId],
      });
      if (!result.rows.length) throw new ApiError(404, "transaksi tidak ditemukan");
      const { id: savedId, createdAt, ...saved } = decode(result.rows[0]);
      const tx: Transaction = {
        ...validateTransaction({ ...saved, ...patch }, menu, patch.items === undefined ? saved.items : undefined),
        id: savedId, createdAt,
      };
      const args = values(tx, ctx);
      await transaction.execute({
        sql: `UPDATE transactions SET type=?, at=?, items=?, total=?, source=?, note=?, transcript=?, payment_method=?,
          created_at=?, review_status=?, unmatched=?, is_demo=?, batch_id=?, batch_summary=?, catalog=?, at_utc=?
          WHERE id=? AND store_id=?`,
        args: [...args.slice(1, 16), args[18], id, ctx.storeId],
      });
      await transaction.commit();
      return tx;
    } finally {
      transaction.close();
    }
  });
}

export async function deleteTransaction(ctx: StoreContext, id: string) {
  return serializeWrite(async () => {
    if (!idPattern.test(id)) throw new ApiError(404, "transaksi tidak ditemukan");
    const db = await database();
    const result = await db.execute({
      sql: "DELETE FROM transactions WHERE id = ? AND store_id = ?",
      args: [id, ctx.storeId],
    });
    if (!result.rowsAffected) throw new ApiError(404, "transaksi tidak ditemukan");
  });
}

export async function listTransactions(ctx: StoreContext, params: URLSearchParams) {
  const from = params.get("from");
  const to = params.get("to");
  const kind = params.get("type");
  const multiple = params.get("types");
  const limitValue = params.get("limit");
  const limit = limitValue === null ? undefined : Number(limitValue);
  if (limit !== undefined && (!/^\d+$/.test(limitValue ?? "") || !Number.isInteger(limit) || limit < 1 || limit > 5000)) {
    throw new ApiError(400, "limit harus integer 1..5000");
  }
  if (kind && multiple !== null) throw new ApiError(400, "gunakan salah satu type atau types");
  const kinds = multiple === null ? (kind ? [kind] : []) : multiple.split(",");
  const clauses: string[] = ["store_id = ?"];
  const args: InValue[] = [ctx.storeId];
  const fromKey = from ? timeKey(from) : "";
  const toKey = to ? timeKey(to) : "";
  if (fromKey && toKey && fromKey >= toKey) throw new ApiError(400, "from harus sebelum to");
  if (fromKey) { clauses.push("at_utc >= ?"); args.push(fromKey); }
  if (toKey) { clauses.push("at_utc < ?"); args.push(toKey); }
  if (kinds.length) {
    if (kinds.length > txTypes.length || kinds.some((value) => !txTypes.includes(value as Transaction["type"]))) {
      throw new ApiError(400, "type tidak valid");
    }
    clauses.push(`type IN (${kinds.map(() => "?").join(",")})`);
    args.push(...kinds);
  }
  const db = await database();
  const where = " WHERE " + clauses.join(" AND ");
  const selection = `FROM transactions${where} ORDER BY at_utc DESC, created_at DESC, id`;
  const bounded = limit === undefined ? selection : selection + " LIMIT ?";
  const boundedArgs = limit === undefined ? args : [...args, limit];
  const [stats, result] = await db.batch([
    {
      sql: `SELECT count(*) AS count, coalesce(sum(length(CAST(items AS BLOB)) + length(CAST(note AS BLOB)) + length(CAST(transcript AS BLOB)) + 256), 0) AS bytes FROM (SELECT items,note,transcript ${bounded})`,
      args: boundedArgs,
    },
    {
      sql: `SELECT ${listColumns} ${selection} LIMIT ?`,
      args: [...args, limit ?? 5000],
    },
  ], "read");
  if (Number(stats.rows[0].count) > 5000 || Number(stats.rows[0].bytes) > 2 * 1024 * 1024) {
    throw new ApiError(400, "hasil terlalu banyak; gunakan filter from/to yang lebih sempit");
  }
  return result.rows.map(decode);
}

export async function summarize(ctx: StoreContext, range: SummaryRange, now = new Date()): Promise<Summary> {
  const day = 86400000;
  const wibOffset = 7 * 3600000;
  const today = Math.floor((now.getTime() + wibOffset) / day) * day - wibOffset;
  const count = range === "weekly" ? 2 : 7;
  const step = range === "weekly" ? 7 : 1;
  const labels = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const buckets = Array.from({ length: count }, (_, i) => {
    const start = new Date(today + (1 - (count - i) * step) * day);
    return {
      label: range === "weekly" ? (i === 0 ? "Minggu lalu" : "Minggu ini") : labels[new Date(start.getTime() + wibOffset).getUTCDay()],
      start: start.toISOString(),
      revenue: 0, belanjaModal: 0, operasional: 0, profit: 0,
    };
  });
  const db = await database();
  const keys = [
    ...buckets.map((bucket) => timeKey(bucket.start)),
    timeKey(new Date(new Date(buckets[count - 1].start).getTime() + step * day).toISOString()),
  ];
  const bucketWhen = buckets.slice(0, -1).map((_, i) => `WHEN at_utc < ? THEN ${i}`).join(" ");
  const result = await db.execute({
    sql: `SELECT
      CASE ${bucketWhen} ELSE ${count - 1} END AS bucket_idx,
      coalesce(sum(CASE WHEN type='sale' THEN total ELSE 0 END),0) AS revenue,
      coalesce(sum(CASE WHEN type='belanja_modal' THEN total ELSE 0 END),0) AS belanja,
      coalesce(sum(CASE WHEN type IN ('operasional','staff_meal') THEN total ELSE 0 END),0) AS operational,
      coalesce(sum(CASE WHEN type='staff_meal' THEN total ELSE 0 END),0) AS staff,
      coalesce(sum(CASE WHEN type='sale' AND payment_method='tunai' THEN total ELSE 0 END),0) AS tunai,
      coalesce(sum(CASE WHEN type='sale' AND payment_method='qris' THEN total ELSE 0 END),0) AS qris,
      count(CASE WHEN type='sale' THEN 1 END) AS sales
      FROM transactions WHERE store_id = ? AND at_utc >= ? AND at_utc < ?
      AND review_status NOT IN ('pending','discarded') AND is_demo=0
      GROUP BY bucket_idx`,
    args: [...keys.slice(1, count), ctx.storeId, keys[0], keys[count]],
  });
  const byBucket = new Map<number, Row>();
  for (const row of result.rows) byBucket.set(Number(row.bucket_idx), row);
  const totals: Summary["totals"] = {
    revenue: 0, belanjaModal: 0, operasional: 0, profit: 0, saleCount: 0, staffMeals: 0,
    paymentBreakdown: { tunai: 0, qris: 0, other: 0 },
  };
  buckets.forEach((bucket, i) => {
    const row = byBucket.get(i);
    bucket.revenue = Number(row?.revenue ?? 0);
    bucket.belanjaModal = Number(row?.belanja ?? 0);
    bucket.operasional = Number(row?.operational ?? 0);
    bucket.profit = bucket.revenue - bucket.belanjaModal - bucket.operasional;
    totals.revenue += bucket.revenue;
    totals.belanjaModal += bucket.belanjaModal;
    totals.operasional += bucket.operasional;
    totals.profit += bucket.profit;
    totals.saleCount += Number(row?.sales ?? 0);
    totals.staffMeals += Number(row?.staff ?? 0);
    const tunai = Number(row?.tunai ?? 0);
    const qris = Number(row?.qris ?? 0);
    totals.paymentBreakdown!.tunai += tunai;
    totals.paymentBreakdown!.qris += qris;
    totals.paymentBreakdown!.other += Math.max(0, bucket.revenue - tunai - qris);
    bucket.start = new Date(new Date(bucket.start).getTime() + wibOffset).toISOString().slice(0, 19) + "+07:00";
  });
  return { range, buckets, totals };
}
