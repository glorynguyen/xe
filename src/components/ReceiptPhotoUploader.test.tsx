import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ReceiptPhotoUploader from './ReceiptPhotoUploader';
import { useAuth } from '../contexts/AuthContext';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { 
    getPhotoBlob, 
    compressImage, 
    savePhotoLocal, 
    canUploadPhoto,
    deletePhotoLocal
} from '../services/photoService';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
    useAuth: vi.fn(),
}));

vi.mock('../hooks/useMaintenanceRecords', () => ({
    useMaintenanceRecords: vi.fn(),
}));

vi.mock('../services/photoService', () => ({
    getPhotoBlob: vi.fn(),
    compressImage: vi.fn(),
    savePhotoLocal: vi.fn(),
    canUploadPhoto: vi.fn(),
    deletePhotoLocal: vi.fn(),
}));

// Mock URL.createObjectURL and revokeObjectURL
window.URL.createObjectURL = vi.fn(() => 'mock-url');
window.URL.revokeObjectURL = vi.fn();

describe('ReceiptPhotoUploader', () => {
    const mockOnChange = vi.fn();
    const mockOnCapHit = vi.fn();
    const mockPhotos = [{ id: 'p1', size: 100 }];

    beforeEach(() => {
        vi.clearAllMocks();
        (useAuth as any).mockReturnValue({ user: { uid: 'u1' } });
        (useMaintenanceRecords as any).mockReturnValue({ maintenanceRecords: [] });
    });

    test('renders correctly', async () => {
        (getPhotoBlob as any).mockResolvedValue(new Blob());
        
        render(
            <ReceiptPhotoUploader 
                vehicleId="v1" 
                photos={mockPhotos} 
                onChange={mockOnChange} 
                onCapHit={mockOnCapHit} 
            />
        );

        await waitFor(() => expect(screen.getByAltText('Receipt')).toBeInTheDocument());
        expect(screen.getByText('Add photo')).toBeInTheDocument();
    });

    test('handles file upload', async () => {
        const file = new File(['test'], 'test.png', { type: 'image/png' });
        const mockBlob = new Blob(['compressed'], { type: 'image/webp' });
        
        (compressImage as any).mockResolvedValue(mockBlob);
        (canUploadPhoto as any).mockReturnValue({ allowed: true });
        (savePhotoLocal as any).mockResolvedValue({ id: 'p2', size: 50 });

        render(
            <ReceiptPhotoUploader 
                vehicleId="v1" 
                photos={[]} 
                onChange={mockOnChange} 
                onCapHit={mockOnCapHit} 
            />
        );

        const input = screen.getByLabelText(/Add photo/i);
        fireEvent.change(input, { target: { files: [file] } });

        await waitFor(() => expect(mockOnChange).toHaveBeenCalled());
        expect(mockOnChange).toHaveBeenCalledWith([{ id: 'p2', size: 50 }]);
    });

    test('handles cap hit', async () => {
        const file = new File(['test'], 'test.png', { type: 'image/png' });
        (compressImage as any).mockResolvedValue(new Blob());
        (canUploadPhoto as any).mockReturnValue({ allowed: false, reason: 'vehicle-cap' });

        render(
            <ReceiptPhotoUploader 
                vehicleId="v1" 
                photos={[]} 
                onChange={mockOnChange} 
                onCapHit={mockOnCapHit} 
            />
        );

        const input = screen.getByLabelText(/Add photo/i);
        fireEvent.change(input, { target: { files: [file] } });

        await waitFor(() => expect(mockOnCapHit).toHaveBeenCalledWith('vehicle-cap'));
    });

    test('removes photo', async () => {
        (getPhotoBlob as any).mockResolvedValue(new Blob());

        render(
            <ReceiptPhotoUploader 
                vehicleId="v1" 
                photos={mockPhotos} 
                onChange={mockOnChange} 
                onCapHit={mockOnCapHit} 
            />
        );

        await waitFor(() => expect(screen.getByAltText('Receipt')).toBeInTheDocument());
        
        fireEvent.click(screen.getByLabelText('Remove photo'));
        
        expect(mockOnChange).toHaveBeenCalledWith([]);
        expect(deletePhotoLocal).toHaveBeenCalledWith('p1');
    });

    test('opens and closes preview', async () => {
        (getPhotoBlob as any).mockResolvedValue(new Blob());

        render(
            <ReceiptPhotoUploader 
                vehicleId="v1" 
                photos={mockPhotos} 
                onChange={mockOnChange} 
                onCapHit={mockOnCapHit} 
            />
        );

        await waitFor(() => expect(screen.getByAltText('Receipt')).toBeInTheDocument());
        
        fireEvent.click(screen.getByAltText('Receipt'));
        expect(screen.getByAltText('Receipt Preview')).toBeInTheDocument();
        
        // eslint-disable-next-line testing-library/no-node-access
        fireEvent.click(document.querySelector('.photo-preview-close')!);
        expect(screen.queryByAltText('Receipt Preview')).not.toBeInTheDocument();
    });
});
