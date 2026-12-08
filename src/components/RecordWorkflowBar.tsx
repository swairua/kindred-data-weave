import { useContext, useEffect, useState } from "react";
import { CheckCircle2, ClipboardCheck, FileCheck2, Inbox, Save } from "lucide-react";
import { toast } from "sonner";
import { readRecord, updateRecord } from "@/lib/api";
import { SessionContext } from "@/context/SessionContext";
import {
  TEST_WORKFLOW_STAGES,
  nextWorkflowStage,
  normaliseWorkflowStage,
  workflowStageLabel,
  type TestWorkflowStage,
} from "@/lib/testWorkflow";

const STAGE_ICON = {
  received: Inbox,
  tested: ClipboardCheck,
  checked: FileCheck2,
  approved: CheckCircle2,
} as const;

interface StoredResult {
  payload_json?: unknown;
}

interface RecordWorkflowBarProps {
  resultId?: string | number | null;
  currentUserName?: string;
  testedBy?: string;
}

const payloadObject = (raw: unknown): Record<string, unknown> => {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { /* not JSON */ }
  }
  return {};
};

/** Compact Received → Tested → Checked → Approved rail on a saved test record. */
const RecordWorkflowBar = ({ resultId, currentUserName = "", testedBy = "" }: RecordWorkflowBarProps) => {
  const [stage, setStage] = useState<TestWorkflowStage | null>(null);
  const [recordTestedBy, setRecordTestedBy] = useState("");
  const [busy, setBusy] = useState(false);
  const session = useContext(SessionContext);
  const user = session?.user;
  const activeUserName = currentUserName || user?.name || "";

  useEffect(() => {
    if (!resultId) {
      setStage(null);
      return;
    }
    let active = true;
    readRecord<StoredResult>("test_results", resultId)
      .then((response) => {
        if (!active) return;
        const payload = payloadObject(response.data?.payload_json);
        const stored = payload.workflowStage ?? payload.workflow_stage;
        setStage(normaliseWorkflowStage(stored ?? "received"));
        setRecordTestedBy(typeof payload.testedBy === "string" ? payload.testedBy : "");
      })
      .catch(() => {
        if (active) setStage(null);
      });
    return () => {
      active = false;
    };
  }, [resultId]);

  const advance = async () => {
    if (!resultId || !stage) return;
    const next = nextWorkflowStage(stage);
    if (!next) return;
    if (next === "checked" && activeUserName && (testedBy || recordTestedBy) &&
        activeUserName.trim().toLowerCase() === (testedBy || recordTestedBy).trim().toLowerCase()) {
      toast.error("The person who tested this record cannot also check it.");
      return;
    }
    setBusy(true);
    try {
      const current = await readRecord<StoredResult>("test_results", resultId);
      const payload = payloadObject(current.data?.payload_json);
      payload.workflowStage = next;
      if (next === "checked") payload.checkedBy = activeUserName || null;
      if (next === "approved") payload.approvedBy = activeUserName || null;
      await updateRecord("test_results", resultId, { payload_json: JSON.stringify(payload) });
      setStage(next);
      toast.success(`Record marked ${workflowStageLabel(next).toLowerCase()}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update workflow status");
    } finally {
      setBusy(false);
    }
  };

  if (!resultId || !stage) return null;
  const currentIndex = TEST_WORKFLOW_STAGES.indexOf(stage);
  const next = nextWorkflowStage(stage);

  return (
    <div className="mb-4 rounded-lg border bg-card px-3 py-2.5">
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            window.dispatchEvent(new CustomEvent("kindred:save-test"));
            toast.success("Draft saved");
          }}
          className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium hover:bg-accent"
        >
          <Save className="h-3.5 w-3.5" /> Save draft
        </button>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("kindred:save-and-next"))}
          className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium hover:bg-accent"
        >
          Save and add next sample
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {TEST_WORKFLOW_STAGES.map((item, index) => {
          const Icon = STAGE_ICON[item];
          const done = index < currentIndex;
          const activeItem = index === currentIndex;
          return (
            <div key={item} className="flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium ${
                  activeItem
                    ? "bg-primary text-primary-foreground"
                    : done
                      ? "bg-primary/10 text-primary"
                      : "bg-muted text-muted-foreground"
                }`}
                title={`${workflowStageLabel(item)}${activeItem ? " (current)" : ""}`}
              >
                <Icon className="h-3.5 w-3.5" />
                {workflowStageLabel(item)}
              </span>
              {index < TEST_WORKFLOW_STAGES.length - 1 && <span className="text-muted-foreground/50">→</span>}
            </div>
          );
        })}
        {next && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void advance()}
            className="ml-auto rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {busy
              ? "Saving…"
              : next === "tested"
                ? "Mark as tested"
                : next === "checked"
                  ? "Submit for checking"
                  : "Approve report"}
          </button>
        )}
      </div>
    </div>
  );
};

export default RecordWorkflowBar;
