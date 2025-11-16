import { useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import LoginPage from './pages/LoginPage';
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
import './App.css';

type Page = 'dashboard' | 'vehicle-detail' | 'add-vehicle' | 'add-oil-change' | 'edit-vehicle' | 'edit-oil-change' | 'vehicle-settings' | 'notification-settings';

function AppContent() {
  const { user, loading } = useAuth();
  const [currentPage, setCurrentPage] = useState<Page>('dashboard');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [selectedOilChangeId, setSelectedOilChangeId] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="loading-container">
        <div className="spinner"></div>
        <p>Loading...</p>
      </div>
    );
  }

  if (!user) {
    return <LandingPage />;
  }

  const handleNavigate = (page: Page, vehicleId?: string, oilChangeId?: string) => {
    setCurrentPage(page);
    setSelectedVehicleId(vehicleId || null);
    setSelectedOilChangeId(oilChangeId || null);
  };

  return (
    <div className="app">
      {user && <InstallPrompt />}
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