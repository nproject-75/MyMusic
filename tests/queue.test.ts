import { describe, expect, it } from 'vitest';
import {
  advance,
  appendToQueue,
  createEmptyQueue,
  filterMissing,
  insertNext,
  jumpTo,
  moveInQueue,
  removeAt,
  rewind,
  setRepeat,
  setShuffle,
  startQueue,
} from '../src/lib/queue';

const ids = ['a', 'b', 'c', 'd', 'e'];

describe('queue engine', () => {
  it('starts a queue at the requested index', () => {
    const state = startQueue(ids, 2);
    expect(state.queue).toEqual(ids);
    expect(state.index).toBe(2);
    expect(state.order).toEqual([0, 1, 2, 3, 4]);
    expect(state.cursor).toBe(2);
  });

  it('advances and stops at the end when repeat is off', () => {
    let state = startQueue(ids, 3);
    const first = advance(state);
    expect(first.action).toBe('next');
    state = first.state;
    expect(state.index).toBe(4);

    const atEnd = advance(state);
    expect(atEnd.action).toBe('stop');
    expect(atEnd.state.index).toBe(4);
  });

  it('wraps around when repeat is all', () => {
    let state = startQueue(ids, 4);
    state = setRepeat(state, 'all');
    const result = advance(state);
    expect(result.action).toBe('next');
    expect(result.state.index).toBe(0);
  });

  it('repeats the current track for auto-advance in repeat one', () => {
    const state = setRepeat(startQueue(ids, 1), 'one');
    const result = advance(state, { auto: true });
    expect(result.action).toBe('repeat-current');
    expect(result.state.index).toBe(1);
    // Manual next still moves on.
    expect(advance(state, { auto: false }).action).toBe('next');
  });

  it('shuffle keeps the current track first and visits everything once', () => {
    const state = startQueue(ids, 2, { shuffle: true });
    expect(state.order[0]).toBe(2);
    expect([...state.order].sort()).toEqual([0, 1, 2, 3, 4]);
    const visited: string[] = [];
    let cursorState = state;
    for (let i = 0; i < ids.length; i += 1) {
      visited.push(cursorState.queue[cursorState.index]);
      const result = advance(cursorState);
      if (result.action !== 'next') break;
      cursorState = result.state;
    }
    expect(new Set(visited).size).toBe(ids.length);
  });

  it('restores linear order when shuffle is disabled', () => {
    const shuffled = startQueue(ids, 3, { shuffle: true });
    const linear = setShuffle(shuffled, false);
    expect(linear.order).toEqual([0, 1, 2, 3, 4]);
    expect(linear.cursor).toBe(3);
    expect(linear.index).toBe(3);
  });

  it('rewinds, and reports when it can only restart', () => {
    let state = startQueue(ids, 0);
    expect(rewind(state).changed).toBe(false);
    state = setRepeat(state, 'all');
    const wrapped = rewind(state);
    expect(wrapped.changed).toBe(true);
    expect(wrapped.state.index).toBe(4);
  });

  it('appends to a queue and starts one when empty', () => {
    const empty = appendToQueue(createEmptyQueue(), ['x', 'y']);
    expect(empty.queue).toEqual(['x', 'y']);
    expect(empty.index).toBe(0);

    const state = appendToQueue(startQueue(ids, 2), ['x', 'y']);
    expect(state.queue).toEqual([...ids, 'x', 'y']);
    expect(state.index).toBe(2);
    expect(state.order.slice(-2)).toEqual([5, 6]);
  });

  it('inserts after the current track', () => {
    const state = insertNext(startQueue(ids, 1), ['x', 'y']);
    expect(state.queue).toEqual(['a', 'b', 'x', 'y', 'c', 'd', 'e']);
    expect(state.index).toBe(1);
    expect(advance(state).state.queue[advance(state).state.index]).toBe('x');
  });

  it('removes the current track and stops playback', () => {
    const state = startQueue(ids, 2);
    const result = removeAt(state, 2);
    expect(result.removedCurrent).toBe(true);
    expect(result.state.index).toBe(-1);
    expect(result.state.queue).toEqual(['a', 'b', 'd', 'e']);
  });

  it('keeps the current track when removing others', () => {
    const state = startQueue(ids, 3);
    const result = removeAt(state, 1);
    expect(result.removedCurrent).toBe(false);
    expect(result.state.index).toBe(2);
    expect(result.state.queue[result.state.index]).toBe('d');
    expect(result.state.order[result.state.cursor]).toBe(2);
  });

  it('jumps to a track', () => {
    const state = jumpTo(startQueue(ids, 0), 3);
    expect(state.index).toBe(3);
    expect(state.order[state.cursor]).toBe(3);
  });

  it('moves tracks and keeps the current track selected', () => {
    const state = moveInQueue(startQueue(ids, 2), 0, 4);
    expect(state.queue).toEqual(['b', 'c', 'd', 'e', 'a']);
    expect(state.queue[state.index]).toBe('c');
    expect(state.order[state.cursor]).toBe(state.index);
  });

  it('drops missing tracks from the queue', () => {
    const state = filterMissing(startQueue(ids, 2), new Set(['a', 'c', 'e']));
    expect(state.queue).toEqual(['a', 'c', 'e']);
    expect(state.index).toBe(1);
    expect(state.queue[state.index]).toBe('c');
  });

  it('handles empty queues safely', () => {
    const empty = createEmptyQueue();
    expect(advance(empty).action).toBe('stop');
    expect(rewind(empty).changed).toBe(false);
    expect(removeAt(empty, 0).state.queue).toEqual([]);
  });
});
