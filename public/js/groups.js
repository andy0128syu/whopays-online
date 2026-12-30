// 常用群組：名單與歷次買單次數只存在這台裝置的瀏覽器
import { serverNow } from './games/shared.js';

const KEY = 'whopays_groups_v1';
const MAX_GROUPS = 8;

function load() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    return { groups: Array.isArray(data?.groups) ? data.groups : [], active: data?.active || null };
  } catch {
    return { groups: [], active: null };
  }
}

function store(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function listGroups() {
  return load().groups;
}

/** 目前這個房間正在累計的群組 */
export function getActiveGroup(roomCode) {
  const { groups, active } = load();
  return active?.code === roomCode ? groups.find((g) => g.id === active.groupId) || null : null;
}

export function activateGroup(roomState, groupId) {
  const data = load();
  if (data.active?.code === roomState.code && data.active.groupId === groupId) return;
  // 只累計啟用之後的結果，先前的紀錄視為已處理
  data.active = {
    code: roomState.code,
    groupId,
    since: serverNow(),
    seen: roomState.history.map((h) => h.id)
  };
  store(data);
}

/** 成功回傳 null，失敗回傳錯誤訊息 */
export function saveGroup(roomState, rawName) {
  const data = load();
  const name = rawName.trim().slice(0, 12);
  const members = roomState.players.filter((p) => !p.leaving).map((p) => p.name);
  let group = data.groups.find((g) => g.name === name);
  if (group) {
    group.members = members;
  } else {
    if (data.groups.length >= MAX_GROUPS) return `最多儲存 ${MAX_GROUPS} 個群組，請先刪除不用的。`;
    group = { id: `g${Date.now()}`, name, members, counts: {} };
    data.groups.push(group);
  }
  if (!store(data)) return '這個瀏覽器不允許儲存資料。';
  activateGroup(roomState, group.id);
  return null;
}

export function deleteGroup(id) {
  const data = load();
  data.groups = data.groups.filter((g) => g.id !== id);
  if (data.active?.groupId === id) data.active = null;
  store(data);
}

/** 把新的買單結果加進目前群組，每筆紀錄只算一次 */
export function recordHistory(roomState) {
  const data = load();
  const { active } = data;
  if (active?.code !== roomState.code) return;
  const group = data.groups.find((g) => g.id === active.groupId);
  if (!group) return;
  const fresh = roomState.history.filter((h) => !active.seen.includes(h.id) && h.at >= active.since);
  if (fresh.length === 0) return;
  for (const item of fresh) {
    for (const payer of item.settlement.shares.filter((x) => x.isPayer)) {
      group.counts[payer.name] = (group.counts[payer.name] || 0) + 1;
    }
    active.seen.push(item.id);
  }
  active.seen = active.seen.slice(-60);
  store(data);
}
