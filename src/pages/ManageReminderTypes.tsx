import { useState } from 'react';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicles } from '../hooks/useVehicles';
import { ReminderType, Page } from '../types';
import '../styles/ManageReminderTypes.css';

interface ManageReminderTypesProps {
    onNavigate: (page: Page, vehicleId?: string, oilChangeId?: string, reminderTypeId?: string) => void;
}

export default function ManageReminderTypes({ onNavigate }: ManageReminderTypesProps) {
    const { reminderTypes, loading, createCustomType, updateReminderType, deleteReminderType } = useReminderTypes();
    const { vehicles, loading: vehiclesLoading } = useVehicles();
    const [showAddModal, setShowAddModal] = useState(false);
    const [editingType, setEditingType] = useState<ReminderType | null>(null);
    const [deletingType, setDeletingType] = useState<ReminderType | null>(null);

    // Form state
    const [name, setName] = useState('');
    const [icon, setIcon] = useState('🔧');
    const [kmInterval, setKmInterval] = useState('');
    const [daysInterval, setDaysInterval] = useState('');
    const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');

    const resetForm = () => {
        setName('');
        setIcon('🔧');
        setKmInterval('');
        setDaysInterval('');
        setSelectedVehicleId('');
    };

    const handleAdd = async () => {
        if (!name.trim()) return;
        
        await createCustomType(name, icon, {
            km: kmInterval ? parseInt(kmInterval) : undefined,
            days: daysInterval ? parseInt(daysInterval) : undefined,
            vehicleId: selectedVehicleId || undefined
        });
        
        setShowAddModal(false);
        resetForm();
    };

    const handleUpdate = async () => {
        if (!editingType || !name.trim()) return;

        await updateReminderType(editingType.id, {
            name,
            icon,
            vehicleId: selectedVehicleId || undefined,
            defaultIntervalKm: kmInterval ? parseInt(kmInterval) : undefined,
            defaultIntervalDays: daysInterval ? parseInt(daysInterval) : undefined
        });

        setEditingType(null);
        resetForm();
    };

    const handleDelete = async () => {
        if (!deletingType) return;
        await deleteReminderType(deletingType.id);
        setDeletingType(null);
    };

    const openEdit = (type: ReminderType) => {
        setEditingType(type);
        setName(type.name);
        setIcon(type.icon || '🔧');
        setKmInterval(type.defaultIntervalKm?.toString() || '');
        setDaysInterval(type.defaultIntervalDays?.toString() || '');
        setSelectedVehicleId(type.vehicleId || '');
    };

    if (loading || vehiclesLoading) return <div className="manage-reminder-types"><p>Loading...</p></div>;

    return (
        <div className="manage-reminder-types">
            <header className="page-header">
                <button className="back-btn" onClick={() => onNavigate('dashboard')}>
                    ← Back
                </button>
                <h1>Maintenance Types</h1>
                <button 
                    className="btn-primary" 
                    onClick={() => setShowAddModal(true)}
                    data-testid="add-reminder-type-btn"
                >
                    + New Type
                </button>
            </header>

            <div className="types-list">
                {reminderTypes.map(type => (
                    <div key={type.id} className="type-card">
                        <div className="type-icon">{type.icon || '🔧'}</div>
                        <div className="type-info">
                            <div className="type-name">
                                {type.name}
                                {!type.isCustom && <span className="badge">System</span>}
                                {type.vehicleId && (
                                    <span className="badge vehicle">
                                        {vehicles.find(v => v.id === type.vehicleId)?.nickname || 'Vehicle'}
                                    </span>
                                )}
                            </div>
                            <div className="type-intervals">
                                {type.defaultIntervalKm ? `${type.defaultIntervalKm.toLocaleString()} km` : 'No km interval'}
                                {' / '}
                                {type.defaultIntervalDays ? `${type.defaultIntervalDays} days` : 'No day interval'}
                            </div>
                        </div>
                        <div className="type-actions">
                            <button 
                                className="btn-icon" 
                                onClick={() => openEdit(type)}
                                data-testid="edit-btn"
                            >✏️</button>
                            {type.isCustom && (
                                <button 
                                    className="btn-icon delete" 
                                    onClick={() => setDeletingType(type)}
                                    data-testid="delete-btn"
                                >🗑️</button>
                            )}
                        </div>
                    </div>
                ))}
            </div>

            {/* Add/Edit Modal */}
            {(showAddModal || editingType) && (
                <div className="modal-overlay" onClick={() => { setShowAddModal(false); setEditingType(null); resetForm(); }}>
                    <div className="modal-content" onClick={e => e.stopPropagation()}>
                        <h3>{editingType ? 'Edit Type' : 'Add New Maintenance Type'}</h3>
                        
                        <div className="form-group">
                            <label htmlFor="name">Name</label>
                            <input 
                                type="text" 
                                id="name"
                                value={name} 
                                onChange={e => setName(e.target.value)} 
                                placeholder="e.g., Brake Fluid"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="icon">Icon (Emoji)</label>
                            <input 
                                type="text" 
                                id="icon"
                                value={icon} 
                                onChange={e => setIcon(e.target.value)} 
                                placeholder="🔧"
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="vehicle">Specific Vehicle (Optional)</label>
                            <select 
                                id="vehicle"
                                value={selectedVehicleId} 
                                onChange={e => setSelectedVehicleId(e.target.value)}
                                className="form-select"
                            >
                                <option value="">All Vehicles (Global)</option>
                                {vehicles.map(v => (
                                    <option key={v.id} value={v.id}>{v.nickname}</option>
                                ))}
                            </select>
                            <small>If selected, this type will only appear for this vehicle.</small>
                        </div>

                        <div className="form-grid">
                            <div className="form-group">
                                <label htmlFor="intervalKm">Default KM</label>
                                <input 
                                    type="number" 
                                    id="intervalKm"
                                    value={kmInterval} 
                                    onChange={e => setKmInterval(e.target.value)} 
                                    placeholder="10000"
                                />
                            </div>
                            <div className="form-group">
                                <label htmlFor="intervalDays">Default Days</label>
                                <input 
                                    type="number" 
                                    id="intervalDays"
                                    value={daysInterval} 
                                    onChange={e => setDaysInterval(e.target.value)} 
                                    placeholder="365"
                                />
                            </div>
                        </div>

                        <div className="modal-actions">
                            <button className="btn-secondary" onClick={() => { setShowAddModal(false); setEditingType(null); resetForm(); }}>
                                Cancel
                            </button>
                            <button className="btn-primary" onClick={editingType ? handleUpdate : handleAdd}>
                                {editingType ? 'Save Changes' : 'Save Type'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Delete Confirm */}
            {deletingType && (
                <div className="modal-overlay" onClick={() => setDeletingType(null)}>
                    <div className="modal-content" onClick={e => e.stopPropagation()}>
                        <h3>Delete Type?</h3>
                        <p>Are you sure you want to delete "{deletingType.name}"? This will not delete existing records but will remove the reminder type.</p>
                        <div className="modal-actions">
                            <button className="btn-secondary" onClick={() => setDeletingType(null)}>Cancel</button>
                            <button className="btn-danger" onClick={handleDelete}>Delete</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
