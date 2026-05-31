import { describe, expect, test } from 'vitest';
import { getWarrantyStatus } from './warranty';

describe('getWarrantyStatus', () => {
  test('returns none when no warranty fields are present', () => {
    expect(getWarrantyStatus({ odometer: 10000 })).toBe('none');
  });

  test('returns active when warranty date and odometer are still valid', () => {
    expect(
      getWarrantyStatus(
        {
          odometer: 10000,
          warrantyUntilDate: new Date('2027-01-01'),
          warrantyUntilOdometer: 20000,
        },
        15000,
        new Date('2026-01-01'),
      ),
    ).toBe('active');
  });

  test('returns expired when either warranty limit has passed', () => {
    expect(
      getWarrantyStatus(
        {
          odometer: 10000,
          warrantyUntilDate: new Date('2025-01-01'),
          warrantyUntilOdometer: 20000,
        },
        15000,
        new Date('2026-01-01'),
      ),
    ).toBe('expired');

    expect(
      getWarrantyStatus(
        {
          odometer: 10000,
          warrantyUntilDate: new Date('2027-01-01'),
          warrantyUntilOdometer: 12000,
        },
        15000,
        new Date('2026-01-01'),
      ),
    ).toBe('expired');
  });
});
