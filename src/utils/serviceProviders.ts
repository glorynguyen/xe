import { MaintenanceRecord, ReminderType, Vehicle } from '../types';
import { idsMatch } from './id';

export interface ServiceProviderCategory {
  id: string;
  name: string;
  icon?: string;
  recordCount: number;
  totalSpend: number;
}

export interface ServiceProviderVehicle {
  id: string;
  nickname: string;
  recordCount: number;
  totalSpend: number;
}

export interface ServiceProviderEntry {
  key: string;
  name: string;
  phone?: string;
  address?: string;
  records: MaintenanceRecord[];
  recordCount: number;
  totalSpend: number;
  lastServiceDate: Date;
  lastRecord: MaintenanceRecord;
  vehicles: ServiceProviderVehicle[];
  categories: ServiceProviderCategory[];
}

export interface ServiceProviderDraft {
  name: string;
  phone?: string;
  address?: string;
}

export const SERVICE_PROVIDER_DRAFT_STORAGE_KEY = 'xe.serviceProviderDraft';

export function normalizeProviderName(name?: string) {
  return name?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
}

export function createServiceProviderDraft(
  provider: Pick<ServiceProviderEntry, 'name' | 'phone' | 'address'>,
): ServiceProviderDraft | null {
  const name = provider.name.trim();
  if (!name) return null;

  return {
    name,
    ...(provider.phone?.trim() && { phone: provider.phone.trim() }),
    ...(provider.address?.trim() && { address: provider.address.trim() }),
  };
}

export function saveServiceProviderDraft(
  provider: Pick<ServiceProviderEntry, 'name' | 'phone' | 'address'>,
) {
  const draft = createServiceProviderDraft(provider);
  if (!draft || typeof window === 'undefined') return false;

  try {
    window.sessionStorage.setItem(SERVICE_PROVIDER_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function consumeServiceProviderDraft(): ServiceProviderDraft | null {
  if (typeof window === 'undefined') return null;

  try {
    const rawDraft = window.sessionStorage.getItem(SERVICE_PROVIDER_DRAFT_STORAGE_KEY);
    window.sessionStorage.removeItem(SERVICE_PROVIDER_DRAFT_STORAGE_KEY);
    if (!rawDraft) return null;

    return parseServiceProviderDraft(rawDraft);
  } catch {
    return null;
  }
}

function parseServiceProviderDraft(rawDraft: string): ServiceProviderDraft | null {
  try {
    const parsed = JSON.parse(rawDraft) as Partial<ServiceProviderDraft>;
    if (!parsed || typeof parsed.name !== 'string') return null;

    return createServiceProviderDraft({
      name: parsed.name,
      phone: typeof parsed.phone === 'string' ? parsed.phone : undefined,
      address: typeof parsed.address === 'string' ? parsed.address : undefined,
    });
  } catch {
    return null;
  }
}

export function buildServiceProviderEntries(
  records: MaintenanceRecord[],
  vehicles: Vehicle[],
  reminderTypes: ReminderType[],
): ServiceProviderEntry[] {
  const recordsNewestFirst = [...records]
    .filter((record) => normalizeProviderName(record.serviceProviderName))
    .sort((a, b) => {
      const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
      if (dateDiff !== 0) return dateDiff;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  const grouped = new Map<string, MaintenanceRecord[]>();
  recordsNewestFirst.forEach((record) => {
    const key = normalizeProviderName(record.serviceProviderName);
    grouped.set(key, [...(grouped.get(key) ?? []), record]);
  });

  return Array.from(grouped.entries())
    .map(([key, providerRecords]) => {
      const lastRecord = providerRecords[0];
      const totalSpend = providerRecords.reduce((sum, record) => sum + (record.cost ?? 0), 0);

      return {
        key,
        name: lastRecord.serviceProviderName?.trim() || key,
        phone: firstFilled(providerRecords.map((record) => record.serviceProviderPhone)),
        address: firstFilled(providerRecords.map((record) => record.serviceProviderAddress)),
        records: providerRecords,
        recordCount: providerRecords.length,
        totalSpend,
        lastServiceDate: new Date(lastRecord.date),
        lastRecord,
        vehicles: buildVehicleBreakdown(providerRecords, vehicles),
        categories: buildCategoryBreakdown(providerRecords, reminderTypes),
      };
    })
    .sort((a, b) => b.lastServiceDate.getTime() - a.lastServiceDate.getTime());
}

function firstFilled(values: Array<string | undefined>) {
  return values.map((value) => value?.trim()).find(Boolean);
}

function buildVehicleBreakdown(
  records: MaintenanceRecord[],
  vehicles: Vehicle[],
): ServiceProviderVehicle[] {
  const map = new Map<string, ServiceProviderVehicle>();

  records.forEach((record) => {
    const vehicle = vehicles.find((item) => idsMatch(item.id, record.vehicleId));
    const key = vehicle?.id ?? record.vehicleId.toString();
    const existing = map.get(key) ?? {
      id: key,
      nickname: vehicle?.nickname || 'Unknown Vehicle',
      recordCount: 0,
      totalSpend: 0,
    };

    existing.recordCount += 1;
    existing.totalSpend += record.cost ?? 0;
    map.set(key, existing);
  });

  return Array.from(map.values()).sort((a, b) => {
    if (b.recordCount !== a.recordCount) return b.recordCount - a.recordCount;
    return a.nickname.localeCompare(b.nickname);
  });
}

function buildCategoryBreakdown(
  records: MaintenanceRecord[],
  reminderTypes: ReminderType[],
): ServiceProviderCategory[] {
  const map = new Map<string, ServiceProviderCategory>();

  records.forEach((record) => {
    const reminderType = reminderTypes.find((item) => idsMatch(item.id, record.reminderTypeId));
    const key = reminderType?.id ?? record.reminderTypeId.toString();
    const existing = map.get(key) ?? {
      id: key,
      name: reminderType?.name || 'Maintenance',
      icon: reminderType?.icon,
      recordCount: 0,
      totalSpend: 0,
    };

    existing.recordCount += 1;
    existing.totalSpend += record.cost ?? 0;
    map.set(key, existing);
  });

  return Array.from(map.values()).sort((a, b) => {
    if (b.recordCount !== a.recordCount) return b.recordCount - a.recordCount;
    return a.name.localeCompare(b.name);
  });
}
