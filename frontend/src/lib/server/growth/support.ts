import "server-only";
import { ApiError, fields, object } from "../http";
import type { StoreContext } from "../tenancy";
import { growthDatabase } from "./db";
import { maskEmail, maskPhone, newId } from "./util";

export const SUPPORT_STATUSES = ["new", "in_progress", "done"] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];
export const SUPPORT_STATUS_LABEL: Record<SupportStatus, string> = {
  new: "Baru",
  in_progress: "Diproses",
  done: "Selesai",
};

export interface SupportMessage {
  id: number;
  sender: "user" | "admin";
  body: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  subject: string;
  status: SupportStatus;
  createdAt: string;
  updatedAt: string;
  messages: SupportMessage[];
}

export interface AdminSupportTicket extends SupportTicket {
  storeId: string;
  storeName: string;
  emailMasked: string;
  phoneMasked: string;
}

function cleanSubject(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ApiError(400, "Subjek tidak valid");
  const subject = value.replace(/\s+/g, " ").trim();
  if (subject.length > 120) throw new ApiError(400, "Subjek maksimal 120 karakter");
  return subject;
}

function cleanMessage(value: unknown, field = "Pesan"): string {
  if (typeof value !== "string") throw new ApiError(400, `${field} wajib diisi`);
  const message = value.trim();
  if (message.length < 5 || message.length > 2000) throw new ApiError(400, `${field} harus 5–2000 karakter`);
  return message;
}

async function messagesForTickets(ticketIds: string[]): Promise<Map<string, SupportMessage[]>> {
  const map = new Map<string, SupportMessage[]>();
  if (!ticketIds.length) return map;
  const db = await growthDatabase();
  const res = await db.execute({
    sql: `SELECT id,ticket_id,sender,body,created_at FROM support_messages
          WHERE ticket_id IN (${ticketIds.map(() => "?").join(",")}) ORDER BY id`,
    args: ticketIds,
  });
  for (const raw of res.rows) {
    const row = raw as Record<string, unknown>;
    const ticketId = String(row.ticket_id);
    const list = map.get(ticketId) ?? [];
    list.push({
      id: Number(row.id), sender: String(row.sender) as SupportMessage["sender"],
      body: String(row.body), createdAt: String(row.created_at),
    });
    map.set(ticketId, list);
  }
  return map;
}

export async function createSupportTicket(ctx: StoreContext, raw: unknown): Promise<SupportTicket> {
  const body = object(raw);
  fields(body, ["subject", "message"]);
  const subject = cleanSubject(body.subject);
  const message = cleanMessage(body.message);
  const db = await growthDatabase();
  const id = newId("tkt");
  const now = new Date().toISOString();
  const tx = await db.transaction("write");
  try {
    await tx.execute({
      sql: "INSERT INTO support_tickets(id,store_id,user_id,subject,message,status,created_at,updated_at) VALUES (?,?,?,?,?,'new',?,?)",
      args: [id, ctx.storeId, ctx.userId, subject, message, now, now],
    });
    await tx.execute({
      sql: "INSERT INTO support_messages(ticket_id,sender,admin_id,body,created_at) VALUES (?,'user','',?,?)",
      args: [id, message, now],
    });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    throw error;
  } finally {
    tx.close();
  }
  return { id, subject, status: "new", createdAt: now, updatedAt: now, messages: [{ id: 0, sender: "user", body: message, createdAt: now }] };
}

export async function listSupportTicketsForUser(ctx: StoreContext): Promise<SupportTicket[]> {
  const db = await growthDatabase();
  const res = await db.execute({
    sql: "SELECT id,subject,status,created_at,updated_at FROM support_tickets WHERE store_id=? ORDER BY updated_at DESC, id DESC",
    args: [ctx.storeId],
  });
  const ids = res.rows.map((r) => String(r.id));
  const messages = await messagesForTickets(ids);
  return res.rows.map((raw) => {
    const row = raw as Record<string, unknown>;
    const id = String(row.id);
    return {
      id, subject: String(row.subject ?? ""), status: String(row.status) as SupportStatus,
      createdAt: String(row.created_at), updatedAt: String(row.updated_at), messages: messages.get(id) ?? [],
    };
  });
}

