import { describe, expect, test } from 'vitest';
import {
  assertVehicleBaseRevision,
  nextVehicleRevision,
  readVehicleRevision,
  VehicleRevisionConflictError,
} from './vehicleRevision';

describe('Vehicle revision contract', () => {
  test('treats a missing revision on a legacy Vehicle as revision zero', () => {
    expect(readVehicleRevision(undefined)).toBe(0);
  });

  test('accepts only non-negative safe integer revisions', () => {
    expect(readVehicleRevision(4)).toBe(4);
    expect(() => readVehicleRevision(null)).toThrow('non-negative safe integer');
    expect(() => readVehicleRevision(1.5)).toThrow('non-negative safe integer');
    expect(() => readVehicleRevision(-1)).toThrow('non-negative safe integer');
  });

  test('increments safely and rejects an exhausted revision counter', () => {
    expect(nextVehicleRevision(4)).toBe(5);
    expect(() => nextVehicleRevision(Number.MAX_SAFE_INTEGER)).toThrow(
      'cannot be incremented safely',
    );
  });

  test('reports a revision mismatch as an explicit conflict', () => {
    let conflict: unknown;
    try {
      assertVehicleBaseRevision(2, 3);
    } catch (error) {
      conflict = error;
    }

    expect(conflict).toBeInstanceOf(VehicleRevisionConflictError);
    expect(conflict).toMatchObject({ expectedRevision: 2, actualRevision: 3 });
    expect(() => assertVehicleBaseRevision(3, 3)).not.toThrow();
  });

  test('rejects invalid base revisions before comparing', () => {
    expect(() => assertVehicleBaseRevision(-1, 0)).toThrow(
      'Vehicle base revision must be a non-negative safe integer.',
    );
  });

  test('conflict error exposes the expected and actual revisions', () => {
    const error = new VehicleRevisionConflictError(1, 2);
    expect(error.message).toContain('expected 1, found 2');
    expect(error.name).toBe('VehicleRevisionConflictError');
  });
});
