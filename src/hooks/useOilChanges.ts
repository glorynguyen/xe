import { useState, useEffect } from 'react';
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  query,
  where,
  onSnapshot,
  orderBy,
  limit,
  Timestamp,
  updateDoc
} from 'firebase/firestore';
import { db } from '../services/firebase';
import { OilChange } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { cleanData } from '../utils/cleanData';
import { oilChangesTable, LocalOilChange } from '../services/localDb';

export function useOilChanges(vehicleId?: string) {
  const [oilChanges, setOilChanges] = useState<OilChange[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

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
    if (user && !isOffline) {
      let q = query(
        collection(db, 'oilChanges'),
        where('userId', '==', user.uid),
        orderBy('date', 'desc')
      );

      if (vehicleId) {
        q = query(
          collection(db, 'oilChanges'),
          where('userId', '==', user.uid),
          where('vehicleId', '==', vehicleId),
          orderBy('date', 'desc')
        );
      }

      const unsubscribe = onSnapshot(q, (snapshot) => {
        const oilChangeData: OilChange[] = snapshot.docs.map((doc) => {
          const data = doc.data();
          return {
            id: doc.id,
            vehicleId: data.vehicleId,
            userId: data.userId,
            date: data.date?.toDate() || new Date(),
            odometer: data.odometer,
            notes: data.notes,
            createdAt: data.createdAt?.toDate() || new Date()
          };
        });
        setOilChanges(oilChangeData);
        setLoading(false);
      });

      return unsubscribe;
    } else {
      // Local mode
      loadLocalOilChanges();
    }
  }, [user, vehicleId, isOffline]);

  const loadLocalOilChanges = async () => {
    try {
      let localChanges = await oilChangesTable.orderBy('date').reverse().toArray();
      if (vehicleId) {
        const vehicleIdNum = parseInt(vehicleId);
        localChanges = localChanges.filter(change => change.vehicleId === vehicleIdNum);
      }
      setOilChanges(localChanges.map(change => ({
        ...change,
        id: change.id!.toString(),
        vehicleId: change.vehicleId.toString(),
        userId: 'local', // Placeholder for local mode
      }) as OilChange));
    } catch (error) {
      console.error('Error loading local oil changes:', error);
    } finally {
      setLoading(false);
    }
  };

  const addOilChange = async (
    oilChangeData: Omit<OilChange, 'id' | 'userId' | 'createdAt'>
  ) => {
    if (user && !isOffline) {
      await addDoc(collection(db, 'oilChanges'), cleanData({
        ...oilChangeData,
        userId: user.uid,
        date: Timestamp.fromDate(new Date(oilChangeData.date)),
        createdAt: Timestamp.now()
      }));
    } else {
      const now = new Date();
      await oilChangesTable.add(cleanData({
          ...oilChangeData,
          vehicleId: parseInt(oilChangeData.vehicleId),
          createdAt: now,
        }) as unknown as LocalOilChange);
      await loadLocalOilChanges();
    }
  };

  const updateOilChange = async (
    oilChangeId: string,
    updates: Partial<Omit<OilChange, 'id' | 'userId' | 'createdAt'>>
  ) => {
    if (user && !isOffline) {
      const oilChangeRef = doc(db, 'oilChanges', oilChangeId);
      const dataToUpdate: Record<string, unknown> = { ...updates };
      if (dataToUpdate.date instanceof Date) {
        dataToUpdate.date = Timestamp.fromDate(dataToUpdate.date);
      }
      await updateDoc(oilChangeRef, cleanData(dataToUpdate));
    } else {
      const idNum = parseInt(oilChangeId);
      // eslint-disable-next-line prefer-const
      let { vehicleId, ...rest } = updates;

      const dataToUpdate: Partial<LocalOilChange> = {
        ...rest,
        ...(vehicleId !== undefined ? { vehicleId: parseInt(vehicleId) } : {})
      };

      await oilChangesTable.update(idNum, dataToUpdate);
      await loadLocalOilChanges();
    }
  };

  const deleteOilChange = async (oilChangeId: string) => {
    if (user && !isOffline) {
      await deleteDoc(doc(db, 'oilChanges', oilChangeId));
    } else {
      const idNum = parseInt(oilChangeId);
      await oilChangesTable.delete(idNum);
      await loadLocalOilChanges();
    }
  };

  const getLastOilChange = async (vehicleId: string): Promise<OilChange | null> => {
    if (user && !isOffline) {
      if (!user) return null;
      const q = query(
        collection(db, 'oilChanges'),
        where('userId', '==', user.uid),
        where('vehicleId', '==', vehicleId),
        orderBy('date', 'desc'),
        limit(1)
      );
      return new Promise((resolve) => {
        const unsubscribe = onSnapshot(q, (snapshot) => {
          if (snapshot.empty) {
            resolve(null);
          } else {
            const data = snapshot.docs[0].data();
            resolve({
              id: snapshot.docs[0].id,
              vehicleId: data.vehicleId,
              userId: data.userId,
              date: data.date?.toDate() || new Date(),
              odometer: data.odometer,
              notes: data.notes,
              createdAt: data.createdAt?.toDate() || new Date()
            });
          }
          unsubscribe();
        });
      });
    } else {
      // Local mode
      try {
        const vehicleIdNum = parseInt(vehicleId);
        const lastChange = await oilChangesTable
          .where('vehicleId')
          .equals(vehicleIdNum)
          .reverse()
          .sortBy('date');
        if (lastChange.length === 0) return null;
        const change = lastChange[0];
        return {
          ...change,
          id: change.id!.toString(),
          vehicleId: change.vehicleId.toString(),
          userId: 'local',
        } as OilChange;
      } catch (error) {
        console.error('Error getting last local oil change:', error);
        return null;
      }
    }
  };

  return {
    oilChanges,
    loading,
    addOilChange,
    updateOilChange,
    deleteOilChange,
    getLastOilChange
  };
}