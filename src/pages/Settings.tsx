import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Loader2, Upload, X, Download, Search, RefreshCw, Copy, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { readRecord, updateRecord, listRecords, createRecord, deleteRecord } from "@/lib/api";
import { toast } from "sonner";
import { uploadAdminImage, adminImageId, type AdminImageType as ImageType } from "@/lib/adminImageUpload";
import { STANDARDS, findStandard, resetStandardPolicyCache, loadStandardPolicy, type StandardDefinition } from "@/lib/standards";
import { downloadAdminImage } from "@/lib/downloadAdminImage";
import { adminImagePreviewUrl, adminImageVersion } from "@/lib/imageUtils";
import { subscribeAdminImagesChanged } from "@/lib/adminImageEvents";
import { invalidateCompanyDetails } from "@/hooks/useCompanyDetails";
import { useDemoMode } from "@/hooks/useDemoMode";
import { setDemoMode } from "@/lib/demoMode";
import { DEMO_COMPANY, getDemoImages } from "@/lib/demoBrand";
import { formatCompanyAddress, formatCompanyPhones } from "@/lib/companyDetails";

interface CompanyInfo {
  id: number;
  name: string;
  address_line1: string;
  address_line2: string;
  address_line3: string;
  phone1: string;
  phone2: string;
  email: string;
  website: string;
  logo_image_id: number | null;
  contacts_image_id: number | null;
  stamp_image_id: number | null;
  created_at: string;
  updated_at: string;
}

interface AdminImage {
  id: number;
  file_path: string;
  file_name: string;
  image_type: string;
  uploaded_by: number;
  created_at: string;
  updated_at?: string;
  uploaded_at?: string;
  previewUrl?: string;
  version?: string;
  original_filename?: string;
}

interface AuditLogEntry {
  id: number;
  company_id?: number;
  user_id?: number;
  action: string;
  entity_type?: string;
  entity_id?: number;
  changes?: unknown;
  ip_address?: string;
  user_agent?: string;
  user_name?: string;
  created_at: string;
}

// Generic record shape for settings tables
interface SettingsRecord {
  id: number;
  company_id?: number;
  [key: string]: unknown;
}

const mapAdminImages = (rows: AdminImage[]): Record<ImageType, AdminImage | null> => {
  const map: Record<ImageType, AdminImage | null> = { logo: null, contacts: null, stamp: null };
  rows.forEach((img) => {
    const type = img.image_type as ImageType;
    if ((type === "logo" || type === "contacts" || type === "stamp") && !map[type]) {
      map[type] = { ...img, previewUrl: adminImagePreviewUrl(type, adminImageVersion(img)), version: adminImageVersion(img) };
    }
  });
  return map;
};

