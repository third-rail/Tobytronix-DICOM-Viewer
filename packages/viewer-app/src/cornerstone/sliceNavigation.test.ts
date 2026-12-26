import { describe, expect, it, vi } from 'vitest';
import { scrollToSliceIndex } from './sliceNavigation';

describe('scrollToSliceIndex', () => {
  it('does nothing when already at the target', () => {
    const stepOne = vi.fn();
    scrollToSliceIndex(() => 5, stepOne, 5);
    expect(stepOne).not.toHaveBeenCalled();
  });

  it('steps one at a time up to the target', () => {
    let index = 10;
    const stepOne = vi.fn((direction: 1 | -1) => {
      index += direction;
    });
    scrollToSliceIndex(() => index, stepOne, 16);
    expect(index).toBe(16);
    expect(stepOne).toHaveBeenCalledTimes(6);
    expect(stepOne).toHaveBeenCalledWith(1);
  });

  it('steps one at a time down to the target', () => {
    let index = 289;
    const stepOne = vi.fn((direction: 1 | -1) => {
      index += direction;
    });
    scrollToSliceIndex(() => index, stepOne, 286);
    expect(index).toBe(286);
    expect(stepOne).toHaveBeenCalledTimes(3);
    expect(stepOne).toHaveBeenCalledWith(-1);
  });

  it('converges even when each single step moves the index by a mismatched amount', () => {
    // Simulates the real-world mismatch this function exists to correct: a step call that's
    // supposed to move the index by 1 actually moves it by slightly more some of the time.
    let index = 0;
    let calls = 0;
    const stepOne = vi.fn((direction: 1 | -1) => {
      calls += 1;
      index += direction * (calls % 3 === 0 ? 2 : 1);
    });
    scrollToSliceIndex(() => index, stepOne, 10);
    expect(index).toBe(10);
  });

  it('stops after maxSteps rather than looping forever on an unreachable target', () => {
    const stepOne = vi.fn();
    // getIndex never moves -- as if the viewport refuses to scroll any further (e.g. out of range).
    scrollToSliceIndex(() => 0, stepOne, 999, 25);
    expect(stepOne).toHaveBeenCalledTimes(25);
  });
});
