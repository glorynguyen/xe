import { useEffect, useMemo } from 'react';
import { getScheduledMaintenanceReminders } from '../services/maintenanceSchedule';
import { MaintenanceRecord, Page, ReminderType, Vehicle } from '../types';
import { idsMatch } from '../utils/id';

interface UseWebMcpToolsOptions {
  currentPage: Page;
  vehicles: Vehicle[];
  maintenanceRecords: MaintenanceRecord[];
  reminderTypes: ReminderType[];
  loading: boolean;
  signedIn: boolean;
  onNavigate: (
    page: Page,
    vehicleId?: string,
    oilChangeId?: string,
    reminderTypeId?: string,
  ) => void;
}

type MaintenanceStatus = 'all' | 'overdue' | 'upcoming' | 'up-to-date';

const NAVIGABLE_PAGES = [
  'today',
  'dashboard',
  'add-vehicle',
  'notification-settings',
  'data-export',
  'manage-reminder-types',
  'cost-analytics',
  'tco-dashboard',
  'calendar',
  'inspection-checklist',
  'maintenance-templates',
  'warranty-center',
  'service-providers',
  'fuel-tracker',
  'parts-inventory',
] as const satisfies Page[];

const STATUS_VALUES: MaintenanceStatus[] = ['all', 'overdue', 'upcoming', 'up-to-date'];

const asOptionalString = (value: unknown) => (typeof value === 'string' ? value : undefined);

const asStatus = (value: unknown): MaintenanceStatus =>
  typeof value === 'string' && STATUS_VALUES.includes(value as MaintenanceStatus)
    ? (value as MaintenanceStatus)
    : 'all';

const asLimit = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 10;
  return Math.min(Math.max(Math.floor(value), 1), 50);
};

const toDateString = (date: Date) => date.toISOString().slice(0, 10);

