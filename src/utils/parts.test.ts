import { describe, expect, test } from 'vitest';
import { Part, Vehicle } from '../types';
import { filterParts, getPartStockStatus, getPartVehicleName, summarizeParts } from './parts';

const vehicles: Vehicle[] = [
  { id: 'v1', userId: 'u1', nickname: 'Civic', createdAt: new Date(), updatedAt: new Date() },
  { id: 'v2', userId: 'u1', nickname: 'RAV4', createdAt: new Date(), updatedAt: new Date() },
];

const parts: Part[] = [
  createPart({
    id: 'p1',
    vehicleId: 'v1',
    name: 'Oil Filter',
    partNumber: 'OF-22',
    quantity: 4,
    minQuantity: 2,
    cost: 9,
  }),
  createPart({
    id: 'p2',
    vehicleId: 'v2',
    name: 'Brake Pads',
    quantity: 1,
    minQuantity: 1,
    cost: 40,
    notes: 'Front axle',
  }),
  createPart({ id: 'p3', name: 'Washer Fluid', quantity: 0, minQuantity: 1, cost: 5 }),
];

describe('parts utilities', () => {
  test('classifies stock status', () => {
    expect(getPartStockStatus({ quantity: 3, minQuantity: 1 })).toBe('stocked');
    expect(getPartStockStatus({ quantity: 1, minQuantity: 1 })).toBe('low');
    expect(getPartStockStatus({ quantity: 0, minQuantity: 1 })).toBe('out');
  });

  test('summarizes quantities, low stock, and value', () => {
    expect(summarizeParts(parts)).toEqual({
      totalParts: 3,
      totalUnits: 5,
      lowStockCount: 2,
      totalValue: 76,
    });
  });

  test('filters by query, vehicle, and stock status', () => {
    expect(filterParts(parts, vehicles, 'front', 'all', 'all').map((part) => part.id)).toEqual([
      'p2',
    ]);
    expect(filterParts(parts, vehicles, '', 'general', 'all').map((part) => part.id)).toEqual([
      'p3',
    ]);
    expect(filterParts(parts, vehicles, '', 'all', 'low').map((part) => part.id)).toEqual(['p2']);
    expect(filterParts(parts, vehicles, 'civic', 'all', 'all').map((part) => part.id)).toEqual([
      'p1',
    ]);
  });

  test('resolves vehicle labels', () => {
    expect(getPartVehicleName(parts[0], vehicles)).toBe('Civic');
    expect(getPartVehicleName(parts[2], vehicles)).toBe('General inventory');
    expect(getPartVehicleName(createPart({ vehicleId: 'missing' }), vehicles)).toBe(
      'Unknown vehicle',
    );
  });
});

function createPart(overrides: Partial<Part>): Part {
  return {
    id: 'part',
    userId: 'u1',
    name: 'Part',
    quantity: 1,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  };
}
