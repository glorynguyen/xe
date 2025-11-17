import { useState } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useOilChanges } from '../hooks/useOilChanges';
import { useAuth } from '../contexts/AuthContext';
import { formatDateShort } from '../services/oil';
import toast from 'react-hot-toast';
import '../styles/DataExport.css';

interface DataExportProps {
  onNavigate: (page: 'dashboard') => void;
}

type ExportFormat = 'csv' | 'json' | 'pdf';

interface ExportStats {
  totalVehicles: number;
  totalOilChanges: number;
  dateRange: string;
}

export default function DataExport({ onNavigate }: DataExportProps) {
  const { user } = useAuth();
  const { vehicles } = useVehicles();
  const { oilChanges } = useOilChanges();

  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('csv');
  const [includeVehicles, setIncludeVehicles] = useState(true);
  const [includeOilChanges, setIncludeOilChanges] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [selectedVehicleIds, setSelectedVehicleIds] = useState<string[]>(
    vehicles.map(v => v.id)
  );

  const getStats = (): ExportStats => {
    const filteredChanges = oilChanges.filter(c =>
      selectedVehicleIds.includes(c.vehicleId)
    );

    const dates = filteredChanges.map(c => new Date(c.date).getTime());
    const minDate = dates.length > 0 ? new Date(Math.min(...dates)) : null;
    const maxDate = dates.length > 0 ? new Date(Math.max(...dates)) : null;

    return {
      totalVehicles: selectedVehicleIds.length,
      totalOilChanges: filteredChanges.length,
      dateRange: minDate && maxDate
        ? `${formatDateShort(minDate)} - ${formatDateShort(maxDate)}`
        : 'No data'
    };
  };

  const stats = getStats();

  // Toggle vehicle selection
  const toggleVehicle = (vehicleId: string) => {
    setSelectedVehicleIds(prev =>
      prev.includes(vehicleId)
        ? prev.filter(id => id !== vehicleId)
        : [...prev, vehicleId]
    );
  };

  const selectAllVehicles = () => {
    setSelectedVehicleIds(vehicles.map(v => v.id));
  };

  const deselectAllVehicles = () => {
    setSelectedVehicleIds([]);
  };

  // Export to CSV
  const exportToCSV = () => {
    const filteredVehicles = vehicles.filter(v => selectedVehicleIds.includes(v.id));
    const filteredChanges = oilChanges.filter(c => selectedVehicleIds.includes(c.vehicleId));

    let csvContent = '';

    // Add metadata header
    csvContent += `"Oil Change Reminder - Data Export"\n`;
    csvContent += `"Generated","${new Date().toISOString()}"\n`;
    csvContent += `"User","${user?.email || 'Guest User'}"\n`;
    csvContent += `\n`;

    // Add vehicles section
    if (includeVehicles && filteredVehicles.length > 0) {
      csvContent += `"VEHICLES"\n`;
      csvContent += `"Nickname","Model","Year","Oil Change Interval (km)","Oil Change Interval (days)","Created Date"\n`;

      filteredVehicles.forEach(vehicle => {
        csvContent += `"${vehicle.nickname}","${vehicle.model || ''}","${vehicle.year || ''}","${vehicle.oilChangeIntervalKm || 5000}","${vehicle.oilChangeIntervalDays || 180}","${formatDateShort(vehicle.createdAt)}"\n`;
      });
      csvContent += `\n`;
    }

    // Add oil changes section
    if (includeOilChanges && filteredChanges.length > 0) {
      csvContent += `"OIL CHANGE HISTORY"\n`;
      csvContent += `"Vehicle","Date","Odometer (km)","Notes"\n`;

      filteredChanges.forEach(change => {
        const vehicle = vehicles.find(v => v.id === change.vehicleId);
        csvContent += `"${vehicle?.nickname || 'Unknown'}","${formatDateShort(change.date)}","${change.odometer}","${change.notes?.replace(/"/g, '""') || ''}"\n`;
      });
    }

    return csvContent;
  };

  // Export to JSON
  const exportToJSON = () => {
    const filteredVehicles = vehicles.filter(v => selectedVehicleIds.includes(v.id));
    const filteredChanges = oilChanges.filter(c => selectedVehicleIds.includes(c.vehicleId));

    const data = {
      exportMetadata: {
        generatedAt: new Date().toISOString(),
        user: user?.email || 'Guest User',
        appVersion: '1.0.0'
      },
      vehicles: includeVehicles ? filteredVehicles.map(v => ({
        id: v.id,
        nickname: v.nickname,
        model: v.model,
        year: v.year,
        oilChangeIntervalKm: v.oilChangeIntervalKm || 5000,
        oilChangeIntervalDays: v.oilChangeIntervalDays || 180,
        createdAt: v.createdAt.toISOString()
      })) : [],
      oilChanges: includeOilChanges ? filteredChanges.map(c => ({
        id: c.id,
        vehicleId: c.vehicleId,
        vehicleName: vehicles.find(v => v.id === c.vehicleId)?.nickname,
        date: c.date.toISOString(),
        odometer: c.odometer,
        notes: c.notes,
        createdAt: c.createdAt.toISOString()
      })) : []
    };

    return JSON.stringify(data, null, 2);
  };

  // Export to PDF (HTML-based, can be enhanced with jsPDF)
  const exportToPDF = () => {
    const filteredVehicles = vehicles.filter(v => selectedVehicleIds.includes(v.id));
    const filteredChanges = oilChanges.filter(c => selectedVehicleIds.includes(c.vehicleId));

    let htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <title>Oil Change Reminder - Export</title>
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
          .metadata p {
            margin: 5px 0;
          }
          .section {
            margin-bottom: 40px;
          }
          .section h2 {
            color: #333;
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
          tr:hover {
            background-color: #f8f9fa;
          }
          .footer {
            text-align: center;
            margin-top: 50px;
            padding-top: 20px;
            border-top: 1px solid #e0e0e0;
            color: #888;
            font-size: 12px;
          }
          @media print {
            .no-print { display: none; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>🛢️ Oil Change Reminder</h1>
          <p>Maintenance History Report</p>
        </div>
        
        <div class="metadata">
          <p><strong>Generated:</strong> ${new Date().toLocaleString()}</p>
          <p><strong>User:</strong> ${user?.email || 'Guest User'}</p>
          <p><strong>Total Vehicles:</strong> ${stats.totalVehicles}</p>
          <p><strong>Total Records:</strong> ${stats.totalOilChanges}</p>
          <p><strong>Date Range:</strong> ${stats.dateRange}</p>
        </div>
    `;

    // Add vehicles section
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
                <th>Interval</th>
              </tr>
            </thead>
            <tbody>
      `;

      filteredVehicles.forEach(vehicle => {
        htmlContent += `
          <tr>
            <td><strong>${vehicle.nickname}</strong></td>
            <td>${vehicle.model || '-'}</td>
            <td>${vehicle.year || '-'}</td>
            <td>${vehicle.oilChangeIntervalKm || 5000} km / ${vehicle.oilChangeIntervalDays || 180} days</td>
          </tr>
        `;
      });

      htmlContent += `
            </tbody>
          </table>
        </div>
      `;
    }

    // Add oil changes section
    if (includeOilChanges && filteredChanges.length > 0) {
      htmlContent += `
        <div class="section">
          <h2>Oil Change History (${filteredChanges.length})</h2>
          <table>
            <thead>
              <tr>
                <th>Vehicle</th>
                <th>Date</th>
                <th>Odometer</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
      `;

      filteredChanges.forEach(change => {
        const vehicle = vehicles.find(v => v.id === change.vehicleId);
        htmlContent += `
          <tr>
            <td><strong>${vehicle?.nickname || 'Unknown'}</strong></td>
            <td>${formatDateShort(change.date)}</td>
            <td>${change.odometer.toLocaleString()} km</td>
            <td>${change.notes || '-'}</td>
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
        <div class="footer">
          <p>Generated by Oil Change Reminder | https://oilreminder.app</p>
          <p>This report contains ${stats.totalOilChanges} oil change records for ${stats.totalVehicles} vehicle(s)</p>
        </div>
      </body>
      </html>
    `;

    return htmlContent;
  };

  // Handle export
  const handleExport = async () => {
    if (selectedVehicleIds.length === 0) {
      toast.error('Please select at least one vehicle');
      return;
    }

    if (!includeVehicles && !includeOilChanges) {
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
      }

      // Create and download file
      const blob = new Blob([content], { type: mimeType });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;

      const timestamp = new Date().toISOString().split('T')[0];
      link.download = `oil-change-data-${timestamp}.${extension}`;

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      toast.success(
        selectedFormat === 'pdf'
          ? 'Report generated! Open the HTML file to print as PDF'
          : `Data exported successfully as ${extension.toUpperCase()}`
      );

      if (window.gtag) {
        window.gtag('event', 'export_data', {
          format: selectedFormat,
          vehicles_count: stats.totalVehicles,
          records_count: stats.totalOilChanges
        });
      }
    } catch (error) {
      console.error('Export error:', error);
      toast.error('Failed to export data. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="data-export-page">
      <header className="export-header">
        <button className="back-btn" onClick={() => onNavigate('dashboard')}>
          ← Back
        </button>
        <h1>Export Your Data</h1>
      </header>

      <div className="export-container">
        {/* Statistics Card */}
        <div className="stats-card">
          <h3>📊 Export Summary</h3>
          <div className="stats-grid">
            <div className="stat-item">
              <span className="stat-label">Vehicles</span>
              <span className="stat-value">{stats.totalVehicles}</span>
            </div>
            <div className="stat-item">
              <span className="stat-label">Oil Changes</span>
              <span className="stat-value">{stats.totalOilChanges}</span>
            </div>
            <div className="stat-item full-width">
              <span className="stat-label">Date Range</span>
              <span className="stat-value small">{stats.dateRange}</span>
            </div>
          </div>
        </div>

        {/* Format Selection */}
        <div className="export-section">
          <h3>1. Choose Export Format</h3>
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
                  <small>Excel compatible, easy to analyze</small>
                </div>
              </div>
              <span className="format-badge">Most Popular</span>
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
                <span className="format-icon">{ }</span>
                <div className="format-details">
                  <strong>JSON</strong>
                  <small>Developer-friendly, structured data</small>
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
                  <strong>PDF Report</strong>
                  <small>Print-ready, professional format</small>
                </div>
              </div>
              {!user && <span className="format-badge pro">Premium</span>}
            </label>
          </div>
        </div>

        {/* Data Type Selection */}
        <div className="export-section">
          <h3>2. Select Data to Include</h3>
          <div className="data-type-options">
            <label className="checkbox-option">
              <input
                type="checkbox"
                checked={includeVehicles}
                onChange={(e) => setIncludeVehicles(e.target.checked)}
              />
              <div className="checkbox-content">
                <strong>Vehicle Information</strong>
                <small>Names, models, maintenance intervals</small>
              </div>
            </label>

            <label className="checkbox-option">
              <input
                type="checkbox"
                checked={includeOilChanges}
                onChange={(e) => setIncludeOilChanges(e.target.checked)}
              />
              <div className="checkbox-content">
                <strong>Oil Change History</strong>
                <small>Dates, odometer readings, notes</small>
              </div>
            </label>
          </div>
        </div>

        {/* Vehicle Selection */}
        <div className="export-section">
          <div className="section-header-with-actions">
            <h3>3. Select Vehicles</h3>
            <div className="selection-actions">
              <button
                className="btn-text"
                onClick={selectAllVehicles}
                disabled={selectedVehicleIds.length === vehicles.length}
              >
                Select All
              </button>
              <button
                className="btn-text"
                onClick={deselectAllVehicles}
                disabled={selectedVehicleIds.length === 0}
              >
                Clear All
              </button>
            </div>
          </div>

          {vehicles.length === 0 ? (
            <div className="empty-state-small">
              <p>No vehicles to export. Add some vehicles first!</p>
            </div>
          ) : (
            <div className="vehicle-selection-list">
              {vehicles.map(vehicle => {
                const vehicleChanges = oilChanges.filter(c => c.vehicleId === vehicle.id);
                const isSelected = selectedVehicleIds.includes(vehicle.id);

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
                        {vehicle.year && <span className="vehicle-year"> ({vehicle.year})</span>}
                      </div>
                      <div className="vehicle-selection-meta">
                        {vehicleChanges.length} oil change{vehicleChanges.length !== 1 ? 's' : ''}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* Export Actions */}
        <div className="export-actions">
          <button
            className="btn-secondary"
            onClick={() => onNavigate('dashboard')}
            disabled={exporting}
          >
            Cancel
          </button>
          <button
            className="btn-primary"
            onClick={handleExport}
            disabled={exporting || selectedVehicleIds.length === 0 || (!includeVehicles && !includeOilChanges)}
          >
            {exporting ? (
              <>
                <span className="spinner-small"></span>
                Exporting...
              </>
            ) : (
              <>
                📥 Export {selectedFormat.toUpperCase()}
              </>
            )}
          </button>
        </div>

        {/* Help Text */}
        <div className="export-help">
          <h4>💡 Tips:</h4>
          <ul>
            <li>CSV files can be opened in Excel, Google Sheets, or any spreadsheet app</li>
            <li>JSON format is perfect for importing into other apps or databases</li>
            <li>PDF reports can be saved or printed directly from your browser</li>
            <li>Your data stays private - exports are generated on your device</li>
          </ul>
        </div>
      </div>
    </div>
  );
}