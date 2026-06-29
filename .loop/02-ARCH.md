# 02-ARCH.md：多寶寶切換 架構與實作藍圖（RD1）

對應 PRD：`.loop/01-PRD.md`（schemaVersion 2）。風格：原生 JS、單檔 `public/index.html`、不引框架、不改 `sync.mjs`。

## 0. 核心決策
- **存取層**：用單一 `active` 代理變數指向當前寶寶物件；全檔 63 處 `data.X` → `active.X`，切換寶寶＝重指 `active` + `renderAll()`（改動集中、回歸可控）。
- **頂層欄位**：`babies[]` / `activeBabyId` / `deleted` / `schemaVersion` / `_updatedAt`。其餘全部下沉到寶寶物件。
- `bf`/`lastBfSide` 從獨立 localStorage key 改成**寶寶物件內欄位**（親餵 per-baby）。
- `activeBabyId`**裝置層級、不參與同步**（兩台可各自停在不同寶寶）。
- `babyRecord_county`/`syncCode`/`lastSync` 維持家庭/裝置層級本機 key、不下沉。
- 照片：`babyRecord_photos`（key=log.id）與雲端 `家庭碼_photoId` **完全不動**（log.id 全域唯一）。

## 1. 目標資料結構（schemaVersion 2）
```js
data = {
  schemaVersion: 2,
  babies: [
    {
      id: "<uid>", _u: <ts>, color: "#ff8fab",
      baby: { name,gender,blood,birthDate,birthTime,weight,height,head,note },
      measurements: [...], vaccines: {...}, checkups: {...},
      logs: [...], inventory: [...], tasks: [...],
      settings: { feedInterval:3, notify:false },
      bf: null, lastBfSide: ""
    }
  ],
  activeBabyId: "<uid>",     // 裝置層級，不同步
  deleted: { "<id>": <ts> }, // tombstone：同時含「紀錄 id」與「寶寶 id」(皆 uid 全域唯一不撞)
  _updatedAt: 0
}
```
- 疫苗/健檢沿用固定 id 為 key（hepb1、c1…），但作用域縮到單一寶寶物件內 → A、B 互不干擾。
- 寶寶層 `_u` 用於物件型欄位（baby/vaccines/checkups/settings/bf/color）newer-wins；陣列型走 `mergeById`+tombstone。

## 2. 存取層（新增於 `let data=load();` 之後）
```js
let active = null;
function activeBaby(){ return active; }
function setActive(id){
  let b = data.babies.find(x=>x.id===id);
  if(!b){ b = data.babies[0]; }
  active = b; data.activeBabyId = b ? b.id : '';
  saveLocalOnly();                 // active 是裝置層級，僅本機、不 push
}
function saveLocalOnly(){ try{ localStorage.setItem(KEY, JSON.stringify(data)); }catch(e){} }
const BABY_COLORS=['#ff8fab','#7cc0e8','#7bc99a','#f0b860','#b39ddb','#e8915c'];
function pickBabyColor(){ const used=new Set((data.babies||[]).map(b=>b.color)); return BABY_COLORS.find(c=>!used.has(c))||BABY_COLORS[(data.babies||[]).length%BABY_COLORS.length]; }
function blankBaby(){ return { id:uid(), _u:Date.now(), color:pickBabyColor(), baby:{}, measurements:[], vaccines:{}, checkups:{}, logs:[], inventory:[], tasks:[], settings:{feedInterval:3,notify:false}, bf:null, lastBfSide:'' }; }
function newBaby(){ const b=blankBaby(); data.babies.push(b); save(); setActive(b.id); ensureTasks(); renderAll(); return b; }
function delBaby(id){
  const b=data.babies.find(x=>x.id===id); if(!b) return;
  (b.logs||[]).forEach(l=>{ if(l.photo&&photos[l.id]) delete photos[l.id]; }); savePhotos();
  data.babies=data.babies.filter(x=>x.id!==id); tombstone(id);
  if(!data.babies.length) data.babies.push(blankBaby());
  save(); if(data.activeBabyId===id) setActive(data.babies[0].id); renderAll();
}
```
`save()` 增加一行更新 active 寶寶 `_u`：
```js
function save(){
  if(!applyingRemote){ data._updatedAt=Date.now(); if(active) active._u=Date.now(); }
  try{ localStorage.setItem(KEY, JSON.stringify(data)); }catch(e){ alert('本機儲存空間已滿（可能照片過多），請到「設定」匯出備份後刪除部分舊紀錄。'); }
  if(!applyingRemote) schedulePush();
}
```

