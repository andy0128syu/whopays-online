import { randomInt, randomBytes, createHash } from 'node:crypto';

/**
 * 密碼學安全隨機浮點數 [0, 1)
 */
export function cryptoFloat() {
  const n = randomInt(0, 140737488355328);
  return n / 140737488355328;
}

/**
 * 密碼學安全隨機整數 [min, maxInclusive]
 */
export function cryptoInt(min, maxInclusive) {
  if (maxInclusive <= min) return min;
  return randomInt(min, maxInclusive + 1);
}

/**
 * Fisher-Yates 真隨機洗牌（回傳新陣列）
 */
export function cryptoShuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 產生本局唯一識別碼
 */
export function generateRoundId(extra = '') {
  const raw = `${randomBytes(12).toString('hex')}::${process.hrtime.bigint()}::${extra}`;
  return createHash('sha256').update(raw).digest('hex').slice(0, 8).toUpperCase();
}

/**
 * 依權重陣列進行單次密碼學抽樣，回傳索引
 */
export function weightedPickIndex(weights) {
  const clean = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const total = clean.reduce((sum, w) => sum + w, 0);
  if (total <= 0) {
    return cryptoInt(0, Math.max(0, weights.length - 1));
  }
  let target = cryptoFloat() * total;
  for (let i = 0; i < clean.length; i++) {
    target -= clean[i];
    if (target <= 0 && clean[i] > 0) {
      return i;
    }
  }
  for (let i = clean.length - 1; i >= 0; i--) {
    if (clean[i] > 0) return i;
  }
  return 0;
}

/**
 * 依權重無放回抽樣 count 位玩家
 */
export function weightedPickPlayers(players, weightMap, count = 1) {
  const pool = [...players];
  const picked = [];
  const targetCount = Math.min(count, pool.length);

  while (picked.length < targetCount && pool.length > 0) {
    const weights = pool.map((p) => {
      const w = weightMap.get(p.id);
      return Number.isFinite(w) && w > 0 ? w : 0;
    });
    const hasPositive = weights.some((w) => w > 0);
    const idx = hasPositive
      ? weightedPickIndex(weights)
      : cryptoInt(0, pool.length - 1);
    picked.push(pool[idx]);
    pool.splice(idx, 1);
  }
  return picked;
}

/**
 * 計算每位玩家的最終有效權重（結合「餐費」與「倍率」，壽星 0× 永遠為 0）
 *
 * 規則：
 * 1. 壽星（multiplier === 0）：權重嚴格為 0（0% 不會買單）。
 * 2. 若全場無人填寫餐費（非壽星皆為 0）：純以倍率為權重。
 * 3. 若有填寫餐費：
 *    - 已填餐費的非壽星玩家：權重 = 餐費 × 倍率。
 *    - 尚未填餐費的非壽星玩家：暫以「已填者平均餐費」× 倍率計算，避免未填變成 0% 逃單。
 */
export function computeEffectiveWeights(players) {
  const map = new Map();
  const nonBirthday = players.filter((p) => p.multiplier > 0);
  const pricedPlayers = nonBirthday.filter((p) => (p.mealCost || 0) > 0);
  const hasAnyMealCost = pricedPlayers.length > 0;
  const avgMealCost = hasAnyMealCost
    ? pricedPlayers.reduce((sum, p) => sum + p.mealCost, 0) / pricedPlayers.length
    : 1;

  for (const p of players) {
    if (p.multiplier <= 0) {
      map.set(p.id, 0);
      continue;
    }
    const baseCost = hasAnyMealCost
      ? (p.mealCost > 0 ? p.mealCost : avgMealCost)
      : 1;
    map.set(p.id, Number((baseCost * p.multiplier).toFixed(4)));
  }

  const sum = [...map.values()].reduce((a, b) => a + b, 0);
  if (sum <= 0) {
    for (const p of players) {
      map.set(p.id, 1);
    }
  }
  return map;
}
