import { useState } from 'react';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { ReminderType } from '../types';
import '../styles/ManageReminderTypes.css';

interface ManageReminderTypesProps {
    onNavigate: (page: any, vehicleId?: string) => void;
}

export default function ManageReminderTypes({ onNavigate }: ManageReminderTypesProps) {
    const { reminderTypes, loading, createCustomType, updateReminderType, deleteReminderType } = useReminderTypes();
    const [showAddModal, setShowAddModal] = useState(false);
    const [editingType, setEditingType] = useState<ReminderType | null>(null);
    const [deletingType, setDeletingType] = useState<ReminderType | null>(null);

    // Form state
    const [name, setName] = useState('');
    const [icon, setIcon] = useState('🔧');
    const [kmInterval, setKmInterval] = useState('');
    const [daysInterval, setDaysInterval] = useState('');

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();

        const km = kmInterval ? parseInt(kmInterval) : undefined;
        const days = daysInterval ? parseInt(daysInterval) : undefined;

        if (editingType) {
            await updateReminderType(editingType.id, {
                name,
                icon,
                defaultIntervalKm: km,
                defaultIntervalDays: days
            });
        } else {
            await createCustomType(name, icon, { km, days });
        }

        closeModal();
    };

    const openAddModal = () => {
        setEditingType(null);
        setName('');
        setIcon('🔧');
        setKmInterval('');
        setDaysInterval('');
        setShowAddModal(true);
    };

    const openEditModal = (type: ReminderType) => {
        setEditingType(type);
        setName(type.name);
        setIcon(type.icon || '🔧');
        setKmInterval(type.defaultIntervalKm?.toString() || '');
        setDaysInterval(type.defaultIntervalDays?.toString() || '');
        setShowAddModal(true);
    };

    const closeModal = () => {
        setShowAddModal(false);
        setEditingType(null);
    };

    const promptDelete = (type: ReminderType) => {
        setDeletingType(type);
    };

    const confirmDelete = async () => {
        if (deletingType) {
            await deleteReminderType(deletingType.id);
            setDeletingType(null);
        }
    };

    if (loading) {
        return <div className="loading-state"><div className="spinner"></div></div>;
    }

    return (
        <div className="manage-reminder-types">
            <header className="page-header">
                <button className="back-btn" onClick={() => onNavigate('dashboard')} aria-label="Go back">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M19 12H5M12 19l-7-7 7-7" />
                    </svg>
                </button>
                <h1>Reminder Types</h1>
            </header>

            <main className="page-content">
                <div className="types-list">
                    {reminderTypes.map(type => (
                        <div key={type.id} className="type-card" onClick={() => type.isCustom && openEditModal(type)}>
                            <div className="type-icon">{type.icon || '🔧'}</div>
                            <div className="type-info">
                                <h3>{type.name}</h3>
                                <p>
                                    {type.defaultIntervalKm?.toLocaleString()} km / {type.defaultIntervalDays} days
                                </p>
                                {!type.isCustom && <span className="badge-default">Default</span>}
                            </div>
                            {type.isCustom && (
                                <div className="type-actions">
                                    <button
                                        onClick={(e) => { e.stopPropagation(); openEditModal(type); }}
                                        className="btn-icon edit"
                                        data-testid="edit-btn"
                                        aria-label="Edit type"
                                    >
                                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                                        </svg>
                                    </button>
                                    <button
                                        onClick={(e) => { e.stopPropagation(); promptDelete(type); }}
                                        className="btn-icon delete"
                                        data-testid="delete-btn"
                                        aria-label="Delete type"
                                    >
                                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <polyline points="3 6 5 6 21 6"></polyline>
                                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                        </svg>
                                    </button>
                                </div>
                            )}
                        </div>
                    ))}
                </div>

                <button className="fab-add" onClick={openAddModal} aria-label="Add new type" data-testid="add-reminder-type-btn">
                    <span>+</span>
                </button>
            </main>

            {showAddModal && (
                <div className="modal-overlay" onClick={closeModal}>
                    <div className="modal-content" onClick={e => e.stopPropagation()}>
                        <h2>{editingType ? 'Edit Type' : 'New Type'}</h2>
                        <form onSubmit={handleSave}>
                            <div className="form-group">
                                <label>Name</label>
                                <input
                                    id="name"
                                    type="text"
                                    value={name}
                                    onChange={e => setName(e.target.value)}
                                    required
                                    placeholder="e.g., Coolant Flush"
                                    autoComplete="off"
                                />
                            </div>

                            <div className="form-group">
                                <label>Icon (Emoji)</label>
                                <input
                                    id="icon"
                                    type="text"
                                    value={icon}
                                    onChange={e => setIcon(e.target.value)}
                                    maxLength={2}
                                    placeholder="🔧"
                                />
                            </div>

                            <div className="form-row">
                                <div className="form-group">
                                    <label>Interval (km)</label>
                                    <input
                                        id="intervalKm"
                                        type="text"
                                        inputMode="numeric"
                                        pattern="[0-9]*"
                                        value={kmInterval}
                                        onChange={e => setKmInterval(e.target.value)}
                                        placeholder="5000"
                                    />
                                </div>
                                <div className="form-group">
                                    <label>Interval (days)</label>
                                    <input
                                        id="intervalDays"
                                        type="text"
                                        inputMode="numeric"
                                        pattern="[0-9]*"
                                        value={daysInterval}
                                        onChange={e => setDaysInterval(e.target.value)}
                                        placeholder="180"
                                    />
                                </div>
                            </div>

                            <div className="modal-actions">
                                <button type="button" onClick={closeModal} className="btn-secondary">Cancel</button>
                                <button type="submit" className="btn-primary">{editingType ? 'Save Changes' : 'Save Type'}</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {deletingType && (
                <div className="modal-overlay" onClick={() => setDeletingType(null)}>
                    <div className="modal-content" onClick={e => e.stopPropagation()}>
                        <h2>Delete "{deletingType.name}"?</h2>
                        <p style={{ marginBottom: '1.5rem', color: '#6b7280', lineHeight: '1.5' }}>
                            Existing maintenance records will remain but lose this category association.
                        </p>
                        <div className="modal-actions">
                            <button onClick={() => setDeletingType(null)} className="btn-secondary">Cancel</button>
                            <button
                                onClick={confirmDelete}
                                className="btn-primary"
                                style={{ background: '#ef4444' }}
                            >
                                Delete
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
