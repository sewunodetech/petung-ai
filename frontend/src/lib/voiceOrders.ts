import type { NewTransaction, PetungApi, Transaction } from "./api/types";

export interface VoiceDraft extends NewTransaction {
  reviewId: string;
  unmatched: string[];
  type: "sale" | "staff_meal";
  source: "voice";
  transcript: string;
}

type VoiceApi = Pick<PetungApi, "parseOrder" | "createTransaction">;
type VoiceResult = { kind: "review"; draft: VoiceDraft } | { kind: "saved"; transaction: Transaction } | { kind: "empty" };

export function saveVoiceDraft(api: Pick<PetungApi, "createTransaction">, draft: VoiceDraft) {
  return api.createTransaction({
    at: draft.at, type: draft.type, source: draft.source, transcript: draft.transcript,
    items: draft.items, note: draft.note,
  });
}

export async function recordVoiceOrder(api: VoiceApi, text: string, forceStaff: boolean): Promise<VoiceResult> {
  const at = new Date().toISOString();
  const parsed = await api.parseOrder(text, "owner");
  const type = forceStaff || parsed.kind === "staff_meal" ? "staff_meal" : "sale";
  const draft: VoiceDraft = {
    reviewId: crypto.randomUUID(), at, type, source: "voice", transcript: text,
    items: parsed.items, unmatched: parsed.unmatched,
    ...(type === "staff_meal" ? { note: "Konsumsi karyawan" } : {}),
  };
  if (parsed.unmatched.length) return { kind: "review", draft };
  if (!parsed.items.length) return { kind: "empty" };
  return { kind: "saved", transaction: await saveVoiceDraft(api, draft) };
}
