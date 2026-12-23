"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

export type PollTickResult = "continue" | "transition" | "stop";

type UseStatusPollOptions = {
  /** When false, polling is fully idle (no timers). */
  active: boolean;
  intervalMs?: number;
  /**
   * Targeted fetch. Return:
   * - continue: still in-flight, no UI-visible transition
   * - transition: status changed — caller already updated local state; hook may router.refresh once
   * - stop: no in-flight work; stop polling
   */
  onPoll: () => Promise<PollTickResult>;
  /** Refresh the RSC tree only when onPoll reports a real transition. */
  refreshOnTransition?: boolean;
  /** Slow down after this many ticks with no change. Video can take many minutes, so never give up. */
  maxStagnantTicks?: number;
  slowIntervalMs?: number;
};

/**
 * Shared status poller: idle when inactive, targeted fetch on tick,
 * router.refresh only on actual status transitions.
 */
export function useStatusPoll({
  active,
  intervalMs = 3000,
  onPoll,
  refreshOnTransition = true,
  maxStagnantTicks = 40,
  slowIntervalMs = 15_000,
}: UseStatusPollOptions): void {
  const router = useRouter();
  const onPollRef = useRef(onPoll);
  onPollRef.current = onPoll;

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let stagnant = 0;
    let timer: number | undefined;

    const tick = async () => {
      let result: PollTickResult = "continue";
      try {
        result = await onPollRef.current();
      } catch {
        // A dropped connection shouldn't freeze the page; try again on the next tick.
      }
      if (cancelled || result === "stop") return;
      if (result === "transition") {
        stagnant = 0;
        if (refreshOnTransition) router.refresh();
      } else {
        stagnant += 1;
      }
      timer = window.setTimeout(tick, stagnant >= maxStagnantTicks ? slowIntervalMs : intervalMs);
    };

    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, intervalMs, maxStagnantTicks, refreshOnTransition, router, slowIntervalMs]);
}
