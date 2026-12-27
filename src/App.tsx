import React, { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { PrinterProvider } from './context/PrinterContext'
import { StaffProvider } from './context/StaffContext'
import LoginPage from './pages/LoginPage'
import SignUpPage from './pages/SignUpPage'
import ExtrasPage from './pages/ExtrasPage'
import LeavePage from './pages/LeavePage'
import QuickItemsPage from './pages/QuickItemsPage'
import StaffPinPage from './pages/StaffPinPage'
import OnboardingPage from './pages/OnboardingPage'
import LocationSetupPage from './pages/LocationSetupPage'
import DeviceSetupPage, { DEVICE_MODE_KEY } from './pages/DeviceSetupPage'
import DashboardPage from './pages/DashboardPage'
import ManagementOrdersPage from './pages/ManagementOrdersPage'
const ManagementReportPage = lazy(() => import('./pages/ManagementReportPage'))
import ManagementSignInPage from './pages/ManagementSignInPage'
const ManagementDailySalesPage = lazy(() => import('./pages/ManagementDailySalesPage'))
const ManagementLabourPage = lazy(() => import('./pages/ManagementLabourPage'))
import ManagementMorePage from './pages/ManagementMorePage'
import ManagementLayout from './layouts/ManagementLayout'
import POSLayout from './layouts/POSLayout'
import POSPage from './pages/POSPage'
import OrdersPage from './pages/OrdersPage'
import OrderDetailPage from './pages/OrderDetailPage'
import EditOrderPage from './pages/EditOrderPage'
import TodaysDuePage from './pages/TodaysDuePage'
const StaffPage = lazy(() => import('./pages/StaffPage'))
import SignInPage from './pages/SignInPage'
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
import CategoriesPage from './pages/CategoriesPage'
import ItemsPage from './pages/ItemsPage'
const ManagementCatalogPage = lazy(() => import('./pages/ManagementCatalogPage'))
import CustomersPage from './pages/CustomersPage'
const LocationsPage = lazy(() => import('./pages/LocationsPage'))
const VouchersPage = lazy(() => import('./pages/VouchersPage'))
const BillingPage = lazy(() => import('./pages/BillingPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
import PlaceholderPage from './pages/PlaceholderPage'
const ReportsPage = lazy(() => import('./pages/ReportsPage'))
const PickUpPage = lazy(() => import('./pages/PickUpPage'))
const PickupCalendarPage = lazy(() => import('./pages/PickupCalendarPage'))
const TeamPerformancePage = lazy(() => import('./pages/TeamPerformancePage'))
const RosterPage = lazy(() => import('./pages/RosterPage'))
const ManagementLeavePage = lazy(() => import('./pages/ManagementLeavePage'))
const ManagementPayrollPage = lazy(() => import('./pages/ManagementPayrollPage'))
const AvgSalesPage = lazy(() => import('./pages/AvgSalesPage'))
const AvgSalesByDayPage = lazy(() => import('./pages/AvgSalesByDayPage'))
const OCRPage = lazy(() => import('./pages/OCRPage'))
const MonthlyAveragesPage = lazy(() => import('./pages/MonthlyAveragesPage'))
const SupplyCataloguePage = lazy(() => import('./pages/SupplyCataloguePage'))
const SupplySettingsPage = lazy(() => import('./pages/SupplySettingsPage'))
const SupplyCategoriesPage = lazy(() => import('./pages/SupplyCategoriesPage'))
const SupplyAttributesPage = lazy(() => import('./pages/SupplyAttributesPage'))
const SupplyUnitsPage = lazy(() => import('./pages/SupplyUnitsPage'))
const SupplyItemsPage = lazy(() => import('./pages/SupplyItemsPage'))
const SupplyItemPage = lazy(() => import('./pages/SupplyItemPage'))
const WishListPage = lazy(() => import('./pages/WishListPage'))
const ShopRequestsPage = lazy(() => import('./pages/ShopRequestsPage'))
const RetailPartnersPage = lazy(() => import('./pages/RetailPartnersPage'))
const RetailPartnerDetailPage = lazy(() => import('./pages/RetailPartnerDetailPage'))
const PartnerBillingPage = lazy(() => import('./pages/PartnerBillingPage'))

/** Recoverable lazy-route error boundary.
 *
 *  On chunk load failure (e.g. stale chunks after a deploy):
 *  - Shows an in-page error message ONLY for the failing lazy route
 *  - Does NOT auto-reload — a sale or edit in progress on another tab/route
 *    is never discarded without user consent
 *  - Offers a "Try again" link that navigates back (recoverable) and
 *    an explicit "Reload page" only if the user chooses
 *  - The containing layout (nav, POS sidebar, cart) stays fully mounted
 *
 *  Chunk errors are identified by standard browser error message patterns.
 *  Non-chunk errors show a generic recoverable message, not a full reload. */
class LazyRouteErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    const { error } = this.state
    if (!error) return this.props.children

    const isChunkError = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported|Loading CSS chunk/.test(error.message)
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4 px-6 text-center">
        <div className="w-12 h-12 rounded-full bg-orange-50 flex items-center justify-center text-orange-400 text-xl">⚠</div>
        <p className="font-semibold text-gray-800 text-sm">
          {isChunkError ? 'Page failed to load' : 'Something went wrong'}
        </p>
        <p className="text-xs text-gray-400 max-w-xs">
          {isChunkError
            ? 'A newer version of the app may be available. Go back to continue your current activity.'
            : error.message.slice(0, 100)}
        </p>
        {/* Go back when there is in-app history; show Home link for direct URL
           open (history.length <= 1) where Back would have nowhere to go. */
        window.history.length > 1
          ? (
            <button
              onClick={() => { this.setState({ error: null }); window.history.back() }}
              className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 mt-1">
              ← Go back
            </button>
          ) : (
            /* No prior history (fresh browser open of this URL) — Back would
               go nowhere. Link to POS or Management home by device mode. */
            <a
              href={localStorage.getItem('stitch_device_mode') === 'management' ? '/mgmt-orders' : '/pos'}
              className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 mt-1 inline-block">
              ← Home
            </a>
          )
        }
      </div>
    )
  }
}

