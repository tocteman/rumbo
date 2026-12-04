import { KumoLocaleProvider, LinkProvider } from '@cloudflare/kumo'
import { BrowserRouter, Route, Routes } from 'react-router'
import { RequireAuth } from './auth/RequireAuth'
import { AppLink } from './components/AppLink'
import { Layout } from './components/Layout'
import { DashboardPage } from './pages/DashboardPage'
import { DriverDetailPage } from './pages/DriverDetailPage'
import { DriverFormPage } from './pages/DriverFormPage'
import { DriversPage } from './pages/DriversPage'
import { IncidentsPage } from './pages/IncidentsPage'
import { LivePage } from './pages/LivePage'
import { LoginPage } from './pages/LoginPage'
import { TripsPage } from './pages/TripsPage'
import { UsersPage } from './pages/UsersPage'
import { MaintenancePage } from './pages/MaintenancePage'
import { VehicleFormPage } from './pages/VehicleFormPage'
import { VehicleDetailPage } from './pages/VehicleDetailPage'
import { VehicleDriversTab } from './pages/VehicleDriversTab'
import { VehicleMaintenanceTab } from './pages/VehicleMaintenanceTab'
import { VehicleSummaryTab } from './pages/VehicleSummaryTab'
import { VehicleTripsTab } from './pages/VehicleTripsTab'
import { VehicleWorkOrdersTab } from './pages/VehicleWorkOrdersTab'
import { WorkOrderDetailPage } from './pages/WorkOrderDetailPage'
import { WorkOrderFormPage } from './pages/WorkOrderFormPage'
import { WorkOrdersPage } from './pages/WorkOrdersPage'
import { WeeklyReportPage } from './pages/WeeklyReportPage'
import { OcrOrderPage } from './pages/OcrOrderPage'
import { VehiclesPage } from './pages/VehiclesPage'

const translations = { label: { optional: '(opcional)', tooltip: 'Más información' } }

export default function App() {
  return (
    <BrowserRouter>
      <LinkProvider component={AppLink}>
        <KumoLocaleProvider translations={translations}>
          <AppRoutes />
        </KumoLocaleProvider>
      </LinkProvider>
    </BrowserRouter>
  )
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="vehiculos" element={<VehiclesPage />} />
        <Route path="vehiculos/nuevo" element={<VehicleFormPage />} />
        <Route path="vehiculos/:id/editar" element={<VehicleFormPage />} />
        <Route path="vehiculos/:id" element={<VehicleDetailPage />}>
          <Route index element={<VehicleSummaryTab />} />
          <Route path="mantenimiento" element={<VehicleMaintenanceTab />} />
          <Route path="conductores" element={<VehicleDriversTab />} />
          <Route path="ordenes" element={<VehicleWorkOrdersTab />} />
          <Route path="viajes" element={<VehicleTripsTab />} />
        </Route>
        <Route path="mantenimiento" element={<MaintenancePage />} />
        <Route path="ordenes" element={<WorkOrdersPage />} />
        <Route path="ordenes/nueva" element={<WorkOrderFormPage />} />
        <Route path="ordenes/ocr" element={<OcrOrderPage />} />
        <Route path="ordenes/:id" element={<WorkOrderDetailPage />} />
        <Route path="reporte-semanal" element={<WeeklyReportPage />} />
        <Route path="incidentes" element={<IncidentsPage />} />
        <Route path="en-vivo" element={<LivePage />} />
        <Route path="viajes" element={<TripsPage />} />
        <Route path="conductores" element={<DriversPage />} />
        <Route path="conductores/nuevo" element={<DriverFormPage />} />
        <Route path="conductores/:id" element={<DriverDetailPage />} />
        <Route path="conductores/:id/editar" element={<DriverFormPage />} />
        <Route path="usuarios" element={<UsersPage />} />
      </Route>
    </Routes>
  )
}
