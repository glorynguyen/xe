import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Modal from './Modal';

describe('Modal', () => {
  afterEach(() => {
    document.body.style.overflow = '';
  });

  it('does not render while closed', () => {
    render(<Modal isOpen={false} onClose={vi.fn()} title="Confirm">Body</Modal>);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders an accessible dialog with its description and content', () => {
    render(
      <Modal isOpen onClose={vi.fn()} title="Confirm action" description="Please review">
        Dialog body
      </Modal>,
    );

    expect(screen.getByRole('dialog', { name: 'Confirm action' })).toHaveAccessibleDescription('Please review');
    expect(screen.getByText('Dialog body')).toBeInTheDocument();
  });

  it('closes on Escape and restores body scrolling', async () => {
    const onClose = vi.fn();
    const { rerender } = render(<Modal isOpen onClose={onClose} title="Confirm">Body</Modal>);

    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.body.style.overflow).toBe('hidden');

    rerender(<Modal isOpen={false} onClose={onClose} title="Confirm">Body</Modal>);
    await waitFor(() => expect(document.body.style.overflow).toBe(''));
  });

  it('closes on backdrop interaction but not content interaction', () => {
    const onClose = vi.fn();
    render(<Modal isOpen onClose={onClose} title="Confirm">Body</Modal>);

    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('can disable the close button while an action is in progress', () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen onClose={onClose} title="Confirm" closeDisabled>
        Body
      </Modal>,
    );

    const closeButton = screen.getByRole('button', { name: 'Close dialog' });
    expect(closeButton).toBeDisabled();
    fireEvent.click(closeButton);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('can disable backdrop and Escape dismissal', () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen onClose={onClose} title="Confirm" closeOnBackdrop={false} closeOnEscape={false}>
        Body
      </Modal>,
    );

    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });
});
