import { AuthUser } from '../../types';
import { IVehicleProvider } from './types';
import { IndexedDBVehicleProvider } from './IndexedDBVehicleProvider';

/**
 * Vehicle writes and reads are always local-first. Firestore is observed by the
 * cloud mirror in useVehicles; it is never the interactive CRUD provider.
 */
export function getVehicleProvider(user: AuthUser | null, _isOffline: boolean): IVehicleProvider {
  return new IndexedDBVehicleProvider(user?.uid ?? 'local');
}
