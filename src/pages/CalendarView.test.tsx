import { render, screen, fireEvent } from '@testing-library/react';
import CalendarView from './CalendarView';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { Vehicle, MaintenanceRecord, ReminderType } from '../types';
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

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

describe('CalendarView Page', () => {
    const mockNavigate = vi.fn();
    const mockAddVehicle = vi.fn(async () => undefined);
    const mockUpdateVehicle = vi.fn(async () => undefined);
    const mockDeleteVehicle = vi.fn(async () => undefined);
    const mockAddMaintenanceRecord = vi.fn(async () => undefined);
    const mockUpdateMaintenanceRecord = vi.fn(async () => undefined);
    const mockDeleteMaintenanceRecord = vi.fn(async () => undefined);
    const mockGetLastMaintenanceRecord = vi.fn(async () => null);
    const mockCreateCustomType = vi.fn(async () => 'oil-change');
    const mockUpdateReminderType = vi.fn(async () => undefined);
    const mockDeleteReminderType = vi.fn(async () => undefined);
    
    // We will freeze date to 2026-05-20 for testing consistency
    const systemDate = new Date('2026-05-20T12:00:00Z');

    const mockVehicles: Vehicle[] = [
        { 
          id: 'v1', 
          userId: 'u1', 
          nickname: 'Civic', 
          createdAt: new Date(), 
          updatedAt: new Date(),
          reminderIntervals: {
            'oil-change': { km: 5000, days: 30 }
          }
        }
    ];

    const mockRecords: MaintenanceRecord[] = [
        { 
          id: 'r1', 
          vehicleId: 'v1', 
          userId: 'u1', 
          reminderTypeId: 'oil-change', 
          date: new Date('2026-05-10T12:00:00Z'), 
          odometer: 10000, 
          createdAt: new Date() 
        }
    ];

    const mockReminderTypes: ReminderType[] = [
        { id: 'oil-change', name: 'Oil Change', icon: '🛢️', isCustom: false }
    ];

    const getVehiclesHookValue = (vehicles: Vehicle[] = mockVehicles, loading = false): ReturnType<typeof useVehicles> => ({
        vehicles,
        loading,
        addVehicle: mockAddVehicle,
        updateVehicle: mockUpdateVehicle,
        deleteVehicle: mockDeleteVehicle,
    });

    const getMaintenanceRecordsHookValue = (
        maintenanceRecords: MaintenanceRecord[] = mockRecords,
        loading = false
    ): ReturnType<typeof useMaintenanceRecords> => ({
        maintenanceRecords,
        loading,
        addMaintenanceRecord: mockAddMaintenanceRecord,
        updateMaintenanceRecord: mockUpdateMaintenanceRecord,
        deleteMaintenanceRecord: mockDeleteMaintenanceRecord,
        getLastMaintenanceRecord: mockGetLastMaintenanceRecord,
    });

    const getReminderTypesHookValue = (
        reminderTypes: ReminderType[] = mockReminderTypes,
        loading = false
    ): ReturnType<typeof useReminderTypes> => ({
        reminderTypes,
        loading,
        createCustomType: mockCreateCustomType,
        updateReminderType: mockUpdateReminderType,
        deleteReminderType: mockDeleteReminderType,
    });

    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.setSystemTime(systemDate);

        vi.mocked(useVehicles).mockReturnValue(getVehiclesHookValue());
        vi.mocked(useMaintenanceRecords).mockReturnValue(getMaintenanceRecordsHookValue());
        vi.mocked(useReminderTypes).mockReturnValue(getReminderTypesHookValue());

        globalThis.URL.createObjectURL = vi.fn(() => 'mock-url');
        globalThis.URL.revokeObjectURL = vi.fn();
    });

    test('renders loading state', () => {
        vi.mocked(useVehicles).mockReturnValue(getVehiclesHookValue([], true));
        render(<CalendarView onNavigate={mockNavigate} />);
        expect(screen.getByText('Loading maintenance schedule...')).toBeInTheDocument();
    });

    test('renders correct current month title and weekday headers', () => {
        render(<CalendarView onNavigate={mockNavigate} />);
        expect(screen.getByText('May 2026')).toBeInTheDocument();
        expect(screen.getByText('Sun')).toBeInTheDocument();
        expect(screen.getByText('Mon')).toBeInTheDocument();
        expect(screen.getByText('Tue')).toBeInTheDocument();
        expect(screen.getByText('Wed')).toBeInTheDocument();
        expect(screen.getByText('Thu')).toBeInTheDocument();
        expect(screen.getByText('Fri')).toBeInTheDocument();
        expect(screen.getByText('Sat')).toBeInTheDocument();
    });

    test('navigates next and previous months', () => {
        render(<CalendarView onNavigate={mockNavigate} />);
        
        // Next Month
        const nextBtn = screen.getByLabelText('Next Month');
        fireEvent.click(nextBtn);
        expect(screen.getByText('June 2026')).toBeInTheDocument();

        // Prev Month
        const prevBtn = screen.getByLabelText('Previous Month');
        fireEvent.click(prevBtn);
        expect(screen.getByText('May 2026')).toBeInTheDocument();

        // Jump to Today
        fireEvent.click(nextBtn); // Go to June
        const todayBtn = screen.getByText('Today');
        fireEvent.click(todayBtn);
        expect(screen.getByText('May 2026')).toBeInTheDocument();
    });

    test('calculates and renders due reminder on correct day cell', () => {
        // Civic last oil change was May 10, 2026.
        // Interval is 30 days.
        // Odometer is not calculated to trigger early, so it's strictly due on June 9, 2026 (May 10 + 30 days).
        render(<CalendarView onNavigate={mockNavigate} />);

        // Switch to June 2026 where the task is due
        const nextBtn = screen.getByLabelText('Next Month');
        fireEvent.click(nextBtn);

        // Find cell for June 9
        const cell = screen.getByLabelText('Day 9, 1 reminders');
        expect(cell).toBeInTheDocument();
        expect(cell).toHaveTextContent('Civic');
    });

    test('filters list by selected calendar day cell click', () => {
        render(<CalendarView onNavigate={mockNavigate} />);

        // Civic oil change is due June 9, 2026.
        const nextBtn = screen.getByLabelText('Next Month');
        fireEvent.click(nextBtn);

        // Click day 9
        const cell = screen.getByLabelText('Day 9, 1 reminders');
        fireEvent.click(cell);

        // Header updates
        expect(screen.getByText('Reminders for Tuesday, June 9, 2026')).toBeInTheDocument();

        // List item should exist
        const items = screen.getAllByTestId('schedule-item');
        expect(items.length).toBe(1);
        expect(items[0]).toHaveTextContent('Oil Change');
        expect(items[0]).toHaveTextContent('Civic');
    });

    test('navigates back to dashboard on back button click', () => {
        render(<CalendarView onNavigate={mockNavigate} />);
        const backBtn = screen.getByLabelText('Back to Dashboard');
        fireEvent.click(backBtn);
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });

    test('quick actions trigger page navigations correctly', () => {
        render(<CalendarView onNavigate={mockNavigate} />);
        
        // Go to June
        const nextBtn = screen.getByLabelText('Next Month');
        fireEvent.click(nextBtn);

        // Click '+ Record' button
        const addBtn = screen.getByText('+ Record');
        fireEvent.click(addBtn);
        expect(mockNavigate).toHaveBeenCalledWith('add-maintenance-record', 'v1', undefined, 'oil-change');

        // Click 'View Detail' button
        const detailBtn = screen.getByText('View Detail');
        fireEvent.click(detailBtn);
        expect(mockNavigate).toHaveBeenCalledWith('vehicle-detail', 'v1');
    });

    test('exports schedule as an ICS calendar file', async () => {
        const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

        render(<CalendarView onNavigate={mockNavigate} />);

        fireEvent.click(screen.getByRole('button', { name: 'Export Calendar' }));

        expect(globalThis.URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
        expect(clickSpy).toHaveBeenCalled();
        expect(toast.success).toHaveBeenCalledWith('Maintenance calendar exported');

        clickSpy.mockRestore();
    });
});
