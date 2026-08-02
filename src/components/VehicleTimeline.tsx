import { useMemo, useState } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useFuelRecords } from '../hooks/useFuelRecords';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { formatDateShort } from '../services/maintenance';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { formatCurrency } from '../utils/formatting';
import { FuelRecord, MaintenanceRecord, Page, VehicleDocument } from '../types';
import '../styles/VehicleTimeline.css';

interface VehicleTimelineProps {
  vehicleId: string;
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
}

type TimelineItemType = 'maintenance' | 'fuel' | 'document';
type TimelineRawData = MaintenanceRecord | FuelRecord | VehicleDocument;

interface TimelineItem {
  id: string;
  type: TimelineItemType;
  date: Date;
  title: string;
  subtitle?: string;
  odometer?: number;
  cost?: number;
  currency?: string;
  icon: string;
  colorClass: string;
  notes?: string;
  hasReceipt: boolean;
  raw: TimelineRawData;
}

export default function VehicleTimeline({ vehicleId, onNavigate }: VehicleTimelineProps) {
  const { maintenanceRecords, loading: loadingMaintenance } = useMaintenanceRecords(vehicleId);
  const { fuelRecords, loading: loadingFuel } = useFuelRecords(vehicleId);
  const { documents, loading: loadingDocs } = useVehicleDocuments(vehicleId);
  const { reminderTypes } = useReminderTypes(vehicleId);
  const { currency: defaultCurrency } = useCurrency();
  const { formatDistance } = useFormatDistance();

  const [filter, setFilter] = useState<'all' | TimelineItemType>('all');

  const timelineItems = useMemo(() => {
    const items: TimelineItem[] = [];

    maintenanceRecords.forEach((record) => {
      const type = reminderTypes.find((t) => t.id === record.reminderTypeId);
      items.push({
        id: record.id,
        type: 'maintenance',
        date: new Date(record.date),
        title: type?.name || 'Maintenance',
        subtitle: record.serviceProviderName,
        odometer: record.odometer,
        cost: record.cost,
        currency: record.currency,
        icon: type?.icon || '🔧',
        colorClass: 'timeline-maintenance',
        notes: record.notes,
        hasReceipt: (record.receiptPhotos?.length || 0) > 0,
        raw: record,
      });
    });

    fuelRecords.forEach((record) => {
      items.push({
        id: record.id,
        type: 'fuel',
        date: new Date(record.date),
        title: 'Fueling',
        subtitle: `${record.liters} L ${record.fullTank ? '(Full Tank)' : ''}`,
        odometer: record.odometer,
        cost: record.totalCost,
        icon: '⛽',
        colorClass: 'timeline-fuel',
        notes: record.notes,
        hasReceipt: false,
        raw: record,
      });
    });

    documents.forEach((doc) => {
      items.push({
        id: doc.id,
        type: 'document',
        date: new Date(doc.issueDate || doc.createdAt),
        title: doc.title || 'Document',
        subtitle: `Expires: ${formatDateShort(new Date(doc.expiryDate))}`,
        cost: doc.cost,
        currency: doc.currency,
        icon: '📄',
        colorClass: 'timeline-document',
        notes: doc.notes,
        hasReceipt: (doc.receiptPhotos?.length || 0) > 0,
        raw: doc,
      });
    });

    return items.sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [maintenanceRecords, fuelRecords, documents, reminderTypes]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return timelineItems;
    return timelineItems.filter((item) => item.type === filter);
  }, [timelineItems, filter]);

  const isLoading = loadingMaintenance || loadingFuel || loadingDocs;

  if (isLoading) {
    return <div className="timeline-loading">Loading timeline...</div>;
  }

  const handleItemClick = (item: TimelineItem) => {
    if (item.type === 'maintenance') {
      onNavigate('view-maintenance-record', vehicleId, item.id);
    } else if (item.type === 'fuel') {
      onNavigate('fuel-tracker', vehicleId); // Or specific if implemented
    } else if (item.type === 'document') {
      onNavigate('vehicle-documents', vehicleId);
    }
  };

  return (
    <div className="vehicle-timeline">
      <div className="timeline-filters">
        <button
          className={`filter-chip ${filter === 'all' ? 'active' : ''}`}
          onClick={() => setFilter('all')}
        >
          All
        </button>
        <button
          className={`filter-chip ${filter === 'maintenance' ? 'active' : ''}`}
          onClick={() => setFilter('maintenance')}
        >
          Maintenance
        </button>
        <button
          className={`filter-chip ${filter === 'fuel' ? 'active' : ''}`}
          onClick={() => setFilter('fuel')}
        >
          Fuel
        </button>
        <button
          className={`filter-chip ${filter === 'document' ? 'active' : ''}`}
          onClick={() => setFilter('document')}
        >
          Documents
        </button>
      </div>

      {filteredItems.length === 0 ? (
        <div className="timeline-empty">No records found for the selected category.</div>
      ) : (
        <div className="timeline-container" data-testid="timeline-list">
          {filteredItems.map((item) => (
            <div key={`${item.type}-${item.id}`} className={`timeline-item ${item.colorClass}`}>
              <div className="timeline-marker">
                <span className="timeline-icon">{item.icon}</span>
              </div>
              <button
                type="button"
                className="timeline-content"
                onClick={() => handleItemClick(item)}
              >
                <div className="timeline-header">
                  <span className="timeline-title" data-testid="timeline-item-title">
                    {item.title}
                  </span>
                  <span className="timeline-date">{formatDateShort(item.date)}</span>
                </div>
                {item.subtitle && <div className="timeline-subtitle">{item.subtitle}</div>}
                <div className="timeline-details">
                  {item.odometer !== undefined && (
                    <span className="timeline-odometer">{formatDistance(item.odometer)}</span>
                  )}
                  {item.cost !== undefined && (
                    <span className="timeline-cost">
                      {formatCurrency(item.cost, item.currency || defaultCurrency)}
                    </span>
                  )}
                  {item.hasReceipt && (
                    <span className="timeline-receipt-icon" title="Has Receipt">
                      🧾
                    </span>
                  )}
                </div>
                {item.notes && <div className="timeline-notes">{item.notes}</div>}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
