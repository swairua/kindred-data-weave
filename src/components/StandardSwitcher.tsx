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
  const options = availableStandards(family);
  const selected = resolveStandard(family, value).label;

  return (
    <Select
      value={selected}
      disabled={disabled}
      onValueChange={(label) => {
        onChange(label);
        if (projectId != null) void setProjectStandard(projectId, label).catch(() => { /* local selection still applies */ });
      }}
    >
      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
      <SelectContent>
        {options.map((standard) => (
          <SelectItem key={standard.id} value={standard.label}>{standard.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
