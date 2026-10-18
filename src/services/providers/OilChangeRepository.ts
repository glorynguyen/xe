import { AuthUser } from '../../types';
import { IOilChangeProvider } from './types';
import { IndexedDBOilChangeProvider } from './IndexedDBOilChangeProvider';
import { FirestoreOilChangeProvider } from './FirestoreOilChangeProvider';

// Create a single instance for the local provider to maintain state if needed.
const localProvider = new IndexedDBOilChangeProvider();

/**
 * Returns the appropriate oil change data provider based on user status and connectivity.
 * @param user The current authenticated user, or null.
 * @param isOffline The current network status.
 * @returns An implementation of IOilChangeProvider.
 */
export function getOilChangeProvider(
  user: AuthUser | null,
  isOffline: boolean,
): IOilChangeProvider {
  if (user && !isOffline) {
    // For online, authenticated users, use Firestore
    return new FirestoreOilChangeProvider(user.uid);
  }

  // For offline users or users without an account, use IndexedDB
  return localProvider;
}
