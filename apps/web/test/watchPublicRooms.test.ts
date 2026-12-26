import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPublicRooms, watchPublicRooms, type PublicRoom } from '../src/net/rooms.js';

/**
 * The Public tables feed. A failed read must reach the screen as null, never
 * as []: an offline player was once told "No open tables right now".
 */

vi.mock('../src/net/auth.js', () => ({ getGuestToken: () => Promise.resolve(null) }));

const ROOM: PublicRoom = {
  code: 'abc',
  host: 'Alice',
  players: 1,
  capacity: 4,
  phase: 'waiting',
};

class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    FakeSocket.all.push(this);
  }
  close(): void {
    this.onclose?.();
  }
}

const socket = (): FakeSocket => {
  const latest = FakeSocket.all.at(-1);
  if (latest === undefined) throw new Error('no socket opened');
  return latest;
};
const push = (rooms: readonly PublicRoom[]): void =>
  socket().onmessage?.({ data: JSON.stringify({ rooms }) });
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

function answer(status: number, body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('location', { protocol: 'https:', host: 'jaffre.test' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchPublicRooms', () => {
  it('keeps a real empty list apart from a failure', async () => {
    answer(200, { rooms: [] });
    expect(await fetchPublicRooms()).toEqual([]);
    answer(503, { rooms: [] });
    expect(await fetchPublicRooms()).toBeNull();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    expect(await fetchPublicRooms()).toBeNull();
  });
});

describe('watchPublicRooms', () => {
  it('reports a failed first read as down, then recovers on the 3s retry', async () => {
    answer(503, {});
    const onRooms = vi.fn();
    const stop = watchPublicRooms(onRooms);
    socket().close();
    await settle();
    expect(onRooms.mock.calls).toEqual([[null]]);

    await vi.advanceTimersByTimeAsync(2_999);
    expect(FakeSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.all).toHaveLength(2);
    push([ROOM]);
    expect(onRooms).toHaveBeenLastCalledWith([ROOM]);
    stop();
  });

  it('settles on the plain read when the server has no lobby feed', async () => {
    answer(200, { rooms: [] });
    const onRooms = vi.fn();
    const stop = watchPublicRooms(onRooms);
    socket().close();
    await settle();
    expect(onRooms.mock.calls).toEqual([[[]]]);
    stop();
  });

  it('reports a drop after a list as down, without reading again', () => {
    answer(200, { rooms: [] });
    const onRooms = vi.fn();
    const stop = watchPublicRooms(onRooms);
    push([ROOM]);
    socket().close();
    expect(onRooms.mock.calls).toEqual([[[ROOM]], [null]]);
    expect(fetch).not.toHaveBeenCalled();
    stop();
  });

  it('drops a slow read that lands after the socket delivered', async () => {
    let fail: (e: Error) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      ),
    );
    const onRooms = vi.fn();
    const stop = watchPublicRooms(onRooms);
    socket().close();
    await vi.advanceTimersByTimeAsync(3_000);
    push([ROOM]);
    fail(new TypeError('Failed to fetch'));
    await settle();
    expect(onRooms.mock.calls).toEqual([[[ROOM]]]);
    stop();
  });

  it('says nothing after unsubscribe', async () => {
    answer(503, {});
    const onRooms = vi.fn();
    const stop = watchPublicRooms(onRooms);
    socket().close();
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    push([ROOM]);
    expect(onRooms).not.toHaveBeenCalled();
    expect(FakeSocket.all).toHaveLength(1);
  });
});
