import { weightedPickPlayers } from './randomEngine.js';

export const PAY_MODES = ['all', 'half', 'two'];

/** 將金額分成 n 份整數，餘數由前面的人各多付 1 元，總和必定等於原金額 */
function splitEvenly(amount, n) {
  const base = Math.floor(amount / n);
  const extra = amount - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * 依付款方式算出每個人要付多少。壽星與已離開的玩家不參與分攤。
 * - all：輸家全付
 * - half：輸家付一半，其餘的人均分另一半
 * - two：加抽一位（依本局權重），兩人平分
 */
export function settlePayment({ mode, loser, players, eligibleIds, weights, totalMealCost }) {
  const others = players.filter(
    (p) => p.id !== loser.id && eligibleIds.includes(p.id) && p.multiplier > 0 && !p.leaving
  );
  const share = (p, amount, isPayer) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    amount,
    isPayer
  });

  if (mode === 'half' && others.length > 0) {
    const rest = splitEvenly(Math.floor(totalMealCost / 2), others.length);
    return {
      payMode: 'half',
      shares: [
        share(loser, totalMealCost - Math.floor(totalMealCost / 2), true),
        ...others.map((p, i) => share(p, rest[i], false))
      ]
    };
  }

  if (mode === 'two' && others.length > 0) {
    const second = weightedPickPlayers(others, weights, 1)[0];
    const [a, b] = splitEvenly(totalMealCost, 2);
    return { payMode: 'two', shares: [share(loser, a, true), share(second, b, true)] };
  }

  return { payMode: 'all', shares: [share(loser, totalMealCost, true)] };
}
