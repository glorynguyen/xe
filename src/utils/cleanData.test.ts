import { expect, test, describe } from 'vitest';
import { cleanData } from './cleanData';

describe('cleanData Utility', () => {
    test('should remove undefined properties', () => {
        const input = {
            a: 1,
            b: 'test',
            c: undefined,
            d: null,
            e: false
        };
        const expected = {
            a: 1,
            b: 'test',
            d: null,
            e: false
        };
        expect(cleanData(input)).toEqual(expected);
    });

    test('should return empty object for empty input', () => {
        expect(cleanData({})).toEqual({});
    });

    test('should return empty object if all properties are undefined', () => {
        expect(cleanData({ a: undefined, b: undefined })).toEqual({});
    });
});
