import { animMemory, resetAnimations } from './games/shared.js';
import { renderLadder } from './games/ladder.js';
import { renderWheel } from './games/wheel.js';
import { renderCards } from './games/cards.js';
import { renderPassword } from './games/password.js';
import { renderDice } from './games/dice.js';
import { renderHorse } from './games/horse.js';
import { renderBomb } from './games/bomb.js';
import { renderCrocodile } from './games/crocodile.js';
import { renderScratch } from './games/scratch.js';
import { renderSlot } from './games/slot.js';
import { renderRoulette } from './games/roulette.js';
import { renderBalloon } from './games/balloon.js';
import { renderStopwatch } from './games/stopwatch.js';
import { renderPirate } from './games/pirate.js';
import { renderReflex } from './games/reflex.js';
import { renderRps } from './games/rps.js';
import { renderMinesweeper } from './games/minesweeper.js';
import { renderHighcard } from './games/highcard.js';
import { renderMinority } from './games/minority.js';
import { renderPotion } from './games/potion.js';

export { resetAnimations, setClockOffset } from './games/shared.js';

const RENDERERS = {
  ladder: renderLadder,
  wheel: renderWheel,
  cards: renderCards,
  password: renderPassword,
  dice: renderDice,
  horse: renderHorse,
  bomb: renderBomb,
  crocodile: renderCrocodile,
  scratch: renderScratch,
  slot: renderSlot,
  roulette: renderRoulette,
  balloon: renderBalloon,
  stopwatch: renderStopwatch,
  pirate: renderPirate,
  reflex: renderReflex,
  rps: renderRps,
  minesweeper: renderMinesweeper,
  highcard: renderHighcard,
  minority: renderMinority,
  potion: renderPotion
};

export function renderGameStage(container, roomState, meId, sendAction) {
  const gs = roomState.gameState;
  if (!gs) {
    resetAnimations();
    container.innerHTML = `
      <div class="empty-stage">
        <div class="empty-emoji">🎉</div>
        <p>請由房主選好玩法並點擊「開始本局」，全房間將即時同步進入遊戲！</p>
        <p class="muted small">若想先單人試玩，可在下方點「+ 範例朋友」快速開局。</p>
      </div>
    `;
    return;
  }

  if (gs.gameType !== 'horse' && animMemory.horseKeyHandler) {
    window.removeEventListener('keydown', animMemory.horseKeyHandler);
    animMemory.horseKeyHandler = null;
    animMemory.horseMountKey = null;
  }
  if (gs.gameType !== 'stopwatch' && animMemory.stopwatchRaf) {
    cancelAnimationFrame(animMemory.stopwatchRaf);
    animMemory.stopwatchRaf = null;
    animMemory.stopwatchKey = null;
  }
  if (gs.gameType !== 'slot' && animMemory.slotRaf) {
    cancelAnimationFrame(animMemory.slotRaf);
    animMemory.slotRaf = null;
  }

  const render = RENDERERS[gs.gameType];
  if (render) render(container, roomState, gs, meId, sendAction);
  else container.innerHTML = `<p class="muted">未知玩法</p>`;
}
