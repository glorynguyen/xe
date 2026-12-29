import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { VehicleDocument } from '../types';
import { getVehicleDocumentProvider } from '../services/providers/VehicleDocumentRepository';
import { VehicleDocumentData, VehicleDocumentUpdateData } from '../services/providers/types';

export type { VehicleDocumentData, VehicleDocumentUpdateData };

export function useVehicleDocuments(vehicleId?: string) {
  const { user } = useAuth();
  const [documents, setDocuments] = useState<VehicleDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const provider = useMemo(() => getVehicleDocumentProvider(user), [user]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);

    const unsubscribe = provider.getVehicleDocuments((updatedDocs) => {
      setDocuments(updatedDocs);
      setLoading(false);
    }, vehicleId);

    return () => unsubscribe();
  }, [provider, vehicleId]);

  const actions = useMemo(
    () => ({
      addDocument: async (data: VehicleDocumentData) => {
        await provider.addVehicleDocument(data);
      },
      updateDocument: async (id: string, updates: VehicleDocumentUpdateData) => {
        await provider.updateVehicleDocument(id, updates);
      },
      deleteDocument: async (id: string) => {
        await provider.deleteVehicleDocument(id);
      },
    }),
    [provider],
  );

  return {
    documents,
    loading,
    ...actions,
  };
}
