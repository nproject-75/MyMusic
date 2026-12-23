import type { RepeatMode } from '../types';
import { shuffle as shuffleArray } from './utils';

/**
 * Pure queue engine. The player keeps this state in React and the audio
 * element merely follows it, which makes shuffle/repeat rules testable.
 *
 * - `queue` is the source order of track ids (index === row key in the UI).
 * - `order` is the playback sequence of queue indices.
 * - `cursor` is the position inside `order`; `order[cursor] === index`.
 */
export interface QueueState {
  queue: string[];
  index: number;
  order: number[];
  cursor: number;
  shuffle: boolean;
  repeat: RepeatMode;
}

export type AdvanceAction = 'next' | 'repeat-current' | 'stop';

export function createEmptyQueue(shuffle = false, repeat: RepeatMode = 'off'): QueueState {
  return { queue: [], index: -1, order: [], cursor: 0, shuffle, repeat };
}

function buildOrder(length: number, index: number, shuffle: boolean, rng: () => number): Pick<QueueState, 'order' | 'cursor'> {
  if (length === 0) return { order: [], cursor: 0 };
  const indices = Array.from({ length }, (_, i) => i);
  if (!shuffle) return { order: indices, cursor: index };
  const current = index >= 0 && index < length ? index : 0;
  const others = indices.filter((i) => i !== current);
  return { order: [current, ...shuffleArray(others, rng)], cursor: 0 };
}

export function startQueue(
  trackIds: string[],
  startIndex = 0,
  options: { shuffle?: boolean; repeat?: RepeatMode } = {},
  rng: () => number = Math.random,
): QueueState {
  const queue = trackIds.slice();
  const shuffle = options.shuffle ?? false;
  const repeat = options.repeat ?? 'off';
  if (queue.length === 0) return createEmptyQueue(shuffle, repeat);
  const index = Math.max(0, Math.min(queue.length - 1, startIndex));
  const { order, cursor } = buildOrder(queue.length, index, shuffle, rng);
  return { queue, index, order, cursor, shuffle, repeat };
}

export function setShuffle(state: QueueState, shuffle: boolean, rng: () => number = Math.random): QueueState {
  if (state.shuffle === shuffle) return state;
  if (state.queue.length === 0) return { ...state, shuffle };
  const { order, cursor } = buildOrder(state.queue.length, state.index, shuffle, rng);
  return { ...state, shuffle, order, cursor };
}

export function setRepeat(state: QueueState, repeat: RepeatMode): QueueState {
  return { ...state, repeat };
}

export function advance(
  state: QueueState,
  options: { auto?: boolean } = {},
): { state: QueueState; action: AdvanceAction } {
  if (state.queue.length === 0) return { state, action: 'stop' };
  if (options.auto && state.repeat === 'one') return { state, action: 'repeat-current' };

  const nextCursor = state.cursor + 1;
  if (nextCursor < state.order.length) {
    return {
      state: { ...state, cursor: nextCursor, index: state.order[nextCursor] },
      action: 'next',
    };
  }
  if (state.repeat === 'all' && state.order.length > 0) {
    const cursor = 0;
    return { state: { ...state, cursor, index: state.order[cursor] }, action: 'next' };
  }
  return { state, action: 'stop' };
}

/** Moves one step back in the queue. `changed: false` means "restart current". */
export function rewind(state: QueueState): { state: QueueState; changed: boolean } {
  if (state.queue.length === 0) return { state, changed: false };
  const prevCursor = state.cursor - 1;
  if (prevCursor >= 0) {
    return { state: { ...state, cursor: prevCursor, index: state.order[prevCursor] }, changed: true };
  }
  if (state.repeat === 'all' && state.order.length > 1) {
    const cursor = state.order.length - 1;
    return { state: { ...state, cursor, index: state.order[cursor] }, changed: true };
  }
  return { state, changed: false };
}

