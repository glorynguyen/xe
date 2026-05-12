import { expect, test, describe } from 'vitest';
import { idsMatch } from './id';

describe('ID Utilities', () => {
    test('should match identical strings', () => {
        expect(idsMatch('123', '123')).toBe(true);
    });

    test('should match string and number', () => {
        expect(idsMatch('123', 123)).toBe(true);
        expect(idsMatch(123, '123')).toBe(true);
    });

    test('should match identical numbers', () => {
        expect(idsMatch(123, 123)).toBe(true);
    });

    test('should not match different IDs', () => {
        expect(idsMatch('123', '456')).toBe(false);
        expect(idsMatch(123, 456)).toBe(false);
    });

    test('should return false if either ID is null or undefined', () => {
        expect(idsMatch(null, '123')).toBe(false);
        expect(idsMatch('123', undefined)).toBe(false);
        expect(idsMatch(null, null)).toBe(false);
        expect(idsMatch(undefined, undefined)).toBe(false);
    });
});
