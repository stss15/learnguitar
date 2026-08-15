import { act, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { useDialogFocus } from './useDialogFocus';

function Harness() {
  const [open, setOpen] = useState(false);
  const dialogRef = useDialogFocus<HTMLElement>(open, () => setOpen(false));
  return <><button onClick={() => setOpen(true)} type="button">Open</button>{open ? <section aria-modal="true" ref={dialogRef} role="dialog" tabIndex={-1}><button type="button">First</button><button onClick={() => setOpen(false)} type="button">Last</button></section> : null}</>;
}

describe('useDialogFocus', () => {
  it('focuses, traps, closes with Escape and restores the opener', async () => {
    const view = render(<Harness />);
    const opener = view.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    await act(() => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve())));
    const first = view.getByRole('button', { name: 'First' });
    const last = view.getByRole('button', { name: 'Last' });
    expect(first).toHaveFocus();

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(first).toHaveFocus();

    fireEvent.keyDown(first, { key: 'Escape' });
    expect(view.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
