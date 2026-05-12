import { SUPPORTED_CURRENCIES } from './currencies';
import { describe, test, expect } from 'vitest';

describe('Currencies Constant', () => {
    test('should contain a list of supported currencies', () => {
        expect(SUPPORTED_CURRENCIES).toBeDefined();
        expect(SUPPORTED_CURRENCIES.length).toBeGreaterThan(0);
        expect(SUPPORTED_CURRENCIES[0]).toHaveProperty('code');
        expect(SUPPORTED_CURRENCIES[0]).toHaveProperty('label');
        expect(SUPPORTED_CURRENCIES[0]).toHaveProperty('symbol');
    });

    test('should include common currencies', () => {
        const codes = SUPPORTED_CURRENCIES.map(c => c.code);
        expect(codes).toContain('USD');
        expect(codes).toContain('EUR');
        expect(codes).toContain('JPY');
    });
});
