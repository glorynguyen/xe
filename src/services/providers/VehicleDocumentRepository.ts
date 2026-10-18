import { AuthUser } from '../../types';
import { IVehicleDocumentProvider } from './types';
import { IndexedDBVehicleDocumentProvider } from './IndexedDBVehicleDocumentProvider';
import { FirestoreVehicleDocumentProvider } from './FirestoreVehicleDocumentProvider';

const localProvider = new IndexedDBVehicleDocumentProvider();

export function getVehicleDocumentProvider(
  user: AuthUser | null,
  isOffline: boolean,
): IVehicleDocumentProvider {
  if (user && !isOffline) {
    return new FirestoreVehicleDocumentProvider(user.uid);
  }

  return localProvider;
}
