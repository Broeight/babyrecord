# PRD：多寶寶切換（支援雙胞胎／二寶）

- 產品：寶寶手帳（單檔 PWA，繁體中文）
- 文件版本：v1.0
- 日期：2026-06-29
- 作者：PM
- 狀態：草稿（待架構師設計）
- 相關檔案：
  - 主程式 `F:\babyrecord\public\index.html`
  - 同步後端 `F:\babyrecord\netlify\functions\sync.mjs`
  - PWA：`F:\babyrecord\public\manifest.json`、`F:\babyrecord\public\sw.js`

---

## 1. 問題與目標

### 1.1 現況
目前 App 是「單一寶寶」模型。整份資料存在 `localStorage` 的 `babyRecord_v1`，為一個扁平 JSON：

```
data = {
  baby:{},          // 單一寶寶基本資料
  measurements:[],  // 生長紀錄
  vaccines:{},      // 疫苗（以疫苗 id 為 key）
  checkups:{},      // 兒童健檢（以健檢 id 為 key）
  logs:[],          // 餵奶/尿布/排便/睡眠/親餵… 流水紀錄
  inventory:[],     // 母乳庫存
  tasks:[],         // 行政/補助待辦
  deleted:{},       // 刪除標記（tombstone）：id -> 刪除時間
  settings:{ feedInterval, notify },
  _updatedAt: 0
}
```
照片另存於 `localStorage['babyRecord_photos']`（以 `log.id` 為 key），雲端則以「家庭碼 + photoId」單獨存放 blob。

### 1.2 問題
- **雙胞胎家庭**：兩個寶寶需要分開記餵奶、疫苗、生長曲線，現在只能擠在同一份資料，數據互相污染、完全無法分辨。
- **生第二胎的家庭**：老大資料還要保留（疫苗紀錄、生長曲線、照片），但老二需要一份全新、獨立的紀錄。目前只能二選一（覆蓋或另開瀏覽器），體驗破碎。
- **家庭同步**：夫妻共用一組家庭碼，但同步的是「一個寶寶」，無法在同一個家庭碼下同時管理多個寶寶。

### 1.3 目標
1. 一個 App 可建立並管理多個寶寶，資料**完全隔離**。
2. 隨時可快速切換「目前作用中的寶寶（active baby）」，全 App 畫面立即跟著換。
3. **向下相容**：既有單一寶寶使用者升級後，舊資料自動遷移為第一個寶寶，零資料遺失。
4. 與既有「家庭同步」相容：同一組家庭碼可同步多個寶寶，雙方手機都看得到全部寶寶。

### 1.4 成功指標
- 既有使用者升級後，0 筆資料遺失（自動遷移成功率 100%）。
- 新增第二個寶寶後，第一個寶寶的任何資料不受影響。
- 切換寶寶後，全部 7 個分頁的內容都正確對應到所選寶寶。

---

## 2. 使用者故事

- **US-1（雙胞胎媽媽）**：身為雙胞胎媽媽，我要能在「哥哥」和「弟弟」之間一鍵切換，分別記錄各自的餵奶量與疫苗，這樣兩人的奶量趨勢與疫苗時程才不會混在一起。
- **US-2（雙胞胎爸爸，餵奶當下）**：身為半夜餵奶的爸爸，我要在記錄餵奶前能一眼確認「現在記的是哪一個寶寶」，避免記錯人。
- **US-3（二寶家庭）**：身為剛生老二的媽媽，我要新增「老二」這個寶寶並從零開始記錄，同時保留「老大」的完整歷史資料與照片。
- **US-4（家庭同步）**：身為和先生共用家庭碼的媽媽，我在我的手機新增了第二個寶寶，先生的手機同步後也要能看到兩個寶寶並各自切換。
- **US-5（管理）**：身為家長，我要能編輯寶寶暱稱/生日，或刪除一個建錯／不再需要的寶寶（含其所有資料）。
- **US-6（記憶選擇）**：身為每天開好幾次 App 的家長，我希望重新開啟時還停在我上次選的那個寶寶，不用每次重選。

---

## 3. 功能需求

