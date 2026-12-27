// Local SQLite uses a synchronous driver. Serialize writes so a waiting lock
// cannot block the event loop while another request is committing its transaction.
let pendingWrites: Promise<unknown> = Promise.resolve();
export function serializeWrite<T>(work: () => Promise<T>): Promise<T> {
  const result = pendingWrites.then(work);
  pendingWrites = result.catch(() => undefined);
  return result;
}
