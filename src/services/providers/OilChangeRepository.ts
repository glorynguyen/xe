import type { AuthUser } from '../../types';
import type { IOilChangeProvider } from './types';
import { IndexedDBOilChangeProvider } from './IndexedDBOilChangeProvider';

/** Legacy Oil Changes remain a distinct Dexie-first entity regardless of connectivity. */
export function getOilChangeProvider(user: AuthUser | null): IOilChangeProvider {
  return new IndexedDBOilChangeProvider(user?.uid ?? 'local');
}
