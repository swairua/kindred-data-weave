/**
 * Switch the engineering standard for a test family.
 *
 * `value` is the canonical label stored on the project; changing it fires
 * `onChange` (and, when `projectId` is given, persists `projects.standard`
 * via `setProjectStandard`) so derived values recompute and reports relabel.
 * Options honour the admin's `active_standards`; the lab default comes from
 * `policy_settings.default_standard` when `value` is empty.
 */
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { availableStandards, resolveStandard, type StandardFamily } from "@/lib/standards";
import { setProjectStandard } from "@/lib/api";
import { toast } from "sonner";

export const StandardSwitcher = ({
  family,
  value,
  projectId,
  onChange,
  disabled = false,
}: {
  family: StandardFamily;
  value?: string | null;
  projectId?: number | null;
  onChange: (label: string) => void;
  disabled?: boolean;
}) => {
  const selectedStandard = resolveStandard(family, value);
  const options = availableStandards(family);
  const visibleOptions = options.some((option) => option.id === selectedStandard.id)
    ? options
    : [selectedStandard, ...options];
  const selected = selectedStandard.id;

  return (
    <Select
      value={selected}
      disabled={disabled}
      onValueChange={async (id) => {
        const standard = options.find((option) => option.id === id);
        if (!standard) return;
        if (projectId != null) {
          try {
            await setProjectStandard(projectId, standard.label);
          } catch {
            toast.error("Failed to save project standard");
            return;
          }
        }
        onChange(standard.label);
      }}
    >
      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
      <SelectContent>
        {options.map((standard) => (
          <SelectItem key={standard.id} value={standard.id}>{standard.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