### 3.1 寶寶清單與切換（核心 UI）
- **FR-1 寶寶切換器**：在最顯眼的位置（建議 header 標題列 `🍼 寶寶手帳` 旁，或 header 下方）放一個「目前寶寶」指示 + 切換入口，**每一頁都看得到**（header 是 sticky，全頁共用）。
- **FR-2 切換動作**：點切換器展開寶寶清單（暱稱 + 月齡/頭像或顏色點），點選即切換 active baby，全 App 立即重繪（呼叫現有 `renderAll()`）。
- **FR-3 視覺辨識**：每個寶寶可有區別性（至少暱稱；建議可選顏色標籤或 emoji 頭像），讓雙胞胎不易記錯。切換器要清楚標示「目前選中的是誰」。
- **FR-4 空狀態**：完全沒有寶寶時（理論上遷移後至少有 1 個），導引使用者建立第一個寶寶。

### 3.2 寶寶 CRUD
- **FR-5 新增寶寶**：提供「＋ 新增寶寶」。新增後該寶寶資料為空白模板（沿用現有 `blank()` 概念的「單一寶寶」子結構），新增完成後自動切換到新寶寶。雙胞胎情境可快速連續新增。
- **FR-6 編輯寶寶**：沿用現有「寶寶」分頁的基本資料表單（暱稱、性別、血型、出生日期/時間、出生體重/身長/頭圍、備註），編輯的是「目前 active baby」。
- **FR-7 刪除寶寶**：可刪除一個寶寶，**需二次確認**並提示「將一併刪除該寶寶的所有紀錄與照片，建議先匯出備份」。刪除後自動切換到清單中其他寶寶；不允許刪到 0 個（至少保留 1 個，或刪到 0 時導回建立流程）。
- **FR-8 寶寶排序**：清單顯示順序穩定（建議依建立順序；雙胞胎可由暱稱辨識）。排序拖曳為非目標（見第 7 節）。

### 3.3 資料完全隔離（重點）
- **FR-9**：以下資料**每個寶寶各自獨立、互不影響**：
  - 基本資料 `baby`
  - 生長紀錄 `measurements`
  - 疫苗 `vaccines`、兒童健檢 `checkups`
  - 流水紀錄 `logs`（餵奶/尿布/排便/睡眠/哭鬧/親餵/體溫/用藥/副食品/備註）
  - 母乳庫存 `inventory`
  - 行政待辦 `tasks`
  - 照片（每張照片屬於某個寶寶的某筆 log）
  - 成長曲線（由該寶寶的 `baby` + `measurements` 推導，自然隔離）
  - 餵奶提醒設定與倒數（`settings.feedInterval`、`settings.notify`、下次餵奶倒數）
  - 親餵計時狀態（目前的 `babyRecord_bf` / `babyRecord_lastBfSide`，需改為 per-baby，見 4.4）
- **FR-10 全頁連動**：切換寶寶後，下列畫面全部跟著換：寶寶基本資料與生長曲線、當日紀錄與統計、餵奶倒數與奶量趨勢、母乳庫存、疫苗/健檢時程與完成度、發展階段（依該寶寶月齡）、行政待辦、header 上的暱稱與月齡。
- **FR-11 不需隔離（家庭層級）**：家庭碼、縣市選擇（`babyRecord_county`）視為「家庭/裝置層級」設定，可維持全家共用，不必 per-baby（見 4.4 決策）。

### 3.4 既有功能在多寶寶下的行為
- **FR-12 親餵計時**：同一時間只允許一個寶寶的計時在跑（單檔 UI 限制）。切換寶寶時若有計時在跑，需明確處理（建議：保留各寶寶各自的計時狀態，切回時繼續顯示；或切換前提示）。架構師需定義精確規則。
- **FR-13 通知/鬧鐘**：餵奶通知與 `.ics` 鬧鐘需帶上「哪個寶寶」的暱稱（現有 `fireReminder()`、`addFeedAlarm()` 已用 `data.baby.name`，遷移後自動帶 active baby 名稱）。
- **FR-14 備份匯出/匯入**：匯出要能涵蓋「全部寶寶 + 全部照片」；匯入需相容舊版單寶寶備份檔（自動視為一個寶寶匯入或覆蓋）。

---

## 4. 資料模型影響（重點）

### 4.1 目標結構（多寶寶）
將「單一寶寶」相關欄位收斂到一個 `babies` 陣列，每個元素是一份原本的單寶寶資料；其餘為頂層、家庭層級欄位。

