import { AuthUser } from '../../types';
import { IVehicleDocumentProvider } from './types';
import { IndexedDBVehicleDocumentProvider } from './IndexedDBVehicleDocumentProvider';

/** Authenticated Vehicle Documents always read and write through Dexie first. */
export function getVehicleDocumentProvider(
  user: AuthUser | null,
): IVehicleDocumentProvider {
  return new IndexedDBVehicleDocumentProvider(user?.uid ?? 'local');
}
