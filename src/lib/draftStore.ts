/**
 * Namespaced, JSON-safe draft store with one canonical prefix.
 *
 * Why this exists: every test used to invent its own localStorage key
 * ("atterbergProjectState", "enhancedAtterbergTests", "atterberg_selection",
 * "lab_project_prefs", etc.), so clearing or debugging stale drafts required
 * an admin page to enumerate them all. The store below provides the two
 * operations every call site needs and silently coerces bad payloads to fallback.
 */
import { remoteDeleteDraft, remoteLoadDraft, remoteSaveDraft } from "@/lib/userDraftsRemote";

const DRAFT_PREFIX = "lab_draft:";
const DRAFT_VERSION_KEY = "lab_draft:__version";
const DRAFT_VERSION = 1;

const keyFor = (name: string) => `${DRAFT_PREFIX}${name.replace(/^lab_draft:/, "")}`;

/** True once per session if the draft format was reset to a new version. */
export const consumeDraftVersionBump = (): boolean => {
  try {
    const marker = window.localStorage.getItem(DRAFT_VERSION_KEY);
    if (marker !== String(DRAFT_VERSION)) {
      window.localStorage.setItem(DRAFT_VERSION_KEY, String(DRAFT_VERSION));
      return marker !== null && marker !== String(DRAFT_VERSION);
    }
  } catch {
    // storage unavailable (private mode, quota) — skip the bump check
  }
  return false;
};

export const loadDraft = <T,>(name: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(keyFor(name));
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    return (parsed as T) ?? fallback;
  } catch {
    return fallback;
  }
};

/**
 * Load a draft preferring the shared remote copy. A remote hit refreshes the
 * local cache; otherwise the local cache (or `fallback`) is used. Conflicts
 * resolve last-write-wins server-side; remote wins when it has a copy.
 */
export const loadDraftRemote = async <T,>(name: string, fallback: T): Promise<T> => {
  try {
    const remote = await remoteLoadDraft<T>(keyFor(name));
    if (remote !== null && remote !== undefined) {
      try { window.localStorage.setItem(keyFor(name), JSON.stringify(remote)); } catch { /* cache only */ }
      return remote;
    }
  } catch { /* fall back to local */ }
  return loadDraft(name, fallback);
};

export const saveDraft = (name: string, value: unknown): boolean => {
  try {
    window.localStorage.setItem(keyFor(name), JSON.stringify(value));
  } catch (error) {
    console.error(`[DraftStore] Failed to persist ${keyFor(name)}:`, error);
    // Still attempt remote; local cache isn't required for remote persistence.
  }
  void remoteSaveDraft(keyFor(name), value).catch(() => { /* remoteSaveDraft already swallows */ });
  return true;
};

export const removeDraft = (name: string): void => {
  try {
    window.localStorage.removeItem(keyFor(name));
  } catch {
    // ignore
  }
  void remoteDeleteDraft(keyFor(name)).catch(() => { /* remoteDeleteDraft already swallows */ });
};
