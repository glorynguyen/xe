import { describe, it, expect, vi } from 'vitest';
import {
  APP_VERSION_INFO,
  LAST_SEEN_VERSION_KEY,
  consumeVersionChange,
  fetchDeployedVersion,
  formatVersion,
} from './appVersion';

describe('appVersion', () => {
  it('exposes build-time version info', () => {
    expect(APP_VERSION_INFO).toEqual({
      version: '0.0.0-test',
      commit: 'test',
      buildTime: '2026-01-01T00:00:00.000Z',
    });
  });

  describe('formatVersion', () => {
    it('includes the commit when known', () => {
      expect(formatVersion({ version: '1.2.3', commit: 'abc1234' })).toBe('v1.2.3 (abc1234)');
    });

    it('omits an unknown or empty commit', () => {
      expect(formatVersion({ version: '1.2.3', commit: 'unknown' })).toBe('v1.2.3');
      expect(formatVersion({ version: '1.2.3', commit: '' })).toBe('v1.2.3');
    });
  });

  describe('fetchDeployedVersion', () => {
    const info = { version: '2.0.0', commit: 'def5678', buildTime: '2026-02-01T00:00:00Z' };

    it('returns the deployed manifest and bypasses caches', async () => {
      const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => info });
      await expect(fetchDeployedVersion(fetchImpl)).resolves.toEqual(info);
      expect(fetchImpl).toHaveBeenCalledWith(expect.stringMatching(/^\/version\.json\?t=\d+$/), {
        cache: 'no-store',
      });
    });

    it('returns null for non-OK responses', async () => {
      const fetchImpl = vi.fn().mockResolvedValue({ ok: false, json: async () => info });
      await expect(fetchDeployedVersion(fetchImpl)).resolves.toBeNull();
    });

    it('returns null for malformed payloads', async () => {
      const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ v: 1 }) });
      await expect(fetchDeployedVersion(fetchImpl)).resolves.toBeNull();
      fetchImpl.mockResolvedValue({ ok: true, json: async () => null });
      await expect(fetchDeployedVersion(fetchImpl)).resolves.toBeNull();
    });

    it('returns null when the request fails', async () => {
      const fetchImpl = vi.fn().mockRejectedValue(new Error('offline'));
      await expect(fetchDeployedVersion(fetchImpl)).resolves.toBeNull();
    });
  });

  describe('consumeVersionChange', () => {
    it('records the first run without reporting a change', () => {
      expect(consumeVersionChange('1.0.0')).toBeNull();
      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe('1.0.0');
    });

    it('reports the previous version once after an update', () => {
      consumeVersionChange('1.0.0');
      expect(consumeVersionChange('1.1.0')).toBe('1.0.0');
      expect(consumeVersionChange('1.1.0')).toBeNull();
    });

    it('defaults to the running version', () => {
      consumeVersionChange();
      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe('0.0.0-test');
    });

    it('returns null when storage is unavailable', () => {
      const spy = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
        throw new Error('denied');
      });
      expect(consumeVersionChange('1.0.0')).toBeNull();
      spy.mockRestore();
    });
  });
});
