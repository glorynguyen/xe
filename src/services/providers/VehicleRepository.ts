import { AuthUser } from '../../types';
import { IVehicleProvider } from './types';
import { IndexedDBVehicleProvider } from './IndexedDBVehicleProvider';
import { FirestoreVehicleProvider } from './FirestoreVehicleProvider';

const localProvider = new IndexedDBVehicleProvider();

export function getVehicleProvider(user: AuthUser | null, isOffline: boolean): IVehicleProvider {
  if (user && !isOffline) {
    return new FirestoreVehicleProvider(user.uid);
  }

  return localProvider;
}
