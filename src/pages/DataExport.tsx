import { useState, useRef } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useAuth } from '../contexts/AuthContext';
import { formatDateShort } from '../services/oil';
import { getScheduledMaintenanceReminders } from '../services/maintenanceSchedule';
import { generateMaintenanceCalendarIcs } from '../utils/calendarExport';
import { idsMatch } from '../utils/id';
import { CsvImportError, parseExportCsv } from '../utils/csvImport';
import { formatCsvDate } from '../utils/csvDate';
import { Page } from '../types';
import toast from 'react-hot-toast';
import '../styles/DataExport.css';
import Button from '../components/ui/Button';
import { useFormatDistance } from '../hooks/useFormatDistance';

interface DataExportProps {
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

type ExportFormat = 'csv' | 'json' | 'pdf' | 'ics';

interface ExportStats {
  totalVehicles: number;
  totalRecords: number;
  totalDocuments: number;
  dateRange: string;
}

export default function DataExport({ onNavigate }: DataExportProps) {
  const { user } = useAuth();
  const { vehicles, addVehicle } = useVehicles();
  const { maintenanceRecords, addMaintenanceRecord } = useMaintenanceRecords();
  const { reminderTypes, createCustomType } = useReminderTypes();
  const { documents, addDocument } = useVehicleDocuments();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('csv');
  const [includeVehicles, setIncludeVehicles] = useState(true);
  const [includeRecords, setIncludeRecords] = useState(true);
  const [includeDocuments, setIncludeDocuments] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [selectedVehicleIds, setSelectedVehicleIds] = useState<string[] | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const { formatDistance, distanceUnit } = useFormatDistance();

  const effectiveSelectedVehicleIds = selectedVehicleIds ?? vehicles.map((v) => v.id.toString());

  const selectedVehicleMatches = (vehicleId: string | number) =>
    effectiveSelectedVehicleIds.some((id) => idsMatch(id, vehicleId));

  const getStats = (): ExportStats => {
    const filteredRecords = maintenanceRecords.filter((c) => selectedVehicleMatches(c.vehicleId));
    const filteredDocs = documents.filter((d) => selectedVehicleMatches(d.vehicleId));

    const dates = [
      ...filteredRecords.map((c) => new Date(c.date).getTime()),
      ...filteredDocs.map((d) => new Date(d.expiryDate).getTime()),
    ];
    const minDate = dates.length > 0 ? new Date(Math.min(...dates)) : null;
    const maxDate = dates.length > 0 ? new Date(Math.max(...dates)) : null;

    return {
      totalVehicles: effectiveSelectedVehicleIds.length,
      totalRecords: filteredRecords.length,
      totalDocuments: filteredDocs.length,
      dateRange:
        minDate && maxDate
          ? `${formatDateShort(minDate)} - ${formatDateShort(maxDate)}`
          : 'No data',
    };
  };

  const stats = getStats();

  // Helper to get reminder type name
  const getReminderTypeName = (typeId: string) => {
    const type = reminderTypes.find((t) => idsMatch(t.id, typeId));
    return type ? type.name : 'Maintenance';
  };

  // Toggle vehicle selection
  const toggleVehicle = (vehicleId: string) => {
    const idStr = vehicleId.toString();
    const currentSelection = effectiveSelectedVehicleIds;
    setSelectedVehicleIds((prev) =>
      currentSelection.includes(idStr)
        ? currentSelection.filter((id) => id !== idStr)
        : [...(prev ?? currentSelection), idStr],
    );
  };

  const selectAllVehicles = () => {
    setSelectedVehicleIds(vehicles.map((v) => v.id.toString()));
  };

  const deselectAllVehicles = () => {
    setSelectedVehicleIds([]);
  };

  const csvCell = (value: string | number | undefined | null) =>
    `"${String(value ?? '').replace(/"/g, '""')}"`;

  const formatOptionalDate = (date?: Date) => {
    if (!date) return '';
    return formatDateShort(date);
  };

  const formatOptionalCsvDate = (date?: Date) => (date ? formatCsvDate(date) : '');

  const dateToIso = (date?: Date) => (date ? new Date(date).toISOString() : undefined);

  // Export to CSV
  const exportToCSV = () => {
    const filteredVehicles = vehicles.filter((v) => selectedVehicleMatches(v.id));
    const filteredRecords = maintenanceRecords.filter((c) => selectedVehicleMatches(c.vehicleId));

    let csvContent = '';

    // Add metadata header
    csvContent += `${csvCell('Maintenance Tracker - Data Export')}\n`;
    csvContent += `${csvCell('Generated')},${csvCell(new Date().toISOString())}\n`;
    csvContent += `${csvCell('User')},${csvCell(user?.email || 'Guest User')}\n`;
    csvContent += `\n`;

    // Add vehicles section
    if (includeVehicles && filteredVehicles.length > 0) {
      csvContent += `${csvCell('VEHICLES')}\n`;
      csvContent +=
        ['Nickname', 'Model', 'Year', 'Current Odometer (km)', 'Created Date']
          .map(csvCell)
          .join(',') + '\n';

      filteredVehicles.forEach((vehicle) => {
        csvContent +=
          [
            vehicle.nickname,
            vehicle.model,
            vehicle.year,
            vehicle.currentOdometer ?? '',
            new Date(vehicle.createdAt).toISOString(),
          ]
            .map(csvCell)
            .join(',') + '\n';
      });
      csvContent += `\n`;
    }

    // Add records section
    if (includeRecords && filteredRecords.length > 0) {
      csvContent += `${csvCell('MAINTENANCE HISTORY')}\n`;
      csvContent +=
        [
          'Vehicle',
          'Date',
          'Odometer (km)',
          'Type',
          'Cost',
          'Currency',
          'Service Provider',
          'Provider Phone',
          'Provider Address',
          'Warranty Until Date',
          'Warranty Until Odometer',
          'Receipt Photos',
          'Notes',
        ]
          .map(csvCell)
          .join(',') + '\n';

      filteredRecords.forEach((record) => {
        const vehicle = vehicles.find((v) => idsMatch(v.id, record.vehicleId));
        const typeName = getReminderTypeName(record.reminderTypeId);
        csvContent +=
          [
            vehicle?.nickname || 'Unknown',
            formatCsvDate(record.date),
            record.odometer,
            typeName,
            record.cost,
            record.currency,
            record.serviceProviderName,
            record.serviceProviderPhone,
            record.serviceProviderAddress,
            formatOptionalCsvDate(record.warrantyUntilDate),
            record.warrantyUntilOdometer ?? '',
            record.receiptPhotos?.length ?? 0,
            record.notes,
          ]
            .map(csvCell)
            .join(',') + '\n';
      });
      csvContent += `\n`;
    }

    // Add vehicle documents section
    const filteredDocs = documents.filter((d) => selectedVehicleMatches(d.vehicleId));
    if (includeDocuments && filteredDocs.length > 0) {
      csvContent += `${csvCell('VEHICLE DOCUMENTS')}\n`;
      csvContent +=
        [
          'Vehicle',
          'Type',
          'Title',
          'Provider',
          'Policy / Ref #',
          'Issue Date',
          'Expiry Date',
          'Cost',
          'Currency',
          'Notes',
        ]
          .map(csvCell)
          .join(',') + '\n';

      filteredDocs.forEach((docObj) => {
        const vehicle = vehicles.find((v) => idsMatch(v.id, docObj.vehicleId));
        csvContent +=
          [
            vehicle?.nickname || 'Unknown',
            docObj.type,
            docObj.title,
            docObj.provider || '',
            docObj.policyNumber || '',
            formatOptionalCsvDate(docObj.issueDate),
            formatCsvDate(docObj.expiryDate),
            docObj.cost,
            docObj.currency,
            docObj.notes,
          ]
            .map(csvCell)
            .join(',') + '\n';
      });
    }

    return csvContent;
  };

  // Export to JSON
  const exportToJSON = () => {
    const filteredVehicles = vehicles.filter((v) => selectedVehicleMatches(v.id));
    const filteredRecords = maintenanceRecords.filter((c) => selectedVehicleMatches(c.vehicleId));

    const data = {
      exportMetadata: {
        generatedAt: new Date().toISOString(),
        user: user?.email || 'Guest User',
        appVersion: '1.0.0',
      },
      vehicles: includeVehicles
        ? filteredVehicles.map((v) => ({
            id: v.id,
            nickname: v.nickname,
            model: v.model,
            year: v.year,
            oilChangeIntervalKm: v.oilChangeIntervalKm,
            oilChangeIntervalDays: v.oilChangeIntervalDays,
            averageWeeklyKm: v.averageWeeklyKm,
            currentOdometer: v.currentOdometer,
            currentOdometerUpdatedAt: dateToIso(
              v.currentOdometerUpdatedAt ? new Date(v.currentOdometerUpdatedAt) : undefined,
            ),
            reminderIntervals: v.reminderIntervals,
            createdAt: v.createdAt.toISOString(),
          }))
        : [],
      maintenanceRecords: includeRecords
        ? filteredRecords.map((c) => ({
            id: c.id,
            vehicleId: c.vehicleId,
            vehicleName: vehicles.find((v) => idsMatch(v.id, c.vehicleId))?.nickname,
            reminderTypeId: c.reminderTypeId,
            reminderTypeName: getReminderTypeName(c.reminderTypeId),
            date: c.date,
            odometer: c.odometer,
            cost: c.cost,
            currency: c.currency,
            serviceProviderName: c.serviceProviderName,
            serviceProviderPhone: c.serviceProviderPhone,
            serviceProviderAddress: c.serviceProviderAddress,
            warrantyUntilDate: dateToIso(c.warrantyUntilDate),
            warrantyUntilOdometer: c.warrantyUntilOdometer,
            receiptPhotos: c.receiptPhotos,
            notes: c.notes,
            createdAt: c.createdAt.toISOString(),
          }))
        : [],
      vehicleDocuments: includeDocuments
        ? documents
            .filter((d) => selectedVehicleMatches(d.vehicleId))
            .map((d) => ({
              id: d.id,
              vehicleId: d.vehicleId,
              vehicleName: vehicles.find((v) => idsMatch(v.id, d.vehicleId))?.nickname,
              type: d.type,
              title: d.title,
              provider: d.provider,
              policyNumber: d.policyNumber,
              issueDate: dateToIso(d.issueDate),
              expiryDate: dateToIso(d.expiryDate),
              cost: d.cost,
              currency: d.currency,
              notes: d.notes,
              receiptPhotos: d.receiptPhotos,
              createdAt: d.createdAt.toISOString(),
            }))
        : [],
    };

    return JSON.stringify(data, null, 2);
  };

  // Export to PDF (HTML-based)
  const exportToPDF = () => {
    const filteredVehicles = vehicles.filter((v) => selectedVehicleMatches(v.id));
    const filteredRecords = maintenanceRecords.filter((c) => selectedVehicleMatches(c.vehicleId));

    let htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <title>Maintenance Tracker - Export</title>
        <style>
          body {
            font-family: Arial, sans-serif;
            max-width: 800px;
            margin: 0 auto;
            padding: 20px;
            color: #333;
          }
          .header {
            text-align: center;
            border-bottom: 2px solid #646cff;
            padding-bottom: 20px;
            margin-bottom: 30px;
          }
          .header h1 {
            color: #646cff;
            margin: 0;
          }
          .metadata {
            background-color: #f8f9fa;
            padding: 15px;
            border-radius: 8px;
            margin-bottom: 30px;
          }
          .section {
            margin-bottom: 40px;
          }
          .section h2 {
            border-bottom: 1px solid #e0e0e0;
            padding-bottom: 10px;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 15px;
          }
          th, td {
            padding: 12px;
            text-align: left;
            border-bottom: 1px solid #e0e0e0;
          }
          th {
            background-color: #f8f9fa;
            font-weight: 600;
          }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>🛢️ Maintenance Tracker</h1>
          <p>Maintenance History Report</p>
        </div>
        
        <div class="metadata">
          <p><strong>Generated:</strong> ${new Date().toLocaleString()}</p>
          <p><strong>User:</strong> ${user?.email || 'Guest User'}</p>
          <p><strong>Total Vehicles:</strong> ${stats.totalVehicles}</p>
          <p><strong>Total Records:</strong> ${stats.totalRecords}</p>
          <p><strong>Date Range:</strong> ${stats.dateRange}</p>
        </div>
    `;

    if (includeVehicles && filteredVehicles.length > 0) {
      htmlContent += `
        <div class="section">
          <h2>Vehicles (${filteredVehicles.length})</h2>
          <table>
            <thead>
              <tr>
                <th>Nickname</th>
                <th>Model</th>
                <th>Year</th>
                <th>Current Odometer</th>
              </tr>
            </thead>
            <tbody>
      `;

      filteredVehicles.forEach((vehicle) => {
        htmlContent += `
          <tr>
            <td><strong>${vehicle.nickname}</strong></td>
            <td>${vehicle.model || '-'}</td>
            <td>${vehicle.year || '-'}</td>
            <td>${vehicle.currentOdometer ? formatDistance(vehicle.currentOdometer) : '-'}</td>
          </tr>
        `;
      });

      htmlContent += `
            </tbody>
          </table>
        </div>
      `;
    }

    if (includeRecords && filteredRecords.length > 0) {
      htmlContent += `
        <div class="section">
          <h2>Maintenance History (${filteredRecords.length})</h2>
          <table>
            <thead>
              <tr>
                <th>Vehicle</th>
                <th>Date</th>
                <th>Odometer</th>
                <th>Type</th>
                <th>Cost</th>
                <th>Provider</th>
                <th>Warranty</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
      `;

      filteredRecords.forEach((record) => {
        const vehicle = vehicles.find((v) => idsMatch(v.id, record.vehicleId));
        const typeName = getReminderTypeName(record.reminderTypeId);
        const warranty = [
          formatOptionalDate(record.warrantyUntilDate),
          record.warrantyUntilOdometer ? formatDistance(record.warrantyUntilOdometer) : '',
        ]
          .filter(Boolean)
          .join(' / ');
        htmlContent += `
          <tr>
            <td><strong>${vehicle?.nickname || 'Unknown'}</strong></td>
            <td>${formatDateShort(record.date)}</td>
            <td>${formatDistance(record.odometer)}</td>
            <td>${typeName}</td>
            <td>${record.cost !== undefined ? `${record.cost.toLocaleString()} ${record.currency || ''}`.trim() : '-'}</td>
            <td>${record.serviceProviderName || '-'}</td>
            <td>${warranty || '-'}</td>
            <td>${record.notes || '-'}</td>
          </tr>
        `;
      });

      htmlContent += `
            </tbody>
          </table>
        </div>
      `;
    }

    const filteredDocs = documents.filter((d) => selectedVehicleMatches(d.vehicleId));
    if (includeDocuments && filteredDocs.length > 0) {
      htmlContent += `
        <div class="section">
          <h2>Vehicle Documents (${filteredDocs.length})</h2>
          <table>
            <thead>
              <tr>
                <th>Vehicle</th>
                <th>Type</th>
                <th>Title</th>
                <th>Provider</th>
                <th>Policy / Ref #</th>
                <th>Expires</th>
                <th>Cost</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
      `;

      filteredDocs.forEach((docObj) => {
        const vehicle = vehicles.find((v) => idsMatch(v.id, docObj.vehicleId));
        htmlContent += `
          <tr>
            <td><strong>${vehicle?.nickname || 'Unknown'}</strong></td>
            <td>${docObj.type}</td>
            <td><strong>${docObj.title}</strong></td>
            <td>${docObj.provider || '-'}</td>
            <td>${docObj.policyNumber || '-'}</td>
            <td>${formatDateShort(docObj.expiryDate)}</td>
            <td>${docObj.cost !== undefined ? `${docObj.cost.toLocaleString()} ${docObj.currency || ''}`.trim() : '-'}</td>
            <td>${docObj.notes || '-'}</td>
          </tr>
        `;
      });

      htmlContent += `
            </tbody>
          </table>
        </div>
      `;
    }

    htmlContent += `
      </body>
      </html>
    `;

    return htmlContent;
  };

  const exportToCalendar = () => {
    const filteredVehicles = vehicles.filter((v) => selectedVehicleMatches(v.id));
    const reminders = getScheduledMaintenanceReminders(
      filteredVehicles,
      maintenanceRecords,
      reminderTypes,
    );

    if (reminders.length === 0) {
      return null;
    }

    return generateMaintenanceCalendarIcs(reminders, new Date(), distanceUnit);
  };

  const handleExport = async () => {
    if (effectiveSelectedVehicleIds.length === 0) {
      toast.error('Please select at least one vehicle');
      return;
    }

    if (selectedFormat !== 'ics' && !includeVehicles && !includeRecords && !includeDocuments) {
      toast.error('Please select at least one data type to export');
      return;
    }

    setExporting(true);

    try {
      let content: string;
      let mimeType: string;
      let extension: string;

      switch (selectedFormat) {
        case 'csv':
          content = exportToCSV();
          mimeType = 'text/csv;charset=utf-8;';
          extension = 'csv';
          break;
        case 'json':
          content = exportToJSON();
          mimeType = 'application/json;charset=utf-8;';
          extension = 'json';
          break;
        case 'pdf':
          content = exportToPDF();
          mimeType = 'text/html;charset=utf-8;';
          extension = 'html';
          break;
        case 'ics': {
          const calendarContent = exportToCalendar();
          if (!calendarContent) {
            toast.error('No scheduled maintenance reminders to export');
            return;
          }
          content = calendarContent;
          mimeType = 'text/calendar;charset=utf-8;';
          extension = 'ics';
          break;
        }
      }

      const blob = new Blob([content], { type: mimeType });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const timestamp = new Date().toISOString().split('T')[0];
      link.download = `maintenance-data-${timestamp}.${extension}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      toast.success(`Data exported successfully as ${extension.toUpperCase()}`);
    } catch (error) {
      console.error('Export error:', error);
      toast.error('Failed to export data');
    } finally {
      setExporting(false);
    }
  };

