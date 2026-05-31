import { useState, useMemo } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useInspectionData } from '../hooks/useInspectionData';
import { InspectionLog, Page } from '../types';
import toast from 'react-hot-toast';
import '../styles/Checklist.css';

interface InspectionChecklistProps {
  onNavigate: (page: Page, vehicleId?: string) => void;
}

interface InspectionItem {
  id: string;
  category: string;
  label: string;
  description: string;
}

const INSPECTION_ITEMS: InspectionItem[] = [
  {
    id: 'oil-level',
    category: 'Fluids',
    label: 'Engine Oil Level',
    description: 'Check dipstick level and oil color',
  },
  {
    id: 'coolant-level',
    category: 'Fluids',
    label: 'Engine Coolant Level',
    description: 'Verify level is between Min and Max markers',
  },
  {
    id: 'brake-fluid',
    category: 'Fluids',
    label: 'Brake Fluid Level',
    description: 'Inspect reservoir fluid level and clarity',
  },
  {
    id: 'washer-fluid',
    category: 'Fluids',
    label: 'Windshield Washer Fluid',
    description: 'Top up with cleaning fluid if level is low',
  },

  {
    id: 'tire-pressure',
    category: 'Tires & Wheels',
    label: 'Tire Pressure',
    description: 'Check all 4 tires (and spare) using a gauge',
  },
  {
    id: 'tire-tread',
    category: 'Tires & Wheels',
    label: 'Tire Tread & Wear',
    description: 'Inspect for low tread depth or uneven wear patterns',
  },
  {
    id: 'lug-nuts',
    category: 'Tires & Wheels',
    label: 'Wheel Lug Nuts',
    description: 'Check that all bolts are present and tight',
  },

  {
    id: 'headlights',
    category: 'Lights & Visibility',
    label: 'Headlights & High Beams',
    description: 'Verify both operate without burnt-out bulbs',
  },
  {
    id: 'brake-lights',
    category: 'Lights & Visibility',
    label: 'Brake & Tail Lights',
    description: 'Ensure all indicator lights glow when pedal is pressed',
  },
  {
    id: 'signals',
    category: 'Lights & Visibility',
    label: 'Turn Signals & Hazards',
    description: 'Check operation of left/right bulbs and indicators',
  },
  {
    id: 'wipers',
    category: 'Lights & Visibility',
    label: 'Windshield Wipers',
    description: 'Inspect wiper blades for cracks, tears, or streaks',
  },

  {
    id: 'brakes-feel',
    category: 'Safety & Controls',
    label: 'Brake Pedal Feel',
    description: 'Ensure pedal feels firm, not spongy or sinking',
  },
  {
    id: 'horn',
    category: 'Safety & Controls',
    label: 'Horn Function',
    description: 'Give a quick honk to test sound output',
  },
  {
    id: 'emergency-kit',
    category: 'Safety & Controls',
    label: 'Emergency Equipment',
    description: 'Check for high-vis vest, warning triangle, and first-aid kit',
  },
];

