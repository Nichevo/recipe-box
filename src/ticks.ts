import { ApiError, tickShopping, type ShoppingItem } from "./api";

/**
 * Shopping list ticks made without a connection (or signed out). They're kept
 * on the device, shown on the list, and sent when the app can be reached again.
 */
type Pending = Record<string, { done: number; at: number }>;
const KEY = "shopping.pending-ticks";
const KEEP_MS = 7 * 86400_000;

function read(): Pending {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Pending;
    return Object.fromEntries(Object.entries(all).filter(([, t]) => Date.now() - t.at < KEEP_MS));
  } catch {
    return {};
  }
}
function write(p: Pending) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable */
  }
}

export function setPending(id: string, done: number | null) {
  const { [id]: _before, ...others } = read();
  write(done === null ? others : { ...others, [id]: { done, at: Date.now() } });
}

/** The list with unsent ticks applied (the copy saved for offline doesn't have them). */
export function withPending(items: ShoppingItem[]): ShoppingItem[] {
  const p = read();
  return items.map((it) => (p[it.id] ? { ...it, done: p[it.id]!.done } : it));
}

let sending: Promise<number> | null = null;
/** Send unsent ticks. Returns how many went. */
export function sendPending(): Promise<number> {
  sending ??= (async () => {
    let sent = 0;
    for (const [id, t] of Object.entries(read())) {
      try {
        await tickShopping(id, !!t.done);
        sent++;
      } catch (e) {
        if (e instanceof ApiError && !e.reached) break; // still can't be reached: keep the rest
        // Otherwise it was refused, e.g. someone removed the item: let it go.
      }
      // Leave it if it was changed again while this was being sent.
      if (read()[id]?.at === t.at) setPending(id, null);
    }
    return sent;
  })().finally(() => (sending = null));
  return sending;
}
