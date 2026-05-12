import { renderHook } from '@testing-library/react';
import { useTheme } from './useTheme';
import { ThemeContext } from '../contexts/ThemeContext';
import { ReactNode, createElement } from 'react';
import { describe, test, expect, vi } from 'vitest';

describe('useTheme', () => {
    test('should return context value when used within provider', () => {
        const wrapper = ({ children }: { children: ReactNode }) => 
            createElement(ThemeContext.Provider, { 
                value: { theme: 'dark', setTheme: () => {} } 
            }, children);

        const { result } = renderHook(() => useTheme(), { wrapper });
        expect(result.current.theme).toBe('dark');
    });

    test('should throw error when used outside provider', () => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        expect(() => renderHook(() => useTheme())).toThrow('useTheme must be used within a ThemeProvider');
        consoleSpy.mockRestore();
    });
});