/** Fallback shown while a lazy chunk loads. Sized to fill the content area
 *  only (not the full viewport) so the layout nav stays visible. */
function PageLoader() {
  return (
    <div className="flex items-center justify-center py-20">
      <div className="w-7 h-7 border-2 border-navy/30 border-t-navy rounded-full animate-spin" />
    </div>
  )
}

/** Wraps a single lazy page element with Suspense + LazyRouteErrorBoundary.
 *  Use as: element={<LazyPage><SomeLazyPage /></LazyPage>}
 *  The parent layout (nav, POS sidebar) stays fully mounted. */
function LazyPage({ children }: { children: React.ReactNode }) {
  return (
    <LazyRouteErrorBoundary>
      <Suspense fallback={<PageLoader />}>
        {children}
      </Suspense>
    </LazyRouteErrorBoundary>
  )
}

function AppRoutes() {
  const { user, loading, onboarded } = useAuth()

  if (loading) {
    return (
      <div className="min-h-screen bg-navy flex flex-col items-center justify-center gap-6">
        <div className="bg-white rounded-2xl px-8 py-5 shadow-lg">
          <img src="/stitch-logo.png" alt="Stitch" className="h-10 object-contain" />
        </div>
        <div className="w-8 h-8 border-2 border-tan border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" /> : <LoginPage />} />
      <Route path="/signup" element={user ? <Navigate to="/" /> : <SignUpPage />} />
      <Route path="/pin" element={<StaffPinPage />} />
      <Route path="/location-setup" element={
        !user ? <Navigate to="/login" /> :
        !onboarded ? <Navigate to="/onboarding" /> :
        <LocationSetupPage />
      } />
      <Route path="/onboarding" element={
        !user ? <Navigate to="/login" /> :
        onboarded ? <Navigate to="/pos" /> :
        <OnboardingPage />
      } />
      <Route path="/" element={
        !user ? <Navigate to="/login" /> :
        !onboarded ? <Navigate to="/onboarding" /> :
        (() => {
          const mode = localStorage.getItem(DEVICE_MODE_KEY)
          if (mode === 'management') return <Navigate to="/mgmt-orders" />
          return <Navigate to="/pos" />
        })()
      } />

      <Route path="/device-setup" element={
        !user ? <Navigate to="/login" /> :
        !onboarded ? <Navigate to="/onboarding" /> :
        <DeviceSetupPage />
      } />

      <Route element={user && onboarded ? <ManagementLayout /> : <Navigate to="/" />}>
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/mgmt-orders" element={<ManagementOrdersPage />} />
        <Route path="/mgmt-report" element={<LazyPage><ManagementReportPage /></LazyPage>} />
        <Route path="/mgmt-team" element={<ManagementSignInPage />} />
        <Route path="/mgmt-daily-sales" element={<LazyPage><ManagementDailySalesPage /></LazyPage>} />
        <Route path="/mgmt-labour" element={<LazyPage><ManagementLabourPage /></LazyPage>} />
        <Route path="/mgmt-more" element={<ManagementMorePage />} />
        <Route path="/mgmt-pickup-calendar" element={<LazyPage><PickupCalendarPage /></LazyPage>} />
        <Route path="/mgmt-partner-billing" element={<LazyPage><PartnerBillingPage /></LazyPage>} />
        <Route path="/mgmt-team-performance" element={<LazyPage><TeamPerformancePage /></LazyPage>} />
        <Route path="/mgmt-roster" element={<LazyPage><RosterPage /></LazyPage>} />
        <Route path="/mgmt-leave" element={<LazyPage><ManagementLeavePage /></LazyPage>} />
        <Route path="/mgmt-payroll" element={<LazyPage><ManagementPayrollPage /></LazyPage>} />
        <Route path="/mgmt-avg-sales" element={<LazyPage><AvgSalesPage /></LazyPage>} />
        <Route path="/mgmt-avg-by-day" element={<LazyPage><AvgSalesByDayPage /></LazyPage>} />
        <Route path="/mgmt-ocr" element={<LazyPage><OCRPage /></LazyPage>} />
        <Route path="/mgmt-monthly-avg" element={<LazyPage><MonthlyAveragesPage /></LazyPage>} />
        <Route path="/mgmt-supply" element={<LazyPage><SupplyCataloguePage /></LazyPage>} />
        <Route path="/mgmt-supply/settings" element={<LazyPage><SupplySettingsPage /></LazyPage>} />
        <Route path="/mgmt-supply/categories" element={<LazyPage><SupplyCategoriesPage /></LazyPage>} />
        <Route path="/mgmt-supply/attributes" element={<LazyPage><SupplyAttributesPage /></LazyPage>} />
        <Route path="/mgmt-supply/units" element={<LazyPage><SupplyUnitsPage /></LazyPage>} />
        <Route path="/mgmt-supply/items" element={<LazyPage><SupplyItemsPage /></LazyPage>} />
        <Route path="/mgmt-supply/items/:id" element={<LazyPage><SupplyItemPage /></LazyPage>} />
        <Route path="/mgmt-requests" element={<LazyPage><ShopRequestsPage /></LazyPage>} />
        <Route path="/mgmt-retail-partners" element={<LazyPage><RetailPartnersPage /></LazyPage>} />
        <Route path="/mgmt-retail-partners/:id" element={<LazyPage><RetailPartnerDetailPage /></LazyPage>} />
        <Route path="/mgmt-catalogue"      element={<LazyPage><ManagementCatalogPage /></LazyPage>} />
      </Route>

      <Route element={user && onboarded ? <POSLayout /> : <Navigate to="/" />}>
        <Route path="/pos"               element={<POSPage />} />
        <Route path="/orders"            element={<OrdersPage />} />
        <Route path="/orders/:id"        element={<OrderDetailPage />} />
        <Route path="/orders/:id/edit"   element={<EditOrderPage />} />
        <Route path="/todaysdue"         element={<TodaysDuePage />} />
        <Route path="/signin"            element={<SignInPage />} />
        <Route path="/staff"             element={<LazyPage><StaffPage /></LazyPage>} />
        <Route path="/settings"          element={<LazyPage><SettingsPage /></LazyPage>} />
        <Route path="/categories"        element={<CategoriesPage />} />
        <Route path="/items"             element={<ItemsPage />} />
        <Route path="/customers"         element={<CustomersPage />} />
        <Route path="/locations"         element={<LazyPage><LocationsPage /></LazyPage>} />
        <Route path="/vouchers"          element={<LazyPage><VouchersPage /></LazyPage>} />
        <Route path="/extras"             element={<ExtrasPage />} />
        <Route path="/quick-items"         element={<QuickItemsPage />} />
        <Route path="/pickup"            element={<LazyPage><PickUpPage /></LazyPage>} />
        <Route path="/roster"            element={<PlaceholderPage title="Roster" />} />
        <Route path="/reports"           element={<LazyPage><ReportsPage /></LazyPage>} />
        <Route path="/timesheet"         element={<PlaceholderPage title="My Timesheet" />} />
        <Route path="/leave"             element={<LeavePage />} />
        <Route path="/wish-list"         element={<LazyPage><WishListPage /></LazyPage>} />
        <Route path="/billing"           element={<LazyPage><BillingPage /></LazyPage>} />
        <Route path="/admin"             element={<LazyPage><AdminPage /></LazyPage>} />
      </Route>

      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  )
}

export default function App() {
  return (
    <PrinterProvider>
      <AuthProvider>
        <StaffProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </StaffProvider>
      </AuthProvider>
    </PrinterProvider>
  )
}