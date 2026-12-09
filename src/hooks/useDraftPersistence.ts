import { useEffect, useRef, useCallback } from "react";
import { pickNewerDraft, remoteDeleteDraft, remoteLoadDraft, remoteSaveDraft } from "@/lib/userDraftsRemote";

/**
 * Generic draft persistence hook for test components
 * Provides localStorage-based draft saving with debouncing
 */

interface DraftPersistenceOptions<T> {
  /** Unique key for this draft (e.g., "compressive", "slump", "grading") */
  draftKey: string;
  /** Current state to persist */
  state: T;
  /** Function to restore state from draft */
  onRestore: (draft: T) => void;
  /** Optional: function to check if draft is valid for current context */
  isValidForContext?: (draft: T) => boolean;
  /** Debounce delay in ms */
  debounceMs?: number;
  /** Enable/disable persistence */
  enabled?: boolean;
}

interface StoredDraft<T> {
  data: T;
  timestamp: number;
  projectId?: string | number;
}

export const useDraftPersistence = <T,>({
  draftKey,
  state,
  onRestore,
  isValidForContext,
  debounceMs = 1000,
  enabled = true,
}: DraftPersistenceOptions<T>) => {
  const storageKey = `lab_draft:${draftKey}`;
  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  const isHydratedRef = useRef(false);
  const skipPersistRef = useRef(false);

  // Save draft to localStorage
  const saveDraft = useCallback(() => {
    if (!enabled || skipPersistRef.current) {
      if (skipPersistRef.current) {
        console.log(`[DraftPersistence:${draftKey}] Skipping save: flagged to skip`);
      }
      return;
    }

    if (!isHydratedRef.current) {
      console.log(`[DraftPersistence:${draftKey}] Skipping save: not hydrated yet`);
      return;
    }

    try {
      const draft: StoredDraft<T> = {
        data: state,
        timestamp: Date.now(),
        projectId: (state as { projectId?: string | number })?.projectId,
      };
      localStorage.setItem(`lab_draft:${draftKey}`, JSON.stringify(draft));
      // Mirror to the shared remote draft store (local cache stays for offline).
      void remoteSaveDraft(`lab_draft:${draftKey}`, draft).catch(() => { /* already swallows */ });
      console.log(`[DraftPersistence:${draftKey}] Draft saved`);
    } catch (error) {
      console.error(`[DraftPersistence:${draftKey}] Failed to save draft:`, error);
    }
  }, [draftKey, state, enabled]);

  // Debounced save
  const debouncedSave = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(saveDraft, debounceMs);
  }, [saveDraft, debounceMs]);

  // Clear draft
  const clearDraft = useCallback(() => {
    try {
      localStorage.removeItem(`lab_draft:${draftKey}`);
      void remoteDeleteDraft(`lab_draft:${draftKey}`).catch(() => { /* already swallows */ });
      console.log(`[DraftPersistence:${draftKey}] Draft cleared`);
    } catch (error) {
      console.error(`[DraftPersistence:${draftKey}] Failed to clear draft:`, error);
    }
  }, [draftKey]);

  // Load draft from localStorage
  const loadDraft = useCallback((): T | null => {
    try {
      const stored = localStorage.getItem(`lab_draft:${draftKey}`);
      if (!stored) return null;

      const draft: StoredDraft<T> = JSON.parse(stored);
      
      // Check if draft is valid for current context
      if (isValidForContext && !isValidForContext(draft.data)) {
        console.log(`[DraftPersistence:${draftKey}] Draft not valid for current context, clearing`);
        clearDraft();
        return null;
      }

      console.log(`[DraftPersistence:${draftKey}] Draft loaded from ${new Date(draft.timestamp).toLocaleTimeString()}`);
      return draft.data;
    } catch (error) {
      console.error(`[DraftPersistence:${draftKey}] Failed to load draft:`, error);
      return null;
    }
  }, [draftKey, isValidForContext, clearDraft]);

  // Auto-save on state change
  useEffect(() => {
    if (isHydratedRef.current && enabled) {
      debouncedSave();
    }
  }, [state, debouncedSave, enabled]);

  // Load draft on mount: shared remote copy + local cache, last-write-wins.
  useEffect(() => {
    let cancelled = false;
    const key = `lab_draft:${draftKey}`;

    const readLocalWrapper = (): StoredDraft<T> | null => {
      try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as StoredDraft<T>) : null;
      } catch {
        return null;
      }
    };

    (async () => {
      const local = readLocalWrapper();
      let remote: StoredDraft<T> | null = null;
      try {
        remote = await remoteLoadDraft<StoredDraft<T>>(key);
      } catch { /* local fallback */ }
      if (cancelled) return;

      const chosen = pickNewerDraft(local, remote);

      if (chosen && typeof chosen.data !== "undefined" && chosen.data !== null) {
        if (isValidForContext && !isValidForContext(chosen.data)) {
          console.log(`[DraftPersistence:${draftKey}] Draft not valid for current context, clearing`);
          clearDraft();
        } else {
          try { localStorage.setItem(key, JSON.stringify(chosen)); } catch { /* cache only */ }
          console.log(`[DraftPersistence:${draftKey}] Draft loaded (${remote === chosen ? "remote" : "local"})`);
          onRestore(chosen.data);
        }
      }
      if (!cancelled) isHydratedRef.current = true;
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  return {
    saveDraft,
    loadDraft,
    clearDraft,
    setSkipPersist: (skip: boolean) => { skipPersistRef.current = skip; },
    isHydrated: isHydratedRef.current,
  };
};

export default useDraftPersistence;