export default function InspectionChecklist({ onNavigate }: InspectionChecklistProps) {
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const activeVehicleId = selectedVehicleId || vehicles[0]?.id.toString() || '';
  const {
    checkedItems,
    historyLogs,
    loading: inspectionLoading,
    saveCheckedItems,
    clearCheckedItems,
    addInspectionLog,
    deleteInspectionLog,
  } = useInspectionData(activeVehicleId);

  const handleToggleItem = async (itemId: string) => {
    if (!activeVehicleId) return;
    const newState = {
      ...checkedItems,
      [itemId]: !checkedItems[itemId],
    };

    try {
      await saveCheckedItems(newState);
    } catch (error) {
      console.error('Error saving inspection checklist state:', error);
      toast.error('Could not save checklist progress. Please try again.');
    }
  };

  const selectedVehicle = useMemo(() => {
    return vehicles.find((v) => v.id.toString() === activeVehicleId);
  }, [vehicles, activeVehicleId]);

  // Calculations
  const totalItemsCount = INSPECTION_ITEMS.length;
  const checkedItemsCount = useMemo(() => {
    return INSPECTION_ITEMS.filter((item) => checkedItems[item.id]).length;
  }, [checkedItems]);

  const progressPercent =
    totalItemsCount > 0 ? Math.round((checkedItemsCount / totalItemsCount) * 100) : 0;

  // Complete & log inspection audit
  const handleCompleteInspection = async () => {
    if (!activeVehicleId || !selectedVehicle) {
      toast.error('Please select a vehicle to complete the inspection.');
      return;
    }

    if (checkedItemsCount === 0) {
      toast.error('Check at least one item before logging completion.');
      return;
    }

    const logData: Omit<InspectionLog, 'userId'> = {
      id: crypto.randomUUID(),
      vehicleId: activeVehicleId,
      vehicleName: selectedVehicle.nickname,
      date: new Date(),
      itemCount: checkedItemsCount,
      totalItems: totalItemsCount,
    };

    try {
      await addInspectionLog(logData);
      await clearCheckedItems();
      toast.success(`Inspection completed & logged for ${selectedVehicle.nickname}!`);
    } catch (error) {
      console.error('Error completing inspection:', error);
      toast.error('Could not log inspection. Please try again.');
    }
  };

  const handleDeleteLog = async (logId: string) => {
    try {
      await deleteInspectionLog(logId);
      toast.success('Inspection log deleted.');
    } catch (error) {
      console.error('Error deleting inspection log:', error);
      toast.error('Could not delete inspection log. Please try again.');
    }
  };

  // Group items by category
  const groupedItems = useMemo(() => {
    const groups: Record<string, InspectionItem[]> = {};
    INSPECTION_ITEMS.forEach((item) => {
      if (!groups[item.category]) groups[item.category] = [];
      groups[item.category].push(item);
    });
    return groups;
  }, []);

  return (
    <div className="checklist-page-container">
      <header className="checklist-header">
        <button
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label="Back to Dashboard"
        >
          ← Back
        </button>
        <h1>Inspection Checklist</h1>
      </header>

      {vehiclesLoading || inspectionLoading ? (
        <div className="checklist-loading">
          <div className="spinner"></div>
          <p>Loading inspection tools...</p>
        </div>
      ) : vehicles.length === 0 ? (
        <div className="checklist-empty-state">
          <div className="empty-icon">🚗</div>
          <h2>No vehicles registered</h2>
          <p>Add a vehicle to your account to begin using safety checklist logs.</p>
          <button className="btn-primary" onClick={() => onNavigate('add-vehicle')}>
            Add Vehicle
          </button>
        </div>
      ) : (
        <>
          {/* Controls Panel */}
          <div className="checklist-controls-card">
            <div className="form-group select-vehicle-group">
              <label htmlFor="vehicle-select">Vehicle being inspected:</label>
              <select
                id="vehicle-select"
                value={activeVehicleId}
                onChange={(e) => setSelectedVehicleId(e.target.value)}
              >
                {vehicles.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>
                    {vehicle.nickname} {vehicle.model ? `(${vehicle.model})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="progress-summary-container">
              <div className="progress-bar-background">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${progressPercent}%` }}
                  data-testid="progress-fill"
                ></div>
              </div>
              <div className="progress-stats">
                <span className="progress-percentage">{progressPercent}% Done</span>
                <span className="progress-fraction">
                  {checkedItemsCount} / {totalItemsCount} checked
                </span>
              </div>
            </div>

            <button
              className="btn-complete-inspection"
              disabled={checkedItemsCount === 0}
              onClick={handleCompleteInspection}
            >
              Complete & Log Inspection
            </button>
          </div>

          {/* Checklist Sections */}
          <div className="checklist-items-container">
            {Object.entries(groupedItems).map(([category, items]) => (
              <div key={category} className="checklist-category-card">
                <h3>{category}</h3>
                <div className="checklist-group">
                  {items.map((item) => {
                    const isChecked = !!checkedItems[item.id];
                    return (
                      <label
                        key={item.id}
                        className={`checklist-item-row ${isChecked ? 'item-checked' : ''}`}
                        data-testid="checklist-row"
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleItem(item.id)}
                        />
                        <div className="checkbox-custom"></div>
                        <div className="item-text">
                          <span className="item-label">{item.label}</span>
                          <span className="item-desc">{item.description}</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* History Panel */}
          <div className="checklist-history-panel">
            <h2>Inspection Logs History</h2>
            <div className="history-logs-list">
              {historyLogs.length === 0 ? (
                <div className="empty-history-text">
                  <p>No logged inspections. Complete your first vehicle checklist above!</p>
                </div>
              ) : (
                historyLogs.map((log) => (
                  <div key={log.id} className="history-log-item" data-testid="history-log-row">
                    <div className="log-icon">📋</div>
                    <div className="log-details">
                      <h4>{log.vehicleName}</h4>
                      <span className="log-date">
                        {new Date(log.date).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <div className="log-stats-badge">
                        Checked: {log.itemCount} / {log.totalItems} items
                      </div>
                    </div>
                    <button
                      className="delete-log-btn"
                      onClick={() => handleDeleteLog(log.id)}
                      aria-label={`Delete log for ${log.vehicleName}`}
                    >
                      🗑️
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
