const DEFAULT_POLL_MS = 40;
const MOVE_THRESHOLD_PX = 32;
const CONFIRM_WINDOW_MS = 500;
const REQUIRED_CONSECUTIVE_MOVES = 2;
const AI_GRACE_MS = 400;

function createHumanActivityMonitor({ screen, getDesktopControl, onCursorUpdate, onHumanActivity, pollMs = DEFAULT_POLL_MS }) {
  let timer = null;
  let lastCursor = null;
  let consecutiveMoves = 0;
  let lastMoveAt = 0;
  let graceUntil = 0;
  let wasAiMouseActive = false;
  let aiMouseOverride = false;
  let reportedForLeaseId = null;

  function setAiMouseActive(active) {
    const next = Boolean(active);
    if (aiMouseOverride && !next) {
      graceUntil = Date.now() + AI_GRACE_MS;
      lastCursor = null;
      consecutiveMoves = 0;
    }
    aiMouseOverride = next;
    if (next) {
      wasAiMouseActive = true;
      consecutiveMoves = 0;
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    lastCursor = null;
    consecutiveMoves = 0;
    wasAiMouseActive = false;
  }

  function tick() {
    const dc = getDesktopControl();
    const lease = dc?.lease;
    const active = lease?.owner === 'AI';
    if (!active) {
      reportedForLeaseId = null;
      stop();
      return;
    }

    let point;
    try {
      point = screen.getCursorScreenPoint();
    } catch {
      return;
    }
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;

    onCursorUpdate?.(point.x, point.y);

    const now = Date.now();
    const aiMouseActive = aiMouseOverride || Boolean(lease.aiMouseActive);
    if (aiMouseActive) {
      wasAiMouseActive = true;
      lastCursor = { x: point.x, y: point.y };
      consecutiveMoves = 0;
      return;
    }
    if (wasAiMouseActive) {
      wasAiMouseActive = false;
      graceUntil = now + AI_GRACE_MS;
      lastCursor = { x: point.x, y: point.y };
      consecutiveMoves = 0;
      return;
    }
    if (now < graceUntil) {
      lastCursor = null;
      consecutiveMoves = 0;
      return;
    }

    if (!lastCursor) {
      lastCursor = { x: point.x, y: point.y };
      return;
    }

    const delta = Math.hypot(point.x - lastCursor.x, point.y - lastCursor.y);
    lastCursor = { x: point.x, y: point.y };

    if (delta < MOVE_THRESHOLD_PX) {
      if (now - lastMoveAt > CONFIRM_WINDOW_MS) consecutiveMoves = 0;
      return;
    }

    if (now - lastMoveAt <= CONFIRM_WINDOW_MS) consecutiveMoves += 1;
    else consecutiveMoves = 1;
    lastMoveAt = now;

    if (consecutiveMoves >= REQUIRED_CONSECUTIVE_MOVES && reportedForLeaseId !== (lease.leaseId || 'active')) {
      reportedForLeaseId = lease.leaseId || 'active';
      consecutiveMoves = 0;
      onHumanActivity?.({
        kind: 'mouse_move',
        detail: `Physical cursor moved ${Math.round(delta)}px during AI control`,
      });
    }
  }

  function sync() {
    const active = getDesktopControl()?.lease?.owner === 'AI';
    if (active && !timer) {
      lastCursor = null;
      consecutiveMoves = 0;
      timer = setInterval(tick, pollMs);
      tick();
    } else if (!active && timer) {
      reportedForLeaseId = null;
      stop();
    }
  }

  return { sync, stop, setAiMouseActive, isRunning: () => timer !== null };
}

module.exports = { createHumanActivityMonitor };
