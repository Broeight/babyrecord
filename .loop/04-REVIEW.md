# 04-REVIEW.md：多寶寶切換 程式碼審查報告（RD3 Code Reviewer）

- 審查日期：2026-06-29
- 審查對象：`public/index.html`（改後）
- 對照基準：`.loop/index.html.backup-20260629-221719`（改前）、`.loop/02-ARCH.md`（架構）、`.loop/01-PRD.md`（需求/AC）
- 後端：`netlify/functions/sync.mjs`（已確認**未改動**，且 `store.setJSON(key, body)` 對 data 結構不做假設，符合 PRD FR-25）
- 方法：full diff 比對（461 行差異）＋ grep 佐證 ＋ `vm.Script` 全檔語法檢查（通過：1 個 script 區塊，58138 字元，無語法錯誤）

---

## 結論摘要

實作**高度忠於架構藍圖**，存取層替換乾淨、遷移與同步合併三層界線清晰、親餵 per-baby 正確、UI/匯入匯出/resetAll 皆有接 `setActive`。逐項審查**未發現任何阻擋性（資料遺失／復活／誤刪／寫到錯寶寶／NPE）問題**。僅有數個非阻擋性的小建議。

---

## 逐項審查結論

### 1. 存取層替換完整性 — ✅ 通過
- grep `data\.(baby|logs|measurements|vaccines|checkups|inventory|tasks|settings)\b` → **0 筆殘留**，8 個 token 全數改為 `active.X`。
- grep `\bdata\.\w+` 全檔僅剩頂層欄位：`data.babies` / `data.activeBabyId` / `data.deleted` / `data._updatedAt`（line 545,549-561,595,606,608,642-646,668,676-677,1263,1271,1443,1453,1457,1461）。
- **沒有誤改**頂層 `deleted/_updatedAt/babies/activeBabyId`（這些本來就該是頂層）。
- 涉及的所有 render/del/事件函式（renderBaby/saveBaby/addMeasure/delMeasure/quickMilk/quickLog/addLog/renderLogs/delLog/lastFeed/nextFeedTime/renderReminder/setInterval2/toggleNotify/scheduleReminder/fireReminder/addFeedAlarm/renderVac/toggleVac/setVacField/milkByDay/addStock/useStock/renderStock/renderMilk/ensureTasks/regenTasks/addCustomTask/toggleTask/setTaskDue/delTask/renderTodo/renderCheckups/toggleCheckup/setCheckupDate/babyAgeMonthsAt/renderGrowth/exportData）皆已逐處改為 `active.X`，diff 全部核對無漏。

### 2. 遷移正確性（最高風險 R1）— ✅ 通過
- **冪等**：`if(Array.isArray(d.babies))` 早退（line 569），已是 v2 只補欄不重建，符合 AC-5。補欄邏輯只用 `||`／`===undefined`，不會覆蓋既有值。
- **premigrate 只寫一次**：`if(hadOld && !localStorage.getItem('babyRecord_v1_premigrate'))`（line 582）。早退分支不會走到此處，故 v2 再開不會誤寫；舊資料只會在第一次遷移時備份一次。符合 FR-17。
- **零遺失**：舊 `baby/measurements/vaccines/checkups/logs/inventory/tasks/settings/deleted/_updatedAt` 整包搬入 `b0`（line 583-589），符合 AC-4。
- **bf/lastBfSide 正確併入並清舊 key**：`b0.bf` 讀 `babyRecord_bf`、`b0.lastBfSide` 讀 `babyRecord_lastBfSide`（line 587-588），遷移後 `removeItem` 兩個舊 key（line 591）。grep 確認全檔已無 `let bf=null` 或執行期讀寫這兩個 key（僅 load 內遷移讀一次）。
- **載入時機正確**：`data = load()` 置於所有資料層函式宣告之後（line 600），`pickBabyColor()` 以 `(data&&data.babies)||[]` 容忍 `data` 為 null（line 545），`uid()` 已上移至 line 534 先於 `blankBaby()`。`KEY` 於 line 533 先於 `load()`。無 TDZ / use-before-init 問題。

