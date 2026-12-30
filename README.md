# 今天誰買單｜多人線上同樂版

使用 **Node.js + Express + Socket.IO** 打造的多人即時同步派對買單抽籤遊戲，完整收錄 20 種經典玩法與玩家倍率調整功能。

## 核心特色

1. **即時多人連線同樂（Node.js + Socket.IO）**
   - 一鍵開房產生 **4 碼房號** 與 **QR Code**，朋友用手機掃碼即可秒進房間同步遊玩。
   - 支援「**同機代打玩家**」，現場沒帶手機的朋友也能一起加入名單。
   - 支援斷線自動無縫重連與派對即時彈幕表情互動。
   - 房主離線 30 秒會自動移交給在線玩家，也可手動移交；猜拳與少數決有倒數，不會被離線的人卡住。
2. **餐費 × 倍率精準權重與壽星保護**
   - 支援輸入每位參賽者的「**餐費金額**」，並結合 7 檔倍率調整（`🎂 壽星 0%`、`0.5×`～`5×`），依 `餐費 × 倍率` 精準計算每人的單局中獎百分比與本桌總餐費。
   - 支援「單局決勝」「先中 2 次」「先中 3 次」與玩法固定／隨機／輪流切換。
   - 付款方式可選「輸家全付」「輸家付一半」「抽兩人平分」，結算可產生圖片分享。
   - 房主可儲存常用群組，下次直接載入名單並累計歷次買單次數（只存在該裝置的瀏覽器）。
3. **20 種經典玩法全面同步**
   - 🪜 爬梯子、🎡 轉盤（含淘汰制）、🃏 抽牌（牌數 1:1 對應參與人數）、🔢 終極密碼、🎲 骰子比大小、🏇 賽馬（按鈕比手速）、💣 炸彈傳遞、🐊 鱷魚拔牙、🎫 刮刮樂、🎰 手動急煞拉霸、🔫 俄羅斯輪盤、🎈 充氣爆氣球、⏱️ 盲測讀秒、🏴‍☠️ 海盜桶插劍、⚡ 閃電搶答、✂️ 猜拳淘汰賽、🚩 踩地雷棋盤、♠️ 撲克比大小、🎯 少數決心理戰、🧪 毒藥試飲。

---

## 免費雲端永久部署指南（Render，免綁卡）

本專案已內建 `render.yaml` 與 `Dockerfile`，只要 3 步驟即可取得永久公開 HTTPS 網址，讓世界各地的朋友都能用手機 4G/5G 一起玩！

### 步驟 1：上傳到 GitHub（不用裝 Git 也能做）
1. 登入 https://github.com ，點右上角 **+** → **New repository**，命名為 `whopays-online`，點 **Create repository**。
2. 在建立好的頁面中點擊 **uploading an existing file**。
3. 打開本機資料夾 `C:\Users\andy0\.gemini\antigravity\scratch\whopays-online`，將以下檔案與資料夾直接拖進瀏覽器上傳（**請勿上傳 `node_modules` 資料夾**）：
   - `package.json`
   - `package-lock.json`
   - `render.yaml`
   - `Dockerfile`
   - `.gitignore`
   - `README.md`
   - `server/` 資料夾
   - `public/` 資料夾
4. 點下方綠色按鈕 **Commit changes** 完成上傳。

### 步驟 2：在 Render 一鍵部署
1. 前往 https://render.com 並使用剛剛的 **GitHub 帳號登入**（免費方案免綁信用卡）。
2. 點右上角 **New +** → 選擇 **Blueprint**（或 **Web Service**）。
3. 選擇剛剛建立的 `whopays-online` 專案：
   - 若選 **Blueprint**：會自動讀取 `render.yaml`，直接按 **Apply** 即可！
   - 若選 **Web Service**：確認以下設定並選 **Free** 方案後按 **Deploy Web Service**：
     - **Runtime**：`Node`
     - **Build Command**：`npm install`
     - **Start Command**：`npm start`
4. 等待約 1～2 分鐘部署完成，上方就會出現永久公開網址（例如 `https://whopays-online.onrender.com`）。

### 步驟 3：分享給外部朋友！
- 打開永久網址建立房間，點右上角「**📱 邀請加入**」，QR Code 與邀請連結就會自動帶入公開 HTTPS 網址，任何地點的朋友用手機點開就能同步同樂！
- 註：Render 免費方案在 15 分鐘完全無人使用後會進入省電休眠，下次開啟首次喚醒約需一分鐘（網頁已內建友善等待提示），喚醒後整個聚會期間都會保持流暢同步。

---

## 其他支援的雲端平台
- **Zeabur / Railway / Fly.io**：已內建 `Dockerfile` 與自動讀取 `PORT` 環境變數，連上同一個 GitHub Repo 即可直接部署。

## 本機啟動與測試

```bash
npm install
npm start
npm test            # 機率審計、20 種玩法與斷線情境
```
