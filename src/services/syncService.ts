// src/services/syncService.ts
// Complete sync architecture for merging IndexedDB with Firebase

import { User } from '../types';
import { vehiclesTable, oilChangesTable } from './localDb';
import { collection, getDocs, writeBatch, doc, setDoc, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { cleanData } from '../utils/cleanData';

interface SyncStatus {
  lastSyncTimestamp: number;
  migrationCompleted: boolean;
  hasLocalData: boolean;
  hasCloudData: boolean;
}

/**
 * Main sync service - handles all data synchronization between local and cloud
 */
export class SyncService {
  private userId: string;

  constructor(userId: string) {
    this.userId = userId;
  }

  /**
   * Step 1: Check sync status - determine what data exists where
   */
  async checkSyncStatus(): Promise<SyncStatus> {
    const localVehicles = await vehiclesTable.toArray();
    const localChanges = await oilChangesTable.toArray();
    
    const cloudVehicles = await getDocs(
      query(collection(db, 'vehicles'), where('userId', '==', this.userId))
    );
    const cloudChanges = await getDocs(
      query(collection(db, 'oilChanges'), where('userId', '==', this.userId))
    );

    const migrationKey = `migration_completed_${this.userId}`;
    const migrationCompleted = localStorage.getItem(migrationKey) === 'true';
    const lastSync = parseInt(localStorage.getItem(`last_sync_${this.userId}`) || '0');

    return {
      lastSyncTimestamp: lastSync,
      migrationCompleted,
      hasLocalData: localVehicles.length > 0 || localChanges.length > 0,
      hasCloudData: !cloudVehicles.empty || !cloudChanges.empty
    };
  }

  /**
   * Step 2: Perform initial migration when user first signs in
   */
  async performInitialMigration(): Promise<{
    success: boolean;
    vehiclesMigrated: number;
    changesMigrated: number;
    errors: string[];
  }> {
    const errors: string[] = [];
    let vehiclesMigrated = 0;
    let changesMigrated = 0;

    try {
      // Get all local data
      const localVehicles = await vehiclesTable.toArray();
      const localChanges = await oilChangesTable.toArray();

      console.log(`Starting migration: ${localVehicles.length} vehicles, ${localChanges.length} oil changes`);

      // Create a map to track old ID -> new Firebase ID
      const vehicleIdMap = new Map<number, string>();

      // Migrate vehicles first
      for (const vehicle of localVehicles) {
        try {
          const vehicleRef = doc(collection(db, 'vehicles'));
          const newVehicleId = vehicleRef.id;

          await setDoc(vehicleRef, cleanData({
            userId: this.userId,
            nickname: vehicle.nickname,
            model: vehicle.model,
            year: vehicle.year,
            oilChangeIntervalKm: vehicle.oilChangeIntervalKm || 5000,
            oilChangeIntervalDays: vehicle.oilChangeIntervalDays || 180,
            createdAt: vehicle.createdAt,
            updatedAt: new Date()
          }));

          // Map old local ID to new Firebase ID
          if (vehicle.id) {
            vehicleIdMap.set(vehicle.id, newVehicleId);
          }

          vehiclesMigrated++;
        } catch (error) {
          console.error('Error migrating vehicle:', vehicle, error);
          errors.push(`Failed to migrate vehicle: ${vehicle.nickname}`);
        }
      }

      // Migrate oil changes with updated vehicle IDs
      const batch = writeBatch(db);
      for (const change of localChanges) {
        try {
          const changeRef = doc(collection(db, 'oilChanges'));
          
          // Get the new Firebase ID for this vehicle
          const newVehicleId = vehicleIdMap.get(change.vehicleId);
          
          if (!newVehicleId) {
            console.error('Could not find new vehicle ID for oil change:', change);
            errors.push(`Failed to migrate oil change: vehicle ID not found`);
            continue;
          }

          batch.set(changeRef, {
            userId: this.userId,
            vehicleId: newVehicleId, // Use new Firebase ID
            date: change.date,
            odometer: change.odometer,
            notes: change.notes,
            createdAt: change.createdAt
          });

          changesMigrated++;
        } catch (error) {
          console.error('Error migrating oil change:', change, error);
          errors.push(`Failed to migrate oil change record`);
        }
      }

      // Commit all oil changes at once
      if (changesMigrated > 0) {
        await batch.commit();
      }

      // Mark migration as complete
      localStorage.setItem(`migration_completed_${this.userId}`, 'true');
      localStorage.setItem(`last_sync_${this.userId}`, Date.now().toString());

      console.log(`Migration complete: ${vehiclesMigrated} vehicles, ${changesMigrated} oil changes`);

      return {
        success: errors.length === 0,
        vehiclesMigrated,
        changesMigrated,
        errors
      };
    } catch (error) {
      console.error('Migration failed:', error);
      errors.push('Migration failed: ' + (error as Error).message);
      return {
        success: false,
        vehiclesMigrated,
        changesMigrated,
        errors
      };
    }
  }

  /**
   * Step 3: Clear local data after successful migration
   * (Optional - you might want to keep it as backup)
   */
  async clearLocalData(): Promise<void> {
    await vehiclesTable.clear();
    await oilChangesTable.clear();
    console.log('Local data cleared after migration');
  }

  /**
   * Step 4: Download cloud data to local cache
   * (Used after migration or when starting fresh)
   */
  async downloadCloudDataToLocal(): Promise<void> {
    try {
      // Get all cloud vehicles
      const vehiclesSnapshot = await getDocs(
        query(collection(db, 'vehicles'), where('userId', '==', this.userId))
      );

      // Get all cloud oil changes
      const changesSnapshot = await getDocs(
        query(collection(db, 'oilChanges'), where('userId', '==', this.userId))
      );

      // Clear local first
      await this.clearLocalData();

      // Download vehicles
      for (const docSnap of vehiclesSnapshot.docs) {
        const data = docSnap.data();
        await vehiclesTable.add({
          id: parseInt(docSnap.id.replace(/\D/g, '').slice(0, 10) || Date.now().toString()), // Convert Firebase ID to number
          nickname: data.nickname,
          model: data.model,
          year: data.year,
          oilChangeIntervalKm: data.oilChangeIntervalKm,
          oilChangeIntervalDays: data.oilChangeIntervalDays,
          createdAt: data.createdAt?.toDate() || new Date(),
          updatedAt: data.updatedAt?.toDate() || new Date()
        });
      }

      // Download oil changes
      for (const docSnap of changesSnapshot.docs) {
        const data = docSnap.data();
        await oilChangesTable.add({
          id: parseInt(docSnap.id.replace(/\D/g, '').slice(0, 10) || Date.now().toString()),
          vehicleId: parseInt(data.vehicleId.replace(/\D/g, '').slice(0, 10) || Date.now().toString()),
          date: data.date?.toDate() || new Date(),
          odometer: data.odometer,
          notes: data.notes,
          createdAt: data.createdAt?.toDate() || new Date()
        });
      }

      localStorage.setItem(`last_sync_${this.userId}`, Date.now().toString());
      console.log('Cloud data downloaded to local cache');
    } catch (error) {
      console.error('Error downloading cloud data:', error);
      throw error;
    }
  }

  /**
   * Step 5: Handle user's choice when both local and cloud data exist
   */
  async handleDataConflict(userChoice: 'keep-local' | 'keep-cloud' | 'merge'): Promise<void> {
    switch (userChoice) {
      case 'keep-local':
        // Upload local, overwrite cloud
        await this.performInitialMigration();
        break;

      case 'keep-cloud':
        // Download cloud, overwrite local
        await this.downloadCloudDataToLocal();
        break;

      case 'merge':
        // Complex merge logic - keep both, deduplicate by nickname/date
        await this.performSmartMerge();
        break;
    }

    localStorage.setItem(`migration_completed_${this.userId}`, 'true');
  }

  /**
   * Step 6: Smart merge - keep both local and cloud, deduplicate
   */
  private async performSmartMerge(): Promise<void> {
    // Get both datasets
    const localVehicles = await vehiclesTable.toArray();
    const cloudVehicles = await getDocs(
      query(collection(db, 'vehicles'), where('userId', '==', this.userId))
    );

    // Create a map of cloud vehicles by nickname (to detect duplicates)
    const cloudVehicleMap = new Map();
    cloudVehicles.docs.forEach(doc => {
      const data = doc.data();
      cloudVehicleMap.set(data.nickname.toLowerCase().trim(), {
        id: doc.id,
        ...data
      });
    });

    // Merge vehicles
    for (const localVehicle of localVehicles) {
      const key = localVehicle.nickname.toLowerCase().trim();
      
      if (cloudVehicleMap.has(key)) {
        // Duplicate found - keep the one with more recent data
        const cloudVehicle = cloudVehicleMap.get(key);
        const localUpdated = localVehicle.updatedAt.getTime();
        const cloudUpdated = cloudVehicle.updatedAt?.toDate().getTime() || 0;

        if (localUpdated > cloudUpdated) {
          // Local is newer - update cloud
          await setDoc(doc(db, 'vehicles', cloudVehicle.id), {
            ...cloudVehicle,
            ...localVehicle,
            userId: this.userId,
            updatedAt: new Date()
          });
        }
        // If cloud is newer, do nothing (already in cloud)
      } else {
        // No duplicate - add to cloud
        const vehicleRef = doc(collection(db, 'vehicles'));
        await setDoc(vehicleRef, cleanData({
          userId: this.userId,
          nickname: localVehicle.nickname,
          model: localVehicle.model,
          year: localVehicle.year,
          oilChangeIntervalKm: localVehicle.oilChangeIntervalKm,
          oilChangeIntervalDays: localVehicle.oilChangeIntervalDays,
          createdAt: localVehicle.createdAt,
          updatedAt: new Date()
        }));
      }
    }

    console.log('Smart merge completed');
  }
}

/**
 * Helper function to orchestrate the entire sync process
 */
export async function performUserSignInSync(user: User): Promise<{
  needsUserInput: boolean;
  syncStatus: SyncStatus;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  migrationResult?: any;
}> {
  const syncService = new SyncService(user.uid);
  const status = await syncService.checkSyncStatus();

  console.log('Sync status:', status);

  // Case 1: Migration already done - just ensure we're synced
  if (status.migrationCompleted) {
    console.log('Migration already completed, using cloud data');
    return {
      needsUserInput: false,
      syncStatus: status
    };
  }

  // Case 2: No local data - download from cloud (if any)
  if (!status.hasLocalData) {
    console.log('No local data, downloading from cloud');
    if (status.hasCloudData) {
      await syncService.downloadCloudDataToLocal();
    }
    localStorage.setItem(`migration_completed_${user.uid}`, 'true');
    return {
      needsUserInput: false,
      syncStatus: status
    };
  }

  // Case 3: Has local data but no cloud data - migrate to cloud
  if (status.hasLocalData && !status.hasCloudData) {
    console.log('Has local data, no cloud data - migrating to cloud');
    const result = await syncService.performInitialMigration();
    return {
      needsUserInput: false,
      syncStatus: status,
      migrationResult: result
    };
  }

  // Case 4: Both local and cloud data exist - need user input
  console.log('Both local and cloud data exist - need user choice');
  return {
    needsUserInput: true,
    syncStatus: status
  };
}