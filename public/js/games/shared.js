// 各玩法共用的工具與動畫狀態
export const animMemory = {
  wheelSpinKey: null,
  wheelAngle: 0,
  wheelRaf: null,
  horseMountKey: null,
  horseKeyHandler: null,
  slotSpinKey: null,
  slotRaf: null,
  stopwatchKey: null,
  stopwatchRaf: null,
  ladderRoundId: null,
  ladderDrawnIds: new Set()
};

// 伺服器時間與本機時間的差（毫秒），由 app.js 連線後校正
let clockOffsetMs = 0;
export function setClockOffset(ms) {
  clockOffsetMs = ms;
}
export function serverNow() {
  return Date.now() + clockOffsetMs;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function getPlayer(roomState, pid) {
  return (
    roomState.players.find((p) => p.id === pid) || { id: pid, name: '已離開', color: '#94a3b8' }
  );
}

export function canControl(roomState, meId, targetPid) {
  if (meId === targetPid) return true;
  if (meId === roomState.hostId) {
    const target = getPlayer(roomState, targetPid);
    if (target.isLocalProxy || !target.connected) return true;
  }
  return false;
}

export function countdownHtml(deadlineAt) {
  return deadlineAt
    ? `<span class="count-tag" data-deadline="${deadlineAt}">⏳ ${secondsLeft(deadlineAt)} 秒後由系統代選</span>`
    : '';
}

function secondsLeft(deadlineAt) {
  return Math.max(0, Math.ceil((deadlineAt - serverNow()) / 1000));
}

setInterval(() => {
  document.querySelectorAll('[data-deadline]').forEach((el) => {
    el.textContent = `⏳ ${secondsLeft(Number(el.dataset.deadline))} 秒後由系統代選`;
  });
}, 250);

export function resetAnimations() {
  if (animMemory.wheelRaf) cancelAnimationFrame(animMemory.wheelRaf);
  if (animMemory.slotRaf) cancelAnimationFrame(animMemory.slotRaf);
  if (animMemory.stopwatchRaf) cancelAnimationFrame(animMemory.stopwatchRaf);
  animMemory.wheelRaf = null;
  animMemory.slotRaf = null;
  animMemory.stopwatchRaf = null;
  animMemory.horseMountKey = null;
  animMemory.stopwatchKey = null;
  if (animMemory.horseKeyHandler) {
    window.removeEventListener('keydown', animMemory.horseKeyHandler);
    animMemory.horseKeyHandler = null;
  }
}