export async function replySupportTicketAsUser(ctx: StoreContext, ticketId: string, rawMessage: unknown): Promise<SupportTicket> {
  const message = cleanMessage(rawMessage);
  const db = await growthDatabase();
  const row = (await db.execute({ sql: "SELECT id,status FROM support_tickets WHERE id=? AND store_id=?", args: [ticketId, ctx.storeId] })).rows[0];
  if (!row) throw new ApiError(404, "Tiket support tidak ditemukan");
  const now = new Date().toISOString();
  const tx = await db.transaction("write");
  try {
    await tx.execute({
      sql: "INSERT INTO support_messages(ticket_id,sender,admin_id,body,created_at) VALUES (?,'user','',?,?)",
      args: [ticketId, message, now],
    });
    const nextStatus = String(row.status) === "done" ? "new" : String(row.status);
    await tx.execute({ sql: "UPDATE support_tickets SET status=?, updated_at=? WHERE id=?", args: [nextStatus, now, ticketId] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    throw error;
  } finally {
    tx.close();
  }
  const tickets = await listSupportTicketsForUser(ctx);
  const ticket = tickets.find((item) => item.id === ticketId);
  if (!ticket) throw new ApiError(404, "Tiket support tidak ditemukan");
  return ticket;
}

export async function listSupportTicketsAdmin(filter?: { status?: string }): Promise<AdminSupportTicket[]> {
  const db = await growthDatabase();
  const status = filter?.status && (SUPPORT_STATUSES as readonly string[]).includes(filter.status) ? filter.status : "";
  const res = await db.execute({
    sql: `SELECT t.*, s.name AS store_name, u.email, p.value AS profile_value
          FROM support_tickets t
          LEFT JOIN stores s ON s.id = t.store_id
          LEFT JOIN users u ON u.id = t.user_id
          LEFT JOIN store_profiles p ON p.store_id = t.store_id
          ${status ? "WHERE t.status = ?" : ""}
          ORDER BY CASE t.status WHEN 'new' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, t.updated_at DESC`,
    args: status ? [status] : [],
  });
  const ids = res.rows.map((r) => String(r.id));
  const messages = await messagesForTickets(ids);
  return res.rows.map((raw) => {
    const row = raw as Record<string, unknown>;
    let profile: { name?: string; whatsappNumber?: string } = {};
    try { profile = row.profile_value ? JSON.parse(String(row.profile_value)) : {}; } catch {}
    const id = String(row.id);
    return {
      id,
      storeId: String(row.store_id),
      storeName: profile.name || String(row.store_name || "Warung tanpa nama"),
      emailMasked: maskEmail(String(row.email ?? "")),
      phoneMasked: maskPhone(profile.whatsappNumber ?? ""),
      subject: String(row.subject ?? ""),
      status: String(row.status) as SupportStatus,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      messages: messages.get(id) ?? [],
    };
  });
}

export async function replySupportTicketAsAdmin(ticketId: string, adminId: string, rawMessage: unknown): Promise<void> {
  const message = cleanMessage(rawMessage, "Balasan");
  const db = await growthDatabase();
  const row = (await db.execute({ sql: "SELECT id,status FROM support_tickets WHERE id=?", args: [ticketId] })).rows[0];
  if (!row) throw new ApiError(404, "Tiket support tidak ditemukan");
  const now = new Date().toISOString();
  const nextStatus = String(row.status) === "new" ? "in_progress" : String(row.status);
  const tx = await db.transaction("write");
  try {
    await tx.execute({
      sql: "INSERT INTO support_messages(ticket_id,sender,admin_id,body,created_at) VALUES (?,'admin',?,?,?)",
      args: [ticketId, adminId.slice(0, 80), message, now],
    });
    await tx.execute({ sql: "UPDATE support_tickets SET status=?, updated_at=? WHERE id=?", args: [nextStatus, now, ticketId] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    throw error;
  } finally {
    tx.close();
  }
}

export async function setSupportTicketStatus(ticketId: string, rawStatus: unknown): Promise<void> {
  const status = String(rawStatus ?? "");
  if (!(SUPPORT_STATUSES as readonly string[]).includes(status)) throw new ApiError(400, "Status support tidak valid");
  const db = await growthDatabase();
  const res = await db.execute({
    sql: "UPDATE support_tickets SET status=?, updated_at=? WHERE id=?",
    args: [status, new Date().toISOString(), ticketId],
  });
  if (!res.rowsAffected) throw new ApiError(404, "Tiket support tidak ditemukan");
}
