import { describe, expect, it } from 'vitest';
import { formatCsvDate, parseCsvDate } from './csvDate';

const parsedIso = (value: string) => {
  const result = parseCsvDate(value);
  return result.ok ? result.date.toISOString() : result.reason;
};

describe('formatCsvDate', () => {
  it('formats the stored UTC calendar day as YYYY-MM-DD', () => {
    expect(formatCsvDate(new Date('2024-01-10'))).toBe('2024-01-10');
    expect(formatCsvDate('2024-01-10T00:00:00.000Z')).toBe('2024-01-10');
  });
});

describe('parseCsvDate', () => {
  it.each([
    ['2023-07-12', '2023-07-12T00:00:00.000Z'],
    ['2023-7-2', '2023-07-02T00:00:00.000Z'],
    ['2023-07-12T00:00:00.000Z', '2023-07-12T00:00:00.000Z'],
    ['2023-07-12 15:30', '2023-07-12T00:00:00.000Z'],
    ['Jul 12, 2023', '2023-07-12T00:00:00.000Z'],
    ['July 12 2023', '2023-07-12T00:00:00.000Z'],
    ['Sept 1, 2023', '2023-09-01T00:00:00.000Z'],
    ['12 Jul 2023', '2023-07-12T00:00:00.000Z'],
    ['12-Jul-2023', '2023-07-12T00:00:00.000Z'],
    ['  Jan 2, 2023  ', '2023-01-02T00:00:00.000Z'],
    ['13/07/2023', '2023-07-13T00:00:00.000Z'],
    ['7/13/2023', '2023-07-13T00:00:00.000Z'],
    ['13.07.2023', '2023-07-13T00:00:00.000Z'],
    ['07/07/2023', '2023-07-07T00:00:00.000Z'],
  ])('parses %j as UTC midnight of that calendar day', (input, expected) => {
    expect(parsedIso(input)).toBe(expected);
  });

  it.each(['12/07/2023', '7/12/2023', '01-02-2023'])(
    'rejects %j as ambiguous rather than guessing day/month order',
    (input) => {
      expect(parsedIso(input)).toBe('ambiguous');
    },
  );

  it.each([
    'not a date',
    '2023-02-30',
    '2023-13-01',
    'Feb 29, 2023',
    'Foo 12, 2023',
    'Ju 12, 2023',
    '13/14/2023',
    '0/5/2023',
    '12-Jul-23',
    '1689120000000',
  ])('rejects %j as invalid', (input) => {
    expect(parsedIso(input)).toBe('invalid');
  });

  it('accepts a leap day', () => {
    expect(parsedIso('Feb 29, 2024')).toBe('2024-02-29T00:00:00.000Z');
  });

  it('round-trips formatCsvDate output', () => {
    const stored = new Date('2024-01-10');
    expect(parsedIso(formatCsvDate(stored))).toBe(stored.toISOString());
  });
});
