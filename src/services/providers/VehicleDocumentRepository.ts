import { AuthUser } from '../../types';
import { IVehicleDocumentProvider } from './types';
import { IndexedDBVehicleDocumentProvider } from './IndexedDBVehicleDocumentProvider';
import { FirestoreVehicleDocumentProvider } from './FirestoreVehicleDocumentProvider';

export function getVehicleDocumentProvider(
  user: AuthUser | null,
  isOffline: boolean,
): IVehicleDocumentProvider {
  if (user && !isOffline) {
    return new FirestoreVehicleDocumentProvider(user.uid);
  }

  return new IndexedDBVehicleDocumentProvider(user?.uid ?? 'local');
}
