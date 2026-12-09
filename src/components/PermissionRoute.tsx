import { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useSession } from "@/context/SessionContext";
import { useUserPermissions } from "@/hooks/useUserPermissions";

interface PermissionRouteProps {
  /** Table permission required for the route, mirroring the sidebar mapping. */
  table: string;
  children: ReactNode;
}

/**
 * Route-level permission guard. The sidebar hides nav items the user cannot
 * access; this guard makes the underlying routes unreachable directly too.
 * Admin (id=1) bypasses, same as useUserPermissions.
 */
const PermissionRoute = ({ table, children }: PermissionRouteProps) => {
  const { user } = useSession();
  const { hasPermission, isLoading } = useUserPermissions(user);

  if (isLoading) {
    return (
      <div className="min-h-svh flex items-center justify-center bg-background" role="status">
        <p className="text-sm text-muted-foreground">Checking permissions…</p>
      </div>
    );
  }
  if (!hasPermission(table)) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
};

export default PermissionRoute;