### 2.3 要把 `data.X` → `active.X` 的 token（8 個，逐處肉眼確認，勿動 data.deleted/_updatedAt/babies/activeBabyId）
`data.baby` / `data.logs` / `data.measurements` / `data.vaccines` / `data.checkups` / `data.inventory` / `data.tasks` / `data.settings`
涉及函式：ageMonthsFloat, ageLabel, renderBaby, saveBaby, addMeasure, renderMeasures, delMeasure, quickMilk, quickLog, addLog, renderLogs, delLog, lastFeed, nextFeedTime, renderReminder, setInterval2, toggleNotify, scheduleReminder, fireReminder, addFeedAlarm, renderVac, toggleVac, setVacField, milkByDay, addStock, useStock, renderStock, renderMilk, ensureTasks, regenTasks, addCustomTask, toggleTask, setTaskDue, delTask, addTaskAlarm, renderTodo, renderCheckups, toggleCheckup, setCheckupDate, babyAgeMonthsAt, renderGrowth, exportData(檔名)。

### 2.4 親餵 per-baby（移除全域 bf 與 babyRecord_bf/lastBfSide key）
```js
function bfStart(side){
  const cur=active.bf;
  if(cur){ const prevSide=cur.side; bfStopInternal(); if(prevSide===side){ renderBf(); return; } }
  active.bf={side, start:Date.now()}; save(); renderBf();
}
function bfStopInternal(){
  if(!active.bf) return;
  const mins=Math.max(1, Math.round((Date.now()-active.bf.start)/60000));
  active.logs.push({id:uid(), time:nowLocal(), type:'親餵', amount:mins, detail:active.bf.side+'邊'});
  active.lastBfSide=active.bf.side; active.bf=null; save(); renderLogs(); toast('已記錄親餵 '+mins+' 分');
}
function bfTick(){ if(active&&active.bf) renderBfClock(); }
function renderBfClock(){ const el=document.getElementById('bfClock'); if(!el) return; const b=active&&active.bf; if(b){ const s=Math.max(0,Math.floor((Date.now()-b.start)/1000)); el.textContent=pad(Math.floor(s/60))+':'+pad(s%60); } else el.textContent='00:00'; }
function renderBf(){
  const L=document.getElementById('bfL'); if(!L) return; const b=active&&active.bf;
  L.classList.toggle('run', !!(b&&b.side==='左'));
  document.getElementById('bfR').classList.toggle('run', !!(b&&b.side==='右'));
  const last=active&&active.lastBfSide;
  document.getElementById('bfNext').textContent = b ? ('正在親餵：'+b.side+'邊（再按一次停止並記錄）') : (last?('上次：'+last+'邊 ・ 建議下次從 '+(last==='左'?'右':'左')+'邊開始'):'點左或右邊開始計時');
  renderBfClock();
}
```

