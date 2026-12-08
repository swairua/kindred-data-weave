import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Users, Loader2, ChevronLeft, ChevronRight, Lock, Plus, Edit2, Trash2, RefreshCw, Shield, Search } from "lucide-react";
import { createRecord, deleteRecord, listRecords, updateRecord, type ApiUser } from "@/lib/api";
import { useSession } from "@/context/SessionContext";
import { useUserPermissions } from "@/hooks/useUserPermissions";
import { toast } from "sonner";

interface UserAllowedTable {
  id: number;
  user_id: number;
  table_name: string;
  created_at?: string;
}

type AccessGroup = {
  id: string;
  label: string;
  description: string;
  items: { table: string; label: string; description?: string }[];
};

const ACCESS_GROUPS: AccessGroup[] = [
  {
    id: "operations",
    label: "Reception & Stores",
    description: "Front desk intake and sample storage operations",
    items: [
      { table: "reception_consignments", label: "Reception consignments", description: "Log and process consignments" },
      { table: "storage_locations", label: "Storage locations", description: "View/edit storage locations" },
      { table: "equipment", label: "Equipment", description: "View/edit equipment and calibration" },
    ],
  },
  {
    id: "lab",
    label: "Lab Work",
    description: "Projects, tests and results",
    items: [
      { table: "projects", label: "Projects" },
      { table: "test_definitions", label: "Test definitions" },
      { table: "test_results", label: "Test results" },
      { table: "atterberg_instances", label: "Atterberg instances" },
      { table: "atterberg_rows", label: "Atterberg rows" },
    ],
  },
  {
    id: "admin",
    label: "Administration",
    description: "Users, settings, logs and branding assets",
    items: [
      { table: "users", label: "Users & access" },
      { table: "user_allowed_tables", label: "Permission records" },
      { table: "admin_images", label: "Admin images" },
      { table: "admin_images_audit", label: "Image audit" },
      { table: "audit_log", label: "System audit log" },
      { table: "company_info", label: "Company settings" },
    ],
  },
  {
    id: "system",
    label: "System / References",
    description: "Supporting system tables",
    items: [
      { table: "lab_reference_sequences", label: "Lab reference sequences" },
    ],
  },
];

const ALL_PERMISSION_TABLES = Array.from(new Set(ACCESS_GROUPS.flatMap((g) => g.items.map((i) => i.table))));
const PRESETS: Record<string, string[]> = {
  viewer: ["projects", "test_definitions", "test_results", "atterberg_instances", "atterberg_rows", "reception_consignments", "storage_locations", "equipment"],
  technician: ["projects", "test_definitions", "test_results", "atterberg_instances", "atterberg_rows", "reception_consignments", "storage_locations", "equipment", "lab_reference_sequences"],
  manager: ["projects", "test_definitions", "test_results", "atterberg_instances", "atterberg_rows", "reception_consignments", "storage_locations", "equipment", "lab_reference_sequences", "admin_images", "admin_images_audit", "audit_log", "company_info"],
  full: [...ALL_PERMISSION_TABLES],
};

const isAdminUser = (userId: number): boolean => userId === 1;
const canManageUserPermissions = (currentUser: { id: number } | null, targetUserId: number): boolean => {
  if (currentUser && isAdminUser(currentUser.id)) return true;
  return !!currentUser && currentUser.id === targetUserId;
};

