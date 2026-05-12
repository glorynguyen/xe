import { expect, test, describe } from 'vitest';
import { formatCurrency } from './formatting';

describe('Formatting Utilities', () => {
    describe('formatCurrency', () => {
        test('should format USD correctly', () => {
            expect(formatCurrency(50)).toBe('$50.00');
            expect(formatCurrency(1234.56)).toBe('$1,234.56');
        });

        test('should format other currencies correctly', () => {
            expect(formatCurrency(50, 'EUR')).toBe('€50.00');
            // Depending on locale, this might vary, but in en-US it's usually this:
            expect(formatCurrency(50, 'GBP')).toBe('£50.00');
        });

        test('should handle zero correctly', () => {
            expect(formatCurrency(0)).toBe('$0');
            expect(formatCurrency(0, 'USD', true)).toBe('—');
        });

        test('should handle compact notation', () => {
            expect(formatCurrency(1200, 'USD', true)).toBe('$1.2K');
            expect(formatCurrency(1200000, 'USD', true)).toBe('$1.2M');
        });
    });
});
