# 05-TEST.md：多寶寶切換 功能測試報告（RD4 / QA）

- 受測檔：`F:\babyrecord\public\index.html`（RD3 review PASS）
- 依據：`.loop\01-PRD.md`（AC-1 ~ AC-15）、`.loop\02-ARCH.md` 第 9 節測試點
- 測試環境：`.claude\launch.json` 的 `babyrecord`（`python -m http.server 8765 --directory public`），serverId `c873c5d0-...`，已在 port 8765 運行
- 測試方式：`preview_eval` 操作 localStorage + `location.replace` reload（每案開始前清乾淨狀態避免互相污染）、`preview_console_logs` 抓錯誤
- 測試日期：2026-06-29
- 後端圓環：`https://our-baby-diary.netlify.app/.netlify/functions/sync`

---

## 一、測試結果總表

| # | 案例 | 對應 AC | 結果 | 證據 / 實際值 |
|---|------|---------|------|----------------|
| 1 | 遷移零遺失 + premigrate 備份 | AC-4 | **PASS** | 塞舊版 `babyRecord_v1`（baby/logs×3/vaccines/checkups/measurements/inventory/tasks/settings/deleted）+ `babyRecord_bf`/`babyRecord_lastBfSide`/`babyRecord_photos`，reload 後：`schemaVersion=2`、`babies.length=1`、`activeBabyId=b0.id`、`baby.name=小明`、logs=3、measurements=1、inventory=1、checkups.c1.done=true、vaccines hepb1/penta1=done、settings.feedInterval=4、`bf={side:右,...}`、`lastBfSide=右`、`deleted.oldDeletedId=12345` 保留、`babyRecord_v1_premigrate` 存在且含原 baby「小明」、舊 `babyRecord_bf`/`babyRecord_lastBfSide` key 已移除、照片 `lg1` 仍在、header `swName=小明` |
| 2 | 遷移冪等 | AC-5 | **PASS** | 連續呼叫 `load()` 3 次：`babies.length` 維持 1、寶寶 id 不變、無雙重包裝（`babies[0].babies===undefined`、`babies[0].baby.name` 仍為字串）、logs 仍 3 筆 |
| 3 | 切換全頁連動 | AC-1 | **PASS** | A（哥哥/男/2025-06-01）⇄ B（弟弟/女/2026-03-15）。切 A→B→A：switcher 名 哥哥→弟弟→哥哥；月齡 12個月→3個月→12個月；hero 性別 男→女→男；當日統計 milk150/feed1/diaper1→0/0/0→150/1/1；log 清單 哥哥兩筆→「這天還沒有紀錄」→還原；倒數 哥哥有→「尚無餵奶紀錄」→還原；成長點數 1→0→1。全部跟著 active 換 |
| 4 | 新增不污染 | AC-2 | **PASS** | 在單寶 A 上 `newBaby()`（真實流程：push+setActive+ensureTasks+renderAll），填 B 生日並對 B 記一筆奶後，A 的 logs/measurements/vaccines/tasks 與照片 `lA1` 皆 byte 不變（逐項 JSON 比對相等） |
| 5 | active 記憶 reload | AC-3 | **PASS** | `switchBaby(B)` 後 localStorage `activeBabyId=B.id`；reload 後 `active.baby.name=弟弟`、header `swName=弟弟`，仍停在 B |
| 6 | 餵奶倒數隔離 | AC-6 | **PASS** | A 10 分鐘前餵奶（間隔 3h）→ `cdBig=2:49:33`、`rmSub=上次餵奶 22:49・下次建議 01:49`；切 B（未餵）→ `cdBig=--:--`、`rmSub=尚無餵奶紀錄…`；切回 A → `cdBig=2:49:32` 仍正確、`nextFeedTime()≠null` |
| 7 | 親餵計時隔離 + 切換延續 | AC-7 | **PASS** | A `bfStart('左')`（start 推前 90s）→ clock `01:30`、`active.bf` 在；切 B → `B.bf===null`、clock `00:00`、提示「點左或右邊開始計時」（B 獨立狀態，A 計時不外洩）；切回 A → 計時延續、start 不變；`bfStopInternal()` → 親餵 log（amount=2 分、detail=左邊）記入 **A**（logs 1→2），**B logs 仍為空**，`A.lastBfSide=左` |
| 8 | 刪除寶寶 + 保底不崩 | AC-8 | **PASS** | `delBaby('babyB')`：babies 只剩 哥哥、自動切到 A、B 照片 `lB1` 清除而 A 照片 `lA1` 保留、`deleted.babyB=<ts>` tombstone 寫入。再刪僅剩的 A（保底）：**無例外**、babies 仍=1（自動補空白寶寶、新 id）、active 指向有效寶寶、header=「未命名寶寶」、`deleted.babyA` 寫入 |
| 9 | 疫苗不互染 | AC-11 | **PASS** | A `toggleVac('penta1',true)` → A vaccines.penta1.done=true、A 已完成數=1；切 B → B.vaccines.penta1=undefined（未勾）、B 已完成數=0 |
| 10 | 曲線各自推算 | AC-12 | **PASS** | A 男 → 參考線 boy（weight p50@0=3.3）、2 點（6.01/11.99 月，自己 measurements）；B 女 → 參考線 girl（p50@0=3.2）、1 點（3.02 月）。參考線性別與 WHO p50 值皆各自對應 |
| 11 | 待辦各自推算 | AC-13 | **PASS** | A 生日 2025-06-01、B 生日 2026-03-15。6 個 preset 待辦同 id 的到期日全部不同且依各自生日推算（例 報戶口 `birthreg` A=2025-07-31 / B=2026-05-14；新生兒篩檢 A=2025-06-22 / B=2026-04-05），互不影響 |
| 12 | 備份還原（新/舊格式） | AC-15 | **PASS** | `exportObj()` 含 `babies`（哥哥+弟弟）與 `_photos`（lA1+lB1）；乾淨環境 `applyImport`（新格式）還原兩寶 + 兩照片 + 疫苗 hepb1.done；`applyImport`（舊單寶 JSON「老大」）→ 變成 1 個寶寶、logs/measurements/vaccines/settings 全保留、active 指向該寶寶、header=老大 |
| 13 | 同步合併（單元） | AC-8/9/10/11 | **PASS** | 見下「同步合併單元測試」四面向，全綠 |
| 14 | 後端圓環（可選） | AC-9/10 | **PASS** | POST(200)→GET(200) 回兩寶（圓環測試甲/乙）含疫苗 penta1.done 與 log；curl 確認 `Access-Control-Allow-Origin: *`、`Allow-Methods: GET,POST,OPTIONS` |
| 15 | console 全程零 error | AC（全） | **PASS** | 整段測試（含遷移、切換、刪除、匯入匯出、merge、後端 fetch、冷啟動）`preview_console_logs` level=error / all 皆「No console logs」 |

