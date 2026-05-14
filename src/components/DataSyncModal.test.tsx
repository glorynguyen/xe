import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DataSyncModal from './DataSyncModal';
import { SyncService } from '../services/syncService';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { User } from '../types';

vi.mock('../services/syncService', () => ({
    SyncService: vi.fn().mockImplementation(function() {
        return {
            handleDataConflict: vi.fn().mockResolvedValue(undefined)
        };
    })
}));

describe('DataSyncModal', () => {
    const mockUser: User = { uid: 'u1', email: 'test@example.com', displayName: 'Test User', photoURL: '' };
    const mockOnComplete = vi.fn();
    const mockOnCancel = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    test('renders correctly', () => {
        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
        expect(screen.getByText(/Sync Your Data/)).toBeInTheDocument();
        expect(screen.getByText('Merge Both (Recommended)')).toBeInTheDocument();
    });

    test('allows selecting "Keep Device Data" option', () => {
        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);

        const localOption = screen.getByText('Keep Device Data').closest('.sync-option');
        if (localOption) {
            fireEvent.click(localOption);
            expect(localOption).toHaveClass('selected');
            const radio = screen.getAllByRole('radio')[0] as HTMLInputElement;
            expect(radio.checked).toBe(true);
        }
    });

    test('allows selecting "Keep Cloud Data" option', () => {
        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);

        const cloudOption = screen.getByText('Keep Cloud Data').closest('.sync-option');
        if (cloudOption) {
            fireEvent.click(cloudOption);
            expect(cloudOption).toHaveClass('selected');
            const radio = screen.getAllByRole('radio')[1] as HTMLInputElement;
            expect(radio.checked).toBe(true);
        }
    });

    test('allows selecting options via radio buttons', () => {
        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);

        const radios = screen.getAllByRole('radio');

        fireEvent.click(radios[0]);
        expect(radios[0]).toBeChecked();

        fireEvent.click(radios[1]);
        expect(radios[1]).toBeChecked();
        expect(radios[0]).not.toBeChecked();

        fireEvent.click(radios[2]);
        expect(radios[2]).toBeChecked();
        expect(radios[1]).not.toBeChecked();
    });

    test('Continue button is disabled when no option is selected', () => {
        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
        const continueButton = screen.getByText('Continue');
        expect(continueButton).toBeDisabled();
        
        // Attempt to click even if disabled to cover early return branch
        fireEvent.click(continueButton);
        expect(SyncService).not.toHaveBeenCalled();
    });

    test('disables buttons while syncing', async () => {
        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);

        const mergeOption = screen.getByText('Merge Both (Recommended)').closest('.sync-option');
        if (mergeOption) {
            fireEvent.click(mergeOption);
        }

        fireEvent.click(screen.getByText('Continue'));

        expect(screen.getByText(/Syncing/)).toBeInTheDocument();
        expect(screen.getByText('Cancel')).toBeDisabled();
        expect(screen.getByRole('button', { name: /Syncing/ })).toBeDisabled();
    });

    test('calls SyncService and onComplete when Continue is clicked', async () => {
        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
        
        const mergeOption = screen.getByText('Merge Both (Recommended)').closest('.sync-option');
        if (mergeOption) {
            fireEvent.click(mergeOption);
        }

        fireEvent.click(screen.getByText('Continue'));
        
        expect(screen.getByText(/Syncing/)).toBeInTheDocument();
        
        await waitFor(() => expect(mockOnComplete).toHaveBeenCalled(), { timeout: 2000 });
    });

    test('handles sync error', async () => {
        vi.mocked(SyncService).mockImplementationOnce(() => ({
            handleDataConflict: vi.fn().mockRejectedValue(new Error('Sync failed'))
        } as unknown as SyncService));

        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
        
        const mergeOption = screen.getByText('Merge Both (Recommended)').closest('.sync-option');
        if (mergeOption) {
            fireEvent.click(mergeOption);
        }

        fireEvent.click(screen.getByText('Continue'));
        
        await waitFor(() => expect(screen.getByText('⚠️ Failed to sync data. Please try again.')).toBeInTheDocument());
    });

    test('calls onCancel when Cancel is clicked', () => {
        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
        fireEvent.click(screen.getByText('Cancel'));
        expect(mockOnCancel).toHaveBeenCalled();
    });
});
