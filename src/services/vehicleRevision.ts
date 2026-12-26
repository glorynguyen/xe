import { doc, runTransaction } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { cleanData } from '../utils/cleanData';

export class VehicleRevisionConflictError extends Error {
  constructor(
    public readonly expectedRevision: number,
    public readonly actualRevision: number,
  ) {
    super(`Vehicle revision conflict: expected ${expectedRevision}, found ${actualRevision}.`);
    this.name = 'VehicleRevisionConflictError';
  }
}

export function readVehicleRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Vehicle revision must be a non-negative safe integer.');
  }
  return value;
}

export function nextVehicleRevision(currentRevision: number): number {
  if (!Number.isSafeInteger(currentRevision) || currentRevision < 0) {
    throw new Error('Vehicle revision must be a non-negative safe integer.');
  }
  if (currentRevision === Number.MAX_SAFE_INTEGER) {
    throw new Error('Vehicle revision cannot be incremented safely.');
  }
  return currentRevision + 1;
}

export function assertVehicleBaseRevision(expectedRevision: number, actualRevision: number): void {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new Error('Vehicle base revision must be a non-negative safe integer.');
  }
  if (expectedRevision !== actualRevision) {
    throw new VehicleRevisionConflictError(expectedRevision, actualRevision);
  }
}

export async function updateVehicleWithRevision(
  firestore: Firestore,
  userId: string,
  vehicleId: string,
  updates: Record<string, unknown>,
  expectedBaseRevision?: number,
): Promise<number> {
  const vehicleRef = doc(firestore, 'vehicles', vehicleId);
  return runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(vehicleRef);
    if (!snapshot.exists()) {
      throw new Error(`Vehicle ${vehicleRef.id} does not exist.`);
    }

    const vehicle = snapshot.data();
    if (vehicle.userId !== userId) {
      throw new Error('You do not have permission to update this vehicle.');
    }

    const currentRevision = readVehicleRevision(vehicle.revision);
    if (expectedBaseRevision !== undefined) {
      assertVehicleBaseRevision(expectedBaseRevision, currentRevision);
    }

    const nextRevision = nextVehicleRevision(currentRevision);
    transaction.update(
      vehicleRef,
      cleanData({
        ...updates,
        revision: nextRevision,
      }),
    );
    return nextRevision;
  });
}
