import { calculateNextMaintenance, isMaintenanceDue, formatOdometerReading, formatDateShort, getDaysUntilDue, calculateAverageWeeklyKm, estimateCurrentOdometer } from './maintenance';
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
        const mileageRecord = (date: Date, odometer: number): MaintenanceRecord => ({
            id: `${Number.isFinite(date.getTime()) ? date.toISOString() : 'invalid-date'}-${odometer}`,
            vehicleId: 'v1',
            userId: 'u1',
            reminderTypeId: 'oil-change',
            date,
            odometer,
            createdAt: date,
        });

        test('should return undefined for less than 2 records', () => {
            expect(calculateAverageWeeklyKm([])).toBeUndefined();
            expect(calculateAverageWeeklyKm([mileageRecord(new Date(), 100)])).toBeUndefined();
        });

        test('should calculate mileage trend from all history points instead of just endpoints', () => {
            const records: MaintenanceRecord[] = [
                mileageRecord(new Date('2024-05-01'), 10000),
                mileageRecord(new Date('2024-05-02'), 11000),
                mileageRecord(new Date('2024-05-21'), 12000),
            ];

            expect(calculateAverageWeeklyKm(records)).toBe(551);
        });

        test('should handle irregular intervals', () => {
            const records: MaintenanceRecord[] = [
                mileageRecord(new Date('2024-05-01'), 10000),
                mileageRecord(new Date('2024-05-11'), 11000), // 1000km in 10 days = 100km/day = 700km/week
            ];
            
            expect(calculateAverageWeeklyKm(records)).toBe(700);
        });

        test('should de-duplicate same-day records so bundled service logs do not overweight a day', () => {
            const records: MaintenanceRecord[] = [
                mileageRecord(new Date('2024-05-01'), 10000),
                mileageRecord(new Date('2024-05-01'), 10000),
                mileageRecord(new Date('2024-05-01'), 10000),
                mileageRecord(new Date('2024-05-08'), 10700),
            ];

            expect(calculateAverageWeeklyKm(records)).toBe(700);
        });

        test('should use the highest same-day odometer reading when multiple records exist', () => {
            const records: MaintenanceRecord[] = [
                mileageRecord(new Date('2024-05-01T08:00:00Z'), 10000),
                mileageRecord(new Date('2024-05-01T12:00:00Z'), 10100),
                mileageRecord(new Date('2024-05-08T08:00:00Z'), 10800),
            ];

            expect(calculateAverageWeeklyKm(records)).toBe(700);
        });

        test('should ignore invalid imported readings and calculate from the remaining valid points', () => {
            const records: MaintenanceRecord[] = [
                mileageRecord(new Date('invalid'), 50000),
                mileageRecord(new Date('2024-05-01'), Number.NaN),
                mileageRecord(new Date('2024-05-02'), -10),
                mileageRecord(new Date('2024-05-01'), 10000),
                mileageRecord(new Date('2024-05-15'), 11000),
            ];

            expect(calculateAverageWeeklyKm(records)).toBe(500);
        });

        test('should ignore decreasing odometer readings when deriving a trend', () => {
            const records: MaintenanceRecord[] = [
                mileageRecord(new Date('2024-05-01'), 10000),
                mileageRecord(new Date('2024-05-08'), 9000),
                mileageRecord(new Date('2024-05-15'), 11400),
            ];

            expect(calculateAverageWeeklyKm(records)).toBe(700);
        });

        test('should return undefined if days diff is 0', () => {
            const records: MaintenanceRecord[] = [
                mileageRecord(new Date('2024-05-01'), 10000),
                mileageRecord(new Date('2024-05-01'), 10100),
            ];
            expect(calculateAverageWeeklyKm(records)).toBeUndefined();
        });

        test('should return undefined when the only trend is decreasing', () => {
            const records: MaintenanceRecord[] = [
                mileageRecord(new Date('2024-05-01'), 20000),
                mileageRecord(new Date('2024-05-08'), 19000),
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

    describe('estimateCurrentOdometer', () => {
        test('should return max record odometer if currentOdometer not defined', () => {
            const vehicle = { ...mockVehicle };
            const records = [
                { odometer: 15000 } as MaintenanceRecord,
                { odometer: 20000 } as MaintenanceRecord
            ];
            expect(estimateCurrentOdometer(vehicle, records)).toBe(20000);
        });

        test('should return currentOdometer if set but updated in the future or no update date', () => {
            const vehicle = { ...mockVehicle, currentOdometer: 25000 };
            expect(estimateCurrentOdometer(vehicle, [])).toBe(25000);
        });

        test('should extrapolate based on averageWeeklyKm and date difference', () => {
            jest.setSystemTime(new Date('2024-05-20')); // Today is May 20
            const updateDate = new Date('2024-05-06'); // 2 weeks ago
            const vehicle: Vehicle = {
                ...mockVehicle,
                currentOdometer: 25000,
                currentOdometerUpdatedAt: updateDate,
                averageWeeklyKm: 300
            };
            // 2 weeks * 300 km/week = 600 km addition
            expect(estimateCurrentOdometer(vehicle, [])).toBe(25600);
        });

        test('should use calculateAverageWeeklyKm if averageWeeklyKm is not set', () => {
            jest.setSystemTime(new Date('2024-05-20')); // Today
            const updateDate = new Date('2024-05-06'); // 2 weeks ago
            const vehicle: Vehicle = {
                ...mockVehicle,
                currentOdometer: 25000,
                currentOdometerUpdatedAt: updateDate
            };
            const records = [
                { date: new Date('2024-04-01'), odometer: 10000 } as MaintenanceRecord,
                { date: new Date('2024-04-15'), odometer: 10400 } as MaintenanceRecord // 400km in 2 weeks = 200km/week
            ];
            // 2 weeks * 200 km/week = 400 km addition
            expect(estimateCurrentOdometer(vehicle, records)).toBe(25400);
        });

        test('should never return less than max odometer in records', () => {
            const vehicle = {
                ...mockVehicle,
                currentOdometer: 15000,
                currentOdometerUpdatedAt: new Date('2024-05-20')
            };
            const records = [
                { odometer: 18000 } as MaintenanceRecord
            ];
            expect(estimateCurrentOdometer(vehicle, records)).toBe(18000);
        });
    });
});
