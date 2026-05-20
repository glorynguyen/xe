import { useState, useEffect, useMemo } from 'react';
import { ReminderType } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { getReminderTypeProvider, ReminderTypeRepository } from '../services/providers/ReminderTypeRepository';

export function useReminderTypes(vehicleId?: string) {
    const [reminderTypes, setReminderTypes] = useState<ReminderType[]>([]);
    const [loading, setLoading] = useState(true);
    const { user } = useAuth();
    const [isOffline, setIsOffline] = useState(!navigator.onLine);

    const provider = useMemo(() => getReminderTypeProvider(user, isOffline), [user, isOffline]);
    const repository = useMemo(() => new ReminderTypeRepository(provider), [provider]);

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
        const unsubscribe = repository.subscribe((types) => {
            setReminderTypes(types);
            setLoading(false);
        }, vehicleId);

        return () => unsubscribe();
    }, [repository, vehicleId]);

    const createCustomType = async (name: string, icon: string, options?: { km?: number; days?: number; vehicleId?: string }) => {
        return repository.createCustomType(name, icon, options);
    };

    const updateReminderType = async (id: string, updates: Partial<ReminderType>) => {
        await repository.update(id, updates);
    };

    const deleteReminderType = async (id: string) => {
        await repository.delete(id);
    };

    return {
        reminderTypes,
        loading,
        createCustomType,
        updateReminderType,
        deleteReminderType
    };
}
