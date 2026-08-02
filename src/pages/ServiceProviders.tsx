import { useMemo, useState } from 'react';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useVehicles } from '../hooks/useVehicles';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useCurrency } from '../hooks/useCurrency';
import { formatDateShort } from '../services/maintenance';
import { formatCurrency } from '../utils/formatting';
import { useFormatDistance } from '../hooks/useFormatDistance';
import {
  buildServiceProviderEntries,
  saveServiceProviderDraft,
  ServiceProviderEntry,
} from '../utils/serviceProviders';
import { Page } from '../types';
import '../styles/ServiceProviders.css';

interface ServiceProvidersProps {
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
}

type ProviderSort = 'recent' | 'spend' | 'visits';

export default function ServiceProviders({ onNavigate }: ServiceProvidersProps) {
  const { maintenanceRecords, loading: recordsLoading } = useMaintenanceRecords();
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { reminderTypes, loading: typesLoading } = useReminderTypes();
  const { currency } = useCurrency();
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<ProviderSort>('recent');
  const [selectedProviderKey, setSelectedProviderKey] = useState<string | null>(null);

  const providers = useMemo(() => {
    return buildServiceProviderEntries(maintenanceRecords, vehicles, reminderTypes);
  }, [maintenanceRecords, vehicles, reminderTypes]);

  const visibleProviders = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const filtered = providers.filter((provider) => {
      if (!query) return true;
      return [
        provider.name,
        provider.phone,
        provider.address,
        ...provider.vehicles.map((vehicle) => vehicle.nickname),
        ...provider.categories.map((category) => category.name),
      ].some((value) => value?.toLowerCase().includes(query));
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'spend') return b.totalSpend - a.totalSpend;
      if (sortBy === 'visits') return b.recordCount - a.recordCount;
      return b.lastServiceDate.getTime() - a.lastServiceDate.getTime();
    });
  }, [providers, searchQuery, sortBy]);

  const selectedProvider = useMemo(() => {
    if (selectedProviderKey) {
      return (
        visibleProviders.find((provider) => provider.key === selectedProviderKey) ??
        visibleProviders[0] ??
        null
      );
    }
    return visibleProviders[0] ?? null;
  }, [selectedProviderKey, visibleProviders]);

  const totals = useMemo(() => {
    return providers.reduce(
      (acc, provider) => ({
        providers: acc.providers + 1,
        visits: acc.visits + provider.recordCount,
        spend: acc.spend + provider.totalSpend,
      }),
      { providers: 0, visits: 0, spend: 0 },
    );
  }, [providers]);

  const isLoading = recordsLoading || vehiclesLoading || typesLoading;

  return (
    <div className="service-providers-page">
      <header className="providers-header">
        <button
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label="Back to dashboard"
        >
          ←
        </button>
        <div>
          <h1>Service Providers</h1>
          <p>Review workshops and providers from your maintenance history.</p>
        </div>
      </header>

      {isLoading ? (
        <div className="providers-state">
          <div className="spinner"></div>
          <p>Loading service providers...</p>
        </div>
      ) : providers.length === 0 ? (
        <div className="providers-state">
          <div className="providers-empty-icon">🏪</div>
          <h2>No providers yet</h2>
          <p>Add a workshop or provider to a maintenance record and it will appear here.</p>
          <button
            className="btn-primary"
            onClick={() => {
              if (vehicles.length > 0) {
                onNavigate('add-maintenance-record', vehicles[0].id);
              } else {
                onNavigate('add-vehicle');
              }
            }}
          >
            {vehicles.length > 0 ? 'Log Provider' : 'Add Vehicle'}
          </button>
        </div>
      ) : (
        <main className="providers-content">
          <section className="providers-summary" aria-label="Provider summary">
            <ProviderStat label="Providers" value={totals.providers.toString()} />
            <ProviderStat label="Visits" value={totals.visits.toString()} />
            <ProviderStat
              label="Total Spend"
              value={formatCurrency(totals.spend, currency, true)}
            />
          </section>

          <section className="providers-tools" aria-label="Provider filters">
            <div className="provider-search">
              <span aria-hidden="true">⌕</span>
              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search providers, vehicles, or service types"
                aria-label="Search service providers"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear provider search"
                >
                  ×
                </button>
              )}
            </div>

            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as ProviderSort)}
              aria-label="Sort service providers"
            >
              <option value="recent">Most Recent</option>
              <option value="spend">Highest Spend</option>
              <option value="visits">Most Visits</option>
            </select>
          </section>

          {visibleProviders.length === 0 ? (
            <div className="providers-state compact">
              <p>No providers match your search.</p>
              <button className="btn-secondary" onClick={() => setSearchQuery('')}>
                Clear Search
              </button>
            </div>
          ) : (
            <div className="providers-layout">
              <section className="providers-list" aria-label="Service provider list">
                {visibleProviders.map((provider) => (
                  <button
                    key={provider.key}
                    type="button"
                    className={`provider-row ${selectedProvider?.key === provider.key ? 'active' : ''}`}
                    onClick={() => setSelectedProviderKey(provider.key)}
                    aria-label={`${provider.name}, ${provider.recordCount} ${visitLabel(provider.recordCount)}`}
                  >
                    <div className="provider-row-main">
                      <h2>{provider.name}</h2>
                      <p>{provider.vehicles.map((vehicle) => vehicle.nickname).join(', ')}</p>
                    </div>
                    <div className="provider-row-meta">
                      <strong>{formatCurrency(provider.totalSpend, currency, true)}</strong>
                      <span>
                        {provider.recordCount} {visitLabel(provider.recordCount)}
                      </span>
                    </div>
                  </button>
                ))}
              </section>

              {selectedProvider && (
                <ProviderDetail
                  provider={selectedProvider}
                  currency={currency}
                  onNavigate={onNavigate}
                />
              )}
            </div>
          )}
        </main>
      )}
    </div>
  );
}

function ProviderStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="provider-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function ProviderDetail({
  provider,
  currency,
  onNavigate,
}: {
  provider: ServiceProviderEntry;
  currency: string;
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
}) {
  const mapsUrl = provider.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(provider.address)}`
    : undefined;
  const primaryVehicleId = provider.lastRecord.vehicleId.toString();
  const { formatDistance } = useFormatDistance();

  return (
    <section className="provider-detail" aria-label={`${provider.name} details`}>
      <div className="provider-detail-header">
        <div>
          <h2>{provider.name}</h2>
          <p>Last service on {formatDateShort(provider.lastServiceDate)}</p>
        </div>
        <button
          className="btn-primary"
          onClick={() => {
            saveServiceProviderDraft(provider);
            onNavigate('add-maintenance-record', primaryVehicleId);
          }}
        >
          Log Service
        </button>
      </div>

      <div className="provider-contact-grid">
        <ContactField
          label="Phone"
          value={provider.phone}
          href={provider.phone ? `tel:${provider.phone}` : undefined}
        />
        <ContactField label="Address" value={provider.address} href={mapsUrl} />
      </div>

      <div className="provider-breakdown-grid">
        <section>
          <h3>Vehicles</h3>
          <div className="provider-chip-list">
            {provider.vehicles.map((vehicle) => (
              <button
                key={vehicle.id}
                type="button"
                className="provider-chip"
                onClick={() => onNavigate('vehicle-detail', vehicle.id)}
                aria-label={`${vehicle.nickname}, ${vehicle.recordCount} ${visitLabel(vehicle.recordCount)}`}
              >
                <span>{vehicle.nickname}</span>
                <strong>{vehicle.recordCount}</strong>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>Services</h3>
          <div className="provider-chip-list">
            {provider.categories.map((category) => (
              <div key={category.id} className="provider-chip static">
                <span>
                  {category.icon ? `${category.icon} ` : ''}
                  {category.name}
                </span>
                <strong>{category.recordCount}</strong>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="provider-records">
        <h3>Recent Records</h3>
        <div className="provider-record-list">
          {provider.records.map((record) => (
            <button
              key={record.id}
              type="button"
              className="provider-record-row"
              onClick={() => onNavigate('view-maintenance-record', record.vehicleId, record.id)}
              aria-label={`Open ${formatDateShort(record.date)} record${record.notes ? `, ${record.notes}` : ''}`}
            >
              <div>
                <strong>{formatDateShort(record.date)}</strong>
                <span>{record.notes || 'Maintenance record'}</span>
              </div>
              <div className="provider-record-meta">
                {record.cost !== undefined && (
                  <strong>{formatCurrency(record.cost, record.currency || currency)}</strong>
                )}
                <span>{formatDistance(record.odometer)}</span>
              </div>
            </button>
          ))}
        </div>
      </section>
    </section>
  );
}

function visitLabel(count: number) {
  return count === 1 ? 'visit' : 'visits';
}

function ContactField({ label, value, href }: { label: string; value?: string; href?: string }) {
  return (
    <div className="provider-contact-field">
      <span>{label}</span>
      {value && href ? (
        <a href={href} target={href.startsWith('http') ? '_blank' : undefined} rel="noreferrer">
          {value}
        </a>
      ) : (
        <strong>{value || 'Not saved'}</strong>
      )}
    </div>
  );
}
