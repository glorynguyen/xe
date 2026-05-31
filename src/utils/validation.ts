export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function validateOdometer(value: string): number {
  const num = parseInt(value, 10);
  if (isNaN(num) || num <= 0 || num > 10000000) {
    // Reasonable upper limit
    throw new ValidationError('Please enter a valid odometer reading (1-10,000,000 km)');
  }
  return num;
}

export function validateCost(value: string): number | undefined {
  if (!value || value.trim() === '') return undefined;
  const num = parseFloat(value);
  if (isNaN(num) || num < 0) {
    throw new ValidationError('Please enter a valid cost (e.g., 50.00)');
  }
  return num;
}

export function validateDate(dateString: string): Date {
  const date = new Date(dateString);
  if (isNaN(date.getTime())) {
    throw new ValidationError('Please enter a valid date');
  }
  if (date > new Date()) {
    throw new ValidationError('Date cannot be in the future');
  }
  return date;
}

export function validateOptionalDate(dateString: string): Date | undefined {
  if (!dateString || dateString.trim() === '') return undefined;
  const date = new Date(dateString);
  if (isNaN(date.getTime())) {
    throw new ValidationError('Please enter a valid warranty date');
  }
  return date;
}

export function validateOptionalOdometer(
  value: string,
  fieldName = 'odometer reading',
): number | undefined {
  if (!value || value.trim() === '') return undefined;
  const num = parseInt(value, 10);
  if (isNaN(num) || num <= 0 || num > 10000000) {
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
