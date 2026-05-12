import { 
    validateOdometer, 
    validateCost, 
    validateDate, 
    validateVehicleNickname,
    ValidationError
} from './validation';
import { vi as jest, describe, test, expect, beforeAll, afterAll } from 'vitest';

describe('Validation Utilities', () => {
    describe('validateOdometer', () => {
        test('should accept valid odometer readings', () => {
            expect(validateOdometer('1000')).toBe(1000);
            expect(validateOdometer('10000000')).toBe(10000000);
        });

        test('should throw ValidationError for invalid readings', () => {
            expect(() => validateOdometer('0')).toThrow(ValidationError);
            expect(() => validateOdometer('-1')).toThrow(ValidationError);
            expect(() => validateOdometer('not a number')).toThrow(ValidationError);
            expect(() => validateOdometer('10000001')).toThrow(ValidationError);
        });
    });

    describe('validateCost', () => {
        test('should accept valid costs', () => {
            expect(validateCost('50.00')).toBe(50.00);
            expect(validateCost('0')).toBe(0);
            expect(validateCost('')).toBeUndefined();
            expect(validateCost('  ')).toBeUndefined();
        });

        test('should throw ValidationError for invalid costs', () => {
            expect(() => validateCost('-10')).toThrow(ValidationError);
            expect(() => validateCost('abc')).toThrow(ValidationError);
        });
    });

    describe('validateDate', () => {
        beforeAll(() => {
            jest.useFakeTimers();
            jest.setSystemTime(new Date('2024-05-20'));
        });

        afterAll(() => {
            jest.useRealTimers();
        });

        test('should accept valid dates in the past or today', () => {
            expect(validateDate('2024-05-20')).toEqual(new Date('2024-05-20'));
            expect(validateDate('2023-01-01')).toEqual(new Date('2023-01-01'));
        });

        test('should throw ValidationError for future dates', () => {
            expect(() => validateDate('2024-05-21')).toThrow('Date cannot be in the future');
        });

        test('should throw ValidationError for invalid date strings', () => {
            expect(() => validateDate('invalid-date')).toThrow('Please enter a valid date');
        });
    });

    describe('validateVehicleNickname', () => {
        test('should accept valid nicknames', () => {
            expect(validateVehicleNickname('My Car')).toBe('My Car');
            expect(validateVehicleNickname('  Spaces  ')).toBe('Spaces');
        });

        test('should throw ValidationError for invalid nicknames', () => {
            expect(() => validateVehicleNickname('')).toThrow(ValidationError);
            expect(() => validateVehicleNickname(' ')).toThrow(ValidationError);
            expect(() => validateVehicleNickname('a'.repeat(51))).toThrow(ValidationError);
        });
    });
});
