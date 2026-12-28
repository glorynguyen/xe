import { describe, expect, test } from 'vitest';
import type { LocalVehicle } from '../services/localDb';
import { mapFirestoreVehicleToLocal, mapLocalVehicleToFirestore } from './vehicleSyncMapper';

describe('Vehicle sync field contract', () => {
  const updatedAt = new Date('2026-01-02T03:04:05.000Z');
  const createdAt = new Date('2025-01-02T03:04:05.000Z');

  test('maps every supported local field to Firestore without losing zero or null', () => {
    const vehicle: LocalVehicle = {
      id: 7,
      userId: 'account-a',
      nickname: 'Test car',
      model: 'Model X',
      year: 2024,
      oilChangeIntervalKm: 0,
      oilChangeIntervalDays: 0,
      averageWeeklyKm: 0,
      isAverageWeeklyKmManual: false,
      lifecycle: 'active',
      currentOdometer: 0,
      currentOdometerUpdatedAt: new Date('2026-01-01T00:00:00.000Z'),
      purchasePrice: null,
      purchaseDate: null,
      purchaseOdometer: 0,
      estimatedResaleValue: null,
      monthlyLoanPayment: 0,
      loanTermMonths: 0,
      syncRevision: 0,
      reminderIntervals: { 'cloud-type': { km: 0, days: 0 } },
      createdAt,
      updatedAt: createdAt,
    };

    expect(
      mapLocalVehicleToFirestore(
        vehicle,
        'account-a',
        { 'cloud-type': { km: 0, days: 0 } },
        updatedAt,
      ),
    ).toEqual({
      userId: 'account-a',
      nickname: 'Test car',
      model: 'Model X',
      year: 2024,
      oilChangeIntervalKm: 0,
      oilChangeIntervalDays: 0,
      averageWeeklyKm: 0,
      isAverageWeeklyKmManual: false,
      currentOdometer: 0,
      currentOdometerUpdatedAt: vehicle.currentOdometerUpdatedAt,
      purchasePrice: null,
      purchaseDate: null,
      purchaseOdometer: 0,
      estimatedResaleValue: null,
      monthlyLoanPayment: 0,
      loanTermMonths: 0,
      reminderIntervals: { 'local-type': { km: 0, days: 0 } },
      createdAt,
      updatedAt,
    });
  });

  test('maps all supported Firestore fields to local and normalizes Timestamp dates', () => {
    const purchaseDate = new Date('2024-05-06T00:00:00.000Z');
    const result = mapFirestoreVehicleToLocal(
      {
        nickname: 'Test car',
        model: 'Model X',
        year: 2024,
        oilChangeIntervalKm: 0,
        oilChangeIntervalDays: 0,
        averageWeeklyKm: 0,
        isAverageWeeklyKmManual: false,
        currentOdometer: null,
        currentOdometerUpdatedAt: null,
        purchasePrice: null,
        purchaseDate: { toDate: () => purchaseDate },
        purchaseOdometer: 0,
        estimatedResaleValue: null,
        monthlyLoanPayment: 0,
        loanTermMonths: 0,
        revision: 4,
        reminderIntervals: { 'local-type': { km: 0, days: 0 } },
        createdAt: { toDate: () => createdAt },
        updatedAt: { toDate: () => updatedAt },
      },
      'account-a',
      new Map([['cloud-type', 'local-type']]),
    );

    expect(result).toEqual({
      userId: 'account-a',
      nickname: 'Test car',
      model: 'Model X',
      year: 2024,
      oilChangeIntervalKm: 0,
      oilChangeIntervalDays: 0,
      averageWeeklyKm: 0,
      isAverageWeeklyKmManual: false,
      lifecycle: 'active',
      currentOdometer: null,
      currentOdometerUpdatedAt: null,
      purchasePrice: null,
      purchaseDate,
      purchaseOdometer: 0,
      estimatedResaleValue: null,
      monthlyLoanPayment: 0,
      loanTermMonths: 0,
      syncRevision: 4,
      reminderIntervals: { 'local-type': { km: 0, days: 0 } },
      createdAt,
      updatedAt,
    });
  });

  test('normalizes Timestamp values for the odometer update date', () => {
    const odometerUpdatedAt = new Date('2026-01-01T00:00:00.000Z');
    const result = mapFirestoreVehicleToLocal(
      {
        nickname: 'Timestamp car',
        currentOdometer: 12000,
        currentOdometerUpdatedAt: { toDate: () => odometerUpdatedAt },
        createdAt: { toDate: () => createdAt },
        updatedAt: { toDate: () => updatedAt },
      },
      'account-a',
      new Map(),
    );

    expect(result.currentOdometer).toBe(12000);
    expect(result.currentOdometerUpdatedAt).toEqual(odometerUpdatedAt);
  });

  test('uses defaults only for absent legacy intervals and preserves nullable fields', () => {
    const result = mapLocalVehicleToFirestore(
      {
        nickname: 'Legacy',
        oilChangeIntervalKm: undefined,
        oilChangeIntervalDays: undefined,
        purchasePrice: null,
        createdAt,
        updatedAt: createdAt,
      },
      'account-a',
      {},
      updatedAt,
    );

    expect(result.oilChangeIntervalKm).toBe(5000);
    expect(result.oilChangeIntervalDays).toBe(180);
    expect(result.purchasePrice).toBeNull();
  });

  test('keeps absent optional fields absent as undefined', () => {
    const result = mapFirestoreVehicleToLocal(
      {
        nickname: 'Legacy',
        createdAt: { toDate: () => createdAt },
        updatedAt: { toDate: () => updatedAt },
      },
      'account-a',
      new Map(),
    );
    expect(result.averageWeeklyKm).toBeUndefined();
    expect(result.currentOdometer).toBeUndefined();
    expect(result.purchasePrice).toBeUndefined();
    expect(result.syncRevision).toBe(0);
  });
});
