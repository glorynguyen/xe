import { Vehicle, OilChange } from '../../types';

// Omit properties that are auto-generated or context-specific
export type VehicleData = Omit<Vehicle, 'id' | 'userId' | 'createdAt' | 'updatedAt'>;
export type VehicleUpdateData = Partial<VehicleData>;

export type OilChangeData = Omit<OilChange, 'id' | 'userId' | 'createdAt'>;
export type OilChangeUpdateData = Partial<Omit<OilChange, 'id' | 'userId' | 'createdAt'>>;


/**
 * Defines the contract for any service that provides vehicle data.
 * This allows us to easily switch between data sources (e.g., Firestore, IndexedDB)
 * without changing the application's business logic.
 */
export interface IVehicleProvider {
  /**
   * Subscribes to a stream of vehicle data.
   * @param onVehiclesUpdate A callback function that receives the array of vehicles whenever there's an update.
   * @returns An unsubscribe function to be called for cleanup.
   */
  getVehicles(onVehiclesUpdate: (vehicles: Vehicle[]) => void): () => void;

  /**
   * Adds a new vehicle to the data source.
   * @param vehicleData The data for the new vehicle.
   * @returns A promise that resolves when the vehicle has been added.
   */
  addVehicle(vehicleData: VehicleData): Promise<void>;

  /**
   * Updates an existing vehicle.
   * @param vehicleId The ID of the vehicle to update.
   * @param updates An object containing the fields to update.
   * @returns A promise that resolves when the update is complete.
   */
  updateVehicle(vehicleId: string, updates: VehicleUpdateData): Promise<void>;

  /**
   * Deletes a vehicle from the data source.
   * @param vehicleId The ID of the vehicle to delete.
   * @returns A promise that resolves when the vehicle has been deleted.
   */
  deleteVehicle(vehicleId: string): Promise<void>;
}


/**
 * Defines the contract for any service that provides oil change data.
 */
export interface IOilChangeProvider {
  /**
   * Subscribes to a stream of oil change data.
   * @param onUpdate A callback that receives the array of oil changes.
   * @param vehicleId Optional ID to filter oil changes for a specific vehicle.
   * @returns An unsubscribe function.
   */
  getOilChanges(onUpdate: (data: OilChange[]) => void, vehicleId?: string): () => void;

  /**
   * Adds a new oil change record.
   * @param data The data for the new oil change.
   */
  addOilChange(data: OilChangeData): Promise<void>;

  /**
   * Updates an existing oil change record.
   * @param oilChangeId The ID of the record to update.
   * @param updates An object with the fields to update.
   */
  updateOilChange(oilChangeId: string, updates: OilChangeUpdateData): Promise<void>;

  /**
   * Deletes an oil change record.
   * @param oilChangeId The ID of the record to delete.
   */
  deleteOilChange(oilChangeId: string): Promise<void>;
  
  /**
   * Retrieves the most recent oil change for a specific vehicle.
   * @param vehicleId The ID of the vehicle.
   * @returns The last oil change record or null if none exist.
   */
  getLastOilChange(vehicleId: string): Promise<OilChange | null>;
}