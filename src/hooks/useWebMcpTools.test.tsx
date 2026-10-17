import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, Mock, test, vi } from 'vitest';
import { useWebMcpTools } from './useWebMcpTools';
import { MaintenanceRecord, Page, ReminderType, Vehicle } from '../types';
import {
  getScheduledMaintenanceReminders,
  ScheduledMaintenanceReminder,
} from '../services/maintenanceSchedule';

vi.mock('../services/maintenanceSchedule', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/maintenanceSchedule')>();
  return {
    ...actual,
    getScheduledMaintenanceReminders: vi.fn(actual.getScheduledMaintenanceReminders),
  };
});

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

describe('useWebMcpTools tool behavior', () => {
  const fleet: Vehicle[] = [
    { ...vehicles[0], id: 'v-overdue', nickname: 'Family Car', model: 'Toyota Camry', year: 2021 },
    {
      ...vehicles[0],
      id: 'v-upcoming',
      nickname: 'Weekend Ride',
      model: 'Honda Civic',
      year: 2019,
    },
    { ...vehicles[0], id: 'v-ok', nickname: 'Work Truck', model: undefined, year: 2015 },
  ];

  const tireRotation: ReminderType = {
    id: 'tires',
    name: 'Tire Rotation',
    icon: 'tire',
    isCustom: true,
    defaultIntervalKm: 10000,
    defaultIntervalDays: 365,
  };

  const reminder = (
    vehicle: Vehicle,
    reminderType: ReminderType,
    flags: Pick<ScheduledMaintenanceReminder, 'isOverdue' | 'isUpcoming'>,
  ): ScheduledMaintenanceReminder => ({
    vehicle,
    reminderType,
    dueDate: new Date('2026-01-15T00:00:00Z'),
    daysRemaining: flags.isOverdue ? -5 : 10,
    nextOdometer: 50000,
    kmRemaining: flags.isOverdue ? -200 : 800,
    ...flags,
  });

  const scheduled: ScheduledMaintenanceReminder[] = [
    reminder(fleet[0], reminderTypes[0], { isOverdue: true, isUpcoming: false }),
    reminder(fleet[1], tireRotation, { isOverdue: false, isUpcoming: true }),
    reminder(fleet[2], reminderTypes[0], { isOverdue: false, isUpcoming: false }),
  ];

  let registerTool: Mock<ModelContext['registerTool']>;
  let unregisterTool: Mock<NonNullable<ModelContext['unregisterTool']>>;
  let onNavigate: Mock<Parameters<typeof useWebMcpTools>[0]['onNavigate']>;

  function Harness({
    loading = false,
    currentPage = 'dashboard' as Page,
  }: {
    loading?: boolean;
    currentPage?: Page;
  }) {
    useWebMcpTools({
      currentPage,
      vehicles: fleet,
      maintenanceRecords: [
        { ...maintenanceRecords[0], vehicleId: 'v-overdue' },
        { ...maintenanceRecords[0], id: 'record-2', vehicleId: 'v-overdue' },
      ],
      reminderTypes: [reminderTypes[0], tireRotation],
      loading,
      signedIn: false,
      onNavigate,
    });
    return null;
  }

  const getTool = (name: string) => {
    const tool = registerTool.mock.calls
      .map((call) => call[0] as ModelContextTool)
      .find((t) => t.name === name);
    if (!tool) throw new Error(`Tool ${name} was not registered`);
    return tool;
  };

  const search = async (input: Record<string, unknown>) => {
    const result = (await getTool('oilreminder_search_vehicles').execute(input)) as {
      vehicles: { id: string }[];
    };
    return result.vehicles.map((v) => v.id);
  };

  beforeEach(() => {
    registerTool = vi.fn<ModelContext['registerTool']>();
    unregisterTool = vi.fn<NonNullable<ModelContext['unregisterTool']>>();
    onNavigate = vi.fn();
    navigator.modelContext = { registerTool, unregisterTool };
    vi.mocked(getScheduledMaintenanceReminders).mockReturnValue(scheduled);
  });

  afterEach(() => {
    navigator.modelContext = undefined;
    vi.mocked(getScheduledMaintenanceReminders).mockReset();
  });

  test('does not register tools when WebMCP is unavailable', () => {
    navigator.modelContext = undefined;
    expect(() => render(<Harness />)).not.toThrow();
  });

  test('does not register tools while data is loading', () => {
    render(<Harness loading />);
    expect(registerTool).not.toHaveBeenCalled();
  });

  test('registers all four tools', () => {
    render(<Harness />);
    expect(registerTool.mock.calls.map((call) => (call[0] as ModelContextTool).name)).toEqual([
      'oilreminder_get_dashboard_summary',
      'oilreminder_search_vehicles',
      'oilreminder_open_page',
      'oilreminder_open_vehicle',
    ]);
  });

  test('dashboard summary reports counts, reminder types and next due items', async () => {
    render(<Harness currentPage="calendar" />);

    const summary = await getTool('oilreminder_get_dashboard_summary').execute({});

    expect(summary).toEqual(
      expect.objectContaining({
        currentPage: 'calendar',
        signedIn: false,
        vehicleCount: 3,
        maintenanceRecordCount: 2,
        overdueCount: 1,
        upcomingCount: 1,
      }),
    );
    const { reminderTypes: types, nextDue } = summary as {
      reminderTypes: { id: string; isCustom: boolean }[];
      nextDue: Record<string, unknown>[];
    };
    expect(types).toEqual([
      expect.objectContaining({ id: 'oil-change', isCustom: false }),
      expect.objectContaining({ id: 'tires', isCustom: true }),
    ]);
    expect(nextDue[0]).toEqual({
      vehicleId: 'v-overdue',
      vehicleNickname: 'Family Car',
      maintenanceType: 'Oil Change',
      dueDate: '2026-01-15',
      daysRemaining: -5,
      isOverdue: true,
      nextOdometer: 50000,
      kmRemaining: -200,
    });
  });

  test('search returns vehicle summaries with next-due status', async () => {
    render(<Harness />);

    const result = (await getTool('oilreminder_search_vehicles').execute({})) as {
      vehicles: {
        id: string;
        maintenanceRecordCount: number;
        nextDue: { status: string; dueDate: string } | null;
      }[];
    };

    expect(result.vehicles.map((v) => [v.id, v.nextDue?.status])).toEqual([
      ['v-overdue', 'overdue'],
      ['v-upcoming', 'upcoming'],
      ['v-ok', 'scheduled'],
    ]);
    expect(result.vehicles[0].maintenanceRecordCount).toBe(2);
    expect(result.vehicles[0].nextDue?.dueDate).toBe('2026-01-15');
  });

  test('search reports null nextDue when a vehicle has no reminders', async () => {
    vi.mocked(getScheduledMaintenanceReminders).mockReturnValue([]);
    render(<Harness />);

    const result = (await getTool('oilreminder_search_vehicles').execute({ limit: 1 })) as {
      vehicles: { nextDue: unknown }[];
    };

    expect(result.vehicles[0].nextDue).toBeNull();
  });

  test('search matches query against nickname, model and year', async () => {
    render(<Harness />);

    expect(await search({ query: '  family ' })).toEqual(['v-overdue']);
    expect(await search({ query: 'civic' })).toEqual(['v-upcoming']);
    expect(await search({ query: '2015' })).toEqual(['v-ok']);
    expect(await search({ query: 'no-match' })).toEqual([]);
  });

  test('search filters by maintenance status', async () => {
    render(<Harness />);

    expect(await search({ status: 'overdue' })).toEqual(['v-overdue']);
    expect(await search({ status: 'upcoming' })).toEqual(['v-upcoming']);
    expect(await search({ status: 'up-to-date' })).toEqual(['v-ok']);
    expect(await search({ status: 'bogus' })).toEqual(['v-overdue', 'v-upcoming', 'v-ok']);
  });

  test('search filters by reminder type name', async () => {
    render(<Harness />);
    expect(await search({ reminderTypeName: 'TIRE' })).toEqual(['v-upcoming']);
  });

  test('search clamps the limit to 1..50 and defaults invalid values to 10', async () => {
    render(<Harness />);

    expect(await search({ limit: 0 })).toHaveLength(1);
    expect(await search({ limit: 2.9 })).toHaveLength(2);
    expect(await search({ limit: 500 })).toHaveLength(3);
    expect(await search({ limit: Number.NaN })).toHaveLength(3);
    expect(await search({ limit: '2' })).toHaveLength(3);
  });

  test('open_page navigates to supported pages and rejects others', async () => {
    render(<Harness />);
    const openPage = getTool('oilreminder_open_page');

    await expect(openPage.execute({ page: 'fuel-tracker' })).resolves.toEqual({
      navigatedTo: 'fuel-tracker',
    });
    expect(onNavigate).toHaveBeenCalledWith('fuel-tracker');

    await expect(openPage.execute({ page: 'vehicle-detail' })).rejects.toThrow(
      'Choose a supported OilReminder page.',
    );
    await expect(openPage.execute({})).rejects.toThrow('Choose a supported OilReminder page.');
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  test('open_vehicle navigates to a known vehicle and rejects unknown ids', async () => {
    render(<Harness />);
    const openVehicle = getTool('oilreminder_open_vehicle');

    await expect(openVehicle.execute({ vehicleId: 'v-upcoming' })).resolves.toEqual({
      navigatedTo: 'vehicle-detail',
      vehicleId: 'v-upcoming',
      vehicleNickname: 'Weekend Ride',
    });
    expect(onNavigate).toHaveBeenCalledWith('vehicle-detail', 'v-upcoming');

    await expect(openVehicle.execute({ vehicleId: 'missing' })).rejects.toThrow(
      'Vehicle not found.',
    );
    await expect(openVehicle.execute({ vehicleId: 42 })).rejects.toThrow('Vehicle not found.');
  });

  test('warns and skips tools that fail to register', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    registerTool.mockImplementation((tool: ModelContextTool) => {
      if (tool.name === 'oilreminder_open_page') throw new Error('rejected');
    });

    const { unmount } = render(<Harness />);
    unmount();

    expect(warnSpy).toHaveBeenCalledWith(
      'Failed to register WebMCP tool "oilreminder_open_page".',
      expect.any(Error),
    );
    expect(unregisterTool).toHaveBeenCalledTimes(3);
    expect(unregisterTool).not.toHaveBeenCalledWith('oilreminder_open_page');
    warnSpy.mockRestore();
  });

  test('aborts registration signal and tolerates unregister failures on cleanup', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    unregisterTool.mockImplementation(() => {
      throw new Error('gone');
    });

    const { unmount } = render(<Harness />);
    const signal = (registerTool.mock.calls[0][1] as { signal: AbortSignal }).signal;
    unmount();

    expect(signal.aborted).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(
      'Failed to unregister WebMCP tool "oilreminder_get_dashboard_summary".',
      expect.any(Error),
    );
    warnSpy.mockRestore();
  });

  test('cleans up without unregisterTool support', () => {
    navigator.modelContext = { registerTool };
    const { unmount } = render(<Harness />);
    expect(() => unmount()).not.toThrow();
  });
});
