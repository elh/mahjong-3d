import { useCallback, useEffect, useLayoutEffect, useState } from "react";

type PlaybackClock = {
  performance: Pick<Performance, "now">;
  setTimeout(callback: () => void, delay: number): number;
  clearTimeout(id: number): void;
};

// Keep the unused part of an event or end-of-round hold across a pause.
// The simulation worker can finish loading without advancing the replay.
export function createPlaybackTimer(clock: PlaybackClock = window) {
  let paused = false;
  const pending = new Set<{ pause(): void; resume(): void }>();

  function schedule(callback: () => void, delay: number) {
    let remaining = delay;
    let started = 0;
    let id: number | undefined;
    const timer = {
      pause() {
        if (id === undefined) return;
        clock.clearTimeout(id);
        id = undefined;
        remaining = Math.max(
          0,
          remaining - (clock.performance.now() - started),
        );
      },
      resume() {
        started = clock.performance.now();
        id = clock.setTimeout(() => {
          id = undefined;
          pending.delete(timer);
          callback();
        }, remaining);
      },
    };
    pending.add(timer);
    if (!paused) timer.resume();
    return () => {
      pending.delete(timer);
      if (id !== undefined) clock.clearTimeout(id);
    };
  }

  return {
    schedule,
    setPaused(value: boolean) {
      if (paused === value) return;
      paused = value;
      for (const timer of pending) {
        if (paused) timer.pause();
        else timer.resume();
      }
    },
  };
}

export function useWebPlayback(enabled: boolean) {
  const [paused, setPaused] = useState(false);
  const [timer] = useState(createPlaybackTimer);
  const togglePlayback = useCallback(() => setPaused((value) => !value), []);

  useLayoutEffect(() => timer.setPaused(paused), [paused, timer]);

  useEffect(() => {
    if (!enabled) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (
        (event.code !== "Space" && event.key !== " ") ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        !document.hasFocus()
      )
        return;
      // Preserve native Space activation on focused controls, including
      // the toggle itself, and leave typing in editable fields alone.
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest(
            "button, a[href], input, textarea, select, [role=button]",
          ))
      )
        return;
      event.preventDefault();
      if (!event.repeat) togglePlayback();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, togglePlayback]);

  return {
    paused: enabled && paused,
    togglePlayback,
    schedule: timer.schedule,
  };
}