export function useWebMcpTools({
  currentPage,
  vehicles,
  maintenanceRecords,
  reminderTypes,
  loading,
  signedIn,
  onNavigate,
}: UseWebMcpToolsOptions) {
  const scheduledReminders = useMemo(
    () => getScheduledMaintenanceReminders(vehicles, maintenanceRecords, reminderTypes),
    [vehicles, maintenanceRecords, reminderTypes],
  );

  useEffect(() => {
    const modelContext = navigator.modelContext;
    if (!modelContext || loading) return;

    const getVehicleSummary = (vehicle: Vehicle) => {
      const vehicleRecords = maintenanceRecords.filter((record) =>
        idsMatch(record.vehicleId, vehicle.id),
      );
      const vehicleReminders = scheduledReminders.filter((reminder) =>
        idsMatch(reminder.vehicle.id, vehicle.id),
      );
      const overdueCount = vehicleReminders.filter((reminder) => reminder.isOverdue).length;
      const upcomingCount = vehicleReminders.filter((reminder) => reminder.isUpcoming).length;
      const nextDueReminder = vehicleReminders[0];

      return {
        id: vehicle.id,
        nickname: vehicle.nickname,
        model: vehicle.model,
        year: vehicle.year,
        currentOdometer: vehicle.currentOdometer,
        maintenanceRecordCount: vehicleRecords.length,
        overdueReminderCount: overdueCount,
        upcomingReminderCount: upcomingCount,
        nextDue: nextDueReminder
          ? {
              maintenanceType: nextDueReminder.reminderType.name,
              dueDate: toDateString(nextDueReminder.dueDate),
              daysRemaining: nextDueReminder.daysRemaining,
              nextOdometer: nextDueReminder.nextOdometer,
              kmRemaining: nextDueReminder.kmRemaining,
              status: nextDueReminder.isOverdue
                ? 'overdue'
                : nextDueReminder.isUpcoming
                  ? 'upcoming'
                  : 'scheduled',
            }
          : null,
      };
    };

    const filterVehicleSummaries = (input: Record<string, unknown>) => {
      const query = asOptionalString(input.query)?.trim().toLowerCase() ?? '';
      const status = asStatus(input.status);
      const reminderTypeName = asOptionalString(input.reminderTypeName)?.trim().toLowerCase() ?? '';
      const limit = asLimit(input.limit);

      return vehicles
        .map((vehicle) => ({
          vehicle,
          summary: getVehicleSummary(vehicle),
          reminders: scheduledReminders.filter((reminder) =>
            idsMatch(reminder.vehicle.id, vehicle.id),
          ),
        }))
        .filter(({ vehicle, summary, reminders }) => {
          const matchesQuery =
            !query ||
            vehicle.nickname.toLowerCase().includes(query) ||
            (vehicle.model?.toLowerCase().includes(query) ?? false) ||
            vehicle.year?.toString().includes(query);
          const matchesReminderType =
            !reminderTypeName ||
            reminders.some((reminder) =>
              reminder.reminderType.name.toLowerCase().includes(reminderTypeName),
            );
          const matchesStatus =
            status === 'all' ||
            (status === 'overdue' && summary.overdueReminderCount > 0) ||
            (status === 'upcoming' &&
              summary.overdueReminderCount === 0 &&
              summary.upcomingReminderCount > 0) ||
            (status === 'up-to-date' &&
              summary.overdueReminderCount === 0 &&
              summary.upcomingReminderCount === 0);

          return matchesQuery && matchesReminderType && matchesStatus;
        })
        .slice(0, limit)
        .map(({ summary }) => summary);
    };

    const tools: ModelContextTool[] = [
      {
        name: 'oilreminder_get_dashboard_summary',
        description:
          'Get a read-only summary of the current OilReminder dashboard, vehicles, and due maintenance.',
        inputSchema: {
          type: 'object',
          properties: {},
        },
        annotations: {
          readOnlyHint: true,
        },
        execute: async () => {
          const overdue = scheduledReminders.filter((reminder) => reminder.isOverdue);
          const upcoming = scheduledReminders.filter((reminder) => reminder.isUpcoming);

          return {
            app: 'OilReminder',
            currentPage,
            signedIn,
            vehicleCount: vehicles.length,
            maintenanceRecordCount: maintenanceRecords.length,
            reminderTypes: reminderTypes.map((type) => ({
              id: type.id,
              name: type.name,
              defaultIntervalKm: type.defaultIntervalKm,
              defaultIntervalDays: type.defaultIntervalDays,
              isCustom: type.isCustom,
            })),
            overdueCount: overdue.length,
            upcomingCount: upcoming.length,
            nextDue: scheduledReminders.slice(0, 10).map((reminder) => ({
              vehicleId: reminder.vehicle.id,
              vehicleNickname: reminder.vehicle.nickname,
              maintenanceType: reminder.reminderType.name,
              dueDate: toDateString(reminder.dueDate),
              daysRemaining: reminder.daysRemaining,
              isOverdue: reminder.isOverdue,
              nextOdometer: reminder.nextOdometer,
              kmRemaining: reminder.kmRemaining,
            })),
          };
        },
      },
      {
        name: 'oilreminder_search_vehicles',
        description:
          'Search OilReminder vehicles by name, model, year, maintenance status, or reminder type.',
        inputSchema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Optional text to match against vehicle nickname, model, or year.',
            },
            status: {
              type: 'string',
              enum: STATUS_VALUES,
              description: 'Optional maintenance status filter.',
            },
            reminderTypeName: {
              type: 'string',
              description:
                'Optional maintenance type name, such as oil change, tires, brakes, or battery.',
            },
            limit: {
              type: 'number',
              minimum: 1,
              maximum: 50,
              description: 'Maximum number of vehicles to return.',
            },
          },
        },
        annotations: {
          readOnlyHint: true,
        },
        execute: async (input) => ({
          vehicles: filterVehicleSummaries(input),
        }),
      },
      {
        name: 'oilreminder_open_page',
        description: 'Navigate visibly to a top-level OilReminder page.',
        inputSchema: {
          type: 'object',
          properties: {
            page: {
              type: 'string',
              enum: NAVIGABLE_PAGES,
              description: 'The OilReminder page to open.',
            },
          },
          required: ['page'],
        },
        annotations: {
          readOnlyHint: false,
        },
        execute: async (input) => {
          const page = asOptionalString(input.page);
          if (!page || !NAVIGABLE_PAGES.includes(page as (typeof NAVIGABLE_PAGES)[number])) {
            throw new Error('Choose a supported OilReminder page.');
          }

          onNavigate(page as (typeof NAVIGABLE_PAGES)[number]);
          return {
            navigatedTo: page,
          };
        },
      },
      {
        name: 'oilreminder_open_vehicle',
        description: 'Navigate visibly to a specific vehicle detail page in OilReminder.',
        inputSchema: {
          type: 'object',
          properties: {
            vehicleId: {
              type: 'string',
              description: 'The id of the vehicle to open.',
            },
          },
          required: ['vehicleId'],
        },
        annotations: {
          readOnlyHint: false,
        },
        execute: async (input) => {
          const vehicleId = asOptionalString(input.vehicleId);
          const vehicle = vehicles.find((item) => vehicleId && idsMatch(item.id, vehicleId));
          if (!vehicle) {
            throw new Error('Vehicle not found.');
          }

          onNavigate('vehicle-detail', vehicle.id);
          return {
            navigatedTo: 'vehicle-detail',
            vehicleId: vehicle.id,
            vehicleNickname: vehicle.nickname,
          };
        },
      },
    ];

    const controller = new AbortController();
    const registeredToolNames: string[] = [];

    tools.forEach((tool) => {
      try {
        modelContext.registerTool(tool, { signal: controller.signal });
        registeredToolNames.push(tool.name);
      } catch (error) {
        console.warn(`Failed to register WebMCP tool "${tool.name}".`, error);
      }
    });

    return () => {
      controller.abort();
      registeredToolNames.forEach((name) => {
        try {
          modelContext.unregisterTool?.(name);
        } catch (error) {
          console.warn(`Failed to unregister WebMCP tool "${name}".`, error);
        }
      });
    };
  }, [
    currentPage,
    loading,
    maintenanceRecords,
    onNavigate,
    reminderTypes,
    scheduledReminders,
    signedIn,
    vehicles,
  ]);
}