### 3. 同步合併正確性（風險 R2）— ✅ 通過
- `syncable()` 回傳 `{babies, deleted, _updatedAt}`，**不含 activeBabyId**（line 606），符合 FR-21、AC-9。
- `mergeData` 為**寶寶集合級**：以 id 聯集（line 630-632），**寶寶 tombstone 優先**——`ids.forEach(id=>{ if(del[id]) return; ...})`（line 636），del 命中整個寶寶不進 merged，避免復活，符合 FR-23、AC-8。
- `del` 由 remote+local `deleted` 取較新時間戳聯集（line 629），寶寶 id 與紀錄 id 同用 `uid()` 全域唯一，共用 map 不撞 key（符合 R2 對策）。
- `mergeOneBaby` 三層合併正確：
  - 物件型 `baby` 取非空的 newer；`vaccines/checkups` 用 `Object.assign({}, remoteB, localB, newer)`（local 勝 remote、newer 再勝），與原單寶寶語意一致，疫苗不互染（AC-11）；`settings` 取 newer/older（line 616-619）。
  - 陣列型 `measurements/logs/inventory/tasks` 走 `mergeById` + `live()`（過濾 tombstone）（line 620-623），id 聯集無重複（AC-10）。
  - `bf` 取較新者、`lastBfSide` newer/older（line 624-625）。
- `applyMerged`：`activeBabyId` 指向已不存在的寶寶時自動退回 `babies[0]`（line 644），合併後 `setActive(data.activeBabyId)` **重指 active 參照**（line 646），符合「合併後 reference 可能換了」的需求，避免顯示到舊參照。`applyingRemote` 期間 `save()` 不 bump `_updatedAt`、不 push（line 595,597），合併後 POST 送出的 `_updatedAt` 為 `Math.max(local,remote)`，不會無謂回推造成資料漂移。
- `pullOverwrite` 先檢查 `Array.isArray(j.data.babies)`（line 676），覆蓋整個 babies 集合（line 677）；`pushOverwrite` 送新 `syncable()`（line 669）。皆符合 FR-26。

### 4. 親餵 per-baby — ✅ 通過
- 全域 `bf` 變數與 `babyRecord_bf`/`babyRecord_lastBfSide` 兩個 key 已**完全移除**（grep 證實），改讀寫 `active.bf` / `active.lastBfSide`（line 1418-1435）。
- 切換寶寶**不誤記到別人**：計時狀態存在各自 `active.bf`，`bfStopInternal` 把親餵紀錄 push 進 `active.logs`、寫 `active.lastBfSide`（line 1423-1426）。`bfTick`/`renderBfClock`/`renderBf` 皆以 `active&&active.bf` 取值，切到沒在計時的寶寶顯示 00:00（符合 FR-12、AC-6/AC-7）。
- 計時狀態因存於寶寶物件、會被 `save()` 持久化並參與同步（mergeOneBaby 的 bf 欄位），切換後切回仍延續，符合 AC-7「切換延續」。

### 5. 切換器 / 新增 / 刪除寶寶 UI — ✅ 通過
- header 切換器 `#babySwitcher`＋`#babyMenu`（line 184-193 區），`renderBabySwitcher` 顯示 active 名稱與顏色點，sticky 全頁共用（FR-1/FR-3）。
- `switchBaby`：同 id 早退、`setActive`+`scheduleReminder`+`renderAll`（line 1450）；點選單外關閉（init 加 document click 監聽，line 1466）。
- `newBaby`：push→save→setActive→ensureTasks→renderAll，自動切到新寶寶（line 555），不污染舊寶寶（AC-2）。
- `delBaby`：先清本機照片 `delete photos[l.id]; savePhotos()`（line 558，符合 AC-8 本機清照片）；`tombstone(id)` 寫寶寶墓碑（雙裝置不復活）；**刪到剩 0 有保底** `if(!data.babies.length) data.babies.push(blankBaby())`（line 560）；若刪的是 active 則退回 `babies[0]`（line 561）。
- `onDelBaby` 二次確認，唯一寶寶與多寶寶文案不同，皆提示先備份（line 1452-1455，符合 FR-7）。

