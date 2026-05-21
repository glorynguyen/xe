import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import * as React from 'react';
import InspectionChecklist from './InspectionChecklist';
import { useVehicles } from '../hooks/useVehicles';
import { useInspectionData } from '../hooks/useInspectionData';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { InspectionLog, Vehicle } from '../types';
import toast from 'react-hot-toast';

vi.mock('../hooks/useVehicles', () => ({
    useVehicles: vi.fn(),
}));

vi.mock('../hooks/useInspectionData', () => ({
    useInspectionData: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

describe('InspectionChecklist Page', () => {
    const mockNavigate = vi.fn();
    let checklistStateByVehicle: Record<string, Record<string, boolean>>;
    let inspectionLogs: InspectionLog[];
    const saveCheckedItemsMock = vi.fn();
    const clearCheckedItemsMock = vi.fn();
    const addInspectionLogMock = vi.fn();
    const deleteInspectionLogMock = vi.fn();

    const mockVehicles: Vehicle[] = [
        { id: 'v1', userId: 'u1', nickname: 'Civic', createdAt: new Date(), updatedAt: new Date() },
        { id: 'v2', userId: 'u1', nickname: 'RAV4', createdAt: new Date(), updatedAt: new Date() },
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        checklistStateByVehicle = {};
        inspectionLogs = [];
        vi.mocked(useVehicles).mockReturnValue({
            vehicles: mockVehicles,
            loading: false,
            addVehicle: vi.fn(),
            updateVehicle: vi.fn(),
            deleteVehicle: vi.fn(),
        });
        vi.mocked(useInspectionData).mockImplementation((vehicleId?: string) => {
            const [checkedItems, setCheckedItems] = React.useState<Record<string, boolean>>({});
            const [historyLogs, setHistoryLogs] = React.useState<InspectionLog[]>(inspectionLogs);

            React.useEffect(() => {
                setCheckedItems(vehicleId ? checklistStateByVehicle[vehicleId] || {} : {});
            }, [vehicleId]);

            const saveCheckedItems = async (nextCheckedItems: Record<string, boolean>) => {
                saveCheckedItemsMock(nextCheckedItems);
                if (vehicleId) {
                    checklistStateByVehicle[vehicleId] = nextCheckedItems;
                }
                setCheckedItems(nextCheckedItems);
            };

            const clearCheckedItems = async () => {
                clearCheckedItemsMock();
                if (vehicleId) {
                    checklistStateByVehicle[vehicleId] = {};
                }
                setCheckedItems({});
            };

            const addInspectionLog = async (log: Omit<InspectionLog, 'userId'>) => {
                addInspectionLogMock(log);
                inspectionLogs = [{ ...log, userId: 'u1' }, ...inspectionLogs];
                setHistoryLogs(inspectionLogs);
            };

            const deleteInspectionLog = async (logId: string) => {
                deleteInspectionLogMock(logId);
                inspectionLogs = inspectionLogs.filter(log => log.id !== logId);
                setHistoryLogs(inspectionLogs);
            };

            return {
                checkedItems,
                historyLogs,
                loading: false,
                saveCheckedItems,
                clearCheckedItems,
                addInspectionLog,
                deleteInspectionLog,
            };
        });
    });

    test('renders loading state', () => {
        vi.mocked(useVehicles).mockReturnValue({
            vehicles: [],
            loading: true,
            addVehicle: vi.fn(),
            updateVehicle: vi.fn(),
            deleteVehicle: vi.fn(),
        });
        render(<InspectionChecklist onNavigate={mockNavigate} />);
        expect(screen.getByText('Loading inspection tools...')).toBeInTheDocument();
    });

    test('renders empty state when no vehicles registered', () => {
        vi.mocked(useVehicles).mockReturnValue({
            vehicles: [],
            loading: false,
            addVehicle: vi.fn(),
            updateVehicle: vi.fn(),
            deleteVehicle: vi.fn(),
        });
        render(<InspectionChecklist onNavigate={mockNavigate} />);
        expect(screen.getByText('No vehicles registered')).toBeInTheDocument();
        
        const addBtn = screen.getByText('Add Vehicle');
        fireEvent.click(addBtn);
        expect(mockNavigate).toHaveBeenCalledWith('add-vehicle');
    });

    test('renders select dropdown, checklist categories, and items', () => {
        render(<InspectionChecklist onNavigate={mockNavigate} />);
        
        expect(screen.getByLabelText('Vehicle being inspected:')).toBeInTheDocument();
        expect(screen.getByText('Fluids')).toBeInTheDocument();
        expect(screen.getByText('Tires & Wheels')).toBeInTheDocument();
        expect(screen.getByText('Lights & Visibility')).toBeInTheDocument();
        expect(screen.getByText('Safety & Controls')).toBeInTheDocument();
        
        expect(screen.getByText('Engine Oil Level')).toBeInTheDocument();
        expect(screen.getByText('Tire Pressure')).toBeInTheDocument();
    });

    test('toggles checklist items and updates progress', async () => {
        render(<InspectionChecklist onNavigate={mockNavigate} />);

        // Starts at 0%
        expect(screen.getByText('0% Done')).toBeInTheDocument();
        expect(screen.getByText('0 / 14 checked')).toBeInTheDocument();
        
        // Button should be disabled initially
        const completeBtn = screen.getByText('Complete & Log Inspection');
        expect(completeBtn).toBeDisabled();

        // Check oil level
        const oilRow = screen.getByText('Engine Oil Level');
        fireEvent.click(oilRow);

        // Updates to 7% (1 of 14)
        await waitFor(() => {
            expect(screen.getByText('7% Done')).toBeInTheDocument();
            expect(screen.getByText('1 / 14 checked')).toBeInTheDocument();
            expect(completeBtn).not.toBeDisabled();
        });

        expect(saveCheckedItemsMock).toHaveBeenCalledWith({ 'oil-level': true });
    });

    test('reloads checked items state when vehicle selection changes', async () => {
        checklistStateByVehicle = {
            v1: { 'oil-level': true },
            v2: { 'tire-pressure': true }
        };

        render(<InspectionChecklist onNavigate={mockNavigate} />);

        // Default vehicle Civic (v1) should have oil level checked
        await waitFor(() => expect(screen.getByText('1 / 14 checked')).toBeInTheDocument());

        // Switch to RAV4 (v2)
        const selector = screen.getByLabelText('Vehicle being inspected:');
        fireEvent.change(selector, { target: { value: 'v2' } });

        // Should load RAV4 state (1 of 14 checked, tire-pressure)
        await waitFor(() => expect(screen.getByText('1 / 14 checked')).toBeInTheDocument());
    });

    test('completes and logs inspection audit', async () => {
        render(<InspectionChecklist onNavigate={mockNavigate} />);

        // Check tire pressure
        fireEvent.click(screen.getByText('Tire Pressure'));

        // Log completion
        const completeBtn = screen.getByText('Complete & Log Inspection');
        await waitFor(() => expect(completeBtn).not.toBeDisabled());
        fireEvent.click(completeBtn);

        // Check resets
        await waitFor(() => {
            expect(screen.getByText('0% Done')).toBeInTheDocument();
            expect(screen.getByText('0 / 14 checked')).toBeInTheDocument();
        });

        // Success message should trigger
        expect(toast.success).toHaveBeenCalledWith('Inspection completed & logged for Civic!');
        expect(addInspectionLogMock).toHaveBeenCalled();
        expect(clearCheckedItemsMock).toHaveBeenCalled();

        // Audit log exists in history list
        const logRow = screen.getByTestId('history-log-row');
        expect(logRow).toBeInTheDocument();
        expect(logRow).toHaveTextContent('Civic');
        expect(logRow).toHaveTextContent('Checked: 1 / 14 items');
    });

    test('deletes inspection logs from history list', async () => {
        inspectionLogs = [
            {
                id: 'log-1',
                userId: 'u1',
                vehicleId: 'v1',
                vehicleName: 'Civic',
                date: new Date(),
                itemCount: 14,
                totalItems: 14
            }
        ];

        render(<InspectionChecklist onNavigate={mockNavigate} />);

        // Should render list item
        expect(screen.getByTestId('history-log-row')).toBeInTheDocument();

        // Click delete
        const deleteBtn = screen.getByLabelText('Delete log for Civic');
        fireEvent.click(deleteBtn);

        // Removals trigger
        await waitFor(() => {
            expect(toast.success).toHaveBeenCalledWith('Inspection log deleted.');
            expect(screen.queryByTestId('history-log-row')).not.toBeInTheDocument();
        });
        expect(deleteInspectionLogMock).toHaveBeenCalledWith('log-1');
    });

    test('navigates back to dashboard when back button is clicked', () => {
        render(<InspectionChecklist onNavigate={mockNavigate} />);
        const backBtn = screen.getByLabelText('Back to Dashboard');
        fireEvent.click(backBtn);
        expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    });
});
