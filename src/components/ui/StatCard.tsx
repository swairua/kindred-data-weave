interface StatCardProps {
  label: string;
  value: string | number;
  tone?: "default" | "success" | "info" | "warning";
}

const toneClass = {
  default: "",
  success: "text-emerald-700",
  info: "text-blue-700",
  warning: "text-amber-700",
} as const;

/** Small summary tile used on list pages. */
const StatCard = ({ label, value, tone = "default" }: StatCardProps) => (
  <div className="rounded-md border border-border bg-card p-3 shadow-none">
    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
    <p className={`text-2xl font-bold ${toneClass[tone]}`}>{value}</p>
  </div>
);

export default StatCard;
