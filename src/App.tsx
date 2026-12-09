import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HashRouter, Route, Routes } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TestDataProvider } from "@/context/TestDataContext";
import { NavigationLoadingProvider } from "@/context/NavigationLoadingContext";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { SessionGuard } from "@/components/SessionGuard";
import ProtectedLayout from "@/components/ProtectedLayout";
import PermissionRoute from "@/components/PermissionRoute";
import Index from "./pages/Index.tsx";
import Login from "./pages/Login.tsx";
const NotFound = lazy(() => import("./pages/NotFound.tsx"));
const RecordTestWizard = lazy(() => import("./pages/RecordTestWizard.tsx"));
const TestResults = lazy(() => import("./pages/TestResults.tsx"));
const Reception = lazy(() => import("./pages/Reception.tsx"));
const LogConsignment = lazy(() => import("./pages/LogConsignment.tsx"));
const Projects = lazy(() => import("./pages/Projects.tsx"));
const ProjectOverview = lazy(() => import("./pages/ProjectOverview.tsx"));
const UserManagement = lazy(() => import("./pages/UserManagement.tsx"));
const Settings = lazy(() => import("./pages/Settings.tsx"));
const Storage = lazy(() => import("./pages/Storage.tsx"));
const StorageDetail = lazy(() => import("./pages/StorageDetail.tsx"));
const Equipment = lazy(() => import("./pages/Equipment.tsx"));
const EquipmentDetail = lazy(() => import("./pages/EquipmentDetail.tsx"));
const Quotations = lazy(() => import("./pages/Quotations.tsx"));
const Profile = lazy(() => import("./pages/Profile.tsx"));

const queryClient = new QueryClient();

const App = () => {
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
      <HashRouter>
        <ErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <TooltipProvider>
              <TestDataProvider>
                <NavigationLoadingProvider>
                  <Toaster />
                  <Sonner />
                  <Suspense fallback={<div className="min-h-svh flex items-center justify-center bg-background" role="status"><p className="text-sm text-muted-foreground">Loading applicationâ€¦</p></div>}>
                  <Routes>
                    <Route path="/login" element={<Login />} />
                    <Route element={<SessionGuard />}>
                      <Route element={<ProtectedLayout />}>
                        <Route path="/" element={<RecordTestWizard />} />
                        <Route path="/projects" element={<PermissionRoute table="projects"><Projects /></PermissionRoute>} />
                        <Route path="/projects/:projectId" element={<PermissionRoute table="projects"><ProjectOverview /></PermissionRoute>} />
                        <Route path="/record" element={<RecordTestWizard />} />
                        <Route path="/testing" element={<RecordTestWizard />} />
                        <Route path="/reception" element={<PermissionRoute table="reception_consignments"><Reception /></PermissionRoute>} />
                        <Route path="/reception/new" element={<PermissionRoute table="reception_consignments"><LogConsignment /></PermissionRoute>} />
                        <Route path="/reception/:rcNo" element={<PermissionRoute table="reception_consignments"><LogConsignment /></PermissionRoute>} />
                        <Route path="/storage" element={<PermissionRoute table="storage_locations"><Storage /></PermissionRoute>} />
                        <Route path="/storage/:id" element={<PermissionRoute table="storage_locations"><StorageDetail /></PermissionRoute>} />
                        <Route path="/equipment" element={<PermissionRoute table="equipment"><Equipment /></PermissionRoute>} />
                        <Route path="/equipment/:id" element={<PermissionRoute table="equipment"><EquipmentDetail /></PermissionRoute>} />
                        <Route path="/quotations" element={<PermissionRoute table="quotations"><Quotations /></PermissionRoute>} />
                        <Route path="/tests" element={<Index initialTab="soil" />} />
                        <Route path="/tests/:projectId" element={<Index initialTab="soil" />} />
                        <Route path="/reports" element={<Index />} />
                        <Route path="/admin" element={<PermissionRoute table="users"><Index /></PermissionRoute>} />
                        <Route path="/settings" element={<PermissionRoute table="settings"><Settings /></PermissionRoute>} />
                        <Route path="/logs" element={<PermissionRoute table="audit_log"><Settings initialTab="audit" /></PermissionRoute>} />
                        <Route path="/profile" element={<Profile />} />
                        <Route path="/results" element={<PermissionRoute table="test_results"><TestResults /></PermissionRoute>} />
                        <Route path="/users" element={<PermissionRoute table="users"><UserManagement /></PermissionRoute>} />
                      </Route>
                    </Route>
                    <Route path="*" element={<NotFound />} />
                  </Routes>
                  </Suspense>
                </NavigationLoadingProvider>
              </TestDataProvider>
            </TooltipProvider>
          </QueryClientProvider>
        </ErrorBoundary>
      </HashRouter>
    </ThemeProvider>
  );
};

export default App;


