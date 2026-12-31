import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell } from './components/AppShell';
import { LoginPage } from './features/auth/LoginPage';
import { ProjectsPage } from './features/projects/ProjectsPage';
import { BoqPage } from './features/boq/BoqPage';
import { SiteReportsPage } from './features/site-reports/SiteReportsPage';
import { MeasurementsPage } from './features/measurements/MeasurementsPage';
import { BillingPage } from './features/billing/BillingPage';
import { AdminPage } from './features/admin/AdminPage';
import { InventoryPage } from './features/inventory/InventoryPage';
import { FleetPage } from './features/fleet/FleetPage';
import { ManpowerPage } from './features/manpower/ManpowerPage';
import { AnalyticsPage } from './features/analytics/AnalyticsPage';
import { CompanyPoolPage } from './features/pool/CompanyPoolPage';
import { MasterDataPage } from './features/masters/MasterDataPage';

function Protected({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <AppShell>{children}</AppShell>;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<Navigate to="/projects" replace />} />
          <Route
            path="/projects"
            element={
              <Protected>
                <ProjectsPage />
              </Protected>
            }
          />
          <Route
            path="/pool"
            element={
              <Protected>
                <CompanyPoolPage />
              </Protected>
            }
          />
          <Route
            path="/masters"
            element={
              <Protected>
                <MasterDataPage />
              </Protected>
            }
          />
          <Route
            path="/masters/organizations"
            element={
              <Protected>
                <MasterDataPage />
              </Protected>
            }
          />
          <Route
            path="/masters/investors"
            element={
              <Protected>
                <MasterDataPage />
              </Protected>
            }
          />
          <Route
            path="/projects/:projectId/boq"
            element={
              <Protected>
                <BoqPage />
              </Protected>
            }
          />
          <Route
            path="/projects/:projectId/site-reports"
            element={
              <Protected>
                <SiteReportsPage />
              </Protected>
            }
          />
          <Route
            path="/projects/:projectId/measurements"
            element={
              <Protected>
                <MeasurementsPage />
              </Protected>
            }
          />
          <Route
            path="/projects/:projectId/billing"
            element={
              <Protected>
                <BillingPage />
              </Protected>
            }
          />
          <Route
            path="/projects/:projectId/inventory"
            element={
              <Protected>
                <InventoryPage />
              </Protected>
            }
          />
          <Route
            path="/projects/:projectId/fleet"
            element={
              <Protected>
                <FleetPage />
              </Protected>
            }
          />
          <Route
            path="/projects/:projectId/manpower"
            element={
              <Protected>
                <ManpowerPage />
              </Protected>
            }
          />
          <Route
            path="/projects/:projectId/analytics"
            element={
              <Protected>
                <AnalyticsPage />
              </Protected>
            }
          />
          <Route
            path="/admin"
            element={
              <Protected>
                <AdminPage />
              </Protected>
            }
          />
          <Route path="*" element={<Navigate to="/projects" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