export function appendToQueue(state: QueueState, trackIds: string[]): QueueState {
  const additions = trackIds.filter(Boolean);
  if (additions.length === 0) return state;
  if (state.queue.length === 0) {
    return startQueue(additions, 0, { shuffle: state.shuffle, repeat: state.repeat });
  }
  const base = state;
  const startIndex = base.queue.length;
  const queue = [...base.queue, ...additions];
  if (base.shuffle) {
    const order = [...base.order, ...additions.map((_, offset) => startIndex + offset)];
    return { ...base, queue, order };
  }
  const order = queue.map((_, i) => i);
  return { ...base, queue, order, cursor: base.index };
}

export function insertNext(state: QueueState, trackIds: string[]): QueueState {
  if (trackIds.length === 0) return state;
  if (state.queue.length === 0) return startQueue(trackIds, 0, { shuffle: state.shuffle, repeat: state.repeat });
  const insertAt = state.index + 1;
  const queue = [...state.queue.slice(0, insertAt), ...trackIds, ...state.queue.slice(insertAt)];
  const shifted = state.order.map((i) => (i >= insertAt ? i + trackIds.length : i));
  const currentCursor = shifted.indexOf(state.index);
  const newPositions = trackIds.map((_, offset) => insertAt + offset);
  const order = [...shifted.slice(0, currentCursor + 1), ...newPositions, ...shifted.slice(currentCursor + 1)];
  return { ...state, queue, order, cursor: currentCursor };
}

export function removeAt(state: QueueState, queueIndex: number): { state: QueueState; removedCurrent: boolean } {
  if (queueIndex < 0 || queueIndex >= state.queue.length) return { state, removedCurrent: false };
  const removedCurrent = queueIndex === state.index;
  const queue = state.queue.filter((_, i) => i !== queueIndex);
  if (queue.length === 0) return { state: createEmptyQueue(state.shuffle, state.repeat), removedCurrent: true };

  if (removedCurrent) {
    // Remove the track but keep the queue; playback stops until the user picks a track.
    const order = state.order.filter((i) => i !== queueIndex).map((i) => (i > queueIndex ? i - 1 : i));
    return { state: { ...state, queue, index: -1, order, cursor: 0 }, removedCurrent: true };
  }

  const index = state.index > queueIndex ? state.index - 1 : state.index;
  if (!state.shuffle) {
    const order = queue.map((_, i) => i);
    return { state: { ...state, queue, index, order, cursor: index }, removedCurrent: false };
  }
  const order = state.order.filter((i) => i !== queueIndex).map((i) => (i > queueIndex ? i - 1 : i));
  let cursor = order.indexOf(index);
  if (cursor < 0) cursor = 0;
  return { state: { ...state, queue, index, order, cursor }, removedCurrent: false };
}

export function jumpTo(state: QueueState, queueIndex: number): QueueState {
  if (queueIndex < 0 || queueIndex >= state.queue.length) return state;
  let cursor = state.order.indexOf(queueIndex);
  if (cursor < 0) {
    const order = [...state.order, queueIndex];
    cursor = order.length - 1;
    return { ...state, queue: state.queue, index: queueIndex, order, cursor };
  }
  return { ...state, index: queueIndex, cursor };
}

export function moveInQueue(state: QueueState, from: number, to: number): QueueState {
  const length = state.queue.length;
  if (from === to || from < 0 || from >= length || to < 0 || to >= length) return state;
  const queue = state.queue.slice();
  const [moved] = queue.splice(from, 1);
  queue.splice(to, 0, moved);

  const positions = state.queue.map((_, i) => i);
  const [movedPos] = positions.splice(from, 1);
  positions.splice(to, 0, movedPos);
  const remap = new Map<number, number>();
  positions.forEach((oldIndex, newIndex) => remap.set(oldIndex, newIndex));

  const index = state.index >= 0 ? (remap.get(state.index) ?? -1) : -1;
  const order = state.order.map((oldIndex) => remap.get(oldIndex) ?? oldIndex);
  const cursor = state.index >= 0 ? order.indexOf(index) : 0;
  return { ...state, queue, index, order, cursor: cursor < 0 ? 0 : cursor };
}

export function filterMissing(state: QueueState, existingIds: Set<string>): QueueState {
  if (state.queue.length === 0) return state;
  let next = state;
  for (let i = state.queue.length - 1; i >= 0; i -= 1) {
    if (!existingIds.has(state.queue[i])) {
      next = removeAt(next, i).state;
    }
  }
  return next;
}
