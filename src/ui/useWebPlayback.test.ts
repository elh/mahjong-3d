import { expect, mock, test } from "bun:test";
import { createPlaybackTimer } from "./useWebPlayback";

function playbackWithClock() {
  let now = 0;
  let nextId = 0;
  const timers = new Map<number, { due: number; callback: () => void }>();
  const playback = createPlaybackTimer({
    performance: { now: () => now },
    setTimeout(callback, delay) {
      const id = ++nextId;
      timers.set(id, { due: now + delay, callback });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  });

  function advance(ms: number) {
    now += ms;
    for (const [id, timer] of timers) {
      if (timer.due > now) continue;
      timers.delete(id);
      timer.callback();
    }
  }
  return { ...playback, advance };
}

test("web playback preserves the remaining delay across repeated pauses", () => {
  const { advance, schedule, setPaused } = playbackWithClock();
  const step = mock(() => {});
  schedule(step, 800);
  advance(300);
  setPaused(true);
  advance(5000);
  setPaused(false);
  advance(200);
  setPaused(true);
  advance(5000);
  setPaused(false);
  advance(299);
  expect(step).not.toHaveBeenCalled();
  advance(1);
  expect(step).toHaveBeenCalledTimes(1);
  setPaused(true);
  setPaused(false);
  advance(1000);
  expect(step).toHaveBeenCalledTimes(1);
});

test("a round ready during pause waits for Play and cancelled timers stay cancelled", () => {
  const { advance, schedule, setPaused } = playbackWithClock();
  const step = mock(() => {});
  const promote = mock(() => {});
  const cancel = schedule(step, 100);
  setPaused(true);
  cancel();
  schedule(promote, 500);
  advance(5000);
  expect(promote).not.toHaveBeenCalled();
  setPaused(false);
  advance(500);
  expect(promote).toHaveBeenCalledTimes(1);
  expect(step).not.toHaveBeenCalled();
});
