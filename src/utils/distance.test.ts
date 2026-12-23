import { describe, test, expect } from 'vitest';
import {
  toDisplayUnit,
  toStorageUnit,
  formatDistance,
  distanceLabel,
  formatFuelEfficiencyWithUnit,
} from './distance';

describe('distance utilities', () => {
  test('formats invalid readings safely instead of displaying NaN', () => {
    expect(formatDistance(Number.NaN, 'km')).toBe('— km');
    expect(formatDistance(Number.POSITIVE_INFINITY, 'mi')).toBe('— mi');
    expect(formatDistance(-1, 'km')).toBe('— km');
  });


  describe('toDisplayUnit', () => {
    test('returns km unchanged for km unit', () => {
      expect(toDisplayUnit(100, 'km')).toBe(100);
    });

    test('converts km to miles for mi unit', () => {
      expect(toDisplayUnit(160.934, 'mi')).toBeCloseTo(100, 0);
    });

    test('handles zero', () => {
      expect(toDisplayUnit(0, 'mi')).toBe(0);
    });
  });

  describe('toStorageUnit', () => {
    test('returns value unchanged for km unit', () => {
      expect(toStorageUnit(100, 'km')).toBe(100);
    });

    test('converts miles to km for mi unit', () => {
      expect(toStorageUnit(100, 'mi')).toBeCloseTo(160.934, 1);
    });

    test('handles zero', () => {
      expect(toStorageUnit(0, 'mi')).toBe(0);
    });
  });

  describe('round-trip conversion', () => {
    test('km → display(mi) → storage(mi) preserves value', () => {
      const original = 50000;
      const displayed = toDisplayUnit(original, 'mi');
      const stored = toStorageUnit(displayed, 'mi');
      expect(stored).toBeCloseTo(original, 0);
    });
  });

  describe('formatDistance', () => {
    test('formats km with unit label', () => {
      expect(formatDistance(12345, 'km')).toBe('12,345 km');
    });

    test('formats converted miles with unit label', () => {
      expect(formatDistance(16093, 'mi')).toBe('10,000 mi');
    });

    test('formats zero', () => {
      expect(formatDistance(0, 'km')).toBe('0 km');
      expect(formatDistance(0, 'mi')).toBe('0 mi');
    });
  });

  describe('distanceLabel', () => {
    test('returns km for km unit', () => {
      expect(distanceLabel('km')).toBe('km');
    });

    test('returns mi for mi unit', () => {
      expect(distanceLabel('mi')).toBe('mi');
    });
  });

  describe('formatFuelEfficiencyWithUnit', () => {
    test('formats with km/L for km unit', () => {
      expect(formatFuelEfficiencyWithUnit(12.345, 'km')).toBe('12.3 km/L');
    });

    test('formats with mi/L for mi unit', () => {
      expect(formatFuelEfficiencyWithUnit(16.0934, 'mi')).toBe('10.0 mi/L');
    });

    test('returns fallback for undefined', () => {
      expect(formatFuelEfficiencyWithUnit(undefined, 'km')).toBe('Not enough data');
    });

    test('returns fallback for NaN', () => {
      expect(formatFuelEfficiencyWithUnit(NaN, 'mi')).toBe('Not enough data');
    });
  });
});