const activeStandardLabels = (raw: unknown): string[] => {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

const Settings = ({ initialTab = "company" }: { initialTab?: string }) => {
  const navigate = useNavigate();
  const demoMode = useDemoMode();
  const demoImages = demoMode ? getDemoImages() : null;
  const [activeTab, setActiveTab] = useState(initialTab);
  const [company, setCompany] = useState<CompanyInfo | null>(null);
  const [formData, setFormData] = useState<Partial<CompanyInfo>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [images, setImages] = useState<Record<ImageType, AdminImage | null>>({
    logo: null,
    contacts: null,
    stamp: null,
  });
  const [uploadProgress, setUploadProgress] = useState<Record<ImageType, number>>({
    logo: 0,
    contacts: 0,
    stamp: 0,
  });
  const [isUploading, setIsUploading] = useState<Record<ImageType, boolean>>({
    logo: false,
    contacts: false,
    stamp: false,
  });

  // Generic settings state for each section
  const [orgDetails, setOrgDetails] = useState<SettingsRecord | null>(null);
  const [orgFormData, setOrgFormData] = useState<Partial<SettingsRecord>>({});
  const [billing, setBilling] = useState<SettingsRecord | null>(null);
  const [billingFormData, setBillingFormData] = useState<Partial<SettingsRecord>>({});
  const [automation, setAutomation] = useState<SettingsRecord | null>(null);
  const [automationFormData, setAutomationFormData] = useState<Partial<SettingsRecord>>({});
  const [policy, setPolicy] = useState<SettingsRecord | null>(null);
  const [policyFormData, setPolicyFormData] = useState<Partial<SettingsRecord>>({});
  const [workflow, setWorkflow] = useState<SettingsRecord | null>(null);
  const [workflowFormData, setWorkflowFormData] = useState<Partial<SettingsRecord>>({});
  const [compliance, setCompliance] = useState<SettingsRecord | null>(null);
  const [complianceFormData, setComplianceFormData] = useState<Partial<SettingsRecord>>({});
  const [connectivity, setConnectivity] = useState<SettingsRecord | null>(null);
  const [connectivityFormData, setConnectivityFormData] = useState<Partial<SettingsRecord>>({});
  const [integrations, setIntegrations] = useState<SettingsRecord | null>(null);
  const [integrationsFormData, setIntegrationsFormData] = useState<Partial<SettingsRecord>>({});

  // Audit log state
  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditPage, setAuditPage] = useState(1);
  const [auditPerPage, setAuditPerPage] = useState(20);
  const [selectedAuditEntry, setSelectedAuditEntry] = useState<AuditLogEntry | null>(null);
  const [auditSearch, setAuditSearch] = useState("");
  const [auditActionFilter, setAuditActionFilter] = useState("all");
  const [auditEntityFilter, setAuditEntityFilter] = useState("all");
  const [auditUserFilter, setAuditUserFilter] = useState("all");
  const [auditFromDate, setAuditFromDate] = useState("");
  const [auditToDate, setAuditToDate] = useState("");

  type AuditActionType = "create" | "update" | "delete" | "login" | "logout" | "upload" | "export" | "process" | "system";
  const getAuditActionType = (entry: AuditLogEntry): AuditActionType => {
    const raw = String(entry.action || "").toLowerCase();
    if (raw === "create" || raw.startsWith("created ")) return "create";
    if (raw === "update" || raw.startsWith("updated ") || raw.startsWith("changed ")) return "update";
    if (raw === "delete" || raw.startsWith("deleted ")) return "delete";
    if (raw.includes("login")) return "login";
    if (raw.includes("logout")) return "logout";
    if (raw.includes("upload")) return "upload";
    if (raw.includes("export") || raw.includes("download") || raw.includes("pdf")) return "export";
    if (raw.includes("process")) return "process";
    return "system";
  };
  const getAuditActionLabel = (type: AuditActionType) => type.toUpperCase();
  const getAuditActionBadgeClass = (type: AuditActionType) =>
    type === "login" ? "bg-green-100 text-green-800" :
    type === "logout" ? "bg-orange-100 text-orange-800" :
    type === "create" ? "bg-blue-100 text-blue-800" :
    type === "update" ? "bg-amber-100 text-amber-800" :
    type === "delete" ? "bg-red-100 text-red-800" :
    type === "upload" ? "bg-cyan-100 text-cyan-800" :
    type === "export" ? "bg-violet-100 text-violet-800" :
    type === "process" ? "bg-emerald-100 text-emerald-800" :
    "bg-gray-100 text-gray-800";
  const formatAuditDetails = (entry: AuditLogEntry) => {
    const c = entry.changes as any;
    if (!c) return "—";
    if (typeof c === "string") return c;
    if (c.summary && typeof c.summary === "string") return c.summary;
    if (c.description && typeof c.description === "string") return c.description;
    if (c.changed_fields && typeof c.changed_fields === "object") {
      const keys = Object.keys(c.changed_fields);
      if (keys.length) return `Changed: ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ` +${keys.length - 4} more` : ""}`;
    }
    const keys = Object.keys(c).filter((k) => !["before","after","raw","meta"].includes(k));
    if (keys.length) return keys.slice(0, 4).map((k) => `${k}: ${typeof c[k] === "object" ? "[...]" : String(c[k])}`).join(" · ");
    try { return JSON.stringify(c); } catch { return "—"; }
  };
  const getAuditSummary = (entry: AuditLogEntry) => {
    const raw = String(entry.action || "").trim();
    if (raw && !["create","update","delete","login","logout"].includes(raw.toLowerCase())) return raw;
    const details = formatAuditDetails(entry);
    const entity = entry.entity_type ? entry.entity_type.replace(/_/g, " ") : "record";
    if (raw) return `${raw[0].toUpperCase()}${raw.slice(1)} ${entity}${entry.entity_id ? ` #${entry.entity_id}` : ""}`;
    return details !== "—" ? details : `${entity}${entry.entity_id ? ` #${entry.entity_id}` : ""}`;
  };

  // Load all settings on mount
  useEffect(() => {
    const loadData = async () => {
      try {
        setIsLoading(true);

        // Company info
        const companyResponse = await readRecord<CompanyInfo>("company_info", "1");
        const companyData = companyResponse.data;
        setCompany(companyData);
        setFormData(companyData);

        // Load all images
        const imagesData = await listRecords<AdminImage>("admin_images");
        setImages(mapAdminImages(imagesData.data || []));

        // Load each settings table (record id = 1)
        const loadSetting = async (table: string) => {
          try {
            const res = await readRecord<SettingsRecord>(table, "1");
            return res.data;
          } catch {
            return null;
          }
        };

        const [org, bill, auto, pol, wf, comp, conn, integ] = await Promise.all([
          loadSetting("organisation_details"),
          loadSetting("billing_settings"),
          loadSetting("automation_settings"),
          loadSetting("policy_settings"),
          loadSetting("workflow_settings"),
          loadSetting("compliance_settings"),
          loadSetting("connectivity_settings"),
          loadSetting("integrations"),
        ]);

        setOrgDetails(org); setOrgFormData(org || {});
        setBilling(bill); setBillingFormData(bill || {});
        setAutomation(auto); setAutomationFormData(auto || {});
        setPolicy(pol); setPolicyFormData(pol || {});
        setWorkflow(wf); setWorkflowFormData(wf || {});
        setCompliance(comp); setComplianceFormData(comp || {});
        setConnectivity(conn); setConnectivityFormData(conn || {});
        setIntegrations(integ); setIntegrationsFormData(integ || {});
      } catch (error) {
        console.error("Failed to load settings:", error);
        toast.error("Failed to load settings");
      } finally {
        setIsLoading(false);
      }
    };

    loadData();
  }, []);

  // Another tab (or this one) uploaded artwork: refresh the previews in place.
  useEffect(() => subscribeAdminImagesChanged(() => {
    void listRecords<AdminImage>("admin_images")
      .then((res) => setImages(mapAdminImages(res.data || [])))
      .catch(() => { /* previews are optional */ });
  }), []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleAuditPerPageChange = (value: string) => {
    const next = Number(value) || 20;
    setAuditPerPage(next);
    setAuditPage(1);
  };

  const loadAuditLog = async () => {
    try {
      setAuditLoading(true);
      const response = await listRecords<AuditLogEntry>("audit_log", { 
        limit: 500, 
        offset: 0,
        orderBy: "created_at",
        direction: "DESC"
      });
      setAuditLog(response.data || []);
      setAuditPage(1);
    } catch (error) {
      console.error("Failed to load audit log:", error);
      toast.error("Failed to load audit log");
    } finally {
      setAuditLoading(false);
    }
  };

  // Load audit log when audit tab is active
  useEffect(() => {
    if (activeTab === "audit") {
      void loadAuditLog();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  useEffect(() => { setAuditPage(1); }, [auditSearch, auditActionFilter, auditEntityFilter, auditUserFilter, auditFromDate, auditToDate, auditPerPage]);

  const auditEntityOptions = useMemo(() => Array.from(new Set(auditLog.map((e) => String(e.entity_type || "").trim()).filter(Boolean))).sort(), [auditLog]);
  const auditUserOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of auditLog) {
      const key = e.user_id !== undefined && e.user_id !== null ? String(e.user_id) : (e.user_name || "");
      if (!key) continue;
      map.set(key, e.user_name ? `${e.user_name} (ID: ${e.user_id ?? "—"})` : `User ID: ${key}`);
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label })).sort((a,b)=>a.label.localeCompare(b.label));
  }, [auditLog]);

  const filteredAuditLog = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    const from = auditFromDate ? new Date(`${auditFromDate}T00:00:00`) : null;
    const to = auditToDate ? new Date(`${auditToDate}T23:59:59.999`) : null;
    return auditLog.filter((entry) => {
      const type = getAuditActionType(entry);
      const summary = getAuditSummary(entry).toLowerCase();
      const hay = [summary, String(entry.action||""), String(entry.entity_type||""), String(entry.entity_id ?? ""), String(entry.user_name||""), String(entry.user_id ?? ""), String(entry.ip_address||""), JSON.stringify(entry.changes || {})].join(" ").toLowerCase();
      if (q && !hay.includes(q)) return false;
      if (auditActionFilter !== "all" && type !== auditActionFilter) return false;
      if (auditEntityFilter !== "all" && String(entry.entity_type || "") !== auditEntityFilter) return false;
      if (auditUserFilter !== "all" && String(entry.user_id ?? "") !== auditUserFilter) return false;
      if (from || to) {
        const d = entry.created_at ? new Date(entry.created_at) : null;
        if (!d || Number.isNaN(d.getTime())) return false;
        if (from && d < from) return false;
        if (to && d > to) return false;
      }
      return true;
    });
  }, [auditLog, auditSearch, auditActionFilter, auditEntityFilter, auditUserFilter, auditFromDate, auditToDate]);

  const auditTotal = filteredAuditLog.length;
  const pagedAuditLog = useMemo(() => {
    const start = (auditPage - 1) * auditPerPage;
    return filteredAuditLog.slice(start, start + auditPerPage);
  }, [filteredAuditLog, auditPage, auditPerPage]);

  const exportAuditCsv = () => {
    const rows = filteredAuditLog.map((e) => {
      const type = getAuditActionType(e);
      return {
        id: e.id,
        created_at: e.created_at || "",
        action_type: type,
        summary: getAuditSummary(e),
        entity_type: e.entity_type || "",
        entity_id: e.entity_id ?? "",
        user_name: e.user_name || "",
        user_id: e.user_id ?? "",
        ip_address: e.ip_address || "",
        details: formatAuditDetails(e),
      };
    });
    const headers = Object.keys(rows[0] || { id:"",created_at:"",action_type:"",summary:"",entity_type:"",entity_id:"",user_name:"",user_id:"",ip_address:"",details:"" });
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [headers.join(","), ...rows.map((r) => headers.map((h) => esc((r as any)[h])).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `audit-log-${new Date().toISOString().slice(0,10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const parseChangesObject = (changes: unknown) => {
    if (!changes) return null;
    if (typeof changes === "string") {
      try { const parsed = JSON.parse(changes); return typeof parsed === "object" && parsed ? parsed : null; } catch { return null; }
    }
    if (typeof changes === "object") return changes as any;
    return null;
  };

  const getDeletedRecordSnapshot = (entry: AuditLogEntry | null) => {
    const c: any = parseChangesObject(entry?.changes);
    if (!c) return null;
    if (entry?.entity_type === "test_results" && c.deleted_record_full) return { table: "test_results", record: c.deleted_record_full };
    if (entry?.entity_type === "projects" && c.deleted_project_full) return { table: "projects", record: c.deleted_project_full };
    return null;
  };

  const restoreDeletedEntry = async (entry: AuditLogEntry) => {
    const snap = getDeletedRecordSnapshot(entry);
    if (!snap) { toast.error("No restorable snapshot found in this audit entry."); return; }
    const record = { ...(snap.record as any) };
    // remove server-managed fields; keep original id out to avoid conflicts
    delete record.id;
    delete record.created_at;
    delete record.updated_at;
    try {
      const result = await createRecord(snap.table, record);
      await createRecord("audit_log", {
        action: `Restored ${snap.table === "projects" ? "project" : "test result"} from audit entry #${entry.id}`,
        entity_type: snap.table,
        entity_id: (result as any)?.data?.id ?? (result as any)?.id ?? entry.entity_id,
        changes: {
          event: `${snap.table}.restored`,
          restored_from_audit_entry_id: entry.id,
          restored_at: new Date().toISOString(),
          restored_record_snapshot: snap.record,
          restored_new_record: (result as any)?.data ?? result,
        },
      });
      toast.success(`Restored ${snap.table === "projects" ? "project" : "test result"} from audit log`);
      await loadAuditLog();
    } catch (e) {
      console.error("Restore failed:", e);
      toast.error(e instanceof Error ? e.message : "Failed to restore record");
    }
  };

  const handleNestedChange = (setter: React.Dispatch<React.SetStateAction<Partial<SettingsRecord>>>) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setter((prev) => ({ ...prev, [name]: value }));
  };

  const handleSwitchChange = (setter: React.Dispatch<React.SetStateAction<Partial<SettingsRecord>>>, name: string) => (checked: boolean) => {
    setter((prev) => ({ ...prev, [name]: checked ? 1 : 0 }));
  };

  const handleSaveCompany = async () => {
    if (!company) return;
    try {
      setIsSaving(true);
      if (!formData.name || !formData.email) {
        toast.error("Company name and email are required");
        return;
      }
      await updateRecord("company_info", company.id.toString(), formData);
      // Log the action
      await createRecord("audit_log", {
        action: `Company information updated: ${formData.name || company.name} — email: ${formData.email || company.email}`,
        entity_type: "company_info",
        entity_id: company.id,
        changes: formData,
      });
      setCompany({ ...company, ...formData } as CompanyInfo);
      invalidateCompanyDetails();
      toast.success("Company settings saved");
    } catch (error) {
      console.error("Failed to save company settings:", error);
      toast.error("Save failed");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveSetting = async (table: string, id: number | undefined, data: Partial<SettingsRecord>, setter: React.Dispatch<React.SetStateAction<SettingsRecord | null>>, actionDesc?: string) => {
    try {
      setIsSaving(true);
      if (id) {
        await updateRecord(table, id.toString(), data);
      } else {
        // create new record
        await updateRecord(table, "1", data);
      }
      // Log the action
      await createRecord("audit_log", {
        action: actionDesc || `Updated ${table.replace(/_/g, " ")} settings`,
        entity_type: table,
        entity_id: id ?? 1,
        changes: data,
      });
      const res = await readRecord<SettingsRecord>(table, "1");
      setter(res.data);
      if (table === "compliance_settings" || table === "policy_settings") {
        resetStandardPolicyCache();
        await loadStandardPolicy();
      }
      toast.success("Settings saved");
    } catch (error) {
      console.error(`Failed to save ${table}:`, error);
      toast.error("Save failed");
    } finally {
      setIsSaving(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, imageType: ImageType) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file");
      return;
    }
    try {
      setIsUploading((prev) => ({ ...prev, [imageType]: true }));
      setUploadProgress((prev) => ({ ...prev, [imageType]: 0 }));
      const progressInterval = setInterval(() => {
        setUploadProgress((prev) => {
          const newProgress = Math.min((prev[imageType] || 0) + Math.random() * 30, 90);
          return { ...prev, [imageType]: newProgress };
        });
      }, 200);
      const uploaded = await uploadAdminImage(file, imageType);
      clearInterval(progressInterval);
      setUploadProgress((prev) => ({ ...prev, [imageType]: 100 }));
      const imageId = adminImageId(uploaded);
      const previewUrl = adminImagePreviewUrl(imageType, imageId ? String(imageId) : "");
      setImages((prev) => ({
        ...prev,
        [imageType]: {
          id: imageId ?? Date.now(),
          file_path: uploaded.file_path || "",
          file_name: file.name,
          image_type: imageType,
          uploaded_by: 0,
          created_at: new Date().toISOString(),
          previewUrl,
          version: imageId ? String(imageId) : "",
        },
      }));
      const fieldName = `${imageType}_image_id`;
      if (imageId !== null) setFormData((prev) => ({ ...prev, [fieldName]: imageId }));
      toast.success(`${imageType} image uploaded successfully`);
    } catch (error) {
      console.error(`Failed to upload ${imageType}:`, error);
      toast.error(`Failed to upload ${imageType}`);
    } finally {
      setIsUploading((prev) => ({ ...prev, [imageType]: false }));
      setUploadProgress((prev) => ({ ...prev, [imageType]: 0 }));
    }
  };

  const handleRemoveImage = (imageType: ImageType) => {
    setImages((prev) => ({ ...prev, [imageType]: null }));
    const fieldName = `${imageType}_image_id`;
    setFormData((prev) => ({ ...prev, [fieldName]: null }));
    toast.success(`${imageType} image removed`);
  };

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!company) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center"><p className="text-muted-foreground">Failed to load settings</p></div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen overflow-y-auto bg-background">
      <div className="border-b bg-card sticky top-0 z-10">
        <div className="flex items-center gap-3 px-6 py-4">
          <SidebarTrigger />
          <div>
            <h1 className="text-2xl font-bold">Settings</h1>
            <p className="text-sm text-muted-foreground">Manage company configuration, policies, workflows, and integrations</p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-6">
        <div className="max-w-5xl mx-auto">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="grid grid-cols-5 lg:grid-cols-10 mb-6">
              <TabsTrigger value="company">Company</TabsTrigger>
              <TabsTrigger value="organisation">Organisation</TabsTrigger>
              <TabsTrigger value="billing">Billing</TabsTrigger>
              <TabsTrigger value="automation">Automation</TabsTrigger>
              <TabsTrigger value="policies">Policies</TabsTrigger>
              <TabsTrigger value="workflows">Workflows</TabsTrigger>
              <TabsTrigger value="compliance">Compliance</TabsTrigger>
              <TabsTrigger value="audit">Audit Log</TabsTrigger>
              <TabsTrigger value="connectivity">Connectivity</TabsTrigger>
              <TabsTrigger value="integrations">Integrations</TabsTrigger>
            </TabsList>

            {/* Company tab */}
            <TabsContent value="company">
              <Card className="mb-6 border-purple-300 bg-purple-50/40">
                <CardHeader>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <CardTitle>Demo mode</CardTitle>
                      <CardDescription>Use built-in sample branding for presentations</CardDescription>
                    </div>
                    <Switch
                      checked={demoMode}
                      onCheckedChange={(checked) => {
                        setDemoMode(checked);
                        toast.success(checked ? "Demo mode on — sample branding in the app and exports" : "Demo mode off — real branding restored");
                      }}
                      aria-label="Demo mode"
                    />
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Demo mode changes only the company identity and letterhead artwork shown in this app and in every PDF/Excel export.
                    Records still load from the live lab API — nothing is filtered or duplicated.
                  </p>
                  {demoMode && demoImages && (
                    <div className="grid gap-3 md:grid-cols-3">
                      {(["logo", "contacts", "stamp"] as ImageType[]).map((type) => (
                        <div key={type} className="space-y-1 rounded-md border bg-white/70 p-2">
                          <p className="text-xs font-medium capitalize">{type === "contacts" ? "Contact image" : type}</p>
                          <div className="flex h-14 items-center justify-center">
                            <img src={demoImages[type]} alt={`Demo ${type}`} className="max-h-full max-w-full object-contain" />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {demoMode && (
                    <p className="text-xs text-muted-foreground">
                      {DEMO_COMPANY.name} · {formatCompanyAddress(DEMO_COMPANY)} · Tel {formatCompanyPhones(DEMO_COMPANY)} · {DEMO_COMPANY.email}
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Company Information</CardTitle>
                  <CardDescription>Update your company details and branding</CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="space-y-2">
                    <Label htmlFor="name">Company Name *</Label>
                    <Input id="name" name="name" value={formData.name || ""} onChange={handleInputChange} placeholder="Company name" />
                  </div>
                  <div className="grid grid-cols-1 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="address_line1">Address Line 1</Label>
                      <Input id="address_line1" name="address_line1" value={formData.address_line1 || ""} onChange={handleInputChange} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="address_line2">Address Line 2</Label>
                      <Input id="address_line2" name="address_line2" value={formData.address_line2 || ""} onChange={handleInputChange} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="address_line3">Address Line 3</Label>
                      <Input id="address_line3" name="address_line3" value={formData.address_line3 || ""} onChange={handleInputChange} />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="phone1">Phone 1</Label>
                      <Input id="phone1" name="phone1" type="tel" value={formData.phone1 || ""} onChange={handleInputChange} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="phone2">Phone 2</Label>
                      <Input id="phone2" name="phone2" type="tel" value={formData.phone2 || ""} onChange={handleInputChange} />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="email">Email *</Label>
                      <Input id="email" name="email" type="email" value={formData.email || ""} onChange={handleInputChange} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="website">Website</Label>
                      <Input id="website" name="website" value={formData.website || ""} onChange={handleInputChange} />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Letterhead artwork</Label>
                    <p className="text-xs text-muted-foreground">
                      Logo, contact image and stamp used on every report. Stamp backgrounds are removed automatically.
                    </p>
                    <div className="grid gap-3 md:grid-cols-3">
                      {(["logo", "contacts", "stamp"] as ImageType[]).map((type) => (
                        <div key={type} className="space-y-2 rounded-md border p-3">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-medium capitalize">
                              {type === "contacts" ? "Contact image" : type}
                            </span>
                            {images[type] && (
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6"
                                  aria-label={`Download ${type} image`}
                                  onClick={() => void downloadAdminImage(type, images[type]?.version || "", images[type]?.original_filename)
                                    .then((name) => toast.success(`Downloaded ${name}`))
                                    .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Download failed"))}
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </Button>
                                <Button type="button" variant="ghost" size="icon" className="h-6 w-6" onClick={() => handleRemoveImage(type)} aria-label={`Remove ${type} image`}>
                                  <X className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            )}
                          </div>
                          <div className="flex h-16 items-center justify-center overflow-hidden rounded bg-muted/40">
                            {images[type]?.previewUrl ? (
                              <img src={images[type].previewUrl} alt={`${type} preview`} className="max-h-full max-w-full object-contain" />
                            ) : (
                              <span className="text-xs text-muted-foreground">No {type} uploaded</span>
                            )}
                          </div>
                          <Input type="file" accept="image/*" onChange={(e) => void handleImageUpload(e, type)} />
                          {isUploading[type] && <Progress value={uploadProgress[type]} />}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={handleSaveCompany} disabled={isSaving}>
                      {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save Company
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Organisation details tab */}
            <TabsContent value="organisation">
              <Card>
                <CardHeader>
                  <CardTitle>Organisation Details</CardTitle>
                  <CardDescription>Legal and registration information</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>Legal Name</Label>
                    <Input name="legal_name" value={String(orgFormData.legal_name || "")} onChange={handleNestedChange(setOrgFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Registration Number</Label>
                    <Input name="registration_number" value={String(orgFormData.registration_number || "")} onChange={handleNestedChange(setOrgFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Tax ID</Label>
                    <Input name="tax_id" value={String(orgFormData.tax_id || "")} onChange={handleNestedChange(setOrgFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Industry</Label>
                    <Input name="industry" value={String(orgFormData.industry || "")} onChange={handleNestedChange(setOrgFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Year Established</Label>
                    <Input name="year_established" type="number" value={String(orgFormData.year_established || "")} onChange={handleNestedChange(setOrgFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Headquarters Country</Label>
                    <Input name="headquarters_country" value={String(orgFormData.headquarters_country || "")} onChange={handleNestedChange(setOrgFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Description</Label>
                    <Textarea name="description" value={String(orgFormData.description || "")} onChange={handleNestedChange(setOrgFormData)} />
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={() => handleSaveSetting("organisation_details", orgDetails?.id, orgFormData, setOrgDetails, "Organisation details updated: legal name, registration, tax ID, industry, year established, HQ country, description")} disabled={isSaving}>
                      {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save Organisation
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Billing tab */}
            <TabsContent value="billing">
              <Card>
                <CardHeader>
                  <CardTitle>Billing Settings</CardTitle>
                  <CardDescription>Payment and invoicing configuration</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>Payment Method</Label>
                    <Select name="payment_method" value={String(billingFormData.payment_method || "bank_transfer")} onValueChange={(v) => setBillingFormData((p) => ({ ...p, payment_method: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                        <SelectItem value="card">Card</SelectItem>
                        <SelectItem value="mobile_money">Mobile Money</SelectItem>
                        <SelectItem value="check">Check</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Bank Name</Label>
                    <Input name="bank_name" value={String(billingFormData.bank_name || "")} onChange={handleNestedChange(setBillingFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Account Name</Label>
                    <Input name="account_name" value={String(billingFormData.account_name || "")} onChange={handleNestedChange(setBillingFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Account Number</Label>
                    <Input name="account_number" value={String(billingFormData.account_number || "")} onChange={handleNestedChange(setBillingFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Billing Frequency</Label>
                    <Select name="billing_frequency" value={String(billingFormData.billing_frequency || "monthly")} onValueChange={(v) => setBillingFormData((p) => ({ ...p, billing_frequency: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="monthly">Monthly</SelectItem>
                        <SelectItem value="quarterly">Quarterly</SelectItem>
                        <SelectItem value="annually">Annually</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Tax Rate (%)</Label>
                    <Input name="tax_rate" type="number" step="0.01" value={String(billingFormData.tax_rate || "")} onChange={handleNestedChange(setBillingFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Billing Contact Name</Label>
                    <Input name="billing_contact_name" value={String(billingFormData.billing_contact_name || "")} onChange={handleNestedChange(setBillingFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Billing Contact Email</Label>
                    <Input name="billing_contact_email" type="email" value={String(billingFormData.billing_contact_email || "")} onChange={handleNestedChange(setBillingFormData)} />
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={() => handleSaveSetting("billing_settings", billing?.id, billingFormData, setBilling, "Billing settings updated: payment method, bank details, billing frequency, tax rate, billing contact")} disabled={isSaving}>
                      {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save Billing
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Automation tab */}
            <TabsContent value="automation">
              <Card>
                <CardHeader>
                  <CardTitle>Automation Settings</CardTitle>
                  <CardDescription>Auto-save, notifications, and data retention</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>Auto-save Interval (minutes)</Label>
                    <Input name="auto_save_minutes" type="number" value={String(automationFormData.auto_save_minutes || "")} onChange={handleNestedChange(setAutomationFormData)} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label>Auto-export Reports</Label>
                    <Switch checked={Boolean(automationFormData.auto_export_reports)} onCheckedChange={handleSwitchChange(setAutomationFormData, "auto_export_reports")} />
                  </div>
                  <div className="space-y-2">
                    <Label>Scheduled Report Time</Label>
                    <Input name="scheduled_report_time" type="time" value={String(automationFormData.scheduled_report_time || "")} onChange={handleNestedChange(setAutomationFormData)} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label>Email Notifications</Label>
                    <Switch checked={Boolean(automationFormData.email_notifications)} onCheckedChange={handleSwitchChange(setAutomationFormData, "email_notifications")} />
                  </div>
                  <div className="space-y-2">
                    <Label>Notification Emails (comma-separated)</Label>
                    <Textarea name="notification_emails" value={String(automationFormData.notification_emails || "")} onChange={handleNestedChange(setAutomationFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Keep samples for (days)</Label>
                    <Input name="data_retention_days" type="number" value={String(automationFormData.data_retention_days || "")} onChange={handleNestedChange(setAutomationFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Target turnaround per test (days)</Label>
                    <Input name="target_turnaround_days" type="number" value={String(automationFormData.target_turnaround_days || "")} onChange={handleNestedChange(setAutomationFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Cube test ages (days, comma separated)</Label>
                    <Input name="cube_test_ages" value={String(automationFormData.cube_test_ages || "")} onChange={handleNestedChange(setAutomationFormData)} placeholder="7, 28" />
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={() => handleSaveSetting("automation_settings", automation?.id, automationFormData, setAutomation, "Automation settings updated: auto-save interval, notifications, sample retention, turnaround and cube ages")} disabled={isSaving}>
                      {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save Automation
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Policies tab */}
            <TabsContent value="policies">
              <Card>
                <CardHeader>
                  <CardTitle>Policy Settings</CardTitle>
                  <CardDescription>Acceptance margins, standards, and compliance rules</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>Default Acceptance Margin (MPa)</Label>
                    <Input name="default_acceptance_margin_mpa" type="number" step="0.01" value={String(policyFormData.default_acceptance_margin_mpa || "")} onChange={handleNestedChange(setPolicyFormData)} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label>Require Photo Evidence</Label>
                    <Switch checked={Boolean(policyFormData.require_photo_evidence)} onCheckedChange={handleSwitchChange(setPolicyFormData, "require_photo_evidence")} />
                  </div>
                  <div className="space-y-2">
                    <Label>Default Standard</Label>
                    <Select
                      value={findStandard(String(policyFormData.default_standard || ""))?.id || STANDARDS[0]?.id || ""}
                      onValueChange={(value) => setPolicyFormData((prev) => ({ ...prev, default_standard: value }))}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {STANDARDS.map((standard) => (
                          <SelectItem key={standard.id} value={standard.id}>
                            {standard.label} · {standard.family}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {STANDARDS.length === 0 && (
                      <p className="text-xs text-muted-foreground mt-2">
                        No standards available - add standards in compliance settings
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">Used when a project has no standard selected.</p>
                  </div>
                  <div className="space-y-2">
                    <Label>Compliance Mode</Label>
                    <Select name="compliance_mode" value={String(policyFormData.compliance_mode || "full")} onValueChange={(v) => setPolicyFormData((p) => ({ ...p, compliance_mode: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="full">Full</SelectItem>
                        <SelectItem value="summary">Summary</SelectItem>
                        <SelectItem value="minimal">Minimal</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={() => handleSaveSetting("policy_settings", policy?.id, policyFormData, setPolicy, "Policy settings updated: acceptance margin, photo evidence, default standard, compliance mode")} disabled={isSaving}>
                      {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save Policies
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Workflows tab */}
            <TabsContent value="workflows">
              <Card>
                <CardHeader>
                  <CardTitle>Workflow Settings</CardTitle>
                  <CardDescription>Test approval chains and save rules</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between">
                    <Label>Require Approval Before Save</Label>
                    <Switch checked={Boolean(workflowFormData.require_approval_before_save)} onCheckedChange={handleSwitchChange(setWorkflowFormData, "require_approval_before_save")} />
                  </div>
                  <div className="space-y-2">
                    <Label>Approval Role</Label>
                    <Select name="approval_role" value={String(workflowFormData.approval_role || "senior_technician")} onValueChange={(v) => setWorkflowFormData((p) => ({ ...p, approval_role: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="senior_technician">Senior Technician</SelectItem>
                        <SelectItem value="lab_manager">Lab Manager</SelectItem>
                        <SelectItem value="admin">Admin</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center justify-between">
                    <Label>Auto-advance Test Steps</Label>
                    <Switch checked={Boolean(workflowFormData.auto_advance_test_steps)} onCheckedChange={handleSwitchChange(setWorkflowFormData, "auto_advance_test_steps")} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label>Save and Next Test</Label>
                    <Switch checked={Boolean(workflowFormData.save_and_next_test)} onCheckedChange={handleSwitchChange(setWorkflowFormData, "save_and_next_test")} />
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={() => handleSaveSetting("workflow_settings", workflow?.id, workflowFormData, setWorkflow, "Workflow settings updated: approval before save, approval role, auto-advance test steps, save and next test")} disabled={isSaving}>
                      {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save Workflows
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Compliance tab */}
            <TabsContent value="compliance">
              <Card>
                <CardHeader>
                  <CardTitle>Compliance Settings</CardTitle>
                  <CardDescription>Standards, required fields, and audit requirements</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>Active Standards</Label>
                    <div className="grid gap-2 md:grid-cols-2">
                      {STANDARDS.length > 0 && STANDARDS.map(function(standard) {
                        return (
                          <label key={standard.id} className="flex items-center gap-2 text-sm">
                            <Checkbox
                              checked={activeStandardLabels(complianceFormData.active_standards).includes(standard.id) || activeStandardLabels(complianceFormData.active_standards).includes(standard.label)}
                              onCheckedChange={(value) => {
                                const next = activeStandardLabels(complianceFormData.active_standards)
                                  .filter((entry) => entry !== standard.label && entry !== standard.id);
                                if (value === true) next.push(standard.id);
                                setComplianceFormData((prev) => ({ ...prev, active_standards: JSON.stringify(next) }));
                              }}
                            />
                            <span>{standard.label} <span className="text-muted-foreground">({standard.family})</span></span>
                          </label>
                        );
                      })}
                      {STANDARDS.length === 0 && (
                        <p className="text-xs text-muted-foreground">No standards available</p>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">Standards offered when creating a project for each test family.</p>
                  </div>
                  <div className="space-y-2">
                    <Label>Required Fields (JSON)</Label>
                    <Textarea name="required_fields" value={String(complianceFormData.required_fields || "")} onChange={handleNestedChange(setComplianceFormData)} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label>Audit Required</Label>
                    <Switch checked={Boolean(complianceFormData.audit_required)} onCheckedChange={handleSwitchChange(setComplianceFormData, "audit_required")} />
                  </div>
                  <div className="space-y-2">
                    <Label>Certificate Issuer</Label>
                    <Input name="certificate_issuer" value={String(complianceFormData.certificate_issuer || "")} onChange={handleNestedChange(setComplianceFormData)} />
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={() => handleSaveSetting("compliance_settings", compliance?.id, complianceFormData, setCompliance, "Compliance settings updated: active standards, required fields, audit required, certificate issuer")} disabled={isSaving}>
                      {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save Compliance
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Audit log tab */}
            <TabsContent value="audit">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <CardTitle>System Logs / Audit Trail</CardTitle>
                      <CardDescription>Track who did what, when, and on which record. Click a row for full details.</CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => void loadAuditLog()} disabled={auditLoading}>
                        <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? "animate-spin" : ""}`} /> Refresh
                      </Button>
                      <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={exportAuditCsv} disabled={filteredAuditLog.length === 0}>
                        <Download className="h-3.5 w-3.5" /> Export CSV
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-6">
                      <div className="xl:col-span-2 relative">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input placeholder="Search action, entity, user, details..." value={auditSearch} onChange={(e) => setAuditSearch(e.target.value)} className="pl-8 h-9" />
                      </div>
                      <select value={auditActionFilter} onChange={(e) => setAuditActionFilter(e.target.value)} className="h-9 rounded-md border bg-background px-2 py-1 text-sm leading-5">
                        <option value="all">All actions</option>
                        <option value="create">Create</option>
                        <option value="update">Update</option>
                        <option value="delete">Delete</option>
                        <option value="login">Login</option>
                        <option value="logout">Logout</option>
                        <option value="upload">Upload</option>
                        <option value="export">Export/PDF</option>
                        <option value="process">Process</option>
                        <option value="system">System/Other</option>
                      </select>
                      <select value={auditEntityFilter} onChange={(e) => setAuditEntityFilter(e.target.value)} className="h-9 rounded-md border bg-background px-2 py-1 text-sm leading-5">
                        <option value="all">All entities</option>
                        {auditEntityOptions.map((v) => <option key={v} value={v}>{v}</option>)}
                      </select>
                      <select value={auditUserFilter} onChange={(e) => setAuditUserFilter(e.target.value)} className="h-9 rounded-md border bg-background px-2 py-1 text-sm leading-5">
                        <option value="all">All users</option>
                        {auditUserOptions.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                      </select>
                      <div className="grid grid-cols-2 gap-2">
                        <Input type="date" value={auditFromDate} onChange={(e) => setAuditFromDate(e.target.value)} className="h-9" title="From date" />
                        <Input type="date" value={auditToDate} onChange={(e) => setAuditToDate(e.target.value)} className="h-9" title="To date" />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>{auditTotal === 0 ? "No matching entries" : `Showing ${((auditPage - 1) * auditPerPage) + 1}–${Math.min(auditPage * auditPerPage, auditTotal)} of ${auditTotal} entries · page ${auditPage} of ${Math.max(1, Math.ceil(auditTotal / auditPerPage))}`}</span>
                      <div className="flex items-center gap-3">
                        {(auditSearch || auditActionFilter !== "all" || auditEntityFilter !== "all" || auditUserFilter !== "all" || auditFromDate || auditToDate) && (
                          <button className="underline underline-offset-2 hover:text-foreground" onClick={() => { setAuditSearch(""); setAuditActionFilter("all"); setAuditEntityFilter("all"); setAuditUserFilter("all"); setAuditFromDate(""); setAuditToDate(""); }}>Clear filters</button>
                        )}
                        {auditLoading && (<span className="flex items-center gap-2" aria-live="polite"><span className="block h-2 w-20 overflow-hidden rounded bg-muted"><span className="block h-2 w-1/3 animate-pulse rounded bg-primary" /></span><span>Loading…</span></span>)}
                      </div>
                    </div>

                    <div className="min-h-[420px] rounded-md border">
                      {auditLoading && auditLog.length === 0 ? (
                        <div className="flex items-center justify-center py-12">
                          <Loader2 className="h-8 w-8 animate-spin text-primary" />
                          <span className="ml-2 text-muted-foreground">Loading audit log...</span>
                        </div>
                      ) : pagedAuditLog.length === 0 && !auditLoading ? (
                        <div className="py-14 text-center">
                          <p className="text-sm font-medium">No audit entries found</p>
                          <p className="text-xs text-muted-foreground mt-1">Try clearing filters or refreshing.</p>
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[980px] text-sm">
                            <thead>
                              <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                                <th className="px-3 py-2 w-[170px]">Date & Time</th>
                                <th className="px-3 py-2 w-[110px]">Action</th>
                                <th className="px-3 py-2">Summary</th>
                                <th className="px-3 py-2 w-[170px]">Entity</th>
                                <th className="px-3 py-2 w-[180px]">User</th>
                                <th className="px-3 py-2 w-[130px]">IP</th>
                              </tr>
                            </thead>
                            <tbody>
                              {pagedAuditLog.map((entry) => {
                                const type = getAuditActionType(entry);
                                return (
                                  <tr key={entry.id} className="border-b hover:bg-muted/40 cursor-pointer align-top" onClick={() => setSelectedAuditEntry(entry)}>
                                    <td className="px-3 py-2 whitespace-nowrap text-xs text-muted-foreground">
                                      {entry.created_at ? new Date(entry.created_at).toLocaleString() : "—"}
                                    </td>
                                    <td className="px-3 py-2">
                                      <span className={`inline-flex px-2 py-1 rounded text-[10px] font-semibold tracking-wide ${getAuditActionBadgeClass(type)}`}>
                                        {getAuditActionLabel(type)}
                                      </span>
                                    </td>
                                    <td className="px-3 py-2">
                                      <div className="font-medium text-foreground line-clamp-2">{getAuditSummary(entry)}</div>
                                      <div className="text-xs text-muted-foreground line-clamp-1 mt-0.5">{formatAuditDetails(entry)}</div>
                                    </td>
                                    <td className="px-3 py-2 text-xs">
                                      <div className="font-medium text-foreground">{entry.entity_type || "—"}</div>
                                      <div className="text-muted-foreground">{entry.entity_id !== null && entry.entity_id !== undefined ? `ID: ${entry.entity_id}` : "No entity ID"}</div>
                                    </td>
                                    <td className="px-3 py-2 text-xs">
                                      <div className="text-foreground">{entry.user_name || (entry.user_id ? `User ID: ${entry.user_id}` : "—")}</div>
                                      {entry.user_name && entry.user_id !== undefined && entry.user_id !== null && <div className="text-muted-foreground">ID: {entry.user_id}</div>}
                                    </td>
                                    <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">{entry.ip_address || "—"}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <Dialog open={selectedAuditEntry !== null} onOpenChange={(open) => !open && setSelectedAuditEntry(null)}>
                      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
                        <DialogHeader>
                          <DialogTitle className="flex items-center gap-2 flex-wrap">
                            <span>Audit entry #{selectedAuditEntry?.id}</span>
                            {selectedAuditEntry && (
                              <span className={`inline-flex px-2 py-1 rounded text-[10px] font-semibold tracking-wide ${getAuditActionBadgeClass(getAuditActionType(selectedAuditEntry))}`}>
                                {getAuditActionLabel(getAuditActionType(selectedAuditEntry))}
                              </span>
                            )}
                          </DialogTitle>
                          <DialogDescription>{selectedAuditEntry ? getAuditSummary(selectedAuditEntry) : ""}</DialogDescription>
                        </DialogHeader>
                        {selectedAuditEntry && getDeletedRecordSnapshot(selectedAuditEntry) && (
                          <div className="rounded-md border border-amber-200 bg-amber-50/40 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-medium">Deleted record snapshot available</p>
                              <p className="text-xs text-muted-foreground">You can restore this {selectedAuditEntry.entity_type === "projects" ? "project" : "test result"} as a new record.</p>
                            </div>
                            <Button size="sm" onClick={() => void restoreDeletedEntry(selectedAuditEntry)} className="gap-1.5">
                              <RefreshCw className="h-3.5 w-3.5" /> Restore record
                            </Button>
                          </div>
                        )}
                        {selectedAuditEntry && (
                          <div className="space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Date & time</p><p className="font-medium">{selectedAuditEntry.created_at ? new Date(selectedAuditEntry.created_at).toLocaleString() : "—"}</p></div>
                              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">User</p><p className="font-medium">{selectedAuditEntry.user_name || "—"}{selectedAuditEntry.user_id !== undefined && selectedAuditEntry.user_id !== null ? ` (ID: ${selectedAuditEntry.user_id})` : ""}</p></div>
                              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Entity</p><p className="font-medium">{selectedAuditEntry.entity_type || "—"}{selectedAuditEntry.entity_id !== undefined && selectedAuditEntry.entity_id !== null ? ` #${selectedAuditEntry.entity_id}` : ""}</p></div>
                              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">IP / User agent</p><p className="font-medium break-all">{selectedAuditEntry.ip_address || "—"}</p>{selectedAuditEntry.user_agent && <p className="text-xs text-muted-foreground mt-1 break-all">{selectedAuditEntry.user_agent}</p>}</div>
                            </div>

                            <div className="rounded-md border p-3">
                              <p className="text-xs text-muted-foreground mb-1">Action (stored)</p>
                              <p className="text-sm whitespace-pre-wrap break-words">{selectedAuditEntry.action || "—"}</p>
                            </div>

                            <div className="rounded-md border p-3">
                              <div className="flex items-center justify-between gap-2 mb-2">
                                <p className="text-xs text-muted-foreground">Changes / metadata</p>
                                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => { void navigator.clipboard.writeText(JSON.stringify(selectedAuditEntry, null, 2)); toast.success("Audit entry copied"); }}>
                                  <Copy className="h-3.5 w-3.5 mr-1" /> Copy JSON
                                </Button>
                              </div>
                              {selectedAuditEntry.changes ? (
                                <pre className="whitespace-pre-wrap text-xs bg-muted p-3 rounded overflow-auto max-h-[320px]">{JSON.stringify(selectedAuditEntry.changes, null, 2)}</pre>
                              ) : (
                                <p className="text-sm text-muted-foreground">No structured change details recorded.</p>
                              )}
                            </div>

                            <details className="rounded-md border p-3">
                              <summary className="cursor-pointer text-xs text-muted-foreground">Raw entry</summary>
                              <pre className="mt-2 whitespace-pre-wrap text-xs bg-muted p-3 rounded overflow-auto max-h-[260px]">{JSON.stringify(selectedAuditEntry, null, 2)}</pre>
                            </details>
                          </div>
                        )}
                      </DialogContent>
                    </Dialog>

                    <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <label htmlFor="audit-per-page" className="whitespace-nowrap">Rows per page</label>
                        <select id="audit-per-page" value={String(auditPerPage)} disabled={auditLoading} onChange={(event) => handleAuditPerPageChange(event.target.value)} className="record-input h-9 w-20 rounded-md border bg-background px-2 py-1 text-sm leading-5">
                          <option value="10">10</option>
                          <option value="20">20</option>
                          <option value="50">50</option>
                          <option value="100">100</option>
                        </select>
                        <span>Page {auditPage} of {Math.max(1, Math.ceil(auditTotal / auditPerPage))}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button variant="outline" size="sm" onClick={() => setAuditPage(1)} disabled={auditPage <= 1 || auditLoading} aria-label="First page" className="px-2">«</Button>
                        <Button variant="outline" size="sm" onClick={() => setAuditPage((p) => Math.max(1, p - 1))} disabled={auditPage <= 1 || auditLoading} className="px-3">Previous</Button>
                        <Button variant="outline" size="sm" onClick={() => setAuditPage((p) => p + 1)} disabled={auditPage * auditPerPage >= auditTotal || auditLoading} className="px-3">Next</Button>
                        <Button variant="outline" size="sm" onClick={() => setAuditPage(Math.max(1, Math.ceil(auditTotal / auditPerPage)))} disabled={auditPage * auditPerPage >= auditTotal || auditLoading} aria-label="Last page" className="px-2">»</Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Connectivity tab */}
            <TabsContent value="connectivity">
              <Card>
                <CardHeader>
                  <CardTitle>Connectivity Settings</CardTitle>
                  <CardDescription>Network and API configuration</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>API Endpoint</Label>
                    <Input name="api_endpoint" value={String(connectivityFormData.api_endpoint || "")} onChange={handleNestedChange(setConnectivityFormData)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Network Timeout (seconds)</Label>
                    <Input name="network_timeout_seconds" type="number" value={String(connectivityFormData.network_timeout_seconds || "")} onChange={handleNestedChange(setConnectivityFormData)} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label>Enable SSL</Label>
                    <Switch checked={Boolean(connectivityFormData.enable_ssl)} onCheckedChange={handleSwitchChange(setConnectivityFormData, "enable_ssl")} />
                  </div>
                  <div className="space-y-2">
                    <Label>Proxy URL</Label>
                    <Input name="proxy_url" value={String(connectivityFormData.proxy_url || "")} onChange={handleNestedChange(setConnectivityFormData)} />
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={() => handleSaveSetting("connectivity_settings", connectivity?.id, connectivityFormData, setConnectivity, "Connectivity settings updated: API endpoint, network timeout, SSL, proxy URL")} disabled={isSaving}>
                      {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save Connectivity
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Integrations tab */}
            <TabsContent value="integrations">
              <Card>
                <CardHeader>
                  <CardTitle>Integrations</CardTitle>
                  <CardDescription>Third-party service connections</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>Integration Type</Label>
                    <Input name="integration_type" value={String(integrationsFormData.integration_type || "")} onChange={handleNestedChange(setIntegrationsFormData)} placeholder="e.g. LIMS, ERP, PAYMENT" />
                  </div>
                  <div className="space-y-2">
                    <Label>Provider</Label>
                    <Input name="provider" value={String(integrationsFormData.provider || "")} onChange={handleNestedChange(setIntegrationsFormData)} placeholder="e.g. QuickBooks, Salesforce" />
                  </div>
                  <div className="space-y-2">
                    <Label>Configuration (JSON)</Label>
                    <Textarea name="config" value={String(integrationsFormData.config || "")} onChange={handleNestedChange(setIntegrationsFormData)} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label>Active</Label>
                    <Switch checked={Boolean(integrationsFormData.is_active)} onCheckedChange={handleSwitchChange(setIntegrationsFormData, "is_active")} />
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={() => handleSaveSetting("integrations", integrations?.id, integrationsFormData, setIntegrations, "Integrations settings updated: integration type, provider, config, active status")} disabled={isSaving}>
                      {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save Integrations
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
};

export default Settings;
