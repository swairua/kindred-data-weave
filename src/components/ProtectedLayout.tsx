import { Outlet, useLocation } from "react-router-dom";
import { toast } from "sonner";
import Navigation, { type NavigationView } from "@/components/Navigation";
import MobileBottomNav from "@/components/MobileBottomNav";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useSession } from "@/context/SessionContext";

const viewForPath = (pathname: string, hash: string): NavigationView => {
  if (pathname.startsWith("/reception")) return "reception";
  if (pathname.startsWith("/storage")) return "storage";
  if (pathname.startsWith("/equipment")) return "equipment";
  if (pathname.startsWith("/quotations")) return "quotations";
  if (pathname.startsWith("/projects")) return "projects";
  if (pathname.startsWith("/results")) return "results";
  if (pathname.startsWith("/users")) return "users";
  if (pathname.startsWith("/settings")) return "settings";
  if (pathname.startsWith("/logs")) return "logs";
  if (pathname.startsWith("/reports")) return "reports";
  if (pathname.startsWith("/admin")) return "admin";
  if (pathname.startsWith("/profile")) return "profile";
  return "tests";
};

const ProtectedLayout = () => {
  const { pathname, hash } = useLocation();
  const { user, logout } = useSession();

  const handleLogout = async () => {
    await logout();
    toast.success("Logged out");
  };

  return (
    <SidebarProvider>
      <Navigation
        currentView={viewForPath(pathname, hash)}
        onViewChange={() => {}}
        onLogout={handleLogout}
        user={user}
        userName={user.name}
        userEmail={user.email}
      />
      <SidebarInset>
        <div key={pathname} className="animate-page-in pb-14 md:pb-0">
          <Outlet />
        </div>
      </SidebarInset>
      <MobileBottomNav currentView={viewForPath(pathname, hash)} />
    </SidebarProvider>
  );
};

export default ProtectedLayout;

