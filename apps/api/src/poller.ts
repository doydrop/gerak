// @gerak/api — the live scan poller.
// One scan every intervalMs. A tick is skipped while a scan is still
// running, so two scans never overlap (a scan takes ~67 s; the default
// interval is 5 minutes). Returns null when the poller is off
// (intervalMs <= 0 or not finite). The caller stops it with .stop().

export function startPoller(
  intervalMs: number,
  scan: () => Promise<void>,
): { stop: () => void } | null {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return null;
  let running = false;
  let stopped = false;
  const timer = setInterval(() => {
    if (running || stopped) return;
    running = true;
    void scan().finally(() => {
      running = false;
    });
  }, intervalMs);
  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
