import { expect, test, describe } from 'vitest';
import { handleAppError, getFriendlyErrorMessage, AppError } from './errorHandler';

describe('Error Handler Utilities', () => {
    describe('handleAppError', () => {
        test('should handle Error objects', () => {
            const error = new Error('Test error');
            (error as any).code = 'test-code';
            
            const result = handleAppError(error);
            expect(result.message).toBe('Test error');
            expect(result.code).toBe('test-code');
            expect(result.originalError).toBe(error);
        });

        test('should handle non-Error objects', () => {
            const error = 'String error';
            const result = handleAppError(error);
            expect(result.message).toBe('An unexpected error occurred');
            expect(result.originalError).toBe(error);
        });

        test('should handle null error', () => {
            const result = handleAppError(null);
            expect(result.message).toBe('An unexpected error occurred');
            expect(result.originalError).toBe(null);
        });
    });

    describe('getFriendlyErrorMessage', () => {
        test('should return specific messages for known codes', () => {
            expect(getFriendlyErrorMessage({ message: 'err', code: 'permission-denied' })).toBe('You do not have permission to perform this action');
            expect(getFriendlyErrorMessage({ message: 'err', code: 'not-found' })).toBe('The requested resource was not found');
            expect(getFriendlyErrorMessage({ message: 'err', code: 'unavailable' })).toBe('Service temporarily unavailable. Please try again later');
        });

        test('should return original message for unknown codes', () => {
            const error: AppError = { message: 'Original message', code: 'unknown-code' };
            expect(getFriendlyErrorMessage(error)).toBe('Original message');
        });
    });
});
