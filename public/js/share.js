// 把結算結果畫成圖片，手機用系統分享選單，其他裝置直接下載
export const PAY_MODE_LABELS = { all: '輸家全付', half: '輸家付一半', two: '兩人平分' };

const W = 1080;
const FONT = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
const money = (n) => `$${Number(n).toLocaleString()}`;

/** 文字太長時縮小字級，直到放得進指定寬度 */
function fitText(ctx, text, x, y, maxWidth, size, weight = 900) {
  let px = size;
  do {
    ctx.font = `${weight} ${px}px ${FONT}`;
    px -= 4;
  } while (ctx.measureText(text).width > maxWidth && px > 24);
  ctx.fillText(text, x, y);
}

export function drawResultCanvas(gs) {
  const { result } = gs;
  const { shares, payMode } = result.settlement;
  const hasMoney = result.totalMealCost > 0;
  const rows = payMode === 'all' ? [] : shares;
  const H = (rows.length ? 1060 : 1000) + rows.length * 84;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#d7362a';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(60, 210, W - 120, H - 270, 40);
  ctx.fill();

  ctx.textAlign = 'center';
  fitText(ctx, '今天誰買單', W / 2, 140, W - 120, 88);

  ctx.fillStyle = '#6e635c';
  fitText(ctx, `${gs.gameIcon} ${gs.gameName}`, W / 2, 310, W - 220, 46, 700);
  ctx.fillStyle = '#d7362a';
  const payers = shares.filter((s) => s.isPayer).map((s) => s.name);
  fitText(ctx, payers.join('、'), W / 2, 480, W - 220, 132);
  ctx.fillStyle = '#221c19';
  fitText(ctx, '💸 買單！', W / 2, 590, W - 220, 68);
  if (hasMoney) fitText(ctx, `本桌共 ${money(result.totalMealCost)}`, W / 2, 690, W - 220, 60);
  ctx.fillStyle = '#6e635c';
  fitText(ctx, result.reason, W / 2, 780, W - 220, 36, 500);

  let y = 870;
  if (rows.length) {
    fitText(ctx, PAY_MODE_LABELS[payMode], W / 2, y, W - 220, 38, 700);
    y += 80;
  }
  for (const s of rows) {
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(140, y - 14, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#221c19';
    ctx.textAlign = 'left';
    fitText(ctx, s.name, 175, y, 480, 44, 700);
    ctx.textAlign = 'right';
    fitText(ctx, hasMoney ? money(s.amount) : s.isPayer ? '一半' : '均分另一半', W - 125, y, 280, 44);
    y += 84;
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#6e635c';
  fitText(ctx, new Date().toLocaleDateString('zh-TW'), W / 2, H - 100, W - 220, 34, 500);
  return canvas;
}

export async function shareResult(gs) {
  const canvas = drawResultCanvas(gs);
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png')
  );
  const file = new File([blob], '今天誰買單.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: '今天誰買單' });
      return 'shared';
    } catch (err) {
      if (err.name === 'AbortError') return 'cancelled';
      // 其他錯誤改用下載
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}
