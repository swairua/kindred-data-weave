import { useNavigate } from "react-router-dom";
import { FileText, Layers, PackageOpen, Plus, TestTubeDiagonal } from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar";
import type { NavigationView } from "@/components/Navigation";

const items = [
  { view: "reception", label: "Reception", path: "/reception", Icon: PackageOpen },
  { view: "tests", label: "Testing", path: "/record", Icon: TestTubeDiagonal },
  { view: "results", label: "Results", path: "/results", Icon: FileText },
  { view: "projects", label: "Projects", path: "/projects", Icon: Layers },
] as const;

/** Phone-only bottom navigation from the UX blueprint (Reception/Testing/Results/Projects/More). */
const MobileBottomNav = ({ currentView }: { currentView: NavigationView }) => {
  const navigate = useNavigate();
  const { setOpenMobile, isMobile } = useSidebar();

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t bg-card/95 px-1 py-1.5 backdrop-blur md:hidden"
      aria-label="Mobile navigation"
    >
      {items.map(({ view, label, path, Icon }) => (
        <button
          key={view}
          type="button"
          onClick={() => navigate(path)}
          className={`flex min-w-14 flex-col items-center gap-0.5 rounded-md px-2 py-1 text-[10px] ${
            currentView === view ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground"
          }`}
        >
          <Icon className="h-4 w-4" />
          {label}
        </button>
      ))}
      <button
        type="button"
        onClick={() => { if (isMobile) setOpenMobile(true); else window.dispatchEvent(new Event("kindred:open-menu")); }}
        className="flex min-w-14 flex-col items-center gap-0.5 rounded-md px-2 py-1 text-[10px] text-muted-foreground"
      >
        <Plus className="h-4 w-4" />
        More
      </button>
    </nav>
  );
};

export default MobileBottomNav;