## 3. 遷移（load 內，最高風險 R1）
```js
function blank(){ const b=blankBaby(); return { schemaVersion:2, babies:[b], activeBabyId:b.id, deleted:{}, _updatedAt:0 }; }
function load(){
  let d=null; try{ d=JSON.parse(localStorage.getItem(KEY)); }catch(e){}
  if(!d||typeof d!=='object') d={};
  // 已是 v2：冪等補欄後早退
  if(Array.isArray(d.babies)){
    d.schemaVersion=2; d.deleted=d.deleted||{}; d._updatedAt=d._updatedAt||0;
    d.babies.forEach(b=>{ b.id=b.id||uid(); b._u=b._u||0; b.color=b.color||'#ff8fab';
      b.baby=b.baby||{}; b.measurements=b.measurements||[]; b.vaccines=b.vaccines||{};
      b.checkups=b.checkups||{}; b.logs=b.logs||[]; b.inventory=b.inventory||[]; b.tasks=b.tasks||[];
      b.settings=Object.assign({feedInterval:3,notify:false}, b.settings||{});
      if(b.bf===undefined) b.bf=null; if(b.lastBfSide===undefined) b.lastBfSide=''; });
    if(!d.babies.length) d.babies.push(blankBaby());
    if(!d.babies.find(x=>x.id===d.activeBabyId)) d.activeBabyId=d.babies[0].id;
    return d;
  }
  // 舊結構 → 遷移
  const hadOld=!!(d.baby||d.logs||d.measurements||d.vaccines||d.tasks);
  if(hadOld && !localStorage.getItem('babyRecord_v1_premigrate')){ try{ localStorage.setItem('babyRecord_v1_premigrate', localStorage.getItem(KEY)||''); }catch(e){} }
  const b0=blankBaby();
  b0.baby=d.baby||{}; b0.measurements=d.measurements||[]; b0.vaccines=d.vaccines||{}; b0.checkups=d.checkups||{};
  b0.logs=d.logs||[]; b0.inventory=d.inventory||[]; b0.tasks=d.tasks||[];
  b0.settings=Object.assign({feedInterval:3,notify:false}, d.settings||{}); b0._u=d._updatedAt||Date.now();
  try{ b0.bf=JSON.parse(localStorage.getItem('babyRecord_bf')||'null'); }catch(e){ b0.bf=null; }
  b0.lastBfSide=localStorage.getItem('babyRecord_lastBfSide')||'';
  const migrated={ schemaVersion:2, babies:[b0], activeBabyId:b0.id, deleted:d.deleted||{}, _updatedAt:d._updatedAt||Date.now() };
  try{ localStorage.setItem(KEY, JSON.stringify(migrated)); }catch(e){}
  try{ localStorage.removeItem('babyRecord_bf'); localStorage.removeItem('babyRecord_lastBfSide'); }catch(e){}
  return migrated;
}
```
初始化必須在任何 render 前 `setActive(data.activeBabyId)`。

