/**
 * Format a number as currency using Intl.NumberFormat.
 * Handles symbol placement, decimal rules, and localization per ISO 4217.
 * @param amount - The amount to format
 * @param currency - ISO 4217 currency code (default: 'USD')
 * @param compact - If true, uses compact notation for large values and no decimals for zero
 */
export const formatCurrency = (
  amount: number,
  currency: string = 'USD',
  compact: boolean = false,
): string => {
  if (amount === 0) {
    return compact
      ? '—'
      : new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency,
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        }).format(0);
  }

  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    notation: compact && amount >= 1000 ? 'compact' : 'standard',
  }).format(amount);
};
