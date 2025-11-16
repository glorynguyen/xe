import { useState, useEffect, useMemo } from 'react';
import { OilChange } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { getOilChangeProvider } from '../services/providers/OilChangeRepository';
import { OilChangeData, OilChangeUpdateData } from '../services/providers/types';

export function useOilChanges(vehicleId?: string) {
  const [oilChanges, setOilChanges] = useState<OilChange[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

  const oilChangeProvider = useMemo(() => getOilChangeProvider(user, isOffline), [user, isOffline]);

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

    const unsubscribe = oilChangeProvider.getOilChanges((updatedChanges) => {
      setOilChanges(updatedChanges);
      setLoading(false);
    }, vehicleId);

    return () => unsubscribe();
  }, [oilChangeProvider, vehicleId]);


  const addOilChange = async (oilChangeData: OilChangeData) => {
    await oilChangeProvider.addOilChange(oilChangeData);
  };

  const updateOilChange = async (oilChangeId: string, updates: OilChangeUpdateData) => {
    await oilChangeProvider.updateOilChange(oilChangeId, updates);
  };

  const deleteOilChange = async (oilChangeId: string) => {
    await oilChangeProvider.deleteOilChange(oilChangeId);
  };

  const getLastOilChange = async (vehicleId: string): Promise<OilChange | null> => {
    return oilChangeProvider.getLastOilChange(vehicleId);
  };

  return {
    oilChanges,
    loading,
    addOilChange,
    updateOilChange,
    deleteOilChange,
    getLastOilChange,
  };
}