```
data = {
  schemaVersion: 2,            // 新增：用於遷移判斷
  babies: [
    {
      id: "<uid>",             // 寶寶唯一 id（穩定、跨裝置一致）
      _u: <ts>,               // 該寶寶記錄的最後更新時間（供同步 newer-wins）
      baby: {...},            // 原 data.baby
      measurements: [...],
      vaccines: {...},
      checkups: {...},
      logs: [...],
      inventory: [...],
      tasks: [...],
      settings: { feedInterval, notify },
      bf: null,              // 親餵計時狀態（原 babyRecord_bf，改 per-baby）
      lastBfSide: ""         // 原 babyRecord_lastBfSide
    },
    ...
  ],
  activeBabyId: "<uid>",       // 目前作用中的寶寶
  deleted: {},                 // tombstone：同時涵蓋「被刪的紀錄 id」與「被刪的寶寶 id」
  _updatedAt: 0                // 整份資料的最後更新時間
}
```

設計原則：
- **沿用現有 id 機制**：寶寶 id 用現有 `uid()`。各陣列內 `measurements/logs/inventory/tasks` 維持各自 id 不變。
- **疫苗/健檢仍以固定 id 為 key**（如 `hepb1`、`c1`），但**作用域縮到單一寶寶物件內**，因此兩個寶寶可以各自有 `hepb1` 狀態，不衝突。
- `settings` 移入每個寶寶（餵奶間隔可因人而異）；`notify` 可選擇 per-baby 或家庭層級，建議 per-baby 以符合隔離原則，但需注意通知排程在單檔下實際只對 active baby 生效（見風險）。

### 4.2 向下相容與自動遷移（必須，零遺失）
- **FR-15 遷移觸發**：`load()` 讀到舊結構（沒有 `babies`/`schemaVersion`，但有頂層 `baby/logs/...`）時，自動轉成新結構：
  1. 建立一個寶寶物件 `b0`，`id = uid()`，把舊的 `baby/measurements/vaccines/checkups/logs/inventory/tasks/settings` 整包搬進去。
  2. 把舊的 `babyRecord_bf`、`babyRecord_lastBfSide` 併入 `b0.bf` / `b0.lastBfSide`。
  3. `data = { schemaVersion:2, babies:[b0], activeBabyId:b0.id, deleted:<原 deleted>, _updatedAt:<原 _updatedAt 或 now> }`。
  4. 寫回 `localStorage`。
- **FR-16 照片相容**：照片仍存 `babyRecord_photos`（key = `log.id`），因 log id 全域唯一，遷移後不需搬動，照片自動跟著各自的 log。雲端照片 blob key 仍是 `家庭碼_photoId`，亦不受影響（見 5.4）。
- **FR-17 遷移安全**：遷移前建議自動留一份原始 `babyRecord_v1` 的備份（例如 `babyRecord_v1_premigrate`），萬一遷移有誤可回復。遷移為**冪等**：已是 v2 結構則不重複遷移。
- **FR-18 舊備份檔匯入**：`applyImport()` 需偵測匯入內容是「舊單寶寶格式」或「新多寶寶格式」，舊格式自動包成一個寶寶。

### 4.3 存取層改造（讓改動最小）
- **FR-19**：引入一個 `activeBaby()`（或維持一個指向 active 寶寶物件的代理 `data.baby` 等）讓現有大量 `data.logs`、`data.baby`、`data.measurements` 等程式碼能以最小修改運作。架構師可選方案：
  - (A) 提供 getter，讓 `cur = data.babies.find(b=>b.id===data.activeBabyId)`，再把現有程式中的 `data.xxx` 改為 `cur.xxx`；或
  - (B) 維持一個 `active` 變數指到當前寶寶物件，渲染/寫入都走 `active`，切換時重指並 `renderAll()`。
- **FR-20 save 時機**：寫入任何寶寶資料時更新該寶寶的 `_u` 與頂層 `_updatedAt`（沿用現有 `save()` 與 `applyingRemote` 機制）。

### 4.4 家庭/裝置層級 vs 寶寶層級欄位（決策）
- **寶寶層級**（隨寶寶走、會同步）：`baby/measurements/vaccines/checkups/logs/inventory/tasks/settings/bf/lastBfSide`。
- **家庭/裝置層級**（不放進 babies）：
  - `babyRecord_syncCode`（家庭碼，純本機）
  - `babyRecord_county`（縣市，全家共用即可，維持現狀本機）
  - `babyRecord_lastSync`（同步時間戳，純本機）
  - `activeBabyId`：建議**裝置層級**——每支手機可各自停在不同寶寶（不同步覆蓋對方的選擇）。架構師需確認此偏好（見驗收 AC-9）。