## 4. 同步改造（風險 R2）
```js
function syncable(){ return { babies:data.babies, deleted:data.deleted||{}, _updatedAt:data._updatedAt||0 }; } // 不含 activeBabyId

function mergeOneBaby(localB, remoteB, del){
  if(!localB) return remoteB; if(!remoteB) return localB;
  const lu=localB._u||0, ru=remoteB._u||0;
  const newer=ru>lu?remoteB:localB, older=ru>lu?localB:remoteB;
  const live=arr=>(arr||[]).filter(x=>x&&!del[x.id]);
  const bn=newer.baby||{}, bo=older.baby||{};
  return { id:localB.id, _u:Math.max(lu,ru), color:newer.color||older.color||'#ff8fab',
    baby: Object.keys(bn).length?bn:bo,
    vaccines: Object.assign({}, remoteB.vaccines, localB.vaccines, newer.vaccines),
    checkups: Object.assign({}, remoteB.checkups, localB.checkups, newer.checkups),
    settings: Object.assign({feedInterval:3,notify:false}, newer.settings||older.settings||{}),
    measurements: live(mergeById(localB.measurements, remoteB.measurements)),
    logs: live(mergeById(localB.logs, remoteB.logs)),
    inventory: live(mergeById(localB.inventory, remoteB.inventory)),
    tasks: live(mergeById(localB.tasks, remoteB.tasks)),
    bf: (ru>lu?remoteB.bf:localB.bf)||null,
    lastBfSide: newer.lastBfSide||older.lastBfSide||'' };
}

function mergeData(local, remote){
  if(!remote) return { babies:local.babies, deleted:local.deleted||{}, _updatedAt:local._updatedAt||0 };
  const del={}; [remote.deleted, local.deleted].forEach(m=>{ if(m) for(const k in m){ if(!del[k]||m[k]>del[k]) del[k]=m[k]; } });
  const ids=new Set();
  (local.babies||[]).forEach(b=>b&&b.id&&ids.add(b.id));
  (remote.babies||[]).forEach(b=>b&&b.id&&ids.add(b.id));
  const lmap=new Map((local.babies||[]).filter(b=>b&&b.id).map(b=>[b.id,b]));
  const rmap=new Map((remote.babies||[]).filter(b=>b&&b.id).map(b=>[b.id,b]));
  const merged=[];
  ids.forEach(id=>{ if(del[id]) return;  // 寶寶 tombstone 優先：整個寶寶不進 merged
    merged.push(mergeOneBaby(lmap.get(id), rmap.get(id), del)); });
  return { babies:merged, deleted:del, _updatedAt:Math.max(local._updatedAt||0, remote._updatedAt||0) };
}

function applyMerged(m){
  applyingRemote=true;
  data.babies = m.babies&&m.babies.length ? m.babies : [blankBaby()];
  data.deleted = m.deleted||{}; data._updatedAt = m._updatedAt;
  if(!data.babies.find(b=>b.id===data.activeBabyId)) data.activeBabyId=data.babies[0].id;
  save(); applyingRemote=false;
  setActive(data.activeBabyId);   // 重指 active（合併後 reference 可能換了）
  renderAll();
}
```
`pullOverwrite()` 改成覆蓋 babies 集合：`applyMerged({ babies:j.data.babies, deleted:j.data.deleted||{}, _updatedAt:Date.now() })`，並先檢查 `Array.isArray(j.data.babies)`。`pushOverwrite()` 邏輯不變（送新 syncable）。後端 `sync.mjs` 不動。

## 5. UI：header sticky 切換器
在 `<header>` 內 `<h1>` 旁加 `#babySwitcher` 按鈕（顯示 active 暱稱 + 顏色點 + ▾），下方 `#babyMenu` 下拉。新增函式：
```js
function renderBabySwitcher(){ const n=document.getElementById('swName'); if(!n) return; n.textContent=active.baby.name||'未命名寶寶'; document.getElementById('swDot').style.background=active.color||'#fff'; }
function toggleBabyMenu(){ const m=document.getElementById('babyMenu'); if(m.style.display==='block'){ m.style.display='none'; return; }
  m.innerHTML=data.babies.map(b=>{ const on=b.id===active.id; const age=b.baby.birthDate?babyAgeLabelFor(b):'未設定生日';
    return '<div onclick="switchBaby(\''+b.id+'\')" style="display:flex;align-items:center;gap:8px;padding:9px 10px;border-radius:10px;cursor:pointer;'+(on?'background:#fff0f4;':'')+'">'+
      '<span style="width:12px;height:12px;border-radius:50%;background:'+(b.color||'#ccc')+'"></span>'+
      '<div style="flex:1"><div style="font-weight:700;font-size:14px">'+(b.baby.name||'未命名寶寶')+(on?' ✓':'')+'</div>'+
      '<div style="font-size:11px;color:var(--muted)">'+age+'</div></div></div>'; }).join('')+
    '<div onclick="onAddBaby()" style="padding:9px 10px;border-top:1px solid var(--line);color:var(--pink);font-weight:700;cursor:pointer">＋ 新增寶寶</div>';
  m.style.display='block'; }
function switchBaby(id){ document.getElementById('babyMenu').style.display='none'; if(id===active.id) return; setActive(id); scheduleReminder(); renderAll(); }
function onAddBaby(){ document.getElementById('babyMenu').style.display='none'; newBaby(); go('baby'); toast('已新增寶寶，請填寫基本資料'); }
function babyAgeLabelFor(b){ if(!b.baby.birthDate) return ''; const bd=new Date(b.baby.birthDate+'T00:00:00'); let days=Math.floor((new Date()-bd)/86400000); if(days<0) return '尚未出生'; if(days<31) return '出生 '+days+' 天'; let months=Math.floor(days/30.4375); const y=Math.floor(months/12),rm=months%12; if(months<24) return months+' 個月'; return y+' 歲'+(rm?(' '+rm+' 個月'):''); }
function onDelBaby(){ const nm=active.baby.name||'這個寶寶';
  if(data.babies.length<=1){ if(!confirm('這是唯一的寶寶，刪除後會清空成全新空白寶寶。建議先匯出備份。確定？')) return; }
  else { if(!confirm('確定刪除「'+nm+'」？將一併刪除其所有紀錄與照片，無法復原。建議先匯出備份。')) return; }
  delBaby(active.id); go('baby'); toast('已刪除寶寶'); }
```
「寶寶」基本資料卡片加「🗑️ 刪除此寶寶」按鈕 → `onDelBaby()`。點 header 外關閉選單（init 加 document click 監聽）。

