import { useState, useEffect, useMemo } from 'react';
import { ReminderType } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { getReminderTypeProvider, ReminderTypeRepository } from '../services/providers/ReminderTypeRepository';

export function useReminderTypes() {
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
        setLoading(true);
        const unsubscribe = repository.subscribe((types) => {
            setReminderTypes(types);
            setLoading(false);
        });

        return () => unsubscribe();
    }, [repository]);

    const createCustomType = async (name: string, icon: string, defaultIntervals?: { km?: number; days?: number }) => {
        return repository.createCustomType(name, icon, defaultIntervals);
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
