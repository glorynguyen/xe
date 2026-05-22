import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DataExport from './DataExport';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useAuth } from '../contexts/AuthContext';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';

vi.mock('../hooks/useVehicles', () => ({
    useVehicles: vi.fn(),
}));

vi.mock('../hooks/useMaintenanceRecords', () => ({
    useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useReminderTypes', () => ({
    useReminderTypes: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

describe('DataExport Page', () => {
    const mockNavigate = vi.fn();
    const mockAddVehicle = vi.fn();
    const mockAddMaintenanceRecord = vi.fn();
    
    const mockVehicles = [
        { id: 'v1', nickname: 'Civic', model: 'Honda', year: 2020, createdAt: new Date('2023-01-01'), oilChangeIntervalKm: 5000, oilChangeIntervalDays: 180 },
        { id: 'v2', nickname: 'F-150', model: 'Ford', year: 2022, createdAt: new Date('2023-02-01') }
    ];
    
    const mockRecords = [
        { id: 'r1', vehicleId: 'v1', reminderTypeId: 'type1', date: new Date('2023-05-01'), odometer: 10000, notes: 'Oil "change"', createdAt: new Date('2023-05-01') },
        { id: 'r2', vehicleId: 'v2', reminderTypeId: 'type2', date: new Date('2023-06-01'), odometer: 15000, notes: 'Tire rotation', createdAt: new Date('2023-06-01') }
    ];

    const mockReminderTypes = [
        { id: 'type1', name: 'Oil Change' },
        { id: 'type2', name: 'Tire Rotation' }
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, addVehicle: mockAddVehicle });
        (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: mockRecords, addMaintenanceRecord: mockAddMaintenanceRecord });
        (useReminderTypes as any).mockReturnValue({ reminderTypes: mockReminderTypes });
        (useAuth as any).mockReturnValue({ user: { email: 'test@example.com' } });
        
        globalThis.URL.createObjectURL = vi.fn(() => 'mock-url');
        globalThis.URL.revokeObjectURL = vi.fn();
    });

    const setupFileReaderMock = (result: string) => {
        const mockFileReader = {
            readAsText: vi.fn(function(this: any) {
                this.onload({ target: { result } });
            }),
            onload: null as any
        };
        vi.stubGlobal('FileReader', vi.fn(function() { return mockFileReader; }));
    };

    test('renders correctly and calculates stats', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        expect(screen.getByRole('heading', { name: 'Data Management' })).toBeInTheDocument();
        // Use getAllByText and check the counts
        const counts = screen.getAllByText('2');
        expect(counts.length).toBeGreaterThanOrEqual(2); // Vehicles and Records count
        expect(screen.getByText('May 1, 2023 - Jun 1, 2023')).toBeInTheDocument(); // Date range
    });

    test('toggles vehicle selection and updates stats', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        const civicLabel = screen.getByText('Civic').closest('label')!;
        const civicCheckbox = civicLabel.querySelector('input[type="checkbox"]')! as HTMLInputElement;
        
        fireEvent.click(civicCheckbox);
        expect(civicCheckbox.checked).toBe(false);
        
        // After deselecting Civic, we should have 1 vehicle and 1 record (from F-150)
        const counts = screen.getAllByText('1');
        expect(counts.length).toBeGreaterThanOrEqual(2); 
    });

    test('selects and deselects all vehicles', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('Clear All'));
        
        const vehicleCheckboxes = screen.getAllByRole('checkbox').filter(cb => cb.closest('.vehicle-selection-item'));
        expect(vehicleCheckboxes.every(cb => !(cb as HTMLInputElement).checked)).toBe(true);
        
        fireEvent.click(screen.getByText('Select All'));
        expect(vehicleCheckboxes.every(cb => (cb as HTMLInputElement).checked)).toBe(true);
    });

    test('exports to CSV with various data combinations', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        
        fireEvent.click(screen.getByLabelText(/CSV/i));
        fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
        
        await waitFor(() => {
            expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('successfully as CSV'));
        });

        // Test with only vehicles
        fireEvent.click(screen.getByLabelText('Maintenance History'));
        fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
        await waitFor(() => expect(toast.success).toHaveBeenCalled());

        // Test with only records
        fireEvent.click(screen.getByLabelText('Vehicles')); // Check vehicles back
        fireEvent.click(screen.getByLabelText('Vehicles')); // Uncheck vehicles
        fireEvent.click(screen.getByLabelText('Maintenance History')); // Check records
        fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
    });

    test('exports to JSON', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByLabelText(/JSON/i));
        fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));
        
        await waitFor(() => {
            expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('successfully as JSON'));
        });
    });

    test('exports to PDF (HTML)', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByLabelText(/PDF/i));
        fireEvent.click(screen.getByRole('button', { name: /Export PDF/i }));
        
        await waitFor(() => {
            expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('successfully as HTML'));
        });
    });

    test('exports scheduled maintenance reminders to calendar ICS', async () => {
        const createObjectURL = vi.fn((_blob: Blob) => 'mock-calendar-url');
        globalThis.URL.createObjectURL = createObjectURL;

        render(<DataExport onNavigate={mockNavigate} />);

        fireEvent.click(screen.getByLabelText(/Calendar/i));
        fireEvent.click(screen.getByRole('button', { name: /Export ICS/i }));

        await waitFor(() => {
            expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('successfully as ICS'));
        });

        const exportedBlob = createObjectURL.mock.calls[0][0] as Blob;
        expect(exportedBlob.type).toBe('text/calendar;charset=utf-8;');
        await expect(exportedBlob.text()).resolves.toContain('BEGIN:VCALENDAR');
        await expect(exportedBlob.text()).resolves.toContain('Civic: Oil Change');
    });

    test('shows a clear error when calendar export has no scheduled reminders', async () => {
        (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: [], addMaintenanceRecord: mockAddMaintenanceRecord });
        const createObjectURL = vi.fn(() => 'mock-url');
        globalThis.URL.createObjectURL = createObjectURL;

        render(<DataExport onNavigate={mockNavigate} />);

        fireEvent.click(screen.getByLabelText(/Calendar/i));
        fireEvent.click(screen.getByRole('button', { name: /Export ICS/i }));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('No scheduled maintenance reminders to export');
        });
        expect(createObjectURL).not.toHaveBeenCalled();
    });

    test('calendar export stays available even when data type checkboxes are unchecked', () => {
        render(<DataExport onNavigate={mockNavigate} />);

        fireEvent.click(screen.getByLabelText('Vehicles'));
        fireEvent.click(screen.getByLabelText('Maintenance History'));
        expect(screen.getByRole('button', { name: /Export CSV/i })).toBeDisabled();

        fireEvent.click(screen.getByLabelText(/Calendar/i));

        expect(screen.getByLabelText('Vehicles')).toBeDisabled();
        expect(screen.getByLabelText('Maintenance History')).toBeDisabled();
        expect(screen.getByRole('button', { name: /Export ICS/i })).toBeEnabled();
    });

    test('handles successful JSON import (vehicles and records)', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        
        const importData = {
            vehicles: [{ nickname: 'Imported Car' }],
            maintenanceRecords: [{ vehicleName: 'Civic', notes: 'New Record' }]
        };
        setupFileReaderMock(JSON.stringify(importData));

        const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
        fireEvent.change(fileInput, { target: { files: [new File([], 'test.json')] } });

        const importBtn = screen.getByRole('button', { name: /^Import$/i });
        fireEvent.click(importBtn);

        await waitFor(() => {
            expect(mockAddVehicle).toHaveBeenCalled();
            expect(mockAddMaintenanceRecord).toHaveBeenCalled();
            expect(toast.success).toHaveBeenCalledWith('Data imported successfully');
        });
    });

    test('handles invalid JSON or missing data on import', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        
        // Invalid JSON
        setupFileReaderMock('invalid');
        const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
        fireEvent.change(fileInput, { target: { files: [new File([], 'test.json')] } });
        const importBtn = screen.getByRole('button', { name: /^Import$/i });
        fireEvent.click(importBtn);
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Invalid JSON format')));

        // Missing fields
        setupFileReaderMock('{}');
        fireEvent.click(importBtn);
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Invalid JSON format')));
    });

    test('handles navigation and cancel', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByText('← Back'));
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
        
        fireEvent.click(screen.getByText('Cancel'));
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });

    test('handles export error', async () => {
        globalThis.URL.createObjectURL = vi.fn(() => { throw new Error('Fail'); });
        render(<DataExport onNavigate={mockNavigate} />);
        fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to export data'));
    });

    test('handles empty state and guest user', () => {
        (useVehicles as any).mockReturnValue({ vehicles: [], addVehicle: mockAddVehicle });
        (useAuth as any).mockReturnValue({ user: null });
        render(<DataExport onNavigate={mockNavigate} />);
        expect(screen.getByText('No vehicles to export.')).toBeInTheDocument();
        expect(screen.getByText('No data')).toBeInTheDocument();
    });

    test('handles hidden import process (Cypress support)', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        
        setupFileReaderMock('{"vehicles":[]}');
        const hiddenInput = document.getElementById('import-file-test') as HTMLInputElement;
        fireEvent.change(hiddenInput, { target: { files: [new File([], 'test.json')] } });
        
        // The hidden button has no class and is inside a display: none div
        const buttons = screen.getAllByRole('button', { name: /^Import$/i, hidden: true });
        const hiddenBtn = buttons.find(btn => !btn.className.includes('btn-primary'))!;
        fireEvent.click(hiddenBtn);
        
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
    });

    test('shows error when importing without file', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        const buttons = screen.getAllByRole('button', { name: /^Import$/i, hidden: true });
        const hiddenBtn = buttons.find(btn => !btn.className.includes('btn-primary'))!;
        fireEvent.click(hiddenBtn);
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Please select a file first'));
    });

    test('triggers file input click when Select JSON File is clicked', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        const selectBtn = screen.getByText('Select JSON File');
        
        // We can't easily test the file picker opening, but we can check if it doesn't crash
        fireEvent.click(selectBtn);
    });

    test('handles null file selection', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
        
        fireEvent.change(fileInput, { target: { files: [] } });
        expect(screen.getByText('Select JSON File')).toBeInTheDocument();
    });

    test('format selection radio buttons', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        
        const csvRadio = screen.getByLabelText(/CSV/i);
        const jsonRadio = screen.getByLabelText(/JSON/i);
        const pdfRadio = screen.getByLabelText(/PDF/i);
        const calendarRadio = screen.getByLabelText(/Calendar/i);
        
        fireEvent.click(jsonRadio);
        expect(jsonRadio).toBeChecked();
        
        fireEvent.click(pdfRadio);
        expect(pdfRadio).toBeChecked();
        
        fireEvent.click(csvRadio);
        expect(csvRadio).toBeChecked();

        fireEvent.click(calendarRadio);
        expect(calendarRadio).toBeChecked();
    });

    test('data type checkboxes', () => {
        render(<DataExport onNavigate={mockNavigate} />);
        
        const vehiclesCheckbox = screen.getByLabelText('Vehicles') as HTMLInputElement;
        const historyCheckbox = screen.getByLabelText('Maintenance History') as HTMLInputElement;
        
        fireEvent.click(vehiclesCheckbox);
        expect(vehiclesCheckbox.checked).toBe(false);
        
        fireEvent.click(historyCheckbox);
        expect(historyCheckbox.checked).toBe(false);
    });
});
