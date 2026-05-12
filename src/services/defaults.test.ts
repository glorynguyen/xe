import { expect, test, describe } from 'vitest';
import { DEFAULT_REMINDER_TYPES } from './defaults';

describe('Default Service Constants', () => {
    test('DEFAULT_REMINDER_TYPES should contain expected types', () => {
        expect(DEFAULT_REMINDER_TYPES).toBeDefined();
        expect(DEFAULT_REMINDER_TYPES.length).toBeGreaterThan(0);
        
        const oilChange = DEFAULT_REMINDER_TYPES.find(t => t.id === 'oil-change');
        expect(oilChange).toBeDefined();
        expect(oilChange?.name).toBe('Oil Change');
        expect(oilChange?.defaultIntervalKm).toBe(5000);
    });
});