### 6. 匯入匯出 / resetAll — ✅ 通過
- `exportObj()` 展開整份 `data`（含 babies）＋ `_photos`（line 1235），匯出全部寶寶與照片（FR-14/AC-15）。
- `applyImport`：偵測 `Array.isArray(o.babies)` 採新格式、否則包成單寶寶（line 1249-1259）；寫回後 `data=load()` 重用冪等補齊、`setActive`、還原 `_photos`（line 1260-1264），新舊格式相容（FR-18/AC-15）。
- `resetAll`：`data=blank()` 後補 `setActive(data.activeBabyId)` 再 `renderAll`（line 1271）。

### 7. 回歸風險 — ✅ 通過
- `renderAll` 開頭有 `if(!active) setActive(...)` 防護（line 1457）；init 第一步即 `setActive(data.activeBabyId)`（line 1461）在 ensureTasks/renderAll 前。
- 全部 render/del/事件函式均吃 `active`，未發現任何漏接導致 NPE 或寫到錯寶寶的路徑。`vm.Script` 全檔語法檢查通過，無未定義變數、無重複宣告（uid/blank/blankBaby/save/load/setActive/newBaby/delBaby/ensureTasks/go/renderAll/scheduleReminder 各只宣告一次）。

### 8. 程式風格 — ✅ 通過
- 維持原生 JS 單檔風格，無引入框架，inline style 與既有風格一致。命名與架構藍圖一致，可讀性佳。

---

## 🔴 阻擋性問題（Blocking）

**無。** 未發現會造成資料遺失、寶寶/紀錄復活、誤刪、顯示到別的寶寶、NPE 或同步漂移的問題。

---

## 🟡 非阻擋建議（Nice to have）

1. **`delBaby` 中 `save()` 與 `setActive` 的順序**
   - 位置：`public/index.html` line 559-561。
   - 問題：刪除 active 寶寶時，先 `save()`（此時 `active` 仍指向已被 filter 移除的舊物件，`save` 會 bump 該孤兒物件的 `_u`），下一行才 `setActive`。實際無害（孤兒物件不在 `data.babies`、不會被序列化），但語意上多做一次無效寫。
   - 建議：把 `if(data.activeBabyId===id) setActive(...)` 移到 `save()` 之前，或刪除前先 `setActive`，順序更乾淨。**非必改。**

2. **`tombstone` map 無清理機制（既有問題，非本次引入）**
   - 位置：`tombstone()` line 608、`mergeData` 的 `del`。
   - 問題：`deleted` 會隨刪除單調增長、永不修剪，長期同步 payload 會變大。新增「寶寶 tombstone」後種類更多。PRD 預期 1–4 寶寶、規模小，短期無虞。
   - 建議：未來可加「超過 N 天的 tombstone 修剪」。**本期可不處理。**

3. **匯入新格式時 `activeBabyId` 信任來源檔案**
   - 位置：`applyImport` line 1251 `activeBabyId:o.activeBabyId||''`。
   - 問題：匯入他人備份會帶入對方的 activeBabyId（裝置層級欄位）。但隨後 `load()` 會把無效 activeBabyId 修回 `babies[0]`，且即使有效也只是落在某個合法寶寶上，無實害。
   - 建議：可考慮匯入後一律 `setActive(data.babies[0].id)` 以忽略來源裝置偏好。**非必改。**

4. **`pickBabyColor` 在刪到剩 0 自動補白寶寶時的取色**
   - 位置：`delBaby` line 560 → `blankBaby()` → `pickBabyColor()`。
   - 觀察：此時 `data.babies` 為空，必取第一個顏色 `#ff8fab`。屬預期行為，僅記錄無需處理。

5. **同步合併欄位順序的小語意差異（已確認正確，僅備註）**
   - `mergeOneBaby` 的 `vaccines/checkups` 沿用「remote→local→newer」三段 Object.assign，與舊版單寶寶完全一致；`settings` 改成 newer/older（舊版同步並未合併 settings），屬合理升級。已驗證無互染、newer-wins 正確。

---

VERDICT: PASS