  const handleFileSelection = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setSelectedFile(file || null);
  };

  const handleImportProcess = async () => {
    if (!selectedFile) {
      toast.error('Please select a file first');
      return;
    }

    const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
    if (selectedFile.size > MAX_IMPORT_BYTES) {
      toast.error('File too large (max 10 MB)');
      return;
    }

    setImporting(true);
    const reader = new FileReader();

    reader.onload = async (e) => {
      try {
        const content = e.target?.result as string;
        const isCsv = selectedFile.name.toLowerCase().endsWith('.csv');
        const data = isCsv ? parseExportCsv(content, reminderTypes) : JSON.parse(content);

        if (data == null || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('Invalid data format');
        }

        if (!data.vehicles && !data.maintenanceRecords) {
          throw new Error('Invalid data format');
        }

        // `vehicles` is a render-time snapshot, so vehicles created below must be tracked here
        // for records/documents to resolve against them.
        const vehicleIdByName = new Map<string, string>();
        for (const v of vehicles) {
          if (!vehicleIdByName.has(v.nickname)) vehicleIdByName.set(v.nickname, v.id);
        }
        const findVehicleId = (name: unknown) =>
          typeof name === 'string' ? vehicleIdByName.get(name) : undefined;

        // Import vehicles
        if (data.vehicles && Array.isArray(data.vehicles)) {
          const posInt = (val: unknown, max: number) =>
            typeof val === 'number' && val > 0 && val <= max ? val : undefined;
          for (const v of data.vehicles) {
            if (!v || typeof v !== 'object') continue;
            const nickname = typeof v.nickname === 'string' ? v.nickname.slice(0, 50) : '';
            if (!nickname) continue;
            const newVehicleId = await addVehicle({
              nickname,
              model: typeof v.model === 'string' ? v.model.slice(0, 100) : undefined,
              year:
                typeof v.year === 'number' && v.year > 1900 && v.year < 2100 ? v.year : undefined,
              oilChangeIntervalKm: posInt(v.oilChangeIntervalKm, 1_000_000),
              oilChangeIntervalDays: posInt(v.oilChangeIntervalDays, 3650),
              averageWeeklyKm: posInt(v.averageWeeklyKm, 100_000),
              currentOdometer: posInt(v.currentOdometer, 10_000_000),
              currentOdometerUpdatedAt: v.currentOdometerUpdatedAt
                ? new Date(v.currentOdometerUpdatedAt)
                : undefined,
              reminderIntervals: v.reminderIntervals,
            });
            if (newVehicleId && !vehicleIdByName.has(nickname)) {
              vehicleIdByName.set(nickname, newVehicleId);
            }
          }
        }

        // Import records
        if (data.maintenanceRecords && Array.isArray(data.maintenanceRecords)) {
          const createdTypeIds = new Map<string, string>();
          const resolveReminderTypeId = async (record: {
            reminderTypeId?: string;
            reminderTypeName?: unknown;
          }): Promise<string> => {
            const name =
              typeof record.reminderTypeName === 'string' ? record.reminderTypeName.trim() : '';
            if (record.reminderTypeId || !name) {
              return record.reminderTypeId as string;
            }
            const key = name.toLowerCase();
            let id = createdTypeIds.get(key);
            if (!id) {
              id = await createCustomType(name, '🔧');
              createdTypeIds.set(key, id);
            }
            return id;
          };

          for (const r of data.maintenanceRecords) {
            const vehicleId = findVehicleId(r.vehicleName);

            if (vehicleId) {
              await addMaintenanceRecord({
                vehicleId,
                reminderTypeId: await resolveReminderTypeId(r),
                date: new Date(r.date),
                odometer: r.odometer,
                cost: r.cost,
                currency: r.currency,
                serviceProviderName: r.serviceProviderName,
                serviceProviderPhone: r.serviceProviderPhone,
                serviceProviderAddress: r.serviceProviderAddress,
                warrantyUntilDate: r.warrantyUntilDate ? new Date(r.warrantyUntilDate) : undefined,
                warrantyUntilOdometer: r.warrantyUntilOdometer,
                receiptPhotos: r.receiptPhotos,
                notes: r.notes,
              });
            }
          }
        }

        // Import documents
        if (data.vehicleDocuments && Array.isArray(data.vehicleDocuments)) {
          for (const d of data.vehicleDocuments) {
            const vehicleId = findVehicleId(d.vehicleName);

            if (vehicleId) {
              await addDocument({
                vehicleId,
                type: d.type,
                title: d.title,
                provider: d.provider,
                policyNumber: d.policyNumber,
                issueDate: d.issueDate ? new Date(d.issueDate) : undefined,
                expiryDate: new Date(d.expiryDate),
                cost: d.cost,
                currency: d.currency,
                notes: d.notes,
                receiptPhotos: d.receiptPhotos,
              });
            }
          }
        }

        toast.success('Data imported successfully');
        if (fileInputRef.current) fileInputRef.current.value = '';
        setSelectedFile(null);
      } catch (error) {
        console.error('Import error:', error);
        toast.error(
          error instanceof CsvImportError
            ? error.message
            : 'Failed to import data. Invalid JSON format.',
        );
      } finally {
        setImporting(false);
      }
    };

    reader.readAsText(selectedFile);
  };

  return (
    <div className="data-export-page">
      <header className="export-header">
        <Button type="button" variant="ghost" size="sm" className="back-btn" onClick={() => onNavigate('dashboard')}>
          ← Back
        </Button>
        <h1>Data Management</h1>
      </header>

      <div className="export-container">
        {/* Statistics Card */}
        <div className="stats-card">
          <h3>📊 Summary</h3>
          <div className="stats-grid">
            <div className="stat-item">
              <span className="stat-label">Vehicles</span>
              <span className="stat-value">{stats.totalVehicles}</span>
            </div>
            <div className="stat-item">
              <span className="stat-label">Records</span>
              <span className="stat-value">{stats.totalRecords}</span>
            </div>
            <div className="stat-item">
              <span className="stat-label">Documents</span>
              <span className="stat-value">{stats.totalDocuments}</span>
            </div>
            <div className="stat-item full-width">
              <span className="stat-label">Date Range</span>
              <span className="stat-value small">{stats.dateRange}</span>
            </div>
          </div>
        </div>

        {/* Import Section */}
        <div className="export-section">
          <h3>📥 Import Data</h3>
          <p className="section-desc">
            Restore data from a previously exported JSON or CSV file. CSV files must use the column
            names from the CSV export.
          </p>
          <div className="import-actions">
            <input
              type="file"
              accept=".json,.csv"
              ref={fileInputRef}
              style={{ display: 'none' }}
              onChange={handleFileSelection}
            />
            <Button type="button" variant="secondary" className="btn-secondary" onClick={() => fileInputRef.current?.click()} disabled={importing}>
              {selectedFile ? selectedFile.name : 'Select File'}
            </Button>

            {/* Hidden elements for Cypress tests */}
            <div style={{ display: 'none' }}>
              <input
                type="file"
                accept=".json,.csv"
                id="import-file-test"
                onChange={handleFileSelection}
              />
              <button
                onClick={() => {
                  handleImportProcess();
                }}
              >
                Import
              </button>
            </div>
          </div>

          <div className="import-control-group" style={{ marginTop: '10px' }}>
            <Button type="button" variant="primary" className="btn-primary" onClick={handleImportProcess} disabled={importing || !selectedFile}>
              {importing ? 'Importing...' : 'Import'}
            </Button>
          </div>
        </div>

        <hr className="divider" />

        {/* Format Selection */}
        <div className="export-section">
          <h3>📤 Export Data</h3>
          <div className="format-options">
            <label className={`format-option ${selectedFormat === 'csv' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="format"
                value="csv"
                checked={selectedFormat === 'csv'}
                onChange={() => setSelectedFormat('csv')}
              />
              <div className="format-content">
                <span className="format-icon">📊</span>
                <div className="format-details">
                  <strong>CSV</strong>
                  <small>Excel compatible</small>
                </div>
              </div>
            </label>

            <label className={`format-option ${selectedFormat === 'json' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="format"
                value="json"
                checked={selectedFormat === 'json'}
                onChange={() => setSelectedFormat('json')}
              />
              <div className="format-content">
                <span className="format-icon">{}</span>
                <div className="format-details">
                  <strong>JSON</strong>
                  <small>Backup format</small>
                </div>
              </div>
            </label>

            <label className={`format-option ${selectedFormat === 'pdf' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="format"
                value="pdf"
                checked={selectedFormat === 'pdf'}
                onChange={() => setSelectedFormat('pdf')}
              />
              <div className="format-content">
                <span className="format-icon">📄</span>
                <div className="format-details">
                  <strong>PDF</strong>
                  <small>Printable report</small>
                </div>
              </div>
            </label>

            <label className={`format-option ${selectedFormat === 'ics' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="format"
                value="ics"
                checked={selectedFormat === 'ics'}
                onChange={() => setSelectedFormat('ics')}
              />
              <div className="format-content">
                <span className="format-icon">📅</span>
                <div className="format-details">
                  <strong>Calendar</strong>
                  <small>Import due dates into your calendar app</small>
                </div>
              </div>
            </label>
          </div>
        </div>

        {/* Data Type Selection */}
        <div className={`export-section ${selectedFormat === 'ics' ? 'export-section-muted' : ''}`}>
          <h4>Include:</h4>
          {selectedFormat === 'ics' && (
            <p className="section-desc">
              Calendar exports include scheduled maintenance reminders for the selected vehicles.
            </p>
          )}
          <div className="data-type-options">
            <label className="checkbox-option">
              <input
                type="checkbox"
                checked={includeVehicles}
                onChange={(e) => setIncludeVehicles(e.target.checked)}
                disabled={selectedFormat === 'ics'}
              />
              <div className="checkbox-content">
                <strong>Vehicles</strong>
              </div>
            </label>

            <label className="checkbox-option">
              <input
                type="checkbox"
                checked={includeRecords}
                onChange={(e) => setIncludeRecords(e.target.checked)}
                disabled={selectedFormat === 'ics'}
              />
              <div className="checkbox-content">
                <strong>Maintenance History</strong>
              </div>
            </label>

            <label className="checkbox-option">
              <input
                type="checkbox"
                checked={includeDocuments}
                onChange={(e) => setIncludeDocuments(e.target.checked)}
                disabled={selectedFormat === 'ics'}
              />
              <div className="checkbox-content">
                <strong>Vehicle Documents</strong>
              </div>
            </label>
          </div>
        </div>

        {/* Vehicle Selection */}
        <div className="export-section">
          <div className="section-header-with-actions">
            <h4>Select Vehicles:</h4>
            <div className="selection-actions">
              <Button type="button" variant="ghost" size="sm" className="btn-text" onClick={selectAllVehicles} disabled={vehicles.length === 0}>
                Select All
              </Button>
              <Button type="button" variant="ghost" size="sm" className="btn-text" onClick={deselectAllVehicles} disabled={effectiveSelectedVehicleIds.length === 0}>
                Clear All
              </Button>
            </div>
          </div>

          {vehicles.length === 0 ? (
            <div className="empty-state-small">
              <p>No vehicles to export.</p>
            </div>
          ) : (
            <div className="vehicle-selection-list">
              {vehicles.map((vehicle) => {
                const vehicleRecords = maintenanceRecords.filter((c) =>
                  idsMatch(c.vehicleId, vehicle.id),
                );
                const isSelected = selectedVehicleMatches(vehicle.id);

                return (
                  <label
                    key={vehicle.id}
                    className={`vehicle-selection-item ${isSelected ? 'selected' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleVehicle(vehicle.id)}
                    />
                    <div className="vehicle-selection-content">
                      <div className="vehicle-selection-info">
                        <strong>{vehicle.nickname}</strong>
                        {vehicle.model && <span className="vehicle-model"> - {vehicle.model}</span>}
                      </div>
                      <div className="vehicle-selection-meta">{vehicleRecords.length} records</div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* Export Actions */}
        <div className="export-actions">
          <Button type="button" variant="secondary" className="btn-secondary" onClick={() => onNavigate('dashboard')} disabled={exporting}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            className="btn-primary"
            onClick={handleExport}
            disabled={
              exporting ||
              effectiveSelectedVehicleIds.length === 0 ||
              (selectedFormat !== 'ics' && !includeVehicles && !includeRecords && !includeDocuments)
            }
          >
            {exporting ? 'Exporting...' : `Export ${selectedFormat.toUpperCase()}`}
          </Button>
        </div>
      </div>
    </div>
  );
}
