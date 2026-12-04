import { useState } from "react";
import { cn } from "@/lib/utils";
import { ChevronUp, ChevronDown } from "lucide-react";

export interface SummaryItem {
  label: string;
  value?: string | number | null;
}

interface FormSummaryBarProps {
  items: SummaryItem[];
  label?: string;
  className?: string;
}

/**
 * Read-only "what has been filled or generated so far" line shown at the top of
 * every step of a multi-step form. Values are never editable here — each form
 * starts with empty inputs, and the summary is the only place earlier answers
 * are carried forward.
 *
 * The summary is collapsed by default. Click the label to toggle visibility.
 * When expanded, shows all filled summary items. When collapsed, shows only
 * the label with a chevron indicator.
 */
export const FormSummaryBar = ({ items, label = "Summary", className }: FormSummaryBarProps) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const filled = items.filter(
    (item) => item.value !== null && item.value !== undefined && String(item.value).trim() !== "",
  );
  if (filled.length === 0) return null;

  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "w-full",
        className,
      )}
    >
      <div
        onClick={() => setIsExpanded((prev) => !prev)}
        role="button"
        aria-expanded={isExpanded}
        aria-label={isExpanded ? "Collapse summary" : "Expand summary"}
        className={cn(
          "flex items-center gap-2 rounded-sm px-3 py-1.5 cursor-pointer hover:bg-muted transition-colors hover:underline",
          isExpanded ? "bg-muted/20" : "",
        )}
      >
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            isExpanded ? "rotate-180" : "",
            "text-muted-foreground transition-transform",
          )}
        />
        <span className="font-semibold uppercase text-sm tracking-wider text-foreground">{label}</span>
      </div>
      {isExpanded && filled.map((item, index) => (
        <span key={`${item.label}-${index}-${item.value}`} className="mt-1 text-xs text-foreground">
          <span className="font-medium">{item.label}</span>{" "}
          <span>{item.value}</span>
        </span>
      ))}
    </div>
  );
};