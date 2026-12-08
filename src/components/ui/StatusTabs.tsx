interface StatusTabsProps<T extends string> {
  values: readonly T[];
  current: T;
  onChange: (value: T) => void;
  countOf?: (value: T) => number;
}

/** Simple pill tabs for status filters (e.g. workflow stages). */
const StatusTabs = <T extends string>({ values, current, onChange, countOf }: StatusTabsProps<T>) => (
  <div className="flex flex-wrap gap-1.5" role="tablist">
    {values.map((value) => (
      <button
        key={value}
        type="button"
        role="tab"
        aria-selected={current === value}
        onClick={() => onChange(value)}
        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
          current === value
            ? "bg-primary text-primary-foreground"
            : "bg-muted text-muted-foreground hover:bg-accent"
        }`}
      >
        {value}
        {countOf && <span className="ml-1 opacity-70">{countOf(value)}</span>}
      </button>
    ))}
  </div>
);

export default StatusTabs;
