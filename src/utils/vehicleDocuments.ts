import { VehicleDocument, VehicleDocumentType } from '../types';

export type DocumentStatus = 'active' | 'expiring' | 'expired';

// Documents within this many days of expiry are flagged as "expiring soon".
// Mirrors the EXPIRING_SOON_DAYS convention used by the Warranty Center.
export const EXPIRING_SOON_DAYS = 30;

export const DOCUMENT_TYPE_META: Record<VehicleDocumentType, { label: string; icon: string }> = {
  insurance: { label: 'Insurance', icon: '🛡️' },
  registration: { label: 'Registration', icon: '📄' },
  inspection: { label: 'Inspection / MOT', icon: '🔧' },
  emission: { label: 'Emissions', icon: '🌿' },
  'road-tax': { label: 'Road Tax', icon: '💰' },
  license: { label: 'Driver License', icon: '🪪' },
  other: { label: 'Other', icon: '📁' },
};

function endOfDay(value: Date) {
  const date = new Date(value);
  date.setHours(23, 59, 59, 999);
  return date;
}

export function getDaysRemaining(document: Pick<VehicleDocument, 'expiryDate'>, now = new Date()) {
  return Math.ceil((endOfDay(document.expiryDate).getTime() - now.getTime()) / 86400000);
}

export function getDocumentStatus(
  document: Pick<VehicleDocument, 'expiryDate'>,
  now = new Date(),
): DocumentStatus {
  const daysRemaining = getDaysRemaining(document, now);
  if (daysRemaining < 0) return 'expired';
  if (daysRemaining <= EXPIRING_SOON_DAYS) return 'expiring';
  return 'active';
}

export interface DocumentStatusCounts {
  active: number;
  expiring: number;
  expired: number;
  /** expiring + expired — the count surfaced as a "needs attention" badge */
  needsAttention: number;
}

export function getDocumentStatusCounts(
  documents: Pick<VehicleDocument, 'expiryDate'>[],
  now = new Date(),
): DocumentStatusCounts {
  const counts: DocumentStatusCounts = {
    active: 0,
    expiring: 0,
    expired: 0,
    needsAttention: 0,
  };
  documents.forEach((document) => {
    counts[getDocumentStatus(document, now)] += 1;
  });
  counts.needsAttention = counts.expiring + counts.expired;
  return counts;
}
