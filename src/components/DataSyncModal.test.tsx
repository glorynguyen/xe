import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DataSyncModal from './DataSyncModal';
import { SyncService } from '../services/syncService';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { User } from '../types';

vi.mock('../services/syncService', () => ({
  SyncService: vi.fn().mockImplementation(function () {
    return { handleDataConflict: vi.fn().mockResolvedValue(undefined) };
  }),
}));

describe('DataSyncModal', () => {
  const mockUser: User = {
    uid: 'u1',
    email: 'test@example.com',
    displayName: 'Test User',
    photoURL: '',
  };
  const mockOnComplete = vi.fn();
  const mockOnCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('renders the two supported sync choices and explains merge is unavailable', () => {
    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    expect(screen.getByText(/Sync Your Data/)).toBeInTheDocument();
    expect(screen.getByText('Claim Device Data')).toBeInTheDocument();
    expect(screen.getByText('Keep Cloud Data')).toBeInTheDocument();
    expect(screen.getByText('Merge Both (Unavailable)')).toBeInTheDocument();
  });

  test('merge option is disabled and cannot be selected', () => {
    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(radios[2]).toBeDisabled();
    expect(radios[2]).not.toBeChecked();
    expect(screen.getByText('Merge Both (Unavailable)').closest('.sync-option')).toHaveAttribute('aria-disabled', 'true');
  });

  test('allows selecting Claim Device Data', () => {
    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    fireEvent.click(screen.getByText('Claim Device Data').closest('.sync-option')!);
    expect(screen.getAllByRole('radio')[0]).toBeChecked();
  });

  test('allows selecting Keep Cloud Data', () => {
    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    fireEvent.click(screen.getByText('Keep Cloud Data').closest('.sync-option')!);
    expect(screen.getAllByRole('radio')[1]).toBeChecked();
  });

  test('Continue is disabled until a supported option is selected', () => {
    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(SyncService).not.toHaveBeenCalled();
  });

  test('calls SyncService with keep-local and completes', async () => {
    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    fireEvent.click(screen.getByText('Claim Device Data').closest('.sync-option')!);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText(/Syncing/)).toBeInTheDocument();
    await waitFor(() => {
      expect(SyncService).toHaveBeenCalledWith('u1');
      const instance = vi.mocked(SyncService).mock.results[0].value;
      expect(instance.handleDataConflict).toHaveBeenCalledWith('keep-local');
    });
    await waitFor(() => expect(mockOnComplete).toHaveBeenCalled(), { timeout: 2500 });
  });

  test('calls SyncService with keep-cloud', async () => {
    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    fireEvent.click(screen.getByText('Keep Cloud Data').closest('.sync-option')!);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => {
      const instance = vi.mocked(SyncService).mock.results[0].value;
      expect(instance.handleDataConflict).toHaveBeenCalledWith('keep-cloud');
    });
  });

  test('handles sync error', async () => {
    vi.mocked(SyncService).mockImplementationOnce(
      function () {
        return { handleDataConflict: vi.fn().mockRejectedValue(new Error('Sync failed')) } as unknown as SyncService;
      },
    );
    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    fireEvent.click(screen.getByText('Claim Device Data').closest('.sync-option')!);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(screen.getByText('⚠️ Failed to sync data. Please try again.')).toBeInTheDocument(),
    );
  });

  test('disables controls while syncing and re-enables them after completion', async () => {
    let resolveSync!: () => void;
    vi.mocked(SyncService).mockImplementationOnce(
      function () {
        return {
          handleDataConflict: vi.fn(
            () => new Promise<void>((resolve) => { resolveSync = resolve; }),
          ),
        } as unknown as SyncService;
      },
    );

    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    fireEvent.click(screen.getByText('Claim Device Data').closest('.sync-option')!);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Wait for React to commit the syncing state before asserting disabled controls.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      expect(screen.getByRole('button', { name: /Syncing/ })).toBeDisabled();
    });

    resolveSync();

    // The finally block should restore the controls when the sync promise settles.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    });
  });

  test('calls onCancel when Cancel is clicked', () => {
    render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockOnCancel).toHaveBeenCalled();
  });
});
