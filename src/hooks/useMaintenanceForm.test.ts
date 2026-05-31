import { renderHook, act } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { useMaintenanceForm } from './useMaintenanceForm';
import { ValidationError } from '../utils/validation';
import type { MaintenanceRecord } from '../types';

const fullRecord: MaintenanceRecord = {
  id: 'r1',
  vehicleId: 'v1',
  userId: 'u1',
  reminderTypeId: 'oil-change',
  date: new Date('2024-01-15'),
  odometer: 12000,
  cost: 49.99,
  currency: 'USD',
  serviceProviderName: 'Honda Service Center',
  serviceProviderPhone: '+84 90 123 4567',
  serviceProviderAddress: '123 Nguyen Trai',
  warrantyUntilDate: new Date('2026-01-15'),
  warrantyUntilOdometer: 30000,
  notes: 'Synthetic oil',
  receiptPhotos: [{ id: 'p1', size: 1234 }],
  createdAt: new Date('2024-01-15'),
};

const minimalRecord: MaintenanceRecord = {
  id: 'r2',
  vehicleId: 'v1',
  userId: 'u1',
  reminderTypeId: 'tire-rotation',
  date: new Date('2024-03-20'),
  odometer: 15000,
  createdAt: new Date('2024-03-20'),
};

describe('useMaintenanceForm', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-06-15T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('defaults date to today and leaves other fields empty', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    expect(result.current.date).toBe('2025-06-15');
    expect(result.current.odometer).toBe('');
    expect(result.current.cost).toBe('');
    expect(result.current.serviceProviderName).toBe('');
    expect(result.current.warrantyUntilDate).toBe('');
    expect(result.current.reminderTypeId).toBe('');
    expect(result.current.receiptPhotos).toEqual([]);
    expect(result.current.capReason).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  test('honors initial values', () => {
    const { result } = renderHook(() =>
      useMaintenanceForm({
        date: '2024-12-01',
        odometer: '9000',
        reminderTypeId: 'oil-change',
        receiptPhotos: [{ id: 'a', size: 1 }],
      }),
    );

    expect(result.current.date).toBe('2024-12-01');
    expect(result.current.odometer).toBe('9000');
    expect(result.current.reminderTypeId).toBe('oil-change');
    expect(result.current.receiptPhotos).toEqual([{ id: 'a', size: 1 }]);
  });

  test('validate returns parsed fields including optional cost and warranty', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    act(() => {
      result.current.setReminderTypeId('oil-change');
      result.current.setOdometer('15000');
      result.current.setDate('2025-01-10');
      result.current.setCost('50.5');
      result.current.setWarrantyUntilDate('2026-01-10');
      result.current.setWarrantyUntilOdometer('30000');
    });

    let validated!: ReturnType<typeof result.current.validate>;
    act(() => {
      validated = result.current.validate();
    });

    expect(validated).toEqual({
      reminderTypeId: 'oil-change',
      date: new Date('2025-01-10'),
      odometer: 15000,
      cost: 50.5,
      warrantyUntilDate: new Date('2026-01-10'),
      warrantyUntilOdometer: 30000,
    });
  });

  test('validate leaves optional fields undefined when blank', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    act(() => {
      result.current.setReminderTypeId('oil-change');
      result.current.setOdometer('15000');
    });

    const validated = result.current.validate();
    expect(validated.cost).toBeUndefined();
    expect(validated.warrantyUntilDate).toBeUndefined();
    expect(validated.warrantyUntilOdometer).toBeUndefined();
  });

  test('validate throws when no maintenance type is selected', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    act(() => {
      result.current.setOdometer('15000');
    });

    expect(() => result.current.validate()).toThrow(ValidationError);
    expect(() => result.current.validate()).toThrow('Please select a maintenance type');
  });

  test('validate surfaces field-level validation errors first', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    act(() => {
      result.current.setReminderTypeId('oil-change');
      result.current.setOdometer('-5');
    });

    expect(() => result.current.validate()).toThrow(/valid odometer reading/);
  });

  test('applyRecord populates every field from a complete record', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    act(() => result.current.applyRecord(fullRecord));

    expect(result.current.date).toBe('2024-01-15');
    expect(result.current.odometer).toBe('12000');
    expect(result.current.cost).toBe('49.99');
    expect(result.current.serviceProviderName).toBe('Honda Service Center');
    expect(result.current.serviceProviderPhone).toBe('+84 90 123 4567');
    expect(result.current.serviceProviderAddress).toBe('123 Nguyen Trai');
    expect(result.current.warrantyUntilDate).toBe('2026-01-15');
    expect(result.current.warrantyUntilOdometer).toBe('30000');
    expect(result.current.notes).toBe('Synthetic oil');
    expect(result.current.reminderTypeId).toBe('oil-change');
    expect(result.current.receiptPhotos).toEqual([{ id: 'p1', size: 1234 }]);
  });

  test('applyRecord clears optional fields when the record omits them', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    // Seed with values so we can confirm they get cleared.
    act(() => result.current.applyRecord(fullRecord));
    act(() => result.current.applyRecord(minimalRecord));

    expect(result.current.date).toBe('2024-03-20');
    expect(result.current.odometer).toBe('15000');
    expect(result.current.cost).toBe('');
    expect(result.current.serviceProviderName).toBe('');
    expect(result.current.serviceProviderPhone).toBe('');
    expect(result.current.serviceProviderAddress).toBe('');
    expect(result.current.warrantyUntilDate).toBe('');
    expect(result.current.warrantyUntilOdometer).toBe('');
    expect(result.current.notes).toBe('');
    expect(result.current.reminderTypeId).toBe('tire-rotation');
    expect(result.current.receiptPhotos).toEqual([]);
  });

  test('applyProviderDetails only overwrites the fields that are provided', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    act(() =>
      result.current.applyProviderDetails({
        name: 'Tire Shop',
        phone: '111',
        address: '456 Le Loi',
      }),
    );
    expect(result.current.serviceProviderName).toBe('Tire Shop');
    expect(result.current.serviceProviderPhone).toBe('111');
    expect(result.current.serviceProviderAddress).toBe('456 Le Loi');

    // Empty details must NOT clear existing values.
    act(() => result.current.applyProviderDetails({}));
    expect(result.current.serviceProviderName).toBe('Tire Shop');
    expect(result.current.serviceProviderPhone).toBe('111');
    expect(result.current.serviceProviderAddress).toBe('456 Le Loi');
  });

  test('buildPayload (whenPresent) includes photos and cost when present, trims text', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    act(() => {
      result.current.setServiceProviderName('  Honda  ');
      result.current.setNotes('  oil filter  ');
      result.current.setReceiptPhotos([{ id: 'p1', size: 10 }]);
    });

    const payload = result.current.buildPayload(
      {
        reminderTypeId: 'oil-change',
        date: new Date('2025-01-10'),
        odometer: 15000,
        cost: 60,
      },
      { currency: 'USD', receiptPhotos: 'whenPresent' },
    );

    expect(payload).toMatchObject({
      reminderTypeId: 'oil-change',
      odometer: 15000,
      cost: 60,
      currency: 'USD',
      serviceProviderName: 'Honda',
      notes: 'oil filter',
      receiptPhotos: [{ id: 'p1', size: 10 }],
    });
  });

  test('buildPayload (whenPresent) omits the photos key when there are none', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    const payload = result.current.buildPayload(
      { reminderTypeId: 'oil-change', date: new Date('2025-01-10'), odometer: 15000 },
      { currency: 'USD', receiptPhotos: 'whenPresent' },
    );

    expect('receiptPhotos' in payload).toBe(false);
    // No cost provided -> no cost/currency keys.
    expect('cost' in payload).toBe(false);
    expect('currency' in payload).toBe(false);
    expect(payload.serviceProviderName).toBeUndefined();
    expect(payload.notes).toBeUndefined();
  });

  test('buildPayload (always) keeps the photos key even when empty', () => {
    const { result } = renderHook(() => useMaintenanceForm());

    const payload = result.current.buildPayload(
      { reminderTypeId: 'oil-change', date: new Date('2025-01-10'), odometer: 15000 },
      { currency: 'EUR', receiptPhotos: 'always' },
    );

    expect('receiptPhotos' in payload).toBe(true);
    expect(payload.receiptPhotos).toEqual([]);
  });
});
