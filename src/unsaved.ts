/**
 * Keeps what's been typed in the recipe form on this device until it's saved,
 * so signing in again, a reload or the phone closing the app doesn't lose it.
 */
const KEEP_MS = 14 * 86400_000;
const keyFor = (id?: string) => `unsaved-recipe:${id ?? "new"}`;

export function keepUnsaved(id: string | undefined, form: unknown) {
  try {
    localStorage.setItem(keyFor(id), JSON.stringify({ at: Date.now(), form }));
  } catch {
    /* storage unavailable or full */
  }
}

export function readUnsaved<T>(id?: string): T | null {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(id)) ?? "null") as { at: number; form: T } | null;
    return v && Date.now() - v.at < KEEP_MS ? v.form : null;
  } catch {
    return null;
  }
}

export function dropUnsaved(id?: string) {
  try {
    localStorage.removeItem(keyFor(id));
  } catch {
    /* storage unavailable */
  }
}