---

## 二、同步合併單元測試（純函式 mergeData / mergeOneBaby / syncable / applyMerged）

| 面向 | 對應 AC | 結果 | 實際值 |
|------|---------|------|--------|
| 同寶寶雙邊紀錄聯集、無重複 | AC-10 | **PASS** | local logs=[L1]、remote logs=[L2,L1] → 合併後 logs=[L1,L2]，count=2，L1 不重複 |
| 寶寶 tombstone 優先不復活 | AC-8 | **PASS** | local `deleted.b2=9999`，remote 仍有較新 b2（_u=8000）→ 合併後 babies 僅 [b1]，b2 **未復活**，tombstone 保留 |
| 疫苗物件 newer-wins | AC-11 | **PASS** | remote 較新（_u 大）penta1/hepb1 done → 兩者皆 done 勝出；反向 local 較新 penta1.done=true → local 勝 |
| activeBabyId 不被遠端覆蓋 | AC-9 | **PASS** | `syncable()` keys=babies/deleted/_updatedAt（**不含 activeBabyId**）；`applyMerged` 套用含 b1/b2 的遠端後，本機 `activeBabyId` 仍=b2、`active.id`=b2（且 b1 正確吸收遠端 log）|

---

## 三、附帶觀察（非阻斷，僅記錄）

- **切換寶寶不自動補 preset 待辦**：`ensureTasks()` 只在 init / `newBaby()` 對 active 寶寶執行；單純 `switchBaby()` 到一個尚未產生待辦的寶寶時，待辦清單為空，需該寶寶被設為 active 並經過 init/新增流程或使用者按「依出生日重設」(`regenTasks`) 才會帶出。此行為符合 ARCH 設計（待辦 per-baby 推算正確，見 AC-13），且 PRD 未要求「切換即自動補待辦」，故列為觀察而非缺陷。
- **header 無獨立月齡欄位**：月齡顯示在「寶寶」分頁 hero 與切換器下拉選單（`babyAgeLabelFor`），header 切換器本身只顯示暱稱 + 顏色點，符合 ARCH 第 5 節 UI 設計；AC-1 要求的「月齡跟著換」由 hero/`ageLabel()` 驗證通過。
- **後端 CORS**：JS `fetch` 讀 `response.headers.get('access-control-allow-origin')` 回 `null`（瀏覽器未對 JS 暴露該標頭），但實際 cross-origin 請求成功且 curl 確認標頭為 `*`，CORS 確實允許 `*`。

---

## 四、未在本輪實機驗證的項目（說明）

- **AC-14 通知帶名**：`fireReminder()` 與 `addFeedAlarm()`/`.ics` 標題使用 `active.baby.name`（程式碼已確認帶 active 寶寶名），但實機觸發系統通知需通知權限與排程時間，未在本輪 headless 強制觸發。屬非必測清單 12 項以外，程式路徑正確，列為已審視。
- **AC-9 雙實機可見 / AC-10 雙裝置離線各記一筆**的「真機雙裝置」情境，以「合併純函式單元測試 + 真實後端 POST→GET 圓環」涵蓋其合併正確性（聯集、tombstone、newer-wins、activeBabyId 不同步），結果全綠。

---

## 五、結論

12 項必測案例（含同步合併單元測試與後端圓環）全部 PASS，全程 console 零 error，冷啟動正常。未發現任何阻斷性缺陷；附帶觀察均符合 PRD/ARCH 設計且不影響驗收。

VERDICT: PASS
