import type { ReactNode } from "react";
import { SidebarTrigger } from "@/components/ui/sidebar";

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  showSidebarTrigger?: boolean;
}

/** Consistent page header used across the laboratory screens. */
const PageHeader = ({ title, subtitle, actions, showSidebarTrigger = true }: PageHeaderProps) => (
  <header className="border-b bg-card sticky top-0 z-10">
    <div className="flex items-center justify-between h-11 px-3 sm:px-4 gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {showSidebarTrigger && <SidebarTrigger />}
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold leading-4">{title}</h1>
          {subtitle && <p className="truncate text-[10px] leading-3 text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  </header>
);

export default PageHeader;
