// 記錄這台裝置玩過哪些玩法，用來排出「常玩」清單
const KEY = 'whopays_usage_v1';
const TOP_COUNT = 6;
const DEFAULT_TOP = ['wheel', 'ladder', 'scratch', 'bomb', 'rps', 'reflex'];

function load() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    return { counts: data?.counts || {}, lastRoundId: data?.lastRoundId || null };
  } catch {
    return { counts: {}, lastRoundId: null };
  }
}

/** 同一局重新整理或多次更新只算一次 */
export function recordPlay({ roundId, gameType }) {
  const data = load();
  if (data.lastRoundId === roundId) return;
  data.lastRoundId = roundId;
  data.counts[gameType] = (data.counts[gameType] || 0) + 1;
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // 無法儲存時沿用預設清單
  }
}

/** 玩過最多次的在前，不足的用預設玩法補滿 */
export function getTopGames(gameList) {
  const { counts } = load();
  const played = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  return [...new Set([...played, ...DEFAULT_TOP])]
    .filter((id) => gameList.some((g) => g.id === id))
    .slice(0, TOP_COUNT);
}
