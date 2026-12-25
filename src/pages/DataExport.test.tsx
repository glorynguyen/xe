import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DataExport from './DataExport';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useAuth } from '../contexts/AuthContext';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';
import { MaintenanceRecord, ReminderType, Vehicle, VehicleDocument } from '../types';

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('../hooks/useMaintenanceRecords', () => ({
  useMaintenanceRecords: vi.fn(),
}));

vi.mock('../hooks/useReminderTypes', () => ({
  useReminderTypes: vi.fn(),
}));

vi.mock('../hooks/useVehicleDocuments', () => ({
  useVehicleDocuments: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('DataExport Page', () => {
  const mockNavigate = vi.fn();
  const mockAddVehicle = vi.fn();
  const mockAddMaintenanceRecord = vi.fn();

  const mockVehicles: Vehicle[] = [
    {
      id: 'v1',
      userId: 'u1',
      nickname: 'Civic',
      model: 'Honda',
      year: 2020,
      createdAt: new Date('2023-01-01'),
      updatedAt: new Date('2023-01-01'),
      oilChangeIntervalKm: 5000,
      oilChangeIntervalDays: 180,
      averageWeeklyKm: 350,
      currentOdometer: 22000,
      currentOdometerUpdatedAt: new Date('2023-07-01'),
      reminderIntervals: { type1: { km: 6000, days: 210 } },
    },
    {
      id: 'v2',
      userId: 'u1',
      nickname: 'F-150',
      model: 'Ford',
      year: 2022,
      createdAt: new Date('2023-02-01'),
      updatedAt: new Date('2023-02-01'),
    },
  ];

  const mockRecords: MaintenanceRecord[] = [
    {
      id: 'r1',
      vehicleId: 'v1',
      userId: 'u1',
      reminderTypeId: 'type1',
      date: new Date('2023-05-01'),
      odometer: 10000,
      cost: 75.5,
      currency: 'USD',
      serviceProviderName: 'Joe "Fast" Shop',
      serviceProviderPhone: '+1 555 0100',
      serviceProviderAddress: '123 Main St',
      warrantyUntilDate: new Date('2024-05-01'),
      warrantyUntilOdometer: 15000,
      receiptPhotos: [{ id: 'photo-1', size: 12345, uploadedAt: new Date('2023-05-01') }],
      notes: 'Oil "change"',
      createdAt: new Date('2023-05-01'),
    },
    {
      id: 'r2',
      vehicleId: 'v2',
      userId: 'u1',
      reminderTypeId: 'type2',
      date: new Date('2023-06-01'),
      odometer: 15000,
      notes: 'Tire rotation',
      createdAt: new Date('2023-06-01'),
    },
  ];

  const mockReminderTypes: ReminderType[] = [
    { id: 'type1', name: 'Oil Change', isCustom: false },
    { id: 'type2', name: 'Tire Rotation', isCustom: false },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useVehicles).mockReturnValue({
      vehicles: mockVehicles,
      loading: false,
      addVehicle: mockAddVehicle,
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    });
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: mockRecords,
      loading: false,
      addMaintenanceRecord: mockAddMaintenanceRecord,
      updateMaintenanceRecord: vi.fn(),
      deleteMaintenanceRecord: vi.fn(),
      getLastMaintenanceRecord: vi.fn(),
    });
    vi.mocked(useReminderTypes).mockReturnValue({
      reminderTypes: mockReminderTypes,
      loading: false,
      createCustomType: vi.fn(),
      updateReminderType: vi.fn(),
      deleteReminderType: vi.fn(),
    });
    vi.mocked(useVehicleDocuments).mockReturnValue({
      documents: [],
      loading: false,
      addDocument: vi.fn(),
      updateDocument: vi.fn(),
      deleteDocument: vi.fn(),
    });
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'u1', email: 'test@example.com', displayName: null, photoURL: null },
      profile: { role: 'user' },
      profileStatus: 'ready',
      loading: false,
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
    });

    globalThis.URL.createObjectURL = vi.fn(() => 'mock-url');
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  const setupFileReaderMock = (result: string) => {
    type MockFileReader = {
      onload: ((event: { target: { result: string } }) => void) | null;
      readAsText: ReturnType<typeof vi.fn>;
    };
    const mockFileReader: MockFileReader = {
      readAsText: vi.fn(() => {
        mockFileReader.onload?.({ target: { result } });
      }),
      onload: null,
    };
    vi.stubGlobal(
      'FileReader',
      vi.fn(function FileReader() {
        return mockFileReader;
      }),
    );
  };

  const getLastExportedText = async () => {
    const createObjectURL = globalThis.URL.createObjectURL as unknown as ReturnType<
      typeof vi.fn<(blob: Blob) => string>
    >;
    const exportedBlob = createObjectURL.mock.calls.at(-1)?.[0] as Blob;
    return exportedBlob.text();
  };

  test('uses shared buttons for data management actions', () => {
    render(<DataExport onNavigate={mockNavigate} />);
    const labels = ['← Back', 'Select File', 'Import', 'Select All', 'Clear All', 'Cancel', 'Export CSV'];
    const buttons = labels.map((name) => screen.getByRole('button', { name }));
    buttons.forEach((button) => expect(button).toHaveClass('ui-button'));
    expect(buttons[2]).toBeDisabled();
    expect(buttons[6]).toBeEnabled();

    fireEvent.click(buttons[4]);
    const vehicleCheckboxes = screen.getAllByRole('checkbox').filter((checkbox) => checkbox.closest('.vehicle-selection-item'));
    expect(vehicleCheckboxes.every((checkbox) => !(checkbox as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(buttons[3]);
    expect(vehicleCheckboxes.every((checkbox) => (checkbox as HTMLInputElement).checked)).toBe(true);

    fireEvent.click(buttons[0]);
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
    fireEvent.click(buttons[5]);
    expect(mockNavigate).toHaveBeenCalledTimes(2);
  });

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

    const vehicleCheckboxes = screen
      .getAllByRole('checkbox')
      .filter((cb) => cb.closest('.vehicle-selection-item'));
    expect(vehicleCheckboxes.every((cb) => !(cb as HTMLInputElement).checked)).toBe(true);

    fireEvent.click(screen.getByText('Select All'));
    expect(vehicleCheckboxes.every((cb) => (cb as HTMLInputElement).checked)).toBe(true);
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

  test('CSV export includes full maintenance metadata', async () => {
    render(<DataExport onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByLabelText(/CSV/i));
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('successfully as CSV'));
    });

    const csv = await getLastExportedText();
    expect(csv).toContain('"Current Odometer (km)"');
    expect(csv).toContain(
      '"Cost","Currency","Service Provider","Provider Phone","Provider Address","Warranty Until Date","Warranty Until Odometer","Receipt Photos","Notes"',
    );
    expect(csv).toContain('"Civic","Honda","2020","22000","2023-01-01T00:00:00.000Z"');
    expect(csv).toContain('"Civic","2023-05-01",');
    expect(csv).toContain(
      '"75.5","USD","Joe ""Fast"" Shop","+1 555 0100","123 Main St","2024-05-01","15000","1","Oil ""change"""',
    );
  });

  test('exports to JSON', async () => {
    render(<DataExport onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByLabelText(/JSON/i));
    fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('successfully as JSON'));
    });
  });

  test('JSON export preserves vehicle settings and maintenance record metadata', async () => {
    render(<DataExport onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByLabelText(/JSON/i));
    fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('successfully as JSON'));
    });

    const json = JSON.parse(await getLastExportedText());
    expect(json.vehicles[0]).toMatchObject({
      id: 'v1',
      averageWeeklyKm: 350,
      currentOdometer: 22000,
      currentOdometerUpdatedAt: '2023-07-01T00:00:00.000Z',
      reminderIntervals: { type1: { km: 6000, days: 210 } },
    });
    expect(json.maintenanceRecords[0]).toMatchObject({
      id: 'r1',
      cost: 75.5,
      currency: 'USD',
      serviceProviderName: 'Joe "Fast" Shop',
      serviceProviderPhone: '+1 555 0100',
      serviceProviderAddress: '123 Main St',
      warrantyUntilDate: '2024-05-01T00:00:00.000Z',
      warrantyUntilOdometer: 15000,
      receiptPhotos: [{ id: 'photo-1', size: 12345, uploadedAt: '2023-05-01T00:00:00.000Z' }],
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

  test('PDF HTML export includes rich maintenance columns', async () => {
    render(<DataExport onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByLabelText(/PDF/i));
    fireEvent.click(screen.getByRole('button', { name: /Export PDF/i }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('successfully as HTML'));
    });

    const html = await getLastExportedText();
    expect(html).toContain('<th>Cost</th>');
    expect(html).toContain('<th>Provider</th>');
    expect(html).toContain('<th>Warranty</th>');
    expect(html).toContain('75.5 USD');
    expect(html).toContain('Joe "Fast" Shop');
    expect(html).toContain('May 1, 2024 / 15,000 km');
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
    vi.mocked(useMaintenanceRecords).mockReturnValue({
      maintenanceRecords: [],
      loading: false,
      addMaintenanceRecord: mockAddMaintenanceRecord,
      updateMaintenanceRecord: vi.fn(),
      deleteMaintenanceRecord: vi.fn(),
      getLastMaintenanceRecord: vi.fn(),
    });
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
    fireEvent.click(screen.getByLabelText('Vehicle Documents'));
    expect(screen.getByRole('button', { name: /Export CSV/i })).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/Calendar/i));

    expect(screen.getByLabelText('Vehicles')).toBeDisabled();
    expect(screen.getByLabelText('Maintenance History')).toBeDisabled();
    expect(screen.getByLabelText('Vehicle Documents')).toBeDisabled();
    expect(screen.getByRole('button', { name: /Export ICS/i })).toBeEnabled();
  });

  test('handles successful JSON import (vehicles and records)', async () => {
    render(<DataExport onNavigate={mockNavigate} />);

    const importData = {
      vehicles: [
        {
          nickname: 'Imported Car',
          averageWeeklyKm: 280,
          currentOdometer: 9000,
          currentOdometerUpdatedAt: '2023-07-10T00:00:00.000Z',
          reminderIntervals: { type1: { km: 7000 } },
        },
      ],
      maintenanceRecords: [
        {
          vehicleName: 'Civic',
          reminderTypeId: 'type1',
          date: '2023-07-12T00:00:00.000Z',
          odometer: 18000,
          cost: 88,
          currency: 'USD',
          serviceProviderName: 'Imported Shop',
          serviceProviderPhone: '555',
          serviceProviderAddress: '456 Side St',
          warrantyUntilDate: '2024-07-12T00:00:00.000Z',
          warrantyUntilOdometer: 23000,
          receiptPhotos: [{ id: 'photo-imported', size: 456 }],
          notes: 'New Record',
        },
      ],
    };
    setupFileReaderMock(JSON.stringify(importData));

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [new File([], 'test.json')] } });

    const importBtn = screen.getByRole('button', { name: /^Import$/i });
    fireEvent.click(importBtn);

    await waitFor(() => {
      expect(mockAddVehicle).toHaveBeenCalledWith(
        expect.objectContaining({
          nickname: 'Imported Car',
          averageWeeklyKm: 280,
          currentOdometer: 9000,
          currentOdometerUpdatedAt: new Date('2023-07-10T00:00:00.000Z'),
          reminderIntervals: { type1: { km: 7000 } },
        }),
      );
      expect(mockAddMaintenanceRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          vehicleId: 'v1',
          reminderTypeId: 'type1',
          date: new Date('2023-07-12T00:00:00.000Z'),
          odometer: 18000,
          cost: 88,
          currency: 'USD',
          serviceProviderName: 'Imported Shop',
          serviceProviderPhone: '555',
          serviceProviderAddress: '456 Side St',
          warrantyUntilDate: new Date('2024-07-12T00:00:00.000Z'),
          warrantyUntilOdometer: 23000,
          receiptPhotos: [{ id: 'photo-imported', size: 456 }],
          notes: 'New Record',
        }),
      );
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
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Invalid JSON format')),
    );

    // Missing fields
    setupFileReaderMock('{}');
    fireEvent.click(importBtn);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Invalid JSON format')),
    );
  });

  test('handles navigation and cancel', () => {
    render(<DataExport onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByText('← Back'));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');

    fireEvent.click(screen.getByText('Cancel'));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('handles export error', async () => {
    globalThis.URL.createObjectURL = vi.fn(() => {
      throw new Error('Fail');
    });
    render(<DataExport onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to export data'));
  });

  test('handles empty state and guest user', () => {
    vi.mocked(useVehicles).mockReturnValue({
      vehicles: [],
      loading: false,
      addVehicle: mockAddVehicle,
      updateVehicle: vi.fn(),
      deleteVehicle: vi.fn(),
    });
    vi.mocked(useAuth).mockReturnValue({
      user: null,
      profile: null,
      profileStatus: 'idle',
      loading: false,
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
    });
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
    const hiddenBtn = buttons.find((btn) => !btn.className.includes('btn-primary'))!;
    fireEvent.click(hiddenBtn);

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  test('shows error when importing without file', async () => {
    render(<DataExport onNavigate={mockNavigate} />);
    const buttons = screen.getAllByRole('button', { name: /^Import$/i, hidden: true });
    const hiddenBtn = buttons.find((btn) => !btn.className.includes('btn-primary'))!;
    fireEvent.click(hiddenBtn);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Please select a file first'));
  });

  test('triggers file input click when Select File is clicked', () => {
    render(<DataExport onNavigate={mockNavigate} />);
    const selectBtn = screen.getByText('Select File');

    // We can't easily test the file picker opening, but we can check if it doesn't crash
    fireEvent.click(selectBtn);
  });

  test('handles null file selection', () => {
    render(<DataExport onNavigate={mockNavigate} />);
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

    fireEvent.change(fileInput, { target: { files: [] } });
    expect(screen.getByText('Select File')).toBeInTheDocument();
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

  describe('export edge cases', () => {
    const mockAddDocument = vi.fn();
    const mockDocuments: VehicleDocument[] = [
      {
        id: 'd1',
        userId: 'u1',
        vehicleId: 'v1',
        type: 'insurance',
        title: 'Comprehensive',
        provider: 'Acme "Insure"',
        policyNumber: 'POL-1',
        issueDate: new Date('2023-01-10'),
        expiryDate: new Date('2024-01-10'),
        cost: 900,
        currency: 'USD',
        notes: 'Renew "early"',
        receiptPhotos: [{ id: 'doc-photo', size: 100, uploadedAt: new Date('2023-01-10') }],
        createdAt: new Date('2023-01-10'),
        updatedAt: new Date('2023-01-10'),
      },
      {
        id: 'd2',
        userId: 'u1',
        vehicleId: 'v2',
        type: 'registration',
        title: 'Registration',
        expiryDate: new Date('2025-03-01'),
        createdAt: new Date('2023-02-01'),
        updatedAt: new Date('2023-02-01'),
      },
    ];

    const useDocuments = () => {
      vi.mocked(useVehicleDocuments).mockReturnValue({
        documents: mockDocuments,
        loading: false,
        addDocument: mockAddDocument,
        updateDocument: vi.fn(),
        deleteDocument: vi.fn(),
      });
    };

    test('CSV export includes the vehicle documents section', async () => {
      useDocuments();
      render(<DataExport onNavigate={mockNavigate} />);

      fireEvent.click(screen.getByLabelText(/CSV/i));
      fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
      await waitFor(() => expect(toast.success).toHaveBeenCalled());

      const csv = await getLastExportedText();
      expect(csv).toContain('"VEHICLE DOCUMENTS"');
      expect(csv).toContain('"Policy / Ref #"');
      expect(csv).toContain(
        '"Civic","insurance","Comprehensive","Acme ""Insure""","POL-1","2023-01-10","2024-01-10","900","USD","Renew ""early"""',
      );
      expect(csv).toContain('"F-150","registration","Registration"');
    });

    test('JSON export includes vehicle documents with ISO dates and omits missing ones', async () => {
      useDocuments();
      render(<DataExport onNavigate={mockNavigate} />);

      fireEvent.click(screen.getByLabelText(/JSON/i));
      fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));
      await waitFor(() => expect(toast.success).toHaveBeenCalled());

      const json = JSON.parse(await getLastExportedText());
      expect(json.vehicleDocuments[0]).toMatchObject({
        id: 'd1',
        vehicleName: 'Civic',
        type: 'insurance',
        issueDate: '2023-01-10T00:00:00.000Z',
        expiryDate: '2024-01-10T00:00:00.000Z',
        cost: 900,
        createdAt: '2023-01-10T00:00:00.000Z',
      });
      expect(json.vehicleDocuments[1].issueDate).toBeUndefined();
      expect(json.vehicleDocuments[1].provider).toBeUndefined();
    });

    test('JSON export omits vehicles when the vehicles data type is unchecked', async () => {
      render(<DataExport onNavigate={mockNavigate} />);

      fireEvent.click(screen.getByLabelText(/JSON/i));
      fireEvent.click(screen.getByLabelText('Vehicles'));
      fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));
      await waitFor(() => expect(toast.success).toHaveBeenCalled());

      const json = JSON.parse(await getLastExportedText());
      expect(json.vehicles).toEqual([]);
      expect(json.maintenanceRecords).toHaveLength(2);
    });

    test('PDF export renders vehicle documents and handles missing optional fields', async () => {
      useDocuments();
      render(<DataExport onNavigate={mockNavigate} />);

      fireEvent.click(screen.getByLabelText(/PDF/i));
      fireEvent.click(screen.getByRole('button', { name: /Export PDF/i }));
      await waitFor(() => expect(toast.success).toHaveBeenCalled());

      const html = await getLastExportedText();
      expect(html).toContain('Vehicle Documents (2)');
      expect(html).toContain('<strong>Comprehensive</strong>');
      expect(html).toContain('POL-1');
      expect(html).toContain('900 USD');
      expect(html).toContain('Renew "early"');
      expect(html).toContain('<strong>Registration</strong>');
    });

    test('disables export when no vehicles are selected', () => {
      render(<DataExport onNavigate={mockNavigate} />);

      fireEvent.click(screen.getByText('Clear All'));

      expect(screen.getByRole('button', { name: /Export CSV/i })).toBeDisabled();
    });

    test('disables export when no data type is selected for non-calendar formats', () => {
      render(<DataExport onNavigate={mockNavigate} />);

      fireEvent.click(screen.getByLabelText(/CSV/i));
      fireEvent.click(screen.getByLabelText('Vehicles'));
      fireEvent.click(screen.getByLabelText('Maintenance History'));
      fireEvent.click(screen.getByLabelText('Vehicle Documents'));

      expect(screen.getByRole('button', { name: /Export CSV/i })).toBeDisabled();
    });

    test('shows an error when the export fails while building the file', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      globalThis.URL.createObjectURL = vi.fn(() => 'mock-url');
      vi.mocked(useVehicles).mockReturnValue({
        vehicles: [{ ...mockVehicles[0], createdAt: undefined as unknown as Date }],
        loading: false,
        addVehicle: mockAddVehicle,
        updateVehicle: vi.fn(),
        deleteVehicle: vi.fn(),
      });

      render(<DataExport onNavigate={mockNavigate} />);
      fireEvent.click(screen.getByLabelText(/JSON/i));
      fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to export data'));
      consoleError.mockRestore();
    });
  });

  describe('import edge cases', () => {
    const importFile = (name = 'test.json') => {
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(fileInput, { target: { files: [new File([], name)] } });
    };

    const clickImport = () => {
      fireEvent.click(screen.getByRole('button', { name: /^Import$/i }));
    };

    const expectErrorToast = async (message: string) => {
      const before = vi.mocked(toast.error).mock.calls.length;
      clickImport();
      await waitFor(() => expect(vi.mocked(toast.error).mock.calls.length).toBeGreaterThan(before));
      expect(vi.mocked(toast.error).mock.calls.at(-1)?.[0]).toContain(message);
    };

    test('rejects files larger than 10 MB without reading them', async () => {
      render(<DataExport onNavigate={mockNavigate} />);

      const bigFile = new File(['{}'], 'big.json');
      Object.defineProperty(bigFile, 'size', { value: 11 * 1024 * 1024 });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(fileInput, { target: { files: [bigFile] } });
      clickImport();

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('File too large (max 10 MB)'));
      expect(mockAddVehicle).not.toHaveBeenCalled();
    });

    test('rejects JSON whose root is not a plain object', async () => {
      render(<DataExport onNavigate={mockNavigate} />);
      importFile();

      for (const payload of ['[]', 'null', '42', '"text"']) {
        setupFileReaderMock(payload);
        await expectErrorToast('Failed to import data. Invalid JSON format.');
      }
      expect(mockAddVehicle).not.toHaveBeenCalled();
    });

    test('ignores non-array vehicles and records fields', async () => {
      render(<DataExport onNavigate={mockNavigate} />);

      setupFileReaderMock(JSON.stringify({ vehicles: 'nope', maintenanceRecords: {} }));
      importFile();
      clickImport();

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Data imported successfully'));
      expect(mockAddVehicle).not.toHaveBeenCalled();
      expect(mockAddMaintenanceRecord).not.toHaveBeenCalled();
    });

    test('sanitizes imported vehicle fields and skips invalid entries', async () => {
      render(<DataExport onNavigate={mockNavigate} />);

      setupFileReaderMock(
        JSON.stringify({
          vehicles: [
            null,
            'not-an-object',
            { nickname: '' },
            {
              nickname: 'x'.repeat(60),
              model: 'M'.repeat(120),
              year: 1800,
              oilChangeIntervalKm: -5,
              oilChangeIntervalDays: 4000,
              averageWeeklyKm: 0,
              currentOdometer: 20000000,
            },
            {
              nickname: 'Plain',
              model: 42,
              year: 2010,
              oilChangeIntervalKm: 6000,
              oilChangeIntervalDays: 365,
              averageWeeklyKm: 200,
              currentOdometer: 5000,
            },
          ],
        }),
      );
      importFile();
      clickImport();

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Data imported successfully'));
      expect(mockAddVehicle).toHaveBeenCalledTimes(2);
      expect(mockAddVehicle).toHaveBeenNthCalledWith(1, {
        nickname: 'x'.repeat(50),
        model: 'M'.repeat(100),
        year: undefined,
        oilChangeIntervalKm: undefined,
        oilChangeIntervalDays: undefined,
        averageWeeklyKm: undefined,
        currentOdometer: undefined,
        currentOdometerUpdatedAt: undefined,
        reminderIntervals: undefined,
      });
      expect(mockAddVehicle).toHaveBeenNthCalledWith(2, {
        nickname: 'Plain',
        model: undefined,
        year: 2010,
        oilChangeIntervalKm: 6000,
        oilChangeIntervalDays: 365,
        averageWeeklyKm: 200,
        currentOdometer: 5000,
        currentOdometerUpdatedAt: undefined,
        reminderIntervals: undefined,
      });
    });

    test('skips imported records and documents whose vehicle is not found', async () => {
      const mockAddDocument = vi.fn();
      vi.mocked(useVehicleDocuments).mockReturnValue({
        documents: [],
        loading: false,
        addDocument: mockAddDocument,
        updateDocument: vi.fn(),
        deleteDocument: vi.fn(),
      });
      render(<DataExport onNavigate={mockNavigate} />);

      setupFileReaderMock(
        JSON.stringify({
          maintenanceRecords: [
            {
              vehicleName: 'Unknown Car',
              reminderTypeId: 'type1',
              date: '2023-07-12T00:00:00.000Z',
            },
          ],
          vehicleDocuments: [
            {
              vehicleName: 'Unknown Car',
              type: 'insurance',
              title: 'Ghost',
              expiryDate: '2025-01-01T00:00:00.000Z',
            },
          ],
        }),
      );
      importFile();
      clickImport();

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Data imported successfully'));
      expect(mockAddMaintenanceRecord).not.toHaveBeenCalled();
      expect(mockAddDocument).not.toHaveBeenCalled();
    });

    test('imports vehicle documents with parsed dates', async () => {
      const mockAddDocument = vi.fn();
      vi.mocked(useVehicleDocuments).mockReturnValue({
        documents: [],
        loading: false,
        addDocument: mockAddDocument,
        updateDocument: vi.fn(),
        deleteDocument: vi.fn(),
      });
      render(<DataExport onNavigate={mockNavigate} />);

      setupFileReaderMock(
        JSON.stringify({
          vehicles: [],
          vehicleDocuments: [
            {
              vehicleName: 'Civic',
              type: 'insurance',
              title: 'Comprehensive',
              provider: 'Acme',
              policyNumber: 'POL-1',
              issueDate: '2023-01-10T00:00:00.000Z',
              expiryDate: '2024-01-10T00:00:00.000Z',
              cost: 900,
              currency: 'USD',
              notes: 'Renew',
              receiptPhotos: [],
            },
            {
              vehicleName: 'Civic',
              type: 'registration',
              title: 'Registration',
              expiryDate: '2025-03-01T00:00:00.000Z',
            },
          ],
        }),
      );
      importFile();
      clickImport();

      await waitFor(() => expect(mockAddDocument).toHaveBeenCalledTimes(2));
      expect(mockAddDocument).toHaveBeenNthCalledWith(1, {
        vehicleId: 'v1',
        type: 'insurance',
        title: 'Comprehensive',
        provider: 'Acme',
        policyNumber: 'POL-1',
        issueDate: new Date('2023-01-10T00:00:00.000Z'),
        expiryDate: new Date('2024-01-10T00:00:00.000Z'),
        cost: 900,
        currency: 'USD',
        notes: 'Renew',
        receiptPhotos: [],
      });
      expect(mockAddDocument.mock.calls[1][0]).toMatchObject({
        vehicleId: 'v1',
        type: 'registration',
        issueDate: undefined,
        expiryDate: new Date('2025-03-01T00:00:00.000Z'),
      });
    });

    test('reports an error when a vehicle fails to save during import', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockAddVehicle.mockRejectedValueOnce(new Error('write failed'));
      render(<DataExport onNavigate={mockNavigate} />);

      setupFileReaderMock(JSON.stringify({ vehicles: [{ nickname: 'Broken' }] }));
      importFile();
      await expectErrorToast('Failed to import data. Invalid JSON format.');

      expect(consoleError).toHaveBeenCalledWith('Import error:', expect.any(Error));
      expect(mockAddVehicle).toHaveBeenCalledTimes(1);
      consoleError.mockRestore();
    });

    test('links imported records to vehicles created in the same import', async () => {
      mockAddVehicle.mockResolvedValueOnce('new-vehicle-id');
      render(<DataExport onNavigate={mockNavigate} />);

      setupFileReaderMock(
        JSON.stringify({
          vehicles: [{ nickname: 'New Car' }],
          maintenanceRecords: [
            {
              vehicleName: 'New Car',
              reminderTypeId: 'type1',
              date: '2023-07-12T00:00:00.000Z',
              odometer: 1000,
            },
          ],
        }),
      );
      importFile();
      clickImport();

      await waitFor(() => expect(mockAddMaintenanceRecord).toHaveBeenCalledTimes(1));
      expect(mockAddMaintenanceRecord.mock.calls[0][0]).toMatchObject({
        vehicleId: 'new-vehicle-id',
        reminderTypeId: 'type1',
        odometer: 1000,
      });
    });

    describe('CSV column format', () => {
      const VEHICLE_HEADER = '"Nickname","Model","Year","Current Odometer (km)","Created Date"';
      const RECORD_HEADER =
        '"Vehicle","Date","Odometer (km)","Type","Cost","Currency","Service Provider","Provider Phone","Provider Address","Warranty Until Date","Warranty Until Odometer","Receipt Photos","Notes"';
      const VALID_RECORD_ROW =
        '"Civic","Jul 12, 2023","18000","Oil Change","88","USD","Imported Shop","555","456 Side St","Jul 12, 2024","23000","0","New Record"';
      const VALID_VEHICLE_ROW = '"Pickup","Ford","2019","15000","Jan 2, 2023"';

      const buildCsv = (...lines: string[]) => lines.join('\n');
      const validExport = () =>
        buildCsv(
          '"Maintenance Tracker - Data Export"',
          '"Generated","2023-07-20T00:00:00.000Z"',
          '"User","test@example.com"',
          '',
          '"VEHICLES"',
          VEHICLE_HEADER,
          VALID_VEHICLE_ROW,
          '',
          '"MAINTENANCE HISTORY"',
          RECORD_HEADER,
          VALID_RECORD_ROW,
          '',
        );

      test('imports vehicles and maintenance records from a correctly formatted CSV', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(validExport());
        importFile('export.csv');
        clickImport();

        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledWith('Data imported successfully'),
        );
        expect(mockAddVehicle).toHaveBeenCalledWith(
          expect.objectContaining({
            nickname: 'Pickup',
            model: 'Ford',
            year: 2019,
            currentOdometer: 15000,
          }),
        );
        expect(mockAddMaintenanceRecord).toHaveBeenCalledWith(
          expect.objectContaining({
            vehicleId: 'v1',
            reminderTypeId: 'type1',
            date: new Date('2023-07-12T00:00:00.000Z'),
            odometer: 18000,
            cost: 88,
            currency: 'USD',
            serviceProviderName: 'Imported Shop',
            serviceProviderPhone: '555',
            serviceProviderAddress: '456 Side St',
            warrantyUntilDate: new Date('2024-07-12T00:00:00.000Z'),
            warrantyUntilOdometer: 23000,
            notes: 'New Record',
          }),
        );
      });

      test('accepts columns in any order when all expected names are present', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(
          buildCsv(
            '"VEHICLES"',
            '"Model","Nickname","Created Date","Year","Current Odometer (km)"',
            '"Ford","Pickup","Jan 2, 2023","2019","15000"',
          ),
        );
        importFile('export.csv');
        clickImport();

        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledWith('Data imported successfully'),
        );
        expect(mockAddVehicle).toHaveBeenCalledWith(
          expect.objectContaining({ nickname: 'Pickup', model: 'Ford', year: 2019 }),
        );
      });

      test('rejects a section whose header is missing a column and imports nothing', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(
          buildCsv(
            '"VEHICLES"',
            VEHICLE_HEADER,
            VALID_VEHICLE_ROW,
            '',
            '"MAINTENANCE HISTORY"',
            RECORD_HEADER.replace(',"Odometer (km)"', ''),
            VALID_RECORD_ROW,
          ),
        );
        importFile('export.csv');
        await expectErrorToast('Missing column(s) in MAINTENANCE HISTORY: Odometer (km).');

        expect(mockAddVehicle).not.toHaveBeenCalled();
        expect(mockAddMaintenanceRecord).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
      });

      test('rejects a misspelled column name', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(
          buildCsv(
            '"VEHICLES"',
            VEHICLE_HEADER.replace('"Nickname"', '"Nick Name"'),
            VALID_VEHICLE_ROW,
          ),
        );
        importFile('export.csv');
        await expectErrorToast('Missing column(s) in VEHICLES: Nickname.');

        expect(mockAddVehicle).not.toHaveBeenCalled();
      });

      test('rejects a CSV without any recognised section', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock('Name,Mileage\nCivic,22000\n');
        importFile('export.csv');
        await expectErrorToast('No VEHICLES, MAINTENANCE HISTORY or VEHICLE DOCUMENTS section');

        expect(mockAddVehicle).not.toHaveBeenCalled();
      });

      test('rejects a section with a missing header row', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock('"VEHICLES"');
        importFile('export.csv');
        await expectErrorToast('VEHICLES section has no column header row.');
      });

      test('rejects an invalid date in a maintenance row and reports its line', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(
          buildCsv(
            '"MAINTENANCE HISTORY"',
            RECORD_HEADER,
            VALID_RECORD_ROW.replace('"Jul 12, 2023"', '"not a date"'),
          ),
        );
        importFile('export.csv');
        await expectErrorToast('Invalid date "not a date" in MAINTENANCE HISTORY row 3.');

        expect(mockAddMaintenanceRecord).not.toHaveBeenCalled();
      });

      test('rejects a day/month-ambiguous date instead of guessing', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(
          buildCsv(
            '"MAINTENANCE HISTORY"',
            RECORD_HEADER,
            VALID_RECORD_ROW.replace('"Jul 12, 2023"', '"12/07/2023"'),
          ),
        );
        importFile('export.csv');
        await expectErrorToast(
          'Ambiguous date "12/07/2023" for Date in MAINTENANCE HISTORY row 3: day and month could be swapped. Use YYYY-MM-DD.',
        );

        expect(mockAddMaintenanceRecord).not.toHaveBeenCalled();
      });

      test('rejects a non-numeric odometer value', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(
          buildCsv('"VEHICLES"', VEHICLE_HEADER, VALID_VEHICLE_ROW.replace('"15000"', '"lots"')),
        );
        importFile('export.csv');
        await expectErrorToast(
          'Invalid number "lots" for Current Odometer (km) in VEHICLES row 3.',
        );
      });

      test('creates a missing custom service type once and links imported records to it', async () => {
        const mockCreateCustomType = vi.fn().mockResolvedValue('custom-wash');
        vi.mocked(useReminderTypes).mockReturnValue({
          reminderTypes: mockReminderTypes,
          loading: false,
          createCustomType: mockCreateCustomType,
          updateReminderType: vi.fn(),
          deleteReminderType: vi.fn(),
        });
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(
          buildCsv(
            '"MAINTENANCE HISTORY"',
            RECORD_HEADER,
            VALID_RECORD_ROW.replace('"Oil Change"', '"Car Wash"'),
            VALID_RECORD_ROW.replace('"Oil Change"', '"car wash"'),
            VALID_RECORD_ROW,
          ),
        );
        importFile('export.csv');
        clickImport();

        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledWith('Data imported successfully'),
        );
        expect(mockCreateCustomType).toHaveBeenCalledTimes(1);
        expect(mockCreateCustomType).toHaveBeenCalledWith('Car Wash', '🔧');
        expect(mockAddMaintenanceRecord.mock.calls.map(([r]) => r.reminderTypeId)).toEqual([
          'custom-wash',
          'custom-wash',
          'type1',
        ]);
      });

      test('does not create a custom service type for records whose vehicle is not found', async () => {
        const mockCreateCustomType = vi.fn();
        vi.mocked(useReminderTypes).mockReturnValue({
          reminderTypes: mockReminderTypes,
          loading: false,
          createCustomType: mockCreateCustomType,
          updateReminderType: vi.fn(),
          deleteReminderType: vi.fn(),
        });
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(
          buildCsv(
            '"MAINTENANCE HISTORY"',
            RECORD_HEADER,
            VALID_RECORD_ROW.replace('"Oil Change"', '"Car Wash"').replace('"Civic"', '"Ghost"'),
          ),
        );
        importFile('export.csv');
        clickImport();

        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledWith('Data imported successfully'),
        );
        expect(mockCreateCustomType).not.toHaveBeenCalled();
        expect(mockAddMaintenanceRecord).not.toHaveBeenCalled();
      });

      test('rejects a maintenance row with an empty service type', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(
          buildCsv(
            '"MAINTENANCE HISTORY"',
            RECORD_HEADER,
            VALID_RECORD_ROW.replace('"Oil Change"', '""'),
          ),
        );
        importFile('export.csv');
        await expectErrorToast('Missing Type in MAINTENANCE HISTORY row 3.');

        expect(mockAddMaintenanceRecord).not.toHaveBeenCalled();
      });

      test('treats a non-.csv file as JSON, so CSV content is rejected', async () => {
        render(<DataExport onNavigate={mockNavigate} />);
        setupFileReaderMock(validExport());
        importFile('export.json');
        await expectErrorToast('Failed to import data. Invalid JSON format.');
      });
    });
  });
});
