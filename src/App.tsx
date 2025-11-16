import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import LandingPage from './pages/LandingPage';
import Dashboard from './pages/Dashboard';
import VehicleDetail from './pages/VehicleDetail';
import AddVehicle from './pages/AddVehicle';
import AddOilChange from './pages/AddOilChange';
import EditVehicle from './pages/EditVehicle';
import EditOilChange from './pages/EditOilChange';
import VehicleSettings from './pages/VehicleSettings';
import NotificationSettings from './pages/NotificationSettings';
import InstallPrompt from './pages/InstallPrompt';
import { vehiclesTable } from './services/localDb';
import './App.css';

type Page = 'landing' | 'dashboard' | 'vehicle-detail' | 'add-vehicle' | 'add-oil-change' | 'edit-vehicle' | 'edit-oil-change' | 'vehicle-settings' | 'notification-settings';

function AppContent() {
  const { /* user ,*/ loading } = useAuth();
  const [currentPage, setCurrentPage] = useState<Page>('landing');  // Start at landing
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [selectedOilChangeId, setSelectedOilChangeId] = useState<string | null>(null);
  const [checkingLocalData, setCheckingLocalData] = useState(true);

  useEffect(() => {
    const checkLocalData = async () => {
      try {
        const localVehicles = await vehiclesTable.toArray();
        console.log("localVehicles", localVehicles)
        if (localVehicles.length > 0) {
          setCurrentPage('dashboard');
        }
      } catch (error) {
        console.error('Error checking local data:', error);
      } finally {
        setCheckingLocalData(false);
      }
    };

    checkLocalData();
  }, []);

  if (loading || checkingLocalData) {
    return (
      <div className="loading-container">
        <div className="spinner"></div>
        <p>Loading...</p>
      </div>
    );
  }

  const handleNavigate = (page: Page, vehicleId?: string, oilChangeId?: string) => {
    setCurrentPage(page);
    setSelectedVehicleId(vehicleId || null);
    setSelectedOilChangeId(oilChangeId || null);
  };

  return (
    <div className="app">
      <InstallPrompt />  {/* Always show, as it checks installed status */}
      {currentPage === 'landing' && (
        <LandingPage onNavigate={handleNavigate} />  // Pass navigate to allow entering app
      )}
      {currentPage === 'dashboard' && (
        <Dashboard onNavigate={handleNavigate} />
      )}
      {currentPage === 'vehicle-detail' && selectedVehicleId && (
        <VehicleDetail
          vehicleId={selectedVehicleId}
          onNavigate={handleNavigate}
        />
      )}
      {currentPage === 'add-vehicle' && (
        <AddVehicle onNavigate={handleNavigate} />
      )}
      {currentPage === 'add-oil-change' && selectedVehicleId && (
        <AddOilChange
          vehicleId={selectedVehicleId}
          onNavigate={handleNavigate}
        />
      )}
      {currentPage === 'edit-vehicle' && selectedVehicleId && (
        <EditVehicle
          vehicleId={selectedVehicleId}
          onNavigate={handleNavigate}
        />
      )}
      {currentPage === 'edit-oil-change' && selectedVehicleId && selectedOilChangeId && (
        <EditOilChange
          vehicleId={selectedVehicleId}
          oilChangeId={selectedOilChangeId}
          onNavigate={handleNavigate}
        />
      )}
      {currentPage === 'vehicle-settings' && selectedVehicleId && (
        <VehicleSettings
          vehicleId={selectedVehicleId}
          onNavigate={handleNavigate}
        />
      )}
      {currentPage === 'notification-settings' && (
        <NotificationSettings onNavigate={handleNavigate} />
      )}
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

export default App;