import {
  Vehicle,
  OilChange,
  ReminderType,
  MaintenanceRecord,
  InspectionChecklistState,
  InspectionLog,
  VehicleDocument,
} from '../../types';

export type VehicleDocumentData = Omit<
  VehicleDocument,
  'id' | 'userId' | 'createdAt' | 'updatedAt'
>;
export type VehicleDocumentUpdateData = Partial<VehicleDocumentData>;

// Omit properties that are auto-generated or context-specific
// Revision is server-managed metadata; callers cannot set it through the Vehicle CRUD API.
export type VehicleData = Omit<Vehicle, 'id' | 'userId' | 'createdAt' | 'updatedAt' | 'revision' | 'lifecycle' | 'deleteOperationId' | 'deleteRequestedAt'>;
export type VehicleUpdateData = Partial<VehicleData>;

export type OilChangeData = Omit<OilChange, 'id' | 'userId' | 'createdAt'>;
export type OilChangeUpdateData = Partial<Omit<OilChange, 'id' | 'userId' | 'createdAt'>>;

export type ReminderTypeData = Omit<ReminderType, 'id'>;
export type MaintenanceRecordData = Omit<MaintenanceRecord, 'id' | 'userId' | 'createdAt' | 'revision'>;
export type MaintenanceRecordUpdateData = Partial<
  Omit<MaintenanceRecord, 'id' | 'userId' | 'createdAt' | 'revision'>
>;
export type InspectionLogData = Omit<InspectionLog, 'userId'>;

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
   * @returns A promise that resolves with the new vehicle's ID.
   */
  addVehicle(vehicleData: VehicleData): Promise<string>;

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
 * @deprecated Use IMaintenanceRecordProvider instead
 */
export interface IOilChangeProvider {
  getOilChanges(onUpdate: (data: OilChange[]) => void, vehicleId?: string): () => void;
  addOilChange(data: OilChangeData): Promise<void>;
  updateOilChange(oilChangeId: string, updates: OilChangeUpdateData): Promise<void>;
  deleteOilChange(oilChangeId: string): Promise<void>;
  getLastOilChange(vehicleId: string): Promise<OilChange | null>;
}

/**
 * Defines the contract for any service that provides maintenance record data.
 */
export interface IMaintenanceRecordProvider {
  getMaintenanceRecords(
    onUpdate: (data: MaintenanceRecord[]) => void,
    vehicleId?: string,
    reminderTypeId?: string,
  ): () => void;
  addMaintenanceRecord(data: MaintenanceRecordData): Promise<void>;
  updateMaintenanceRecord(recordId: string, updates: MaintenanceRecordUpdateData): Promise<void>;
  deleteMaintenanceRecord(recordId: string): Promise<void>;
  getLastMaintenanceRecord(
    vehicleId: string,
    reminderTypeId: string,
  ): Promise<MaintenanceRecord | null>;
}

/**
 * Defines the contract for any service that provides reminder type data.
 */
export interface IReminderTypeSnapshotProvider {
  subscribeRemoteSnapshots(): () => void;
}

export interface IReminderTypeProvider {
  getReminderTypes(onUpdate: (data: ReminderType[]) => void, vehicleId?: string): () => void;
  getAll(vehicleId?: string): Promise<ReminderType[]>;
  getById(id: string): Promise<ReminderType | null>;
  create(type: ReminderTypeData): Promise<string>;
  update(id: string, updates: Partial<ReminderTypeData>): Promise<void>;
  delete(id: string): Promise<void>;
}

/**
 * Defines the contract for persisted inspection checklist progress and logs.
 */
export interface IInspectionProvider {
  getChecklistState(
    vehicleId: string,
    onUpdate: (state: InspectionChecklistState | null) => void,
  ): () => void;
  saveChecklistState(vehicleId: string, checkedItems: Record<string, boolean>): Promise<void>;
  clearChecklistState(vehicleId: string): Promise<void>;
  getInspectionLogs(onUpdate: (logs: InspectionLog[]) => void): () => void;
  addInspectionLog(log: InspectionLogData): Promise<void>;
  deleteInspectionLog(logId: string): Promise<void>;
}

/**
 * Defines the contract for any service that provides vehicle compliance/financial document data.
 */
export interface IVehicleDocumentProvider {
  getVehicleDocuments(onUpdate: (data: VehicleDocument[]) => void, vehicleId?: string): () => void;
  addVehicleDocument(data: VehicleDocumentData): Promise<void>;
  updateVehicleDocument(id: string, updates: VehicleDocumentUpdateData): Promise<void>;
  deleteVehicleDocument(id: string): Promise<void>;
}