---

## 5. 與「家庭同步」相容的考量

現有同步邏輯（`syncable()` / `mergeData()` / `applyMerged()`）：陣列依 id 聯集 + tombstone 過濾；物件（`baby/vaccines/checkups`）取 `_updatedAt` 較新者。多寶寶需把「合併粒度」下沉到「每個寶寶」。

- **FR-21 syncable 改造**：上傳改送 `{ babies:[...], deleted, _updatedAt }`（`activeBabyId` 不上傳或不參與合併，維持裝置各自選擇）。
- **FR-22 寶寶層級合併**：`mergeData()` 改為：
  - 以 `babies` 的 `id` 做聯集（兩台各自新增的寶寶都保留）。
  - 同一個寶寶 id 兩邊都有時，**進入該寶寶內部做欄位級合併**：`measurements/logs/inventory/tasks` 用現有 `mergeById` + tombstone；`baby/vaccines/checkups/settings` 用 `_u`（或寶寶層 `_updatedAt`）newer-wins。
  - 被刪的寶寶 id 進入 `deleted`，合併後過濾掉（tombstone 對「寶寶」也生效）。
- **FR-23 刪除寶寶的 tombstone**：刪寶寶時，寫入 `deleted[babyId]=now`。同步合併時，任一台看到該 tombstone 即移除該寶寶（避免另一台把它「復活」）。需考量：刪寶寶時其底下 log 的照片 blob 清理（見 5.4）。
- **FR-24 照片同步**：照片 blob key 仍是 `家庭碼_photoId`（photoId = log.id），因 log id 全域唯一，跨寶寶不會撞 key，現有 `uploadPhoto()`/`fetchPhoto()` 流程**不需改 key 規則**。
- **FR-25 後端相容**：`sync.mjs` 以家庭碼存「整份 data」與「各照片 blob」，對 data 內部結構不做假設（`store.setJSON(key, body)`），故**後端不需修改**即可承載新結構。需在 PRD 標註：若採用，請確認 blob 大小（多寶寶 + 多照片）仍在 Netlify Blobs 限額內。
- **FR-26 衝突工具相容**：`pushOverwrite()` / `pullOverwrite()`（這台覆蓋雲端／雲端覆蓋這台）在多寶寶下語意不變，但要確保覆蓋的是整個 `babies` 集合，並在 UI 文案提醒「會覆蓋全部寶寶」。

---

## 6. 驗收標準（Acceptance Criteria，逐條可測）

- **AC-1 切換連動**：建立 A、B 兩個寶寶，A 記了今日餵奶/疫苗/生長一筆。切到 B 時，B 的當日紀錄為空、疫苗皆未完成、成長曲線無寶寶點；切回 A 時上述資料完整重現。
- **AC-2 新增不影響舊寶寶**：在已有 A 的情況下新增 B，A 的所有紀錄、照片、疫苗完成度、待辦完全不變。
- **AC-3 重新整理記憶選擇**：選擇 B 後重新整理／關閉重開 App，仍停留在 B（active baby 被持久化）。
- **AC-4 舊資料自動遷移**：以舊版 `babyRecord_v1`（單寶寶）資料開啟新版，App 自動產生一個寶寶且包含全部舊紀錄、疫苗、待辦與照片，無任何資料遺失；header 顯示原寶寶暱稱。
- **AC-5 遷移冪等**：已遷移為 v2 後再次開啟，不會重複建立寶寶或損壞資料。
- **AC-6 餵奶倒數隔離**：A 剛餵完顯示倒數中；切到 B（未餵）顯示「尚無餵奶紀錄」；切回 A 倒數仍正確。
- **AC-7 親餵計時隔離**：定義並驗證切換時計時狀態的行為（依 FR-12 規則），且 A 的親餵紀錄不會被記到 B。
- **AC-8 刪除寶寶**：刪除 B 後，清單只剩 A 且自動切到 A；B 的 log/照片本機被清除；雲端同步後 B 不會在另一台復活。
- **AC-9 家庭同步可見**：手機甲新增寶寶 B，手機乙（同家庭碼）同步後可看到並切換到 A、B 兩個寶寶；兩台可各自停在不同 active baby 而不互相覆蓋選擇。
- **AC-10 同寶寶雙邊紀錄合併**：甲、乙兩台對同一寶寶 A 在離線時各記一筆餵奶，上線同步後 A 的當日紀錄同時包含兩筆（id 聯集），無重複、無遺失。
- **AC-11 疫苗不互相污染**：A 勾選「五合一第1劑 penta1」完成，B 的 `penta1` 仍為未完成。
- **AC-12 成長曲線正確**：A、B 性別不同 / 出生體重不同時，各自的生長曲線參考線（男/女）與寶寶點位皆對應自己的資料。
- **AC-13 待辦隔離**：A、B 出生日期不同，各自的報戶口/健保等待辦到期日依各自出生日推算，互不影響。
- **AC-14 通知帶名**：餵奶通知與 `.ics` 鬧鐘標題包含當前 active baby 的暱稱。
- **AC-15 備份還原**：匯出「全部寶寶」後在乾淨環境匯入，A、B 與其照片完整重現；匯入舊版單寶寶備份檔可成功並成為一個寶寶。

