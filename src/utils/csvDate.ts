// Calendar dates (service date, warranty, document issue/expiry) are stored as UTC
// midnight — `new Date('YYYY-MM-DD')` — and read back via `toISOString()`. CSV
// export and import use the same convention so a round trip never shifts the day,
// regardless of the user's time zone or the JS engine's non-ISO date parsing.

export type CsvDateParseResult =
  | { ok: true; date: Date }
  | { ok: false; reason: 'invalid' | 'ambiguous' };

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

const ISO_DATE =
  /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;
const NUMERIC_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;
const MONTH_DAY_YEAR = /^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/i;
const DAY_MONTH_YEAR = /^(\d{1,2})[\s-]([a-z]+)\.?,?[\s-](\d{4})$/i;

const monthFromName = (name: string): number | undefined => {
  const lower = name.toLowerCase();
  if (lower.length < 3) return undefined;
  const index = MONTHS.findIndex((month) => month.startsWith(lower));
  return index === -1 ? undefined : index + 1;
};

const utcDate = (year: number, month: number, day: number): Date | undefined => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date
    : undefined;
};

const result = (date: Date | undefined): CsvDateParseResult =>
  date ? { ok: true, date } : { ok: false, reason: 'invalid' };

/** Formats a stored calendar date as `YYYY-MM-DD` for CSV export. */
export const formatCsvDate = (date: Date | string): string =>
  new Date(date).toISOString().slice(0, 10);

/**
 * Parses a CSV date cell into UTC midnight of the calendar day it names.
 *
 * Accepts `YYYY-MM-DD` (optionally followed by a time, which is ignored), English
 * month-name forms such as `Jul 12, 2023` / `12 Jul 2023` / `12-Jul-2023`, and
 * numeric `D/M/YYYY` or `M/D/YYYY` only when day and month cannot be confused.
 */
export const parseCsvDate = (value: string): CsvDateParseResult => {
  const text = value.trim();

  let match = ISO_DATE.exec(text);
  if (match) return result(utcDate(Number(match[1]), Number(match[2]), Number(match[3])));

  match = MONTH_DAY_YEAR.exec(text);
  if (match) {
    const month = monthFromName(match[1]);
    return result(month ? utcDate(Number(match[3]), month, Number(match[2])) : undefined);
  }

  match = DAY_MONTH_YEAR.exec(text);
  if (match) {
    const month = monthFromName(match[2]);
    return result(month ? utcDate(Number(match[3]), month, Number(match[1])) : undefined);
  }

  match = NUMERIC_DATE.exec(text);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);
    if (first >= 1 && first <= 12 && second >= 1 && second <= 12 && first !== second) {
      return { ok: false, reason: 'ambiguous' };
    }
    return first > 12 ? result(utcDate(year, second, first)) : result(utcDate(year, first, second));
  }

  return { ok: false, reason: 'invalid' };
};
