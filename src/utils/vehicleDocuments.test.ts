import { describe, expect, test } from 'vitest';
import { getDocumentStatus, getDocumentStatusCounts, getDaysRemaining } from './vehicleDocuments';

const now = new Date('2026-06-29T12:00:00');

describe('getDocumentStatus', () => {
  test('returns active when expiry is well in the future', () => {
    expect(getDocumentStatus({ expiryDate: new Date('2026-12-01') }, now)).toBe('active');
  });

  test('returns expiring when expiry is within 30 days', () => {
    expect(getDocumentStatus({ expiryDate: new Date('2026-07-10') }, now)).toBe('expiring');
  });

  test('returns expiring on the day of expiry', () => {
    expect(getDocumentStatus({ expiryDate: new Date('2026-06-29') }, now)).toBe('expiring');
  });

  test('returns expired when expiry has passed', () => {
    expect(getDocumentStatus({ expiryDate: new Date('2026-06-01') }, now)).toBe('expired');
  });
});

describe('getDaysRemaining', () => {
  test('is positive for future expiry', () => {
    expect(getDaysRemaining({ expiryDate: new Date('2026-07-09') }, now)).toBeGreaterThan(0);
  });

  test('is negative for past expiry', () => {
    expect(getDaysRemaining({ expiryDate: new Date('2026-06-19') }, now)).toBeLessThan(0);
  });
});

describe('getDocumentStatusCounts', () => {
  test('tallies each status and needsAttention = expiring + expired', () => {
    const counts = getDocumentStatusCounts(
      [
        { expiryDate: new Date('2026-12-01') }, // active
        { expiryDate: new Date('2026-07-10') }, // expiring
        { expiryDate: new Date('2026-07-15') }, // expiring
        { expiryDate: new Date('2026-01-01') }, // expired
      ],
      now,
    );
    expect(counts.active).toBe(1);
    expect(counts.expiring).toBe(2);
    expect(counts.expired).toBe(1);
    expect(counts.needsAttention).toBe(3);
  });
});