const UserManagement = () => {
  const { user: currentUser } = useSession();
  const { hasPermission, isLoading: permissionsLoading } = useUserPermissions(currentUser);
  const canViewUsers = hasPermission("users");

  const [users, setUsers] = useState<ApiUser[]>([]);
  const [userPermissions, setUserPermissions] = useState<Map<number, Set<string>>>(new Map());
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [accessFilter, setAccessFilter] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);

  const [selectedUser, setSelectedUser] = useState<ApiUser | null>(null);
  const [isPermissionDialogOpen, setIsPermissionDialogOpen] = useState(false);
  const [permissionChanges, setPermissionChanges] = useState<Map<string, boolean>>(new Map());
  const [isSavingPermissions, setIsSavingPermissions] = useState(false);

  const [isCreateEditDialogOpen, setIsCreateEditDialogOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [formData, setFormData] = useState({ name: "", email: "", password: "" });
  const [isSavingUser, setIsSavingUser] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [userToDelete, setUserToDelete] = useState<ApiUser | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const itemsPerPage = 10;

  const loadData = async () => {
    if (!canViewUsers) return;
    try {
      setIsLoading(true);
      const [usersResponse, permissionsResponse] = await Promise.all([
        listRecords<ApiUser>("users", { limit: 200 }),
        listRecords<UserAllowedTable>("user_allowed_tables", { limit: 2000 }),
      ]);
      setUsers(usersResponse.data || []);
      const permMap = new Map<number, Set<string>>();
      (permissionsResponse.data || []).forEach((perm) => {
        if (!permMap.has(perm.user_id)) permMap.set(perm.user_id, new Set());
        permMap.get(perm.user_id)!.add(perm.table_name);
      });
      setUserPermissions(permMap);
    } catch (error) {
      console.error("Failed to load users or permissions:", error);
      toast.error("Failed to load users");
      setUsers([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => { void loadData(); }, [canViewUsers]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      const matchesSearch = !q || (u.name || "").toLowerCase().includes(q) || (u.email || "").toLowerCase().includes(q);
      const count = userPermissions.get(u.id)?.size || 0;
      const isAdmin = isAdminUser(u.id);
      const matchesAccess =
        accessFilter === "all" ? true :
        accessFilter === "admin" ? isAdmin :
        accessFilter === "with_access" ? (isAdmin || count > 0) :
        accessFilter === "no_access" ? (!isAdmin && count === 0) : true;
      return matchesSearch && matchesAccess;
    });
  }, [users, searchQuery, accessFilter, userPermissions]);

  useEffect(() => { setCurrentPage(1); }, [searchQuery, accessFilter]);
  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / itemsPerPage));
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedUsers = filteredUsers.slice(startIndex, startIndex + itemsPerPage);

  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};
    if (!formData.name.trim()) errors.name = "Name is required";
    if (!formData.email.trim()) errors.email = "Email is required";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) errors.email = "Please enter a valid email address";
    const isDuplicateEmail = users.some((u) => (u.email || "").toLowerCase() === formData.email.toLowerCase() && (!isEditMode || u.id !== selectedUser?.id));
    if (isDuplicateEmail) errors.email = "This email is already in use";
    if (!isEditMode && !formData.password.trim()) errors.password = "Password is required";
    else if (!isEditMode && formData.password.trim().length < 6) errors.password = "Password must be at least 6 characters";
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const openCreateDialog = () => { setIsEditMode(false); setSelectedUser(null); setFormData({ name: "", email: "", password: "" }); setFormErrors({}); setIsCreateEditDialogOpen(true); };
  const openEditDialog = (u: ApiUser) => { setIsEditMode(true); setSelectedUser(u); setFormData({ name: u.name || "", email: u.email || "", password: "" }); setFormErrors({}); setIsCreateEditDialogOpen(true); };
  const closeCreateEditDialog = () => { setIsCreateEditDialogOpen(false); setFormData({ name: "", email: "", password: "" }); setFormErrors({}); };

  const saveUser = async () => {
    if (!validateForm()) return;
    try {
      setIsSavingUser(true);
      if (isEditMode && selectedUser) {
        await updateRecord("users", selectedUser.id, { name: formData.name.trim(), email: formData.email.trim() });
        setUsers((prev) => prev.map((u) => (u.id === selectedUser.id ? { ...u, name: formData.name.trim(), email: formData.email.trim() } : u)));
        try { await createRecord("audit_log", { action: `Updated user ${formData.name.trim()} (ID: ${selectedUser.id})`, entity_type: "users", entity_id: selectedUser.id, changes: { name: formData.name.trim(), email: formData.email.trim() } }); } catch {}
        toast.success(`User "${formData.name}" updated successfully`);
      } else {
        const newUser = await createRecord<ApiUser>("users", { name: formData.name.trim(), email: formData.email.trim(), password: formData.password.trim() });
        if (newUser.data) {
          setUsers((prev) => [...prev, newUser.data as ApiUser]);
          try { await createRecord("audit_log", { action: `Created user ${formData.name.trim()} (ID: ${(newUser.data as any).id ?? ""})`, entity_type: "users", entity_id: (newUser.data as any).id, changes: { name: formData.name.trim(), email: formData.email.trim() } }); } catch {}
          toast.success(`User "${formData.name}" created successfully`);
        }
      }
      closeCreateEditDialog();
    } catch (error) {
      console.error("Failed to save user:", error);
      toast.error("Failed to save user");
    } finally {
      setIsSavingUser(false);
    }
  };

  const openDeleteDialog = (u: ApiUser) => { setUserToDelete(u); setIsDeleteDialogOpen(true); };
  const deleteUser = async () => {
    if (!userToDelete) return;
    try {
      setIsDeleting(true);
      await deleteRecord("users", userToDelete.id);
      setUsers((prev) => prev.filter((u) => u.id !== userToDelete.id));
      const nextPerms = new Map(userPermissions); nextPerms.delete(userToDelete.id); setUserPermissions(nextPerms);
      try { await createRecord("audit_log", { action: `Deleted user ${userToDelete.name} (ID: ${userToDelete.id})`, entity_type: "users", entity_id: userToDelete.id, changes: { email: userToDelete.email } }); } catch {}
      toast.success(`User "${userToDelete.name}" deleted successfully`);
      setIsDeleteDialogOpen(false);
      setUserToDelete(null);
    } catch (error) {
      console.error("Failed to delete user:", error);
      toast.error("Failed to delete user");
    } finally {
      setIsDeleting(false);
    }
  };

  const formatDate = (dateString?: string) => {
    if (!dateString) return "-";
    try { return new Date(dateString).toLocaleString("en-US", { month: "short", day: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return dateString; }
  };
  const getUserTableCount = (userId: number) => userPermissions.get(userId)?.size || 0;
  const getAccessSummary = (u: ApiUser) => {
    if (isAdminUser(u.id)) return ["Full admin access"];
    const set = userPermissions.get(u.id) || new Set<string>();
    const labels = ACCESS_GROUPS.filter((g) => g.items.some((i) => set.has(i.table))).map((g) => g.label);
    return labels.length ? labels : ["No access assigned"];
  };

  const openPermissionDialog = (u: ApiUser) => {
    if (!canManageUserPermissions(currentUser, u.id)) { toast.error("You do not have permission to manage this user's access."); return; }
    setSelectedUser(u);
    const currentTables = userPermissions.get(u.id) || new Set();
    const changes = new Map<string, boolean>();
    ALL_PERMISSION_TABLES.forEach((table) => changes.set(table, currentTables.has(table)));
    setPermissionChanges(changes);
    setIsPermissionDialogOpen(true);
  };

  const setGroupSelection = (group: AccessGroup, checked: boolean) => {
    const next = new Map(permissionChanges);
    group.items.forEach((i) => next.set(i.table, checked));
    setPermissionChanges(next);
  };
  const applyPreset = (preset: keyof typeof PRESETS) => {
    const next = new Map<string, boolean>();
    const selected = new Set(PRESETS[preset]);
    ALL_PERMISSION_TABLES.forEach((t) => next.set(t, selected.has(t)));
    setPermissionChanges(next);
  };

  const savePermissions = async () => {
    if (!selectedUser) return;
    if (!canManageUserPermissions(currentUser, selectedUser.id)) { toast.error("You do not have permission to manage this user's access."); return; }
    try {
      setIsSavingPermissions(true);
      const currentTables = userPermissions.get(selectedUser.id) || new Set();
      const tablesToAdd: string[] = [];
      const tablesToRemove: string[] = [];
      permissionChanges.forEach((isSelected, tableName) => {
        const has = currentTables.has(tableName);
        if (isSelected && !has) tablesToAdd.push(tableName);
        else if (!isSelected && has) tablesToRemove.push(tableName);
      });

      for (const tableName of tablesToAdd) {
        await createRecord("user_allowed_tables", { user_id: selectedUser.id, table_name: tableName });
      }
      if (tablesToRemove.length) {
        const permissionsResponse = await listRecords<UserAllowedTable>("user_allowed_tables", { limit: 2000 });
        const rows = (permissionsResponse.data || []).filter((p) => p.user_id === selectedUser.id && tablesToRemove.includes(p.table_name));
        for (const row of rows) await deleteRecord("user_allowed_tables", row.id);
      }

      // Reload from server so the UI reflects what actually persisted (no false positive).
      const reloaded = await listRecords<UserAllowedTable>("user_allowed_tables", { limit: 2000 });
      const nextPermMap = new Map<number, Set<string>>();
      (reloaded.data || []).forEach((perm) => {
        if (!nextPermMap.has(perm.user_id)) nextPermMap.set(perm.user_id, new Set());
        nextPermMap.get(perm.user_id)!.add(perm.table_name);
      });
      setUserPermissions(nextPermMap);
      const savedSet = nextPermMap.get(selectedUser.id) || new Set<string>();
      const missing = tablesToAdd.filter((t) => !savedSet.has(t));
      const stillThere = tablesToRemove.filter((t) => savedSet.has(t));
      if (missing.length || stillThere.length) {
        toast.error(`Some permission changes did not persist. Missing: ${missing.join(", ") || "none"}. Still present: ${stillThere.join(", ") || "none"}.`);
        return;
      }
      try { await createRecord("audit_log", { action: `Updated access permissions for ${selectedUser.name} (ID: ${selectedUser.id})`, entity_type: "user_allowed_tables", entity_id: selectedUser.id, changes: { added: tablesToAdd, removed: tablesToRemove, total: savedSet.size } }); } catch {}
      toast.success(`Permissions updated for ${selectedUser.name}`);
      setIsPermissionDialogOpen(false);
    } catch (error) {
      console.error("Failed to save permissions:", error);
      toast.error("Failed to save permissions");
    } finally {
      setIsSavingPermissions(false);
    }
  };

  if (!permissionsLoading && !canViewUsers) {
    return (
      <div className="p-6">
        <Card className="border-0 shadow-sm max-w-md">
          <CardHeader><CardTitle>Access denied</CardTitle><CardDescription>You do not have permission to view users.</CardDescription></CardHeader>
        </Card>
      </div>
    );
  }

  const totalUsers = users.length;
  const adminCount = users.filter((u) => isAdminUser(u.id)).length;
  const noAccessCount = users.filter((u) => !isAdminUser(u.id) && getUserTableCount(u.id) === 0).length;
  const withAccessCount = users.filter((u) => isAdminUser(u.id) || getUserTableCount(u.id) > 0).length;

  return (
    <>
      <div className="flex flex-col min-h-screen bg-background">
        <header className="border-b bg-card sticky top-0 z-10">
          <div className="flex items-center justify-between h-14 px-4 gap-2">
            <div className="flex items-center gap-2">
              <SidebarTrigger />
              <div>
                <h1 className="text-lg font-semibold">Users & Access</h1>
                <p className="text-xs text-muted-foreground">Manage users and module access permissions</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="gap-2" onClick={() => void loadData()} disabled={isLoading}>
                <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} /> Refresh
              </Button>
              <Button onClick={openCreateDialog} size="sm" className="gap-2"><Plus className="h-4 w-4" />Create User</Button>
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-auto">
          <div className="p-4 sm:p-6 space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="border shadow-sm"><CardContent className="p-3"><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Total users</p><p className="text-2xl font-bold">{totalUsers}</p></CardContent></Card>
              <Card className="border shadow-sm"><CardContent className="p-3"><p className="text-[10px] uppercase tracking-wide text-muted-foreground">With access</p><p className="text-2xl font-bold text-emerald-700">{withAccessCount}</p></CardContent></Card>
              <Card className={`border shadow-sm ${noAccessCount > 0 ? "border-amber-200 bg-amber-50/30" : ""}`}><CardContent className="p-3"><p className="text-[10px] uppercase tracking-wide text-muted-foreground">No access assigned</p><p className={`text-2xl font-bold ${noAccessCount > 0 ? "text-amber-700" : ""}`}>{noAccessCount}</p></CardContent></Card>
              <Card className="border shadow-sm"><CardContent className="p-3"><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Admins</p><p className="text-2xl font-bold">{adminCount}</p></CardContent></Card>
            </div>

            <Card className="border-0 shadow-sm">
              <CardHeader className="pb-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <CardTitle>Users</CardTitle>
                    <CardDescription>{filteredUsers.length} user{filteredUsers.length !== 1 ? "s" : ""} found{totalPages > 1 ? ` • Page ${currentPage} of ${totalPages}` : ""}</CardDescription>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                    <div className="relative sm:w-72">
                      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      <Input placeholder="Search by name or email..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="h-9 pl-8" />
                    </div>
                    <select value={accessFilter} onChange={(e) => setAccessFilter(e.target.value)} className="h-9 rounded-md border bg-background px-2 py-1 text-sm leading-5">
                      <option value="all">All users</option>
                      <option value="with_access">With access</option>
                      <option value="no_access">No access assigned</option>
                      <option value="admin">Admins</option>
                    </select>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                {isLoading ? (
                  <div className="flex items-center justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
                ) : users.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3"><Users className="h-6 w-6 text-muted-foreground" /></div>
                    <p className="text-lg font-medium text-foreground mb-1">No users found</p>
                    <p className="text-sm text-muted-foreground max-w-sm">There are no users in the system yet.</p>
                  </div>
                ) : filteredUsers.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3"><Users className="h-6 w-6 text-muted-foreground" /></div>
                    <p className="text-lg font-medium text-foreground mb-1">No matching users</p>
                    <p className="text-sm text-muted-foreground">Try adjusting your search or filter.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/40 hover:bg-muted/40">
                            <TableHead className="font-semibold">USER</TableHead>
                            <TableHead className="font-semibold">ROLE / STATUS</TableHead>
                            <TableHead className="font-semibold hidden md:table-cell">ACCESS</TableHead>
                            <TableHead className="font-semibold hidden lg:table-cell">CREATED</TableHead>
                            <TableHead className="font-semibold text-right">ACTIONS</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {paginatedUsers.map((u) => {
                            const admin = isAdminUser(u.id);
                            const summary = getAccessSummary(u);
                            return (
                              <TableRow key={u.id} className="border-b last:border-0 hover:bg-muted/50">
                                <TableCell>
                                  <div className="font-medium">{u.name || "-"}</div>
                                  <div className="text-xs text-muted-foreground">{u.email || "-"}</div>
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-wrap gap-1.5">
                                    <Badge variant={admin ? "default" : "secondary"}>{admin ? "Admin" : "User"}</Badge>
                                    {!admin && getUserTableCount(u.id) === 0 && <Badge variant="outline" className="text-amber-700 border-amber-200 bg-amber-50">No access</Badge>}
                                  </div>
                                </TableCell>
                                <TableCell className="hidden md:table-cell">
                                  <div className="flex flex-wrap gap-1.5">
                                    {summary.slice(0, 3).map((s) => <Badge key={s} variant="outline" className="font-normal">{s}</Badge>)}
                                    {summary.length > 3 && <Badge variant="outline" className="font-normal">+{summary.length - 3}</Badge>}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground mt-1">{admin ? "All modules" : `${getUserTableCount(u.id)} table permission${getUserTableCount(u.id) === 1 ? "" : "s"}`}</div>
                                </TableCell>
                                <TableCell className="text-sm hidden lg:table-cell">{formatDate(u.created_at)}</TableCell>
                                <TableCell className="text-right">
                                  <div className="flex items-center gap-1 justify-end">
                                    <Button variant="outline" size="sm" onClick={() => openPermissionDialog(u)} className="hidden sm:inline-flex gap-1.5"><Lock className="h-3.5 w-3.5" />Manage access</Button>
                                    <Button variant="outline" size="icon" onClick={() => openPermissionDialog(u)} className="sm:hidden h-9 w-9" title="Manage Access"><Lock className="h-4 w-4" /></Button>
                                    <Button variant="ghost" size="sm" onClick={() => openEditDialog(u)} className="h-9 w-9 p-0" title="Edit user"><Edit2 className="h-4 w-4" /></Button>
                                    <Button variant="ghost" size="sm" onClick={() => openDeleteDialog(u)} disabled={admin} className={`h-9 w-9 p-0 ${admin ? "text-muted-foreground opacity-50 cursor-not-allowed" : "text-destructive hover:text-destructive"}`} title={admin ? "Cannot delete admin user" : "Delete user"}><Trash2 className="h-4 w-4" /></Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    {totalPages > 1 && (
                      <div className="flex items-center justify-between pt-2 gap-3 flex-wrap">
                        <p className="text-sm text-muted-foreground">Showing {startIndex + 1} to {Math.min(startIndex + itemsPerPage, filteredUsers.length)} of {filteredUsers.length}</p>
                        <div className="flex gap-2">
                          <Button variant="outline" size="sm" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={currentPage === 1} className="gap-1"><ChevronLeft className="h-4 w-4" />Previous</Button>
                          <Button variant="outline" size="sm" onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} className="gap-1">Next<ChevronRight className="h-4 w-4" /></Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </main>
      </div>

      <Dialog open={isPermissionDialogOpen} onOpenChange={setIsPermissionDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Shield className="h-4 w-4" />Manage access for {selectedUser?.name}</DialogTitle>
            <DialogDescription>Assign module access for this user. Admin (ID 1) always has full access.</DialogDescription>
          </DialogHeader>

          {selectedUser && isAdminUser(selectedUser.id) && (
            <p className="text-sm text-muted-foreground bg-muted p-3 rounded">Admin access is managed separately. Permissions cannot be modified here.</p>
          )}

          <div className="flex flex-wrap gap-2">
            <span className="text-xs text-muted-foreground self-center mr-1">Presets:</span>
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => applyPreset("viewer")} disabled={isSavingPermissions || isAdminUser(selectedUser?.id || 0)}>Viewer</Button>
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => applyPreset("technician")} disabled={isSavingPermissions || isAdminUser(selectedUser?.id || 0)}>Technician</Button>
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => applyPreset("manager")} disabled={isSavingPermissions || isAdminUser(selectedUser?.id || 0)}>Manager</Button>
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => applyPreset("full")} disabled={isSavingPermissions || isAdminUser(selectedUser?.id || 0)}>Full access</Button>
            <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => { const next = new Map<string, boolean>(); ALL_PERMISSION_TABLES.forEach(t => next.set(t,false)); setPermissionChanges(next); }} disabled={isSavingPermissions || isAdminUser(selectedUser?.id || 0)}>Clear all</Button>
          </div>

          <div className="space-y-4">
            {ACCESS_GROUPS.map((group) => {
              const selectedCount = group.items.filter((i) => permissionChanges.get(i.table)).length;
              const allSelected = selectedCount === group.items.length;
              return (
                <div key={group.id} className="rounded-lg border p-3">
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium">{group.label}</p>
                        <Badge variant="outline" className="text-[10px]">{selectedCount}/{group.items.length}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">{group.description}</p>
                    </div>
                    <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setGroupSelection(group, !allSelected)} disabled={isSavingPermissions || isAdminUser(selectedUser?.id || 0)}>
                      {allSelected ? "Clear" : "Select all"}
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {group.items.map((item) => (
                      <label key={item.table} className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted/40 cursor-pointer">
                        <Checkbox id={`table-${item.table}`} checked={permissionChanges.get(item.table) || false} onCheckedChange={(checked) => { const next = new Map(permissionChanges); next.set(item.table, checked as boolean); setPermissionChanges(next); }} disabled={isSavingPermissions || isAdminUser(selectedUser?.id || 0)} />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium leading-none mt-0.5">{item.label}</span>
                          {item.description && <span className="block text-[11px] text-muted-foreground mt-1">{item.description}</span>}
                          <span className="block text-[10px] text-muted-foreground/80 mt-1">{item.table}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex gap-2 justify-end pt-2 border-t">
            <Button variant="outline" onClick={() => setIsPermissionDialogOpen(false)} disabled={isSavingPermissions}>Cancel</Button>
            <Button onClick={savePermissions} disabled={isSavingPermissions || isAdminUser(selectedUser?.id || 0)}>
              {isSavingPermissions ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" />Saving...</>) : "Save Changes"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={isCreateEditDialogOpen} onOpenChange={setIsCreateEditDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{isEditMode ? "Edit User" : "Create New User"}</DialogTitle>
            <DialogDescription>{isEditMode ? "Update user information" : "Add a new user to the system"}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="user-name">Name *</Label>
              <Input id="user-name" placeholder="Enter full name" value={formData.name} onChange={(e) => { setFormData({ ...formData, name: e.target.value }); if (formErrors.name) setFormErrors({ ...formErrors, name: "" }); }} disabled={isSavingUser} className={formErrors.name ? "border-red-500" : ""} />
              {formErrors.name && <p className="text-sm text-red-500">{formErrors.name}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-email">Email *</Label>
              <Input id="user-email" type="email" placeholder="Enter email address" value={formData.email} onChange={(e) => { setFormData({ ...formData, email: e.target.value }); if (formErrors.email) setFormErrors({ ...formErrors, email: "" }); }} disabled={isSavingUser || (isEditMode && isAdminUser(selectedUser?.id || 0))} className={formErrors.email ? "border-red-500" : ""} title={isEditMode && isAdminUser(selectedUser?.id || 0) ? "Admin email cannot be changed" : undefined} />
              {formErrors.email && <p className="text-sm text-red-500">{formErrors.email}</p>}
              {isEditMode && isAdminUser(selectedUser?.id || 0) && <p className="text-sm text-muted-foreground">Admin email cannot be changed</p>}
            </div>
            {!isEditMode && (
              <div className="space-y-2">
                <Label htmlFor="user-password">Password *</Label>
                <Input id="user-password" type="password" placeholder="Enter password" value={formData.password} onChange={(e) => { setFormData({ ...formData, password: e.target.value }); if (formErrors.password) setFormErrors({ ...formErrors, password: "" }); }} disabled={isSavingUser} className={formErrors.password ? "border-red-500" : ""} />
                {formErrors.password && <p className="text-sm text-red-500">{formErrors.password}</p>}
                <p className="text-xs text-muted-foreground">Minimum 6 characters. User can change it after login (if supported by profile flow).</p>
              </div>
            )}
          </div>
          <div className="flex gap-2 justify-end pt-4">
            <Button variant="outline" onClick={closeCreateEditDialog} disabled={isSavingUser}>Cancel</Button>
            <Button onClick={saveUser} disabled={isSavingUser}>{isSavingUser ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" />Saving...</>) : isEditMode ? "Update User" : "Create User"}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete User</AlertDialogTitle>
            <AlertDialogDescription>Are you sure you want to delete <span className="font-semibold">{userToDelete?.name}</span>? This action cannot be undone. All associated data will be permanently removed.</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex gap-2 justify-end pt-4">
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={deleteUser} disabled={isDeleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {isDeleting ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" />Deleting...</>) : "Delete User"}
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default UserManagement;
