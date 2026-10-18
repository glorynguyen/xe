import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Vehicle } from '../types';
import { getVehicleProvider } from '../services/providers/VehicleRepository';
import { VehicleData, VehicleUpdateData } from '../services/providers/types';

export function useVehicles() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const { user } = useAuth();

  const vehicleProvider = useMemo(() => getVehicleProvider(user, isOffline), [user, isOffline]);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);

    const unsubscribe = vehicleProvider.getVehicles((updatedVehicles) => {
      setVehicles(updatedVehicles);
      setLoading(false);
    });

    return () => unsubscribe();
  }, [vehicleProvider]);

  const addVehicle = async (vehicleData: VehicleData): Promise<string> => {
    return vehicleProvider.addVehicle(vehicleData);
  };

  const updateVehicle = async (vehicleId: string, updates: VehicleUpdateData) => {
    await vehicleProvider.updateVehicle(vehicleId, updates);
  };

  const deleteVehicle = async (vehicleId: string) => {
    await vehicleProvider.deleteVehicle(vehicleId);
  };

  return {
    vehicles,
    loading,
    addVehicle,
    updateVehicle,
    deleteVehicle,
  };
}
