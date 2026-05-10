import { useState, useEffect, useMemo } from 'react';
import { MaintenanceRecord } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { getMaintenanceRecordProvider, MaintenanceRecordRepository } from '../services/providers/MaintenanceRecordRepository';
import { MaintenanceRecordData, MaintenanceRecordUpdateData } from '../services/providers/types';

export function useMaintenanceRecords(vehicleId?: string, reminderTypeId?: string) {
    const [maintenanceRecords, setMaintenanceRecords] = useState<MaintenanceRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const { user } = useAuth();
    const [isOffline, setIsOffline] = useState(!navigator.onLine);

    const provider = useMemo(() => getMaintenanceRecordProvider(user, isOffline), [user, isOffline]);
    const repository = useMemo(() => new MaintenanceRecordRepository(provider), [provider]);

    // Adjust loading state during render if dependencies change
    const [prevDeps, setPrevDeps] = useState({ repository, vehicleId, reminderTypeId });
    if (repository !== prevDeps.repository || vehicleId !== prevDeps.vehicleId || reminderTypeId !== prevDeps.reminderTypeId) {
        setPrevDeps({ repository, vehicleId, reminderTypeId });
        setLoading(true);
    }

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
        const unsubscribe = repository.subscribe((records) => {
            setMaintenanceRecords(records);
            setLoading(false);
        }, vehicleId, reminderTypeId);

        return () => unsubscribe();
    }, [repository, vehicleId, reminderTypeId]);

    const addMaintenanceRecord = async (data: MaintenanceRecordData) => {
        await repository.add(data);
    };

    const updateMaintenanceRecord = async (id: string, updates: MaintenanceRecordUpdateData) => {
        await repository.update(id, updates);
    };

    const deleteMaintenanceRecord = async (id: string) => {
        await repository.delete(id);
    };

    const getLastMaintenanceRecord = async (vehicleId: string, reminderTypeId: string): Promise<MaintenanceRecord | null> => {
        return repository.getLastRecord(vehicleId, reminderTypeId);
    };

    return {
        maintenanceRecords,
        loading,
        addMaintenanceRecord,
        updateMaintenanceRecord,
        deleteMaintenanceRecord,
        getLastMaintenanceRecord
    };
}
