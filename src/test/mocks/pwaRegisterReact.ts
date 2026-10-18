import { useState } from 'react';
import type { RegisterSWOptions } from 'vite-plugin-pwa/types';

// Test stand-in for the vite-plugin-pwa virtual module; tests override it with vi.mock.
export function useRegisterSW(_options?: RegisterSWOptions) {
  const needRefresh = useState(false);
  const offlineReady = useState(false);
  return {
    needRefresh,
    offlineReady,
    updateServiceWorker: async () => {},
  };
}
