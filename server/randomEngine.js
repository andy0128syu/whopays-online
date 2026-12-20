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
 * 依玩家設定的倍率計算有效權重（壽星 0× 不參與買單）
 */
export function computeEffectiveWeights(players) {
  const map = new Map();
  for (const p of players) {
    map.set(p.id, p.multiplier > 0 ? p.multiplier : 0);
  }
  const sum = [...map.values()].reduce((a, b) => a + b, 0);
  if (sum <= 0) {
    for (const p of players) {
      map.set(p.id, 1);
    }
  }
  return map;
}
