import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import HoldToConfirmButton from './HoldToConfirmButton';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('HoldToConfirmButton', () => {
  it('does not confirm on a quick click and cancels hold on pointer up', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(
      <HoldToConfirmButton onConfirm={onConfirm} title="Reset code">
        Reset
      </HoldToConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: /Reset code/i });
    fireEvent.pointerDown(btn, { button: 0 });
    expect(btn.getAttribute('data-holding')).toBe('true');

    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.pointerUp(btn);

    expect(btn.getAttribute('data-holding')).toBe('false');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('confirms after holding for the full duration', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(
      <HoldToConfirmButton onConfirm={onConfirm} holdMs={2000} title="Reset code">
        Reset
      </HoldToConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: /Reset code/i });
    fireEvent.pointerDown(btn, { button: 0 });
    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('data-holding')).toBe('false');
  });
});
