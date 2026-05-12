import { calculateNextOilChange, isOilChangeDue, formatOdometerReading, formatDateShort, getDaysUntilDue } from './oil';
import { OilChange, Vehicle } from '../types';
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest';

describe('Oil Service', () => {
    const mockVehicle: Vehicle = {
        id: 'v1',
        userId: 'u1',
        nickname: 'Test Car',
        oilChangeIntervalDays: 180,
        oilChangeIntervalKm: 5000,
        createdAt: new Date(),
        updatedAt: new Date(),
    };

    beforeAll(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2024-05-20'));
    });

    afterAll(() => {
        vi.useRealTimers();
    });

    test('should calculate next oil change correctly', () => {
        const lastChange: OilChange = {
            id: 'oc1',
            vehicleId: 'v1',
            userId: 'u1',
            date: new Date('2024-01-01'),
            odometer: 10000,
            createdAt: new Date(),
        };

        const reminder = calculateNextOilChange(lastChange, mockVehicle, 12000);

        // next date = 2024-01-01 + 180 days = 2024-06-29
        expect(reminder.nextChangeDate.toISOString()).toContain('2024-06-29');
        // next odometer = 10000 + 5000 = 15000
        expect(reminder.nextChangeOdometer).toBe(15000);
        // kmRemaining = 15000 - 12000 = 3000
        expect(reminder.kmRemaining).toBe(3000);
    });

    test('isOilChangeDue should return true when overdue', () => {
        const reminder = {
            vehicleId: 'v1',
            nextChangeDate: new Date('2024-05-15'),
            nextChangeOdometer: 15000,
            daysRemaining: -5,
            kmRemaining: 3000
        };
        expect(isOilChangeDue(reminder)).toBe(true);
    });

    test('formatOdometerReading should format km correctly', () => {
        expect(formatOdometerReading(12345)).toBe('12,345 km');
    });

    test('formatDateShort should format date correctly', () => {
        const date = new Date('2024-01-15T12:00:00Z');
        expect(formatDateShort(date)).toContain('Jan 15, 2024');
    });

    test('getDaysUntilDue should return positive days for future date', () => {
        const future = new Date('2024-05-25');
        expect(getDaysUntilDue(future)).toBe(5);
    });
});
