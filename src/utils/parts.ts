import { Part, Vehicle } from '../types';

export type PartStockStatus = 'stocked' | 'low' | 'out';

export interface PartsSummary {
  totalParts: number;
  totalUnits: number;
  lowStockCount: number;
  totalValue: number;
}

export type PartStatusFilter = 'all' | PartStockStatus;

export function getPartStockStatus(part: Pick<Part, 'quantity' | 'minQuantity'>): PartStockStatus {
  if (part.quantity <= 0) return 'out';
  if (part.minQuantity !== undefined && part.quantity <= part.minQuantity) return 'low';
  return 'stocked';
}

export function summarizeParts(parts: Part[]): PartsSummary {
  return parts.reduce(
    (summary, part) => ({
      totalParts: summary.totalParts + 1,
      totalUnits: summary.totalUnits + part.quantity,
      lowStockCount: summary.lowStockCount + (getPartStockStatus(part) === 'stocked' ? 0 : 1),
      totalValue: summary.totalValue + (part.cost ?? 0) * part.quantity,
    }),
    { totalParts: 0, totalUnits: 0, lowStockCount: 0, totalValue: 0 },
  );
}

export function getPartVehicleName(part: Pick<Part, 'vehicleId'>, vehicles: Vehicle[]) {
  if (!part.vehicleId) return 'General inventory';
  return vehicles.find((vehicle) => vehicle.id === part.vehicleId)?.nickname ?? 'Unknown vehicle';
}

export function filterParts(
  parts: Part[],
  vehicles: Vehicle[],
  query: string,
  vehicleId: string,
  status: PartStatusFilter,
) {
  const normalizedQuery = query.trim().toLowerCase();

  return parts.filter((part) => {
    const matchesVehicle =
      vehicleId === 'all'
        ? true
        : vehicleId === 'general'
          ? !part.vehicleId
          : part.vehicleId === vehicleId;

    const matchesStatus = status === 'all' || getPartStockStatus(part) === status;

    const vehicleName = getPartVehicleName(part, vehicles);
    const matchesQuery =
      !normalizedQuery ||
      [part.name, part.partNumber, vehicleName, part.notes].some((value) =>
        value?.toLowerCase().includes(normalizedQuery),
      );

    return matchesVehicle && matchesStatus && matchesQuery;
  });
}
