export interface AppError {
  message: string;
  code?: string;
  originalError?: unknown;
}

export function handleAppError(error: unknown): AppError {
  console.error('Application Error:', error);
  
  if (error instanceof Error) {
    return {
      message: error.message,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      code: (error as any).code,
      originalError: error
    };
  }
  
  return {
    message: 'An unexpected error occurred',
    originalError: error
  };
}

export function getFriendlyErrorMessage(error: AppError): string {
  switch (error.code) {
    case 'permission-denied':
      return 'You do not have permission to perform this action';
    case 'not-found':
      return 'The requested resource was not found';
    case 'unavailable':
      return 'Service temporarily unavailable. Please try again later';
    default:
      return error.message;
  }
}
