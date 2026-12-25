import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import LandingPage from './LandingPage';
import { useAuth } from '../contexts/AuthContext';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

describe('LandingPage', () => {
  const mockNavigate = vi.fn();
  const mockSignIn = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    (useAuth as any).mockReturnValue({ signInWithGoogle: mockSignIn });
  });


  test('uses shared buttons for all landing page actions', () => {
    render(<LandingPage onNavigate={mockNavigate} />);

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(4);
    buttons.forEach((button) => expect(button).toHaveClass('ui-button'));
  });

  test('renders correctly', () => {
    render(<LandingPage onNavigate={mockNavigate} />);
    expect(
      screen.getByRole('heading', { level: 1, name: /Free Car Maintenance Tracker/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("Start Tracking — It's Free!")).toBeInTheDocument();
    expect(screen.getByTestId('try-without-account-btn')).toBeInTheDocument();
  });

  test('handles google sign in', async () => {
    render(<LandingPage onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByText("Start Tracking — It's Free!"));
    expect(mockSignIn).toHaveBeenCalled();
  });

  test('handles sign in error', async () => {
    mockSignIn.mockRejectedValueOnce(new Error('Sign in failed'));

    render(<LandingPage onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByText("Start Tracking — It's Free!"));

    await waitFor(() =>
      expect(screen.getByText('Failed to sign in. Please try again.')).toBeInTheDocument(),
    );
  });

  test('navigates to dashboard when "Try Without Account" is clicked', () => {
    render(<LandingPage onNavigate={mockNavigate} />);

    fireEvent.click(screen.getByTestId('try-without-account-btn'));
    expect(mockNavigate).toHaveBeenCalledWith('dashboard');
  });

  test('renders all sections', () => {
    render(<LandingPage onNavigate={mockNavigate} />);
    expect(
      screen.getByText('Everything You Need to Manage Vehicle Maintenance'),
    ).toBeInTheDocument();
    expect(screen.getByText('Track Every Type of Vehicle Service')).toBeInTheDocument();
    expect(screen.getByText('Start Tracking Maintenance in 30 Seconds')).toBeInTheDocument();
    expect(screen.getByText('Frequently Asked Questions')).toBeInTheDocument();
  });

  test('handles header sign in button', () => {
    render(<LandingPage onNavigate={mockNavigate} />);
    const signInButtons = screen.getAllByText('Sign In');
    fireEvent.click(signInButtons[0]);
    expect(mockSignIn).toHaveBeenCalled();
  });
});
