export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

function parseStrictNumber(value: string, integer: boolean): number | undefined {
  const trimmed = value.trim();
  const pattern = integer ? /^\d+$/ : /^(?:\d+(?:\.\d*)?|\.\d+)$/;
  if (!pattern.test(trimmed)) return undefined;
  const num = Number(trimmed);
  return Number.isFinite(num) && (!integer || Number.isSafeInteger(num)) ? num : undefined;
}

export function validateOdometer(value: string): number {
  const num = parseStrictNumber(value, true);
  if (num === undefined || num <= 0 || num > 10000000) {
    throw new ValidationError('Please enter a valid odometer reading (1-10,000,000 km)');
  }
  return num;
}

export function validateCost(value: string): number | undefined {
  if (!value || value.trim() === '') return undefined;
  const num = parseStrictNumber(value, false);
  if (num === undefined || num < 0) {
    throw new ValidationError('Please enter a valid cost (e.g., 50.00)');
  }
  return num;
}

export function validateDate(dateString: string): Date {
  const date = new Date(dateString);
  if (isNaN(date.getTime())) throw new ValidationError('Please enter a valid date');
  if (date > new Date()) throw new ValidationError('Date cannot be in the future');
  return date;
}

export function validateOptionalDate(dateString: string): Date | undefined {
  if (!dateString || dateString.trim() === '') return undefined;
  const date = new Date(dateString);
  if (isNaN(date.getTime())) throw new ValidationError('Please enter a valid warranty date');
  return date;
}

export function validateOptionalOdometer(value: string, fieldName = 'odometer reading'): number | undefined {
  if (!value || value.trim() === '') return undefined;
  const num = parseStrictNumber(value, true);
  if (num === undefined || num <= 0 || num > 10000000) {
    throw new ValidationError(`Please enter a valid ${fieldName} (1-10,000,000 km)`);
  }
  return num;
}

export function validateVehicleNickname(nickname: string): string {
  const trimmed = nickname.trim();
  if (!trimmed || trimmed.length < 1 || trimmed.length > 50) {
    throw new ValidationError('Nickname must be between 1-50 characters');
  }
  return trimmed;
}
