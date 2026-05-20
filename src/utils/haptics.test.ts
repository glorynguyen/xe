import { hapticLight, hapticMedium, hapticHeavy, hapticSuccess, hapticError } from './haptics';
import { describe, test, expect, vi, beforeEach } from 'vitest';

describe('Haptics Utility', () => {
    let vibrateMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vibrateMock = vi.fn();
        Object.defineProperty(navigator, 'vibrate', {
            value: vibrateMock,
            configurable: true,
            writable: true,
        });
    });

    describe('hapticLight', () => {
        test('vibrates for 10ms when vibration is supported', () => {
            hapticLight();
            expect(vibrateMock).toHaveBeenCalledWith(10);
        });

        test('does not throw when vibration is not supported', () => {
            delete (navigator as unknown as { vibrate?: unknown }).vibrate;
            expect(() => hapticLight()).not.toThrow();
        });
    });

    describe('hapticMedium', () => {
        test('vibrates for 20ms when vibration is supported', () => {
            hapticMedium();
            expect(vibrateMock).toHaveBeenCalledWith(20);
        });
    });

    describe('hapticHeavy', () => {
        test('vibrates for 40ms when vibration is supported', () => {
            hapticHeavy();
            expect(vibrateMock).toHaveBeenCalledWith(40);
        });
    });

    describe('hapticSuccess', () => {
        test('vibrates with pattern [10, 50, 20] when supported', () => {
            hapticSuccess();
            expect(vibrateMock).toHaveBeenCalledWith([10, 50, 20]);
        });
    });

    describe('hapticError', () => {
        test('vibrates with pattern [30, 50, 30, 50, 30] when supported', () => {
            hapticError();
            expect(vibrateMock).toHaveBeenCalledWith([30, 50, 30, 50, 30]);
        });
    });

    describe('when vibration is not supported', () => {
        beforeEach(() => {
            // Delete vibrate so 'vibrate' in navigator is false
            delete (navigator as unknown as { vibrate?: unknown }).vibrate;
        });

        test('hapticLight does not throw', () => {
            expect(() => hapticLight()).not.toThrow();
        });

        test('hapticMedium does not throw', () => {
            expect(() => hapticMedium()).not.toThrow();
        });

        test('hapticHeavy does not throw', () => {
            expect(() => hapticHeavy()).not.toThrow();
        });

        test('hapticSuccess does not throw', () => {
            expect(() => hapticSuccess()).not.toThrow();
        });

        test('hapticError does not throw', () => {
            expect(() => hapticError()).not.toThrow();
        });
    });
});
