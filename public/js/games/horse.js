import { sound } from '../sound.js';
import { animMemory, escapeHtml } from './shared.js';

/* 賽馬（Horse Race）— 多人即時按鈕比手速（原地更新 DOM 避免狂點漏按） */
export function renderHorse(container, roomState, gs, meId, sendAction) {
  const { horse } = gs;
  const mountKey = `${gs.roundId}_${horse.phase}`;
  const isHost = meId === roomState.hostId;
  const myRacer = horse.racers.find((r) => r.id === meId);
  const myFinishedRank = myRacer ? horse.rankings.indexOf(myRacer.id) + 1 : 0;
  const hasProxyBots = horse.racers.some((r) => r.isLocalProxy);

  // 若同一局同一 phase 已掛載，原地更新進度與名次，不重繪按鈕避免狂按卡頓！
  if (animMemory.horseMountKey === mountKey && container.querySelector('#horseTrackRoot')) {
    for (const r of horse.racers) {
      const el = container.querySelector(`#horse_${r.id}`);
      const pct = horse.positions[r.id] ?? 0;
      const rank = horse.rankings.indexOf(r.id) + 1;
      const tapCount = horse.taps[r.id] ?? 0;
      if (el) {
        el.style.left = `calc(${(pct * 0.82).toFixed(1)}% + 6px)`;
        el.textContent = `🏇 ${r.name}${rank ? ` #${rank}` : ''} (${tapCount})`;
      }
    }
    const myBtn = container.querySelector('#btnHorseSprint');
    const myInfo = container.querySelector('#horseMyTapInfo');
    if (myBtn && myRacer) {
      if (myFinishedRank > 0 || gs.status === 'finished') {
        myBtn.disabled = true;
        myBtn.textContent = myFinishedRank > 0 ? `🎉 第 ${myFinishedRank} 名衝線安全！` : '🏁 比賽結束';
      }
    }
    if (myInfo && myRacer) {
      myInfo.textContent = `你的進度：${Math.round(horse.positions[myRacer.id] || 0)}%｜已點擊 ${horse.taps[myRacer.id] || 0} 下（每按 +${myRacer.stepSize}%）`;
    }
    return;
  }

  // 清除舊鍵盤事件
  if (animMemory.horseKeyHandler) {
    window.removeEventListener('keydown', animMemory.horseKeyHandler);
    animMemory.horseKeyHandler = null;
  }
  animMemory.horseMountKey = mountKey;

  const lanesHtml = horse.racers
    .map((r) => {
      const pct = horse.positions[r.id] ?? 0;
      const rank = horse.rankings.indexOf(r.id) + 1;
      const tapCount = horse.taps[r.id] ?? 0;
      return `
        <div class="horse-lane">
          <div class="finish-line"></div>
          <div class="horse-runner" id="horse_${r.id}" style="background:${r.color};left:calc(${(pct * 0.82).toFixed(1)}% + 6px);">
            🏇 ${escapeHtml(r.name)}${rank ? ` #${rank}` : ''} (${tapCount})
          </div>
        </div>
      `;
    })
    .join('');

  let actionPanelHtml = '';
  if (horse.phase === 'ready') {
    actionPanelHtml = `
      <div class="horse-tap-panel">
        <button id="btnHorseStart" class="btn btn-primary btn-lg" style="max-width:280px;" ${isHost ? '' : 'disabled'}>
          ${isHost ? '🏁 開始比賽（比手速！）' : '⏳ 等待房主點擊開跑…'}
        </button>
        <div class="horse-tap-count">開跑後請瘋狂點擊衝刺按鈕（桌機也可連按空白鍵 Space），最後一名買單！</div>
      </div>
    `;
  } else if (horse.phase === 'racing') {
    if (myRacer) {
      const done = myFinishedRank > 0;
      actionPanelHtml = `
        <div class="horse-tap-panel">
          <button id="btnHorseSprint" class="btn-horse-sprint" ${done ? 'disabled' : ''}>
            ${done ? `🎉 第 ${myFinishedRank} 名衝線安全！` : '🏇 狂按衝刺！！'}
          </button>
          <div id="horseMyTapInfo" class="horse-tap-count">
            你的進度：${Math.round(horse.positions[myRacer.id] || 0)}%｜已點擊 ${horse.taps[myRacer.id] || 0} 下（每按 +${myRacer.stepSize}%）
          </div>
          ${hasProxyBots ? '<div class="muted tiny">🤖 同機代打馬匹正自動中速陪跑中</div>' : ''}
        </div>
      `;
    } else {
      actionPanelHtml = `<div class="horse-tap-panel"><div class="horse-tap-count">🎂 你是壽星觀戰中！幫朋友加油吧！</div></div>`;
    }
  } else {
    actionPanelHtml = `<div class="horse-tap-panel"><div class="horse-tap-count">🏁 比賽結束！</div></div>`;
  }

  container.innerHTML = `
    <div class="turn-banner">
      <span>🏇 按鈕比手速對決！最後一個衝過終點線的人買單（餐費／倍率越高負重略增）。</span>
    </div>
    <div id="horseTrackRoot" class="horse-track">${lanesHtml}</div>
    ${actionPanelHtml}
  `;

  const btnStart = container.querySelector('#btnHorseStart');
  if (btnStart) {
    btnStart.addEventListener('click', () => {
      sound.click();
      sendAction('startRace', {});
    });
  }

  const btnSprint = container.querySelector('#btnHorseSprint');
  if (btnSprint && myRacer && horse.phase === 'racing') {
    const triggerTap = () => {
      if (btnSprint.disabled) return;
      sound.tick();
      sendAction('tap', { playerId: myRacer.id });
    };
    btnSprint.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      triggerTap();
    });
    animMemory.horseKeyHandler = (e) => {
      if (e.code === 'Space' && !e.repeat && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        triggerTap();
      }
    };
    window.addEventListener('keydown', animMemory.horseKeyHandler);
  }
}
