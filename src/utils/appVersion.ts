export interface AppVersionInfo {
  version: string;
  commit: string;
  buildTime: string;
}

export const APP_VERSION_INFO: AppVersionInfo = {
  version: __APP_VERSION__,
  commit: __APP_COMMIT__,
  buildTime: __APP_BUILD_TIME__,
};

export const LAST_SEEN_VERSION_KEY = 'app:lastSeenVersion';

export function formatVersion(info: Pick<AppVersionInfo, 'version' | 'commit'>): string {
  return info.commit && info.commit !== 'unknown'
    ? `v${info.version} (${info.commit})`
    : `v${info.version}`;
}

function isVersionInfo(value: unknown): value is AppVersionInfo {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.version === 'string' && typeof v.commit === 'string' && typeof v.buildTime === 'string'
  );
}

/** Fetches the version manifest of the currently deployed build, bypassing all caches. */
export async function fetchDeployedVersion(
  fetchImpl: typeof fetch = fetch,
): Promise<AppVersionInfo | null> {
  try {
    const response = await fetchImpl(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    return isVersionInfo(data) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Records the running version and returns the previously seen version when it differs,
 * so the UI can announce a completed update exactly once.
 */
export function consumeVersionChange(current: string = APP_VERSION_INFO.version): string | null {
  try {
    const previous = localStorage.getItem(LAST_SEEN_VERSION_KEY);
    localStorage.setItem(LAST_SEEN_VERSION_KEY, current);
    return previous && previous !== current ? previous : null;
  } catch {
    return null;
  }
}
