import { calculateNextMaintenance, isMaintenanceDue } from './maintenance';
import { MaintenanceRecord, Vehicle, ReminderType } from '../types';
import { jest } from '@jest/globals';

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
});