## 6. 匯入匯出 / 重設
- `exportObj()` 不變（匯出整份 data 含 babies + _photos）；`exportData()` 檔名 `active.baby.name`。
- `applyImport()`：偵測格式 — 若 `Array.isArray(o.babies)` 直接採用；否則把舊單寶寶包成 `babies:[b0]`；寫回後 `data=load()`（重用冪等補齊）→ `setActive(data.activeBabyId)` → `save(); renderAll()`。照片 `o._photos` 照舊還原。
- `resetAll()`：`data=blank()` 後補 `setActive(data.activeBabyId)` 再 `renderAll()`。

## 7. renderAll / init
```js
function renderAll(){ if(!active) setActive(data.activeBabyId); renderBabySwitcher(); renderBaby(); renderLogs(); renderReminder(); renderVac(); renderCheckups(); renderChart(); renderStock(); renderMilk(); renderGrowth(); renderDev(); renderTodo(); renderBf(); renderSync(); }
```
init 最前面 `setActive(data.activeBabyId);`（在 ensureTasks/renderAll 前）；新增 document click 關閉 babyMenu。

## 8. RD2 實作步驟（依序）
S1 資料層骨架（active/blankBaby/setActive/saveLocalOnly/newBaby/delBaby/pickBabyColor）→ S2 改 load()+blank() 遷移（最高風險，先鎖死，用舊資料樣本測冪等+premigrate）→ S3 init/renderAll 接 active（畫面應與舊版一致）→ S4 機械替換 8 個 token data.X→active.X（保留 data.deleted/_updatedAt/babies/activeBabyId）→ S5 親餵 per-baby（移除全域 bf 與兩個 key）→ S6 切換器 UI → S7 編輯/刪除寶寶 → S8 同步改造（syncable/mergeData/mergeOneBaby/applyMerged/pullOverwrite）→ S9 匯入匯出/resetAll → S10 全量回歸。

## 9. RD4 關鍵測試點（對應 AC）
遷移零遺失+premigrate(AC-4)、遷移冪等(AC-5)、切換全頁連動(AC-1)、新增不污染(AC-2)、active 記憶 reload(AC-3)、餵奶倒數隔離(AC-6)、親餵計時隔離切換延續(AC-7)、刪除寶寶本機清照片+雙裝置不復活(AC-8)、家庭同步可見且 active 各自獨立(AC-9)、同寶寶雙邊聯集(AC-10)、疫苗不互染(AC-11)、曲線/待辦各自推算(AC-12/13)、通知帶名(AC-14)、備份新舊格式還原(AC-15)、刪到剩 0 自動保底、activeBabyId 指向已刪寶寶自動退回。

## 10. 風險對策
R1 遷移：premigrate 只寫一次 + 冪等早退 + 整包搬移 + 樣本測試。R2 同步：三層合併界線明確、**寶寶 tombstone 優先**、id 全域唯一共用 deleted、activeBabyId 不同步。R3 回歸：active 代理集中改動、63 處逐處核對、S3/S4 兩步驗證。
