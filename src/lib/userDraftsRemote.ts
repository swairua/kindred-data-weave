/**
 * Remote per-user drafts. Saved drafts are stored server-side in `user_drafts`
 * (migration: migrate_user_drafts_remote.sql); localStorage is only a cache so
 * reads stay fast and offline scratch isn't lost.
 *
 * Conflict policy: last-write-wins. Remote rows are authoritative; on restore,
 * when both a remote and local copy exist, `pickNewerDraft` keeps whichever
 * `timestamp` (client ms) is larger. Saves write local + remote; clears clear
 * local + remote.
 */
import { apiRequest } from "@/lib/api";

const canUseRemote = (): boolean => typeof apiRequest === "function";

export const remoteLoadDraft = async <T>(key: string): Promise<T | null> => {
  if (!canUseRemote()) return null;
  try {
    const res = await apiRequest<{ payload?: T | null }>(undefined, { action: "draftget", key });
    return (res?.payload ?? null) as T | null;
  } catch {
    return null;
  }
};

export const remoteSaveDraft = async (key: string, value: unknown): Promise<void> => {
  if (!canUseRemote()) return;
  try {
    await apiRequest(
      { method: "POST", body: JSON.stringify({ key, payload: value }) },
      { action: "draftsave" },
    );
  } catch {
    // Offline / server unavailable: local cache still holds it; next save retries.
  }
};

export const remoteDeleteDraft = async (key: string): Promise<void> => {
  if (!canUseRemote()) return;
  try {
    await apiRequest({ method: "POST", body: JSON.stringify({ key }) }, { action: "draftdelete" });
  } catch {
    // Offline / server unavailable: local cache cleared; remote will be overwritten next save.
  }
};

export interface TimestampedDraft {
  timestamp?: number;
}

/** Last-write-wins: pick the draft with the newer `timestamp`. Remote wins ties. */
export const pickNewerDraft = <T extends TimestampedDraft>(local: T | null, remote: T | null): T | null => {
  if (!local) return remote;
  if (!remote) return local;
  const localTime = typeof local.timestamp === "number" ? local.timestamp : 0;
  const remoteTime = typeof remote.timestamp === "number" ? remote.timestamp : 0;
  return localTime > remoteTime ? local : remote;
};
