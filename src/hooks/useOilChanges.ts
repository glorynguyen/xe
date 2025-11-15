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

export function useOilChanges(vehicleId?: string) {
  const [oilChanges, setOilChanges] = useState<OilChange[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();

  useEffect(() => {
    if (!user) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOilChanges([]);
      setLoading(false);
      return;
    }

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
  }, [user, vehicleId]);

  const addOilChange = async (
    oilChangeData: Omit<OilChange, 'id' | 'userId' | 'createdAt'>
  ) => {
    if (!user) throw new Error('Must be logged in');

    await addDoc(collection(db, 'oilChanges'), cleanData({
      ...oilChangeData,
      userId: user.uid,
      date: Timestamp.fromDate(new Date(oilChangeData.date)),
      createdAt: Timestamp.now()
    }));
  };

  const updateOilChange = async (
    oilChangeId: string,
    updates: Partial<Omit<OilChange, 'id' | 'userId' | 'createdAt'>>
  ) => {
    const oilChangeRef = doc(db, 'oilChanges', oilChangeId);
    
    // Create a mutable copy to work with
    const dataToUpdate: Record<string, unknown> = { ...updates };

    // Convert Date object to Firestore Timestamp
    if (dataToUpdate.date instanceof Date) {
      dataToUpdate.date = Timestamp.fromDate(dataToUpdate.date);
    }
    
    await updateDoc(oilChangeRef, cleanData(dataToUpdate));
  };

  const deleteOilChange = async (oilChangeId: string) => {
    await deleteDoc(doc(db, 'oilChanges', oilChangeId));
  };

  const getLastOilChange = async (vehicleId: string): Promise<OilChange | null> => {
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