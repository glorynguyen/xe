import { useState, useEffect } from 'react';
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  onSnapshot,
  orderBy,
  Timestamp
} from 'firebase/firestore';
import { db } from '../services/firebase';
import { Vehicle } from '../types';
import { vehiclesTable, oilChangesTable, LocalVehicle } from '../services/localDb';
import { useAuth } from '../contexts/AuthContext';
import { cleanData } from '../utils/cleanData';

export function useVehicles() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const { user } = useAuth();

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

  const loadLocalVehicles = async () => {
    try {
      const localVehicles = await vehiclesTable.orderBy('createdAt').reverse().toArray();
      setVehicles(localVehicles.map(v => ({
        ...v,
        id: v.id!.toString(), // Convert number ID to string for consistency
      } as Vehicle)));
    } catch (error) {
      console.error('Error loading local vehicles:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user && !isOffline) {
      const q = query(
        collection(db, 'vehicles'),
        where('userId', '==', user.uid),
        orderBy('createdAt', 'desc')
      );

      const unsubscribe = onSnapshot(q, (snapshot) => {
        const vehicleData: Vehicle[] = snapshot.docs.map((doc) => {
          const data = doc.data();
          return {
            ...data,
            id: doc.id,
            createdAt: data.createdAt?.toDate() || new Date(),
            updatedAt: data.updatedAt?.toDate() || new Date()
          } as Vehicle;
        });
        setVehicles(vehicleData);
        setLoading(false);
      });

      return unsubscribe;
    } else {
      // Local mode
      loadLocalVehicles();
    }
  }, [user, isOffline]);

  const addVehicle = async (vehicleData: Omit<Vehicle, 'id' | 'userId' | 'createdAt' | 'updatedAt'>) => {
    if (user && !isOffline) {
      await addDoc(collection(db, 'vehicles'), cleanData({
        ...vehicleData,
        userId: user.uid,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now()
      }));
    } else {
      const now = new Date();
      await vehiclesTable.add(cleanData({
        ...vehicleData,
        createdAt: now,
        updatedAt: now,
      }) as unknown as LocalVehicle);
      await loadLocalVehicles();
    }
  };

  const updateVehicle = async (vehicleId: string, updates: Partial<Vehicle>) => {
    if (user && !isOffline) {
      const vehicleRef = doc(db, 'vehicles', vehicleId);
      await updateDoc(vehicleRef, {
        ...updates,
        updatedAt: Timestamp.now()
      });
    } else {
      // Local update

      const idNum = parseInt(vehicleId);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id, ...safeUpdates } = updates; // remove the id

      await vehiclesTable.update(idNum, {
        ...safeUpdates,
        updatedAt: new Date(),
      });
      await loadLocalVehicles();
    }
  };

  const deleteVehicle = async (vehicleId: string) => {
    if (user && !isOffline) {
      await deleteDoc(doc(db, 'vehicles', vehicleId));
    } else {
      // Local delete (also cascade delete oil changes)
      const idNum = parseInt(vehicleId);
      await vehiclesTable.delete(idNum);
      await oilChangesTable.where('vehicleId').equals(idNum).delete();
      await loadLocalVehicles();
    }
  };

  return {
    vehicles,
    loading,
    addVehicle,
    updateVehicle,
    deleteVehicle
  };
}