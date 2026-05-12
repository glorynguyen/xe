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

    test('allows selecting an option', () => {
        render(<DataSyncModal user={mockUser} onComplete={mockOnComplete} onCancel={mockOnCancel} />);
        
        const mergeOption = screen.getByText('Merge Both (Recommended)').closest('.sync-option');
        if (mergeOption) {
            fireEvent.click(mergeOption);
            expect(mergeOption).toHaveClass('selected');
        }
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
        (SyncService as any).mockImplementationOnce(() => ({
            handleDataConflict: vi.fn().mockRejectedValue(new Error('Sync failed'))
        }));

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
