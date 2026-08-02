import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import toast from 'react-hot-toast';
import OdometerEditor from './OdometerEditor';

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../hooks/useDistanceUnit', () => ({
  useDistanceUnit: () => ({ distanceUnit: 'km', setDistanceUnit: vi.fn() }),
}));

describe('OdometerEditor', () => {
  const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    consoleErrorSpy.mockClear();
  });

  test('renders quick display with label and opens editor with current odometer', () => {
    const onUpdate = vi.fn();

    render(
      <OdometerEditor
        vehicleId="v1"
        vehicleName="Civic"
        odometer={12345}
        onUpdate={onUpdate}
        variant="quick"
        showLabel
      />,
    );

    expect(screen.getByText('Odometer:')).toBeInTheDocument();
    expect(screen.getByText('12,345 km')).toBeInTheDocument();
    expect(screen.getByText('12,345 km')).toHaveClass('odo-value');

    fireEvent.click(screen.getByLabelText('Update Odometer for Civic'));

    const input = screen.getByLabelText('New odometer reading');
    expect(input).toHaveClass('odo-quick-input');
    expect(input).toHaveValue(12345);
  });

  test('renders inline display without label and cancels editing', () => {
    const onUpdate = vi.fn();

    render(
      <OdometerEditor
        vehicleId="v2"
        vehicleName="RAV4"
        odometer={0}
        onUpdate={onUpdate}
        variant="inline"
      />,
    );

    expect(screen.queryByText('Odometer:')).not.toBeInTheDocument();
    expect(screen.getByText('0 km')).not.toHaveClass('odo-value');

    fireEvent.click(screen.getByLabelText('Update Odometer for RAV4'));

    const input = screen.getByLabelText('New odometer reading');
    expect(input).toHaveClass('odo-inline-input');
    expect(input).toHaveValue(null);

    fireEvent.change(input, { target: { value: '4000' } });
    fireEvent.click(screen.getByText('✕'));

    expect(screen.getByText('0 km')).toBeInTheDocument();
    expect(screen.queryByLabelText('New odometer reading')).not.toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  test('rejects empty and negative odometer values', () => {
    const onUpdate = vi.fn();

    render(
      <OdometerEditor
        vehicleId="v3"
        vehicleName="Accord"
        odometer={0}
        onUpdate={onUpdate}
        variant="inline"
      />,
    );

    fireEvent.click(screen.getByLabelText('Update Odometer for Accord'));
    fireEvent.click(screen.getByText('✓'));
    expect(toast.error).toHaveBeenCalledWith('Please enter a valid odometer reading');

    fireEvent.change(screen.getByLabelText('New odometer reading'), { target: { value: '-1' } });
    fireEvent.click(screen.getByText('✓'));

    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(toast.error).toHaveBeenLastCalledWith('Please enter a valid odometer reading');
    expect(onUpdate).not.toHaveBeenCalled();
  });

  test('saves valid odometer updates and returns to display mode', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);

    render(
      <OdometerEditor
        vehicleId="v4"
        vehicleName="Pilot"
        odometer={2500}
        onUpdate={onUpdate}
        variant="quick"
      />,
    );

    fireEvent.click(screen.getByLabelText('Update Odometer for Pilot'));
    fireEvent.change(screen.getByLabelText('New odometer reading'), { target: { value: '3000' } });
    fireEvent.click(screen.getByText('✓'));

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledWith('v4', {
        currentOdometer: 3000,
        currentOdometerUpdatedAt: expect.any(Date),
      });
      expect(toast.success).toHaveBeenCalledWith('Odometer updated!');
      expect(screen.queryByLabelText('New odometer reading')).not.toBeInTheDocument();
    });
  });

  test('keeps editor open and reports errors when update fails', async () => {
    const updateError = new Error('Network unavailable');
    const onUpdate = vi.fn().mockRejectedValue(updateError);

    render(
      <OdometerEditor
        vehicleId="v5"
        vehicleName="CR-V"
        odometer={500}
        onUpdate={onUpdate}
        variant="inline"
      />,
    );

    fireEvent.click(screen.getByLabelText('Update Odometer for CR-V'));
    fireEvent.change(screen.getByLabelText('New odometer reading'), { target: { value: '600' } });
    fireEvent.click(screen.getByText('✓'));

    await waitFor(() => {
      expect(consoleErrorSpy).toHaveBeenCalledWith('Failed to update odometer:', updateError);
      expect(toast.error).toHaveBeenCalledWith('Failed to update odometer');
      expect(screen.getByLabelText('New odometer reading')).toBeInTheDocument();
    });
  });

  test('skips write when displayed value is unchanged to prevent rounding drift', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);

    render(
      <OdometerEditor
        vehicleId="v6"
        vehicleName="Corolla"
        odometer={10000}
        onUpdate={onUpdate}
        variant="quick"
      />,
    );

    fireEvent.click(screen.getByLabelText('Update Odometer for Corolla'));
    // Submit without changing the prefilled value
    fireEvent.click(screen.getByText('✓'));

    await waitFor(() => {
      expect(onUpdate).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('New odometer reading')).not.toBeInTheDocument();
    });
  });
});
