export function todayWIB(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
}

export function receiptTimestamp(date: string): string {
  const at = `${date}T00:00:00+07:00`;
  const parsed = new Date(at);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || todayWIB(parsed) !== date) {
    throw new Error("Tanggal struk tidak valid.");
  }
  return at;
}
