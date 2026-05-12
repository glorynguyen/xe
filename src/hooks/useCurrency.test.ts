import { renderHook } from '@testing-library/react';
import { useCurrency } from './useCurrency';
import { CurrencyContext } from '../contexts/CurrencyContext';
import { ReactNode, createElement } from 'react';
import { describe, test, expect, vi } from 'vitest';

describe('useCurrency', () => {
    test('should return context value when used within provider', () => {
        const wrapper = ({ children }: { children: ReactNode }) => 
            createElement(CurrencyContext.Provider, { 
                value: { currency: 'EUR', setCurrency: () => {} } 
            }, children);

        const { result } = renderHook(() => useCurrency(), { wrapper });
        expect(result.current.currency).toBe('EUR');
    });

    test('should throw error when used outside provider', () => {
        // Suppress console.error for this test as it's expected
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        expect(() => renderHook(() => useCurrency())).toThrow('useCurrency must be used within a CurrencyProvider');
        consoleSpy.mockRestore();
    });
});
