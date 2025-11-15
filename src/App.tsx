import { useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import LoginPage from './pages/LoginPage';
import Dashboard from './pages/Dashboard';
import VehicleDetail from './pages/VehicleDetail';
import AddVehicle from './pages/AddVehicle';
import AddOilChange from './pages/AddOilChange';
import './App.css';

type Page = 'dashboard' | 'vehicle-detail' | 'add-vehicle' | 'add-oil-change';

function AppContent() {
  const { user, loading } = useAuth();
  const [currentPage, setCurrentPage] = useState<Page>('dashboard');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="loading-container">
        <div className="spinner"></div>
        <p>Loading...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  const handleNavigate = (page: Page, vehicleId?: string) => {
    setCurrentPage(page);
    if (vehicleId) {
      setSelectedVehicleId(vehicleId);
    }
  };

  return (
    <div className="app">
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