import { describe, expect, test } from 'vitest';
import { MaintenanceRecord, ReminderType, Vehicle } from '../types';
import {
  buildServiceProviderEntries,
  consumeServiceProviderDraft,
  createServiceProviderDraft,
  normalizeProviderName,
  saveServiceProviderDraft,
  SERVICE_PROVIDER_DRAFT_STORAGE_KEY,
} from './serviceProviders';

describe('service provider utilities', () => {
  const vehicles: Vehicle[] = [
    { id: 'v1', userId: 'u1', nickname: 'Civic', createdAt: new Date(), updatedAt: new Date() },
    { id: 'v2', userId: 'u1', nickname: 'RAV4', createdAt: new Date(), updatedAt: new Date() },
  ];

  const reminderTypes: ReminderType[] = [
    { id: 'oil-change', name: 'Oil Change', icon: 'Oil', isCustom: false },
    { id: 'brake-pads', name: 'Brake Pads', icon: 'Brake', isCustom: false },
  ];

  const records: MaintenanceRecord[] = [
    createRecord({
      id: 'r1',
      vehicleId: 'v1',
      reminderTypeId: 'oil-change',
      date: new Date('2026-03-10'),
      cost: 50,
      serviceProviderName: '  Honda   Service Center ',
      serviceProviderPhone: '111',
    }),
    createRecord({
      id: 'r2',
      vehicleId: 'v2',
      reminderTypeId: 'brake-pads',
      date: new Date('2026-03-01'),
      cost: 120,
      serviceProviderName: 'Honda Service Center',
      serviceProviderAddress: '123 Main St',
    }),
    createRecord({
      id: 'r3',
      vehicleId: 'v1',
      reminderTypeId: 'oil-change',
      date: new Date('2026-02-15'),
      cost: 40,
      serviceProviderName: 'Quick Lube',
    }),
  ];

  test('normalizes provider names for grouping', () => {
    expect(normalizeProviderName('  Honda   Service Center ')).toBe('honda service center');
  });

  test('builds grouped provider summaries', () => {
    const providers = buildServiceProviderEntries(records, vehicles, reminderTypes);

    expect(providers).toHaveLength(2);

    const honda = providers.find((provider) => provider.key === 'honda service center');
    expect(honda).toBeDefined();
    expect(honda?.recordCount).toBe(2);
    expect(honda?.totalSpend).toBe(170);
    expect(honda?.phone).toBe('111');
    expect(honda?.address).toBe('123 Main St');
    expect(honda?.vehicles.map((vehicle) => vehicle.nickname)).toEqual(['Civic', 'RAV4']);
    expect(honda?.categories.map((category) => category.name)).toEqual([
      'Brake Pads',
      'Oil Change',
    ]);
  });

  test('creates a trimmed provider draft for starting a new service record', () => {
    expect(
      createServiceProviderDraft({
        name: '  Honda Service Center  ',
        phone: '  111  ',
        address: '  123 Main St  ',
      }),
    ).toEqual({
      name: 'Honda Service Center',
      phone: '111',
      address: '123 Main St',
    });

    expect(createServiceProviderDraft({ name: '   ' })).toBeNull();
  });

  test('saves and consumes provider draft details once', () => {
    window.sessionStorage.clear();

    const saved = saveServiceProviderDraft({
      name: 'Quick Lube',
      phone: '222',
      address: '456 Le Loi',
    });

    expect(saved).toBe(true);
    expect(consumeServiceProviderDraft()).toEqual({
      name: 'Quick Lube',
      phone: '222',
      address: '456 Le Loi',
    });
    expect(consumeServiceProviderDraft()).toBeNull();
  });

  test('clears invalid provider draft payloads', () => {
    window.sessionStorage.setItem(SERVICE_PROVIDER_DRAFT_STORAGE_KEY, '{bad json');

    expect(consumeServiceProviderDraft()).toBeNull();
    expect(window.sessionStorage.getItem(SERVICE_PROVIDER_DRAFT_STORAGE_KEY)).toBeNull();
  });
});

function createRecord(overrides: Partial<MaintenanceRecord>): MaintenanceRecord {
  return {
    id: 'record',
    userId: 'u1',
    vehicleId: 'v1',
    reminderTypeId: 'oil-change',
    date: new Date('2026-01-01'),
    odometer: 10000,
    createdAt: new Date('2026-01-01'),
    ...overrides,
  };
}