---

## 7. 非目標（Out of scope）

- 寶寶清單拖曳排序、自訂排序權重。
- 自訂頭像照片上傳（顏色標籤/emoji 已足夠辨識；頭像可列入後續迭代）。
- 跨寶寶的合併報表/比較視圖（如雙胞胎奶量對比圖）。
- 不同寶寶套用不同主題色（除辨識用的小標籤外，整體配色不變）。
- 寶寶層級的權限/分享控制（誰能看哪個寶寶）。
- 後端 `sync.mjs` 的資料結構或 API 介面變更（本期維持不動）。
- 大量寶寶（>; 一般家庭規模）的效能優化；預期 1–4 個寶寶即可。
- 親餵多寶寶「同時計時」（單檔限制，僅支援一個寶寶計時在跑）。

---

## 8. 風險與相依

### 8.1 相依
- 全部邏輯集中在單檔 `public/index.html`（約 1374 行），所有 `data.xxx` 直接存取，改動面廣但都在同一檔。
- 同步合併邏輯 `mergeData`/`syncable`/`applyMerged` 與後端 `sync.mjs` 的資料契約。
- 多個輔助 `localStorage` key：`babyRecord_v1 / _photos / _syncCode / _bf / _lastBfSide / _county / _lastSync`。

### 8.2 風險
- **R1（資料遷移，最高風險）**：遷移程式若有 bug，等於毀掉既有使用者唯一的本機資料且無雲端可救（家庭碼非人人啟用）。緩解：遷移前自動備份 `babyRecord_v1_premigrate`、遷移冪等、上線前以多份真實舊資料樣本測試 AC-4/AC-5。
- **R2（同步合併下沉的正確性）**：合併粒度從「整份」改成「每個寶寶內部」，容易出現邊界錯誤——例如某寶寶在一台被刪、另一台又改了它的紀錄，導致復活或紀錄漂移；或寶寶 tombstone 與紀錄 tombstone 在同一個 `deleted` map 混用造成誤刪。緩解：寶寶 id 與紀錄 id 都用 `uid()` 全域唯一不會撞 key；明確定義「寶寶 tombstone 優先於其內部紀錄合併」；針對 AC-8/AC-9/AC-10 做整合測試。
- **R3（存取層大改的回歸風險）**：把遍布全檔的 `data.baby`/`data.logs`/`data.measurements`… 改為走 active 寶寶，任一處漏改就會出現「資料寫到錯的寶寶」或「畫面顯示別人資料」。緩解：採 FR-19(B) 的單一 `active` 代理把改動集中化，並逐分頁以 AC-1/AC-10/AC-11/AC-12 驗證每個 render 函式都吃 active 寶寶。

### 8.3 給架構師的關鍵提醒
1. 優先設計並鎖定「遷移 + 冪等 + 自動備份」，這是不可逆的高風險點。
2. 選定存取層方案（建議 active 代理）以最小化全檔散落的 `data.xxx` 改動。
3. 同步合併要明確區分三層：寶寶集合（id 聯集 + 寶寶 tombstone）、寶寶內部物件（`_u` newer-wins）、寶寶內部陣列（`mergeById` + 紀錄 tombstone）；並確認 `activeBabyId` 不參與同步覆蓋。
