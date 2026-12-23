import { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import LandingPage from './pages/LandingPage';
import Dashboard from './pages/Dashboard';
import GarageErrorBoundary from './components/GarageErrorBoundary';
import AdminErrorReports from './pages/AdminErrorReports';
import Today from './pages/Today';
import VehicleDetail from './pages/VehicleDetail';
import AddVehicle from './pages/AddVehicle';
import AddMaintenanceRecord from './pages/AddMaintenanceRecord';
import EditVehicle from './pages/EditVehicle';
import EditMaintenanceRecord from './pages/EditMaintenanceRecord';
import ViewMaintenanceRecord from './pages/ViewMaintenanceRecord';
import VehicleSettings from './pages/VehicleSettings';
import NotificationSettings from './pages/NotificationSettings';
import InstallPrompt from './pages/InstallPrompt';
import DataExport from './pages/DataExport';
import ManageReminderTypes from './pages/ManageReminderTypes';
import AdminDashboard from './pages/AdminDashboard';
import AdminFeedback from './pages/AdminFeedback';
import AdminUserDetail from './pages/AdminUserDetail';
import CostAnalytics from './pages/CostAnalytics';
import TCODashboard from './pages/TCODashboard';
import CalendarView from './pages/CalendarView';
import InspectionChecklist from './pages/InspectionChecklist';
import MaintenanceTemplates from './pages/MaintenanceTemplates';
import WarrantyCenter from './pages/WarrantyCenter';
import ServiceProviders from './pages/ServiceProviders';
import FuelTracker from './pages/FuelTracker';
import PartsInventory from './pages/PartsInventory';
import VehicleDocuments from './pages/VehicleDocuments';
import About from './pages/About';
import DataSyncModal from './components/DataSyncModal';
import BottomNav from './components/BottomNav';
import FeedbackModal from './components/FeedbackModal';
import OfflineIndicator from './components/OfflineIndicator';
import UpdatePrompt from './components/UpdatePrompt';
import SplashScreen from './components/SplashScreen';
import { vehiclesTable } from './services/localDb';
import { flushErrorReports } from './services/errorReporting';
import { useMaintenanceRecords } from './hooks/useMaintenanceRecords';
import { useReminderTypes } from './hooks/useReminderTypes';
import { useVehicles } from './hooks/useVehicles';
import { useWebMcpTools } from './hooks/useWebMcpTools';
import { performUserSignInSync } from './services/syncService';
import {
  migrateOilChangesToMaintenanceRecords,
  migrateFirestoreOilChangesToMaintenanceRecords,
} from './utils/migration';
import { Toaster } from 'react-hot-toast';
import { ThemeProvider } from './contexts/ThemeProvider';
import { CurrencyProvider } from './contexts/CurrencyProvider';
import { DistanceUnitProvider } from './contexts/DistanceUnitProvider';
import { ADMIN_PAGES, Page } from './types';
import './App.css';

function AppContent() {
  const { user, profile, profileStatus, loading, signOut } = useAuth();
  const deniesAdmin =
    !loading &&
    (profileStatus === 'idle' || (profileStatus === 'ready' && profile?.role !== 'admin'));
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { maintenanceRecords, loading: maintenanceRecordsLoading } = useMaintenanceRecords();
  const { reminderTypes, loading: reminderTypesLoading } = useReminderTypes();
  const [currentPage, setCurrentPage] = useState<Page>('landing');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [selectedOilChangeId, setSelectedOilChangeId] = useState<string | null>(null);
  const [selectedReminderTypeId, setSelectedReminderTypeId] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [recordReturnPage, setRecordReturnPage] = useState<Page | null>(null);
  const [checkingLocalData, setCheckingLocalData] = useState(true);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);

  useEffect(() => {
    if (user) flushErrorReports();
  }, [user]);

  useEffect(() => {
    const checkLocalData = async () => {
      try {
        await migrateOilChangesToMaintenanceRecords();
        if (user) {
          setCurrentPage('today');
          setCheckingLocalData(false);
          return;
        }
        const localVehicles = await vehiclesTable.toArray();
        if (localVehicles.length > 0) setCurrentPage('today');
      } catch (error) {
        console.error('Error checking local data:', error);
      } finally {
        setCheckingLocalData(false);
      }
    };
    checkLocalData();
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const handleSignInSync = async () => {
      setSyncing(true);
      try {
        const result = await performUserSignInSync(user);
        const migrationResult = await migrateFirestoreOilChangesToMaintenanceRecords(user.uid);
        if (migrationResult.migrated > 0) {
          console.log(
            `[Firebase Migration] Migrated ${migrationResult.migrated} records from oilChanges to maintenanceRecords`,
          );
        }
        if (result.needsUserInput) {
          setShowSyncModal(true);
        } else {
          console.log('Sync completed automatically:', result);
          if (result.migrationResult) {
            console.log(
              `Migrated ${result.migrationResult.vehiclesMigrated} vehicles, ` +
                `${result.migrationResult.recordsMigrated} maintenance records`,
            );
          }
          setCurrentPage('today');
        }
      } catch (error) {
        console.error('Sync error:', error);
        setCurrentPage('today');
      } finally {
        setSyncing(false);
      }
    };
    handleSignInSync();
  }, [user]);

  const handleNavigate = useCallback(
    (
      page: Page,
      vehicleId?: string | number,
      oilChangeId?: string | number,
      reminderTypeId?: string | number,
      userId?: string | number,
    ) => {
      const target = deniesAdmin && ADMIN_PAGES.includes(page) ? 'dashboard' : page;
      setRecordReturnPage(
        target === 'add-maintenance-record' && currentPage === 'today' ? 'today' : null,
      );
      setCurrentPage(target);
      setSelectedVehicleId(
        vehicleId !== undefined && vehicleId !== null ? vehicleId.toString() : null,
      );
      setSelectedOilChangeId(
        oilChangeId !== undefined && oilChangeId !== null ? oilChangeId.toString() : null,
      );
      setSelectedReminderTypeId(
        reminderTypeId !== undefined && reminderTypeId !== null ? reminderTypeId.toString() : null,
      );
      setSelectedUserId(userId !== undefined && userId !== null ? userId.toString() : null);
    },
    [deniesAdmin, currentPage],
  );

  const activePage: Page =
    deniesAdmin && ADMIN_PAGES.includes(currentPage) ? 'dashboard' : currentPage;

  useWebMcpTools({
    currentPage: activePage,
    vehicles,
    maintenanceRecords,
    reminderTypes,
    loading: vehiclesLoading || maintenanceRecordsLoading || reminderTypesLoading,
    signedIn: Boolean(user),
    onNavigate: handleNavigate,
  });

  if (loading || checkingLocalData || syncing) {
    return (
      <div className="loading-container">
        <div className="spinner"></div>
        <p>{syncing ? 'Syncing your data...' : 'Loading...'}</p>
      </div>
    );
  }

  const handleSyncComplete = () => {
    setShowSyncModal(false);
    setCurrentPage('today');
  };

  const handleSyncCancel = () => {
    setShowSyncModal(false);
    setCurrentPage('today');
  };

  const handleSignOut = async () => {
    try {
      await signOut();
      setCurrentPage('landing');
    } catch (error) {
      console.error('Error signing out:', error);
    }
  };

  const showBottomNav = activePage !== 'landing';

  return (
    <div className={`app ${showBottomNav ? 'with-nav' : ''}`}>
      <OfflineIndicator />
      <InstallPrompt />
      {showSyncModal && user && (
        <DataSyncModal user={user} onComplete={handleSyncComplete} onCancel={handleSyncCancel} />
      )}
      {showFeedbackModal && <FeedbackModal onClose={() => setShowFeedbackModal(false)} />}
      {activePage === 'landing' && <LandingPage onNavigate={handleNavigate} />}
      {activePage === 'today' && <Today onNavigate={handleNavigate} />}
      {activePage === 'dashboard' && (
        <GarageErrorBoundary>
          <Dashboard onNavigate={handleNavigate} />
        </GarageErrorBoundary>
      )}
      {activePage === 'admin-error-reports' && <AdminErrorReports onNavigate={handleNavigate} />}
      {activePage === 'vehicle-detail' && selectedVehicleId && (
        <VehicleDetail
          vehicleId={selectedVehicleId}
          onNavigate={handleNavigate}
          initialReminderTypeId={selectedReminderTypeId || undefined}
        />
      )}
      {activePage === 'add-vehicle' && <AddVehicle onNavigate={handleNavigate} />}
      {(activePage === 'add-oil-change' || activePage === 'add-maintenance-record') &&
        selectedVehicleId && (
          <AddMaintenanceRecord
            vehicleId={selectedVehicleId}
            reminderTypeId={selectedReminderTypeId || undefined}
            onNavigate={handleNavigate}
            fromPage={activePage}
            returnTo={recordReturnPage ?? undefined}
          />
        )}
      {activePage === 'edit-vehicle' && selectedVehicleId && (
        <EditVehicle vehicleId={selectedVehicleId} onNavigate={handleNavigate} />
      )}
      {activePage === 'view-maintenance-record' && selectedVehicleId && selectedOilChangeId && (
        <ViewMaintenanceRecord
          vehicleId={selectedVehicleId}
          oilChangeId={selectedOilChangeId}
          onNavigate={handleNavigate}
        />
      )}
      {activePage === 'edit-oil-change' && selectedVehicleId && selectedOilChangeId && (
        <EditMaintenanceRecord
          vehicleId={selectedVehicleId}
          oilChangeId={selectedOilChangeId}
          onNavigate={handleNavigate}
        />
      )}
      {activePage === 'vehicle-settings' && selectedVehicleId && (
        <VehicleSettings vehicleId={selectedVehicleId} onNavigate={handleNavigate} />
      )}
      {activePage === 'about' && <About />}
      {activePage === 'notification-settings' && (
        <NotificationSettings onNavigate={handleNavigate} />
      )}
      {activePage === 'data-export' && <DataExport onNavigate={handleNavigate} />}
      {activePage === 'manage-reminder-types' && (
        <ManageReminderTypes onNavigate={handleNavigate} />
      )}
      {activePage === 'admin-dashboard' && <AdminDashboard onNavigate={handleNavigate} />}
      {activePage === 'admin-feedback' && <AdminFeedback onNavigate={handleNavigate} />}
      {activePage === 'admin-user-detail' && selectedUserId && (
        <AdminUserDetail userId={selectedUserId} onNavigate={handleNavigate} />
      )}
      {activePage === 'cost-analytics' && <CostAnalytics onNavigate={handleNavigate} />}
      {activePage === 'tco-dashboard' && (
        <TCODashboard
          onNavigate={handleNavigate}
          initialVehicleId={selectedVehicleId || undefined}
        />
      )}
      {activePage === 'calendar' && <CalendarView onNavigate={handleNavigate} />}
      {activePage === 'inspection-checklist' && <InspectionChecklist onNavigate={handleNavigate} />}
      {activePage === 'maintenance-templates' && (
        <MaintenanceTemplates
          onNavigate={handleNavigate}
          initialVehicleId={selectedVehicleId || undefined}
        />
      )}
      {activePage === 'warranty-center' && <WarrantyCenter onNavigate={handleNavigate} />}
      {activePage === 'service-providers' && <ServiceProviders onNavigate={handleNavigate} />}
      {activePage === 'fuel-tracker' && (
        <FuelTracker
          onNavigate={handleNavigate}
          initialVehicleId={selectedVehicleId || undefined}
        />
      )}
      {activePage === 'parts-inventory' && <PartsInventory onNavigate={handleNavigate} />}
      {activePage === 'vehicle-documents' && (
        <VehicleDocuments
          onNavigate={handleNavigate}
          initialVehicleId={selectedVehicleId || undefined}
        />
      )}
      {showBottomNav && (
        <BottomNav
          currentPage={activePage}
          onNavigate={handleNavigate}
          onFeedback={() => setShowFeedbackModal(true)}
          onSignOut={handleSignOut}
          contextVehicleId={selectedVehicleId}
        />
      )}
    </div>
  );
}

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <CurrencyProvider>
          <DistanceUnitProvider>
            <SplashScreen />
            <Toaster
              position="top-center"
              toastOptions={{
                duration: 5000,
                style: { background: '#333', color: '#fff' },
                success: { style: { background: '#28a745' } },
                error: { style: { background: '#dc3545' } },
              }}
            />
            <UpdatePrompt />
            <AppContent />
          </DistanceUnitProvider>
        </CurrencyProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
