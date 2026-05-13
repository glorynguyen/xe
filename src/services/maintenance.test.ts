import { calculateNextMaintenance, isMaintenanceDue, formatOdometerReading, formatDateShort, getDaysUntilDue, calculateAverageWeeklyKm } from './maintenance';
import { MaintenanceRecord, Vehicle, ReminderType } from '../types';
import { vi as jest, describe, test, expect, beforeAll, afterAll } from 'vitest';

describe('Maintenance Service', () => {
    const mockVehicle: Vehicle = {
        id: 'v1',
        userId: 'u1',
        nickname: 'Test Car',
        createdAt: new Date(),
        updatedAt: new Date(),
    };

    const mockReminderType: ReminderType = {
        id: 'oil-change',
        name: 'Oil Change',
        isCustom: false,
        defaultIntervalDays: 180,
        defaultIntervalKm: 5000,
    };

    beforeAll(() => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2024-05-20'));
    });

    afterAll(() => {
        jest.useRealTimers();
    });

    test('should show overdue status when maintenance is overdue by days', () => {
        // 200 days ago from 2024-05-20
        const pastDate = new Date('2024-05-20');
        pastDate.setDate(pastDate.getDate() - 200);

        const lastRecord: MaintenanceRecord = {
            id: 'r1',
            vehicleId: 'v1',
            userId: 'u1',
            reminderTypeId: 'oil-change',
            date: pastDate,
            odometer: 10000,
            createdAt: new Date(),
        };

        const reminder = calculateNextMaintenance(lastRecord, mockVehicle, mockReminderType, 10000);

        // Expected next date = pastDate + 180 days = 2024-05-20 - 20 days
        // daysRemaining should be -20
        expect(reminder.daysRemaining).toBe(-20);
        expect(isMaintenanceDue(reminder)).toBe(true);
    });

    test('should calculate next maintenance based on custom intervals', () => {
        const vehicleWithIntervals: Vehicle = {
            ...mockVehicle,
            reminderIntervals: {
                'oil-change': {
                    days: 90,
                    km: 3000
                }
            }
        };

        const today = new Date('2024-05-20');
        const lastRecord: MaintenanceRecord = {
            id: 'r2',
            vehicleId: 'v1',
            userId: 'u1',
            reminderTypeId: 'oil-change',
            date: today,
            odometer: 10000,
            createdAt: new Date(),
        };

        const reminder = calculateNextMaintenance(lastRecord, vehicleWithIntervals, mockReminderType, 10000);

        const expectedDate = new Date(today);
        expectedDate.setDate(expectedDate.getDate() + 90);

        expect(reminder.nextChangeDate.toISOString().split('T')[0]).toBe(expectedDate.toISOString().split('T')[0]);
        expect(reminder.nextChangeOdometer).toBe(13000);
        expect(reminder.daysRemaining).toBe(90);
    });

    test('should calculate remaining km correctly', () => {
        const lastRecord: MaintenanceRecord = {
            id: 'r3',
            vehicleId: 'v1',
            userId: 'u1',
            reminderTypeId: 'oil-change',
            date: new Date('2024-05-20'),
            odometer: 10000,
            createdAt: new Date(),
        };

        const reminder = calculateNextMaintenance(lastRecord, mockVehicle, mockReminderType, 12000);

        // Next odometer = 10000 + 5000 = 15000
        // kmRemaining = 15000 - 12000 = 3000
        expect(reminder.kmRemaining).toBe(3000);
    });

    test('should calculate estimated days based on driving', () => {
        const vehicleWithDrivingData: Vehicle = {
            ...mockVehicle,
            averageWeeklyKm: 700 // 100km per day
        };

        const lastRecord: MaintenanceRecord = {
            id: 'r4',
            vehicleId: 'v1',
            userId: 'u1',
            reminderTypeId: 'oil-change',
            date: new Date('2024-05-20'),
            odometer: 10000,
            createdAt: new Date(),
        };

        const reminder = calculateNextMaintenance(lastRecord, vehicleWithDrivingData, mockReminderType, 12000);

        // kmRemaining = 3000
        // dailyKm = 700 / 7 = 100
        // estimatedDays = 3000 / 100 = 30
        expect(reminder.estimatedDaysBasedOnDriving).toBe(30);
        
        // Today is 2024-05-20, + 30 days = 2024-06-19
        expect(reminder.estimatedNextMaintenanceDate?.toISOString().split('T')[0]).toBe('2024-06-19');
    });

    describe('calculateAverageWeeklyKm', () => {
        test('should return undefined for less than 2 records', () => {
            expect(calculateAverageWeeklyKm([])).toBeUndefined();
            expect(calculateAverageWeeklyKm([{ date: new Date(), odometer: 100 } as any])).toBeUndefined();
        });

        test('should calculate correct average for multiple records', () => {
            const records: MaintenanceRecord[] = [
                { date: new Date('2024-05-01'), odometer: 10000 } as any,
                { date: new Date('2024-05-08'), odometer: 10700 } as any, // 700km in 7 days
                { date: new Date('2024-05-15'), odometer: 11400 } as any, // 700km in 7 days
            ];
            
            expect(calculateAverageWeeklyKm(records)).toBe(700);
        });

        test('should handle irregular intervals', () => {
            const records: MaintenanceRecord[] = [
                { date: new Date('2024-05-01'), odometer: 10000 } as any,
                { date: new Date('2024-05-11'), odometer: 11000 } as any, // 1000km in 10 days = 100km/day = 700km/week
            ];
            
            expect(calculateAverageWeeklyKm(records)).toBe(700);
        });

        test('should return undefined if days diff is 0', () => {
            const records: MaintenanceRecord[] = [
                { date: new Date('2024-05-01'), odometer: 10000 } as any,
                { date: new Date('2024-05-01'), odometer: 10100 } as any,
            ];
            expect(calculateAverageWeeklyKm(records)).toBeUndefined();
        });
    });

    describe('Helper Functions', () => {
        test('formatOdometerReading should format km correctly', () => {
            expect(formatOdometerReading(12345)).toBe('12,345 km');
        });

        test('formatDateShort should format date correctly', () => {
            const date = new Date('2024-01-15T12:00:00Z');
            // Mocking locale might be needed if env varies, but en-US is default in our helper
            expect(formatDateShort(date)).toContain('Jan 15, 2024');
        });

        test('getDaysUntilDue should return positive days for future date', () => {
            jest.setSystemTime(new Date('2024-05-20'));
            const future = new Date('2024-05-25');
            expect(getDaysUntilDue(future)).toBe(5);
        });

        test('getDaysUntilDue should return negative days for past date', () => {
            jest.setSystemTime(new Date('2024-05-20'));
            const past = new Date('2024-05-15');
            expect(getDaysUntilDue(past)).toBe(-5);
        });
    });
});
