import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { InspectionLog } from '../types';
import {
  getInspectionProvider,
  InspectionRepository,
} from '../services/providers/InspectionRepository';
import { InspectionLogData } from '../services/providers/types';

export function useInspectionData(vehicleId?: string) {
  const [checklistState, setChecklistState] = useState<{
    vehicleId?: string;
    checkedItems: Record<string, boolean>;
  }>({ checkedItems: {} });
  const [historyLogs, setHistoryLogs] = useState<InspectionLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const { user } = useAuth();

  const provider = useMemo(() => getInspectionProvider(user, isOffline), [user, isOffline]);
  const repository = useMemo(() => new InspectionRepository(provider), [provider]);
  const checkedItems = checklistState.vehicleId === vehicleId ? checklistState.checkedItems : {};
  const checklistLoading = !!vehicleId && checklistState.vehicleId !== vehicleId;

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
    if (!vehicleId) {
      return;
    }

    const unsubscribe = repository.subscribeChecklistState(vehicleId, (state) => {
      setChecklistState({
        vehicleId,
        checkedItems: state?.checkedItems ?? {},
      });
    });

    return () => unsubscribe();
  }, [repository, vehicleId]);

  useEffect(() => {
    const unsubscribe = repository.subscribeInspectionLogs((logs) => {
      setHistoryLogs(logs);
      setLogsLoading(false);
    });

    return () => unsubscribe();
  }, [repository]);

  const saveCheckedItems = async (nextCheckedItems: Record<string, boolean>) => {
    if (!vehicleId) return;

    const previousChecklistState = checklistState;
    setChecklistState({ vehicleId, checkedItems: nextCheckedItems });
    try {
      await repository.saveChecklistState(vehicleId, nextCheckedItems);
    } catch (error) {
      setChecklistState(previousChecklistState);
      throw error;
    }
  };

  const clearCheckedItems = async () => {
    if (!vehicleId) return;

    const previousChecklistState = checklistState;
    setChecklistState({ vehicleId, checkedItems: {} });
    try {
      await repository.clearChecklistState(vehicleId);
    } catch (error) {
      setChecklistState(previousChecklistState);
      throw error;
    }
  };

  const addInspectionLog = async (log: InspectionLogData) => {
    const previousLogs = historyLogs;
    setHistoryLogs((currentLogs) => [{ ...log, userId: user?.uid || 'local' }, ...currentLogs]);
    try {
      await repository.addInspectionLog(log);
    } catch (error) {
      setHistoryLogs(previousLogs);
      throw error;
    }
  };

  const deleteInspectionLog = async (logId: string) => {
    const previousLogs = historyLogs;
    setHistoryLogs((currentLogs) => currentLogs.filter((log) => log.id !== logId));
    try {
      await repository.deleteInspectionLog(logId);
    } catch (error) {
      setHistoryLogs(previousLogs);
      throw error;
    }
  };

  return {
    checkedItems,
    historyLogs,
    loading: checklistLoading || logsLoading,
    saveCheckedItems,
    clearCheckedItems,
    addInspectionLog,
    deleteInspectionLog,
  };
}
