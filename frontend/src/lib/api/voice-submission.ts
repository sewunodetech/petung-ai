import type { NewTransaction, Transaction } from "./types";

export const MAX_VOICE_ENTRIES = 10;

export interface VoiceSubmission {
  batchId: string;
  at: string;
  transcript: string;
  catalog: NonNullable<NewTransaction["catalog"]>;
  entries: Pick<NewTransaction, "type" | "items" | "note" | "paymentMethod" | "reviewStatus" | "unmatched" | "batchSummary">[];
}

export interface VoiceSaveResult {
  transactions: Transaction[];
  replayed: boolean;
}

// Earlier clients saved multi-order batches as root-1, root-2, ... .
// Reserve the root for the first order regardless of how a retry was parsed.
export function voiceBatchKeys(root: string) {
  return [root, ...Array.from({ length: MAX_VOICE_ENTRIES }, (_, i) => `${root}-${i + 1}`)];
}

export function voiceEntryKey(root: string, index: number) {
  return index === 0 ? root : `${root}-${index + 1}`;
}
