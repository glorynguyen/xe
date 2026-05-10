import { SerialId } from '../types';

/**
 * Safely compares two IDs that might be string or number.
 * Returns false if either ID is null or undefined.
 */
export const idsMatch = (a?: SerialId | null, b?: SerialId | null): boolean => {
  if (a === undefined || b === undefined || a === null || b === null) return false;
  return a.toString() === b.toString();
};
