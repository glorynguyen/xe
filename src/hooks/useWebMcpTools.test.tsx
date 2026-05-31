import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { useWebMcpTools } from './useWebMcpTools';
import { MaintenanceRecord, ReminderType, Vehicle } from '../types';

const vehicles: Vehicle[] = [
  {
    id: 'vehicle-1',
    userId: 'user-1',
    nickname: 'Family Car',
    model: 'Toyota Camry',
    year: 2021,
    currentOdometer: 42000,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  },
];

const reminderTypes: ReminderType[] = [
  {
    id: 'oil-change',
    name: 'Oil Change',
    icon: 'oil',
    isCustom: false,
    defaultIntervalKm: 5000,
    defaultIntervalDays: 180,
  },
];

const maintenanceRecords: MaintenanceRecord[] = [
  {
    id: 'record-1',
    vehicleId: 'vehicle-1',
    userId: 'user-1',
    reminderTypeId: 'oil-change',
    date: new Date('2025-01-01'),
    odometer: 37000,
    createdAt: new Date('2025-01-01'),
  },
];

function WebMcpHarness() {
  useWebMcpTools({
    currentPage: 'dashboard',
    vehicles,
    maintenanceRecords,
    reminderTypes,
    loading: false,
    signedIn: true,
    onNavigate: vi.fn(),
  });

  return null;
}

describe('useWebMcpTools', () => {
  afterEach(() => {
    navigator.modelContext = undefined;
  });

  test('registers WebMCP tools with dashboard data', async () => {
    const registerTool = vi.fn();
    const unregisterTool = vi.fn();
    navigator.modelContext = {
      registerTool,
      unregisterTool,
    };

    const { unmount } = render(<WebMcpHarness />);

    await waitFor(() => {
      expect(registerTool).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'oilreminder_get_dashboard_summary' }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    const dashboardTool = registerTool.mock.calls
      .map((call) => call[0] as ModelContextTool)
      .find((tool) => tool.name === 'oilreminder_get_dashboard_summary');

    const summary = await dashboardTool?.execute({});
    expect(summary).toEqual(
      expect.objectContaining({
        app: 'OilReminder',
        vehicleCount: 1,
        maintenanceRecordCount: 1,
      }),
    );

    unmount();
    expect(unregisterTool).toHaveBeenCalledWith('oilreminder_get_dashboard_summary');
  });
});
