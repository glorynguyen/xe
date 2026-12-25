import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import VehicleDocuments from './VehicleDocuments';
import { useVehicles } from '../hooks/useVehicles';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { useCurrency } from '../hooks/useCurrency';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';

vi.mock('../hooks/useVehicles', () => ({
  useVehicles: vi.fn(),
}));

vi.mock('../hooks/useVehicleDocuments', () => ({
  useVehicleDocuments: vi.fn(),
}));

vi.mock('../hooks/useCurrency', () => ({
  useCurrency: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../services/photoService', () => ({
  compressImage: vi.fn().mockResolvedValue(new Blob([''], { type: 'image/webp' })),
  savePhotoLocal: vi
    .fn()
    .mockResolvedValue({ id: 'photo-new', size: 1000, uploadedAt: new Date() }),
  deletePhotoLocal: vi.fn().mockResolvedValue(undefined),
  getPhotoBlob: vi.fn().mockResolvedValue(null),
}));

describe('VehicleDocuments Page', () => {
  const mockNavigate = vi.fn();
  const mockAddDocument = vi.fn();
  const mockUpdateDocument = vi.fn();
  const mockDeleteDocument = vi.fn();

  const mockVehicles = [
    { id: 'v1', nickname: 'Civic', model: 'Honda', year: 2020 },
    { id: 'v2', nickname: 'Accord', model: 'Honda', year: 2022 },
  ];

  // Use dates calculated relative to today to keep status stable across test runs
  const today = new Date();
  const futureActive = new Date(today.getTime() + 90 * 86400000); // 90 days ahead → active
  const futureSoon = new Date(today.getTime() + 10 * 86400000); // 10 days ahead → expiring
  const pastExpired = new Date(today.getTime() - 5 * 86400000); // 5 days ago → expired

  const mockDocuments = [
    {
      id: 'doc1',
      vehicleId: 'v1',
      type: 'insurance',
      title: 'Insurance Policy A',
      provider: 'Geico',
      policyNumber: 'GEICO-123',
      issueDate: new Date('2026-01-01'),
      expiryDate: futureActive,
      cost: 500,
      currency: 'USD',
      notes: 'Main policy',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'doc2',
      vehicleId: 'v2',
      type: 'registration',
      title: 'Registration B',
      provider: 'DMV',
      policyNumber: 'REG-456',
      expiryDate: futureSoon,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'doc3',
      vehicleId: 'v1',
      type: 'inspection',
      title: 'Expired Inspection',
      expiryDate: pastExpired,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    (useCurrency as any).mockReturnValue({ currency: 'USD' });
    (useVehicles as any).mockReturnValue({ vehicles: mockVehicles, loading: false });
    (useVehicleDocuments as any).mockReturnValue({
      documents: mockDocuments,
      loading: false,
      addDocument: mockAddDocument,
      updateDocument: mockUpdateDocument,
      deleteDocument: mockDeleteDocument,
    });
    window.scrollTo = vi.fn();
  });

  test('renders page title and headers', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    expect(screen.getByRole('heading', { name: 'Vehicle Documents' })).toBeInTheDocument();
    expect(
      screen.getByText('Track insurance, registration, inspection and tax before they expire.'),
    ).toBeInTheDocument();
  });


  test('preserves document form CSS hooks with shared FormField wrappers', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    [
      'doc-vehicle',
      'doc-type',
      'doc-title',
      'doc-provider',
      'doc-policy',
      'doc-issue',
      'doc-expiry',
      'doc-cost',
      'doc-notes',
    ].forEach((id) => {
      const control = document.getElementById(id);
      expect(control).not.toBeNull();
      expect(control?.parentElement).toHaveClass(
        'ui-form-field',
        'form-group',
        'documents-form-field',
      );
    });

    expect(screen.getByLabelText(/^Title/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Expiry Date/)).toBeInTheDocument();
    expect(document.getElementById('doc-scan')?.parentElement).toHaveClass('form-group');
    expect(screen.getByRole('button', { name: 'Save Document' })).toHaveClass('ui-button', 'ui-button--primary', 'btn-primary');
  });


  test('uses shared Button for document page actions and preserves variants', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    expect(screen.getByRole('button', { name: 'Back to dashboard' })).toHaveClass(
      'ui-button',
      'ui-button--ghost',
      'back-btn',
    );
    expect(screen.getByRole('button', { name: /All/ })).toHaveClass(
      'ui-button',
      'ui-button--ghost',
      'documents-filter',
    );
    expect(screen.getAllByRole('button', { name: 'Edit' })[0]).toHaveClass(
      'ui-button',
      'ui-button--secondary',
      'btn-secondary-sm',
    );
    expect(screen.getByRole('button', { name: 'Delete Insurance Policy A' })).toHaveClass(
      'ui-button',
      'ui-button--danger',
      'documents-delete-btn',
    );
  });

  test('renders loading spinner when loading', () => {
    (useVehicleDocuments as any).mockReturnValue({
      documents: [],
      loading: true,
    });
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    expect(screen.getByText('Loading documents...')).toBeInTheDocument();
  });

  test('renders empty state when no vehicles', () => {
    (useVehicles as any).mockReturnValue({ vehicles: [], loading: false });
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    expect(screen.getByText('No vehicles yet')).toBeInTheDocument();
  });

  test('navigates to dashboard when back button clicked', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to dashboard' }));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('navigates to add-vehicle from empty state', () => {
    (useVehicles as any).mockReturnValue({ vehicles: [], loading: false });
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add Vehicle' }));
    expect(mockNavigate).toHaveBeenCalledWith('add-vehicle');
  });

  test('filters documents list by vehicle dropdown selection', async () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    expect(screen.getByRole('heading', { name: 'Insurance Policy A' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Registration B' })).toBeInTheDocument();

    const select = screen.getByLabelText('Filter documents by vehicle');
    fireEvent.change(select, { target: { value: 'v1' } });

    expect(screen.getByRole('heading', { name: 'Insurance Policy A' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Registration B' })).not.toBeInTheDocument();
  });

  test('filters by Expiring Soon tab shows only expiring documents', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: /Expiring Soon/ }));
    expect(screen.getByRole('heading', { name: 'Registration B' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Insurance Policy A' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Expired Inspection' })).not.toBeInTheDocument();
  });

  test('filters by Active tab shows only active documents', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: /Active/ }));
    expect(screen.getByRole('heading', { name: 'Insurance Policy A' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Registration B' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Expired Inspection' })).not.toBeInTheDocument();
  });

  test('filters by Expired tab shows only expired documents', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: /Expired \d/ }));
    expect(screen.getByRole('heading', { name: 'Expired Inspection' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Insurance Policy A' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Registration B' })).not.toBeInTheDocument();
  });

  test('shows "No documents in this group" when filter group has no matches', () => {
    (useVehicleDocuments as any).mockReturnValue({
      documents: [
        {
          id: 'doc1',
          vehicleId: 'v1',
          type: 'insurance',
          title: 'Active Doc',
          expiryDate: futureActive,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      loading: false,
      addDocument: mockAddDocument,
      updateDocument: mockUpdateDocument,
      deleteDocument: mockDeleteDocument,
    });
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: /Expired \d/ }));
    expect(screen.getByText('No documents in this group.')).toBeInTheDocument();
  });

  test('shows "No documents logged yet" when document list is empty', () => {
    (useVehicleDocuments as any).mockReturnValue({
      documents: [],
      loading: false,
      addDocument: mockAddDocument,
      updateDocument: mockUpdateDocument,
      deleteDocument: mockDeleteDocument,
    });
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    expect(
      screen.getByText('No documents logged yet. Add one to start tracking renewals.'),
    ).toBeInTheDocument();
  });

  test('submits form to add a new vehicle document successfully', async () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText(/^Title/), {
      target: { value: 'Inspection Certificate' },
    });
    fireEvent.change(screen.getByLabelText(/^Expiry Date/), { target: { value: '2026-10-10' } });
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'TUV' } });
    fireEvent.change(screen.getByLabelText('Cost'), { target: { value: '150.50' } });

    fireEvent.submit(screen.getByRole('button', { name: 'Save Document' }));

    await waitFor(() => {
      expect(mockAddDocument).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Inspection Certificate',
          expiryDate: expect.any(Date),
          provider: 'TUV',
          cost: 150.5,
          vehicleId: 'v1',
        }),
      );
    });
    expect(toast.success).toHaveBeenCalledWith('Document saved.');
  });

  test('shows validation error when title is empty', async () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText(/^Expiry Date/), { target: { value: '2027-01-01' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Document' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Please enter a document title.');
    });
    expect(mockAddDocument).not.toHaveBeenCalled();
  });

  test('shows validation error when expiry date is missing', async () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: 'Test Doc' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Document' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Please enter an expiry date.');
    });
    expect(mockAddDocument).not.toHaveBeenCalled();
  });

  test('shows generic error toast when addDocument throws', async () => {
    mockAddDocument.mockRejectedValueOnce(new Error('Network error'));
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: 'Test Doc' } });
    fireEvent.change(screen.getByLabelText(/^Expiry Date/), { target: { value: '2027-01-01' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Document' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Could not save document.');
    });
  });

  test('shows generic error toast when updateDocument throws', async () => {
    mockUpdateDocument.mockRejectedValueOnce(new Error('Network error'));
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    fireEvent.submit(screen.getByRole('button', { name: 'Update Document' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Could not save document.');
    });
  });

  test('edits an existing document successfully', async () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    const editBtn = screen.getAllByRole('button', { name: 'Edit' })[0];
    fireEvent.click(editBtn);

    const titleInput = screen.getByLabelText(/^Title/) as HTMLInputElement;
    expect(titleInput.value).toBe('Insurance Policy A');

    fireEvent.change(titleInput, { target: { value: 'Updated Insurance Policy' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Update Document' }));

    await waitFor(() => {
      expect(mockUpdateDocument).toHaveBeenCalledWith(
        'doc1',
        expect.objectContaining({
          title: 'Updated Insurance Policy',
        }),
      );
    });
    expect(toast.success).toHaveBeenCalledWith('Document updated.');
  });

  test('cancel edit button resets form back to add mode', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    expect(screen.getByRole('heading', { level: 2, name: 'Edit Document' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Add Document' })).toBeInTheDocument();
  });

  test('deletes a document after confirmation', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    const deleteBtn = screen.getAllByRole('button', { name: /Delete/ })[0];
    fireEvent.click(deleteBtn);

    expect(confirmSpy).toHaveBeenCalled();
    await waitFor(() => {
      expect(mockDeleteDocument).toHaveBeenCalledWith('doc1');
    });
    expect(toast.success).toHaveBeenCalledWith('Document deleted.');
  });

  test('does not delete when user cancels confirmation dialog', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Delete/ })[0]);

    expect(mockDeleteDocument).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  test('shows error toast when delete fails', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockDeleteDocument.mockRejectedValueOnce(new Error('Delete failed'));
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Delete/ })[0]);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Could not delete document.');
    });
  });

  test('changing document type select updates form state', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    const typeSelect = screen.getByLabelText('Type') as HTMLSelectElement;
    fireEvent.change(typeSelect, { target: { value: 'road-tax' } });
    expect(typeSelect.value).toBe('road-tax');
  });

  test('policy number field updates form state', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    const policyInput = screen.getByLabelText('Policy / Ref #') as HTMLInputElement;
    fireEvent.change(policyInput, { target: { value: 'POL-999' } });
    expect(policyInput.value).toBe('POL-999');
  });

  test('issue date field updates form state', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    const issueDateInput = screen.getByLabelText('Issue Date') as HTMLInputElement;
    fireEvent.change(issueDateInput, { target: { value: '2026-01-01' } });
    expect(issueDateInput.value).toBe('2026-01-01');
  });

  test('notes textarea updates form state', () => {
    render(<VehicleDocuments onNavigate={mockNavigate} />);
    const notesTextarea = screen.getByLabelText('Notes') as HTMLTextAreaElement;
    fireEvent.change(notesTextarea, { target: { value: 'Some notes here' } });
    expect(notesTextarea.value).toBe('Some notes here');
  });

  test('vehicle select changes the assigned vehicle for submission', async () => {
    mockAddDocument.mockResolvedValueOnce(undefined);
    render(<VehicleDocuments onNavigate={mockNavigate} />);

    const vehicleSelect = screen.getByLabelText('Vehicle') as HTMLSelectElement;
    fireEvent.change(vehicleSelect, { target: { value: 'v2' } });

    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: 'My Doc' } });
    fireEvent.change(screen.getByLabelText(/^Expiry Date/), { target: { value: '2027-01-01' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save Document' }));

    await waitFor(() => {
      expect(mockAddDocument).toHaveBeenCalledWith(expect.objectContaining({ vehicleId: 'v2' }));
    });
  });

  test('editing a document with receiptPhotos shows Remove scan button', () => {
    const docWithPhotos = {
      id: 'doc4',
      vehicleId: 'v1',
      type: 'insurance',
      title: 'Policy With Scan',
      expiryDate: futureActive,
      receiptPhotos: [{ id: 'photo-1', size: 5000, uploadedAt: new Date() }],
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    (useVehicleDocuments as any).mockReturnValue({
      documents: [docWithPhotos],
      loading: false,
      addDocument: mockAddDocument,
      updateDocument: mockUpdateDocument,
      deleteDocument: mockDeleteDocument,
    });

    render(<VehicleDocuments onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    expect(screen.getByRole('button', { name: 'Remove scan' })).toBeInTheDocument();
  });

  test('remove scan button removes the photo from form', async () => {
    const docWithPhotos = {
      id: 'doc4',
      vehicleId: 'v1',
      type: 'insurance',
      title: 'Policy With Scan',
      expiryDate: futureActive,
      receiptPhotos: [{ id: 'photo-1', size: 5000, uploadedAt: new Date() }],
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    (useVehicleDocuments as any).mockReturnValue({
      documents: [docWithPhotos],
      loading: false,
      addDocument: mockAddDocument,
      updateDocument: mockUpdateDocument,
      deleteDocument: mockDeleteDocument,
    });

    render(<VehicleDocuments onNavigate={mockNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove scan' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Remove scan' })).not.toBeInTheDocument();
    });
  });
});
