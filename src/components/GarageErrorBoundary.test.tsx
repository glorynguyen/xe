import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GarageErrorBoundary from './GarageErrorBoundary';

function BrokenGarage(): ReactElement {
  throw new Error('Garage render failed');
}

describe('GarageErrorBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a recoverable fallback when the Garage page throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    render(
      <GarageErrorBoundary>
        <BrokenGarage />
      </GarageErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Không thể mở Gara')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Thử tải lại Gara' })).toBeTruthy();
  });

  it('retries only the wrapped Garage subtree', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let shouldThrow = true;

    function SometimesBrokenGarage() {
      if (shouldThrow) throw new Error('Temporary failure');
      return <p>Garage recovered</p>;
    }

    render(
      <GarageErrorBoundary>
        <SometimesBrokenGarage />
      </GarageErrorBoundary>,
    );

    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: 'Thử tải lại Gara' }));

    expect(screen.getByText('Garage recovered')).toBeTruthy();
  });

  it('copies a diagnostic report without collecting application records', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(
      <GarageErrorBoundary>
        <BrokenGarage />
      </GarageErrorBoundary>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sao chép báo cáo lỗi' }));

    await screen.findByText('Đã sao chép báo cáo.');
    expect(writeText).toHaveBeenCalledOnce();
    const report = JSON.parse(writeText.mock.calls[0][0] as string);
    expect(report.reportType).toBe('OilReminder Garage diagnostic');
    expect(report.error.message).toBe('Garage render failed');
    expect(report).not.toHaveProperty('vehicles');
    expect(report).not.toHaveProperty('maintenanceRecords');
  });
});
