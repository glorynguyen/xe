import { collection, getDocs, query, orderBy, Timestamp } from 'firebase/firestore';
import { db } from './firebase';
import { User } from '../types';

export const adminService = {
  /**
   * Fetches all users from the Firestore collection.
   * Only accessible by admin users due to Firestore Security Rules.
   */
  async getAllUsers(): Promise<User[]> {
    const usersCol = collection(db, 'users');
    const usersSnapshot = await getDocs(usersCol);
    
    const vehiclesCol = collection(db, 'vehicles');
    const vehiclesSnapshot = await getDocs(vehiclesCol);

    const maintenanceCol = collection(db, 'maintenanceRecords');
    const maintenanceSnapshot = await getDocs(maintenanceCol);

    // Count vehicles per user
    const vehicleCounts: Record<string, number> = {};
    vehiclesSnapshot.docs.forEach(doc => {
      const vehicleData = doc.data();
      const userId = vehicleData.userId;
      if (userId) {
        vehicleCounts[userId] = (vehicleCounts[userId] || 0) + 1;
      }
    });

    // Count maintenance records per user
    const maintenanceCounts: Record<string, number> = {};
    maintenanceSnapshot.docs.forEach(doc => {
      const recordData = doc.data();
      const userId = recordData.userId;
      if (userId) {
        maintenanceCounts[userId] = (maintenanceCounts[userId] || 0) + 1;
      }
    });

    const users = usersSnapshot.docs.map(doc => {
      const data = doc.data();
      const uid = doc.id;
      return {
        uid,
        email: data.email || null,
        displayName: data.displayName || null,
        photoURL: data.photoURL || null,
        role: data.role || 'user',
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt.toDate() : undefined,
        lastActiveAt: data.lastActiveAt instanceof Timestamp ? data.lastActiveAt.toDate() : undefined,
        vehicleCount: vehicleCounts[uid] || 0,
        maintenanceRecordCount: maintenanceCounts[uid] || 0
      };
    });

    // Sort by lastActiveAt desc manually to handle users without the field
    return users.sort((a, b) => {
      const timeA = a.lastActiveAt?.getTime() || 0;
      const timeB = b.lastActiveAt?.getTime() || 0;
      return timeB - timeA;
    });
  },

  /**
   * Calculates growth metrics based on the user list.
   */
  getGrowthMetrics(users: User[]) {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - (30 * 24 * 60 * 60 * 1000));

    const totalUsers = users.length;
    const activeUsers30d = users.filter(u => 
      u.lastActiveAt && u.lastActiveAt >= thirtyDaysAgo
    ).length;

    return {
      totalUsers,
      activeUsers30d
    };
  }
};
