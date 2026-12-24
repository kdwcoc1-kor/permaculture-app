// ============================================================
// 퍼머컬처ON — 앱 로직
// 데이터는 data/plantdata.js, data/content.js 에서 가져옵니다.
// ============================================================
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* ── 탭 전환 ──────────────────────────── */
$$("nav.tabs button").forEach(btn => {
  btn.addEventListener("click", () => {
    $$("nav.tabs button").forEach(b => b.classList.remove("on"));
    btn.classList.add("on");
    $$(".view").forEach(v => v.classList.remove("active"));
    $("#view-" + btn.dataset.view).classList.add("active");
    window.scrollTo({top:0});
  });
});

/* ════════════════════════════════════════
   ☀️ 오늘의 밭
   ----------------------------------------
   바깥 API 없이 앱 안의 데이터만 씁니다.
     · PLANT_DATA.calendar  달별 할 일
     · PLANT_DATA.regions   지역별 서리·파종 보정
     · 사용자가 설계한 작물 (localStorage, 로그인 불필요)
════════════════════════════════════════ */

/* localStorage 를 조용히 쓰는 helper — 사생활 모드에서도 앱이 멈추지 않게 */
const TLS = {
  get(k, d){ try{ const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} }
};

/* 상순(1~10) · 중순(11~20) · 하순(21~) — 우리 농사 달력이 쓰는 단위 */
function tenDay(d){ const x = d.getDate(); return x <= 10 ? 1 : x <= 20 ? 2 : 3; }
const TENDAY_NAME = ["", "상순", "중순", "하순"];

/* "7~9월" "5~6월, 10~11월" "연중" "파종 후 30~40일" → 달 번호 배열 */
function monthsFromText(txt, sowMonths){
  if(!txt || txt === "-") return [];

  /* 적힌 달을 먼저 읽습니다.
     "3월~10월(연중)" 처럼 범위와 '연중'이 같이 적힌 경우가 있어서,
     '연중'만 보고 열두 달로 처리하면 안 됩니다 — 그 범위가 맞습니다.
     범위 표기도 "3~10월" 과 "3월~10월" 두 가지가 섞여 있어 먼저 맞춥니다. */
  const norm = String(txt).replace(/(\d{1,2})\s*월\s*~\s*(\d{1,2})\s*월/g, "$1~$2월");
  const out = [];
  const re = /(\d{1,2})\s*(?:~\s*(\d{1,2}))?\s*월/g;
  let m;
  while((m = re.exec(norm))){
    const a = +m[1], b = m[2] ? +m[2] : a;
    if(a < 1 || a > 12) continue;
    if(b >= a){ for(let i = a; i <= b; i++) out.push(i); }
    else { for(let i = a; i <= 12; i++) out.push(i); for(let i = 1; i <= b; i++) out.push(i); }
  }
  if(out.length) return [...new Set(out)];

  /* 달이 하나도 안 적혀 있을 때만 아래로 넘어갑니다 */
  if(txt.indexOf("연중") >= 0) return [1,2,3,4,5,6,7,8,9,10,11,12];
  const after = txt.match(/파종\s*후\s*(\d+)\s*~?\s*(\d+)?\s*일/);
  if(after && sowMonths && sowMonths.length){
    const days = after[2] ? (+after[1] + +after[2]) / 2 : +after[1];
    const shift = Math.max(1, Math.round(days / 30));
    return [...new Set(sowMonths.map(m2 => ((m2 - 1 + shift) % 12) + 1))];
  }
  return [];
}

/* mo 에서 가장 가까운 다음 차례까지 몇 달 남았나. 이번 달이면 0, 없으면 null */
function monthsUntil(list, mo){
  if(!list || !list.length) return null;
  let best = null;
  list.forEach(m => {
    const d = (m - mo + 12) % 12;
    if(best === null || d < best) best = d;
  });
  return best;
}
function addMonth(mo, d){ return ((mo - 1 + d) % 12) + 1; }

/* 설계 화면에서 저장해 둔 내 작물. [{id,name,sow:[..]}] */
function myCrops(){ const v = TLS.get("pcon_my_crops", []); return Array.isArray(v) ? v : []; }

/* 이름으로 도감 레코드 찾기 — 설계용 PLANTS 와 도감 PLANT_DATA 는 id 체계가 달라서 */
let _byName = null;
function dogamByName(name){
  if(!_byName){
    _byName = {};
    [...D.vegetables, ...D.herbs, ...D.flowers].forEach(p => { _byName[p.name] = p; });
  }
  return _byName[name] || null;
}

/* ════════════════════════════════════════
   📓 관찰 일지
   ----------------------------------------
   퍼머컬처 12원리의 첫째가 "관찰하고 상호작용하라" 입니다.
   사진 한 장 + 한 줄. 그게 전부입니다.

   폰 안(IndexedDB)에만 둡니다. 로그인하지 않아도 쓸 수 있게 하려는 것입니다.
   사진은 용량이 커서 localStorage 로는 몇 장 못 담습니다.
   사생활 보호 모드처럼 IndexedDB 를 못 쓰는 환경에서는
   일지 칸만 조용히 숨기고 나머지 화면은 그대로 돕니다.
════════════════════════════════════════ */
const NoteDB = {
  _db: null,
  _dead: false,
  open(){
    if(this._dead) return Promise.reject(new Error("no-idb"));
    if(this._db) return Promise.resolve(this._db);
    return new Promise((res, rej) => {
      let r;
      try { r = indexedDB.open("pcon_notes", 1); }
      catch(e){ this._dead = true; return rej(e); }
      r.onupgradeneeded = e => {
        const db = e.target.result;
        if(!db.objectStoreNames.contains("notes")){
          db.createObjectStore("notes", { keyPath: "id" }).createIndex("ts", "ts");
        }
      };
      r.onsuccess = e => { this._db = e.target.result; res(this._db); };
      r.onerror   = () => { this._dead = true; rej(r.error); };
      r.onblocked = () => { this._dead = true; rej(new Error("blocked")); };
    });
  },
  _tx(mode){
    return this.open().then(db => db.transaction("notes", mode).objectStore("notes"));
  },
  all(){
    return this._tx("readonly").then(st => new Promise((res, rej) => {
      const r = st.getAll();
      r.onsuccess = () => res((r.result || []).sort((a, b) => b.ts - a.ts));
      r.onerror   = () => rej(r.error);
    }));
  },
  put(n){
    return this._tx("readwrite").then(st => new Promise((res, rej) => {
      const r = st.put(n); r.onsuccess = () => res(n); r.onerror = () => rej(r.error);
    }));
  },
  del(id){
    return this._tx("readwrite").then(st => new Promise((res, rej) => {
      const r = st.delete(id); r.onsuccess = () => res(); r.onerror = () => rej(r.error);
    }));
  }
};

/* ── 일지 백업 ──
   일지는 폰 안에만 있어서 폰을 바꾸면 사라집니다. 사진까지 파일 하나에 담습니다.
   서버로는 아무것도 보내지 않습니다. */
const blobToDataURL = b => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result); r.onerror = () => rej(r.error);
  r.readAsDataURL(b);
});

/* 앱(Capacitor)의 웹뷰는 내려받기가 안 되므로 파일·공유 플러그인이 있어야 합니다 */
const isNativeApp = () => !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
const canExportNotes = () => !isNativeApp() ||
  !!(Capacitor.Plugins && Capacitor.Plugins.Filesystem && Capacitor.Plugins.Share);

async function exportNotes(){
  const list = await NoteDB.all();
  const notes = [];
  for(const n of list){
    notes.push({ id: n.id, ts: n.ts, crop: n.crop || "", body: n.body || "",
                 photo: n.photo ? await blobToDataURL(n.photo) : null });
  }
  const text = JSON.stringify({ app: "permaculture-on", type: "notes", version: 1, notes });
  const d = new Date(), p = x => String(x).padStart(2, "0");
  const name = `permaculture-notes-${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}.json`;

  if(isNativeApp()){
    const { Filesystem, Share } = Capacitor.Plugins;
    const f = await Filesystem.writeFile({ path: name, data: text, directory: "CACHE", encoding: "utf8" });
    await Share.share({ title: "관찰 일지 백업", files: [f.uri] });
    return;
  }
  const file = new File([text], name, { type: "application/json" });
  if(navigator.canShare && navigator.canShare({ files: [file] })){
    await navigator.share({ files: [file], title: "관찰 일지 백업" });
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* 같은 id 는 건너뜁니다 — 두 번 불러와도 겹치지 않고, 지금 기록을 덮어쓰지 않습니다 */
async function importNotes(file){
  const data = JSON.parse(await file.text());
  if(!data || data.app !== "permaculture-on" || data.type !== "notes" || !Array.isArray(data.notes))
    throw new Error("format");
  const have = new Set((await NoteDB.all()).map(n => n.id));
  let added = 0, skipped = 0;
  for(const n of data.notes){
    if(!n || typeof n.id !== "string" || !Number.isFinite(n.ts) || have.has(n.id)){ skipped++; continue; }
    let photo = null;
    if(typeof n.photo === "string" && n.photo.startsWith("data:image/"))
      photo = await (await fetch(n.photo)).blob();
    await NoteDB.put({ id: n.id, ts: n.ts, crop: String(n.crop || ""), body: String(n.body || ""), photo });
    have.add(n.id); added++;
  }
  return { added, skipped };
}

let noteFormOpen = false;
let noteShowAll  = false;
let noteUrls     = [];   // 그릴 때마다 만든 objectURL — 다시 그리기 전에 반납합니다

function noteDate(ts){
  const d = new Date(ts), n = new Date();
  const same = d.getFullYear() === n.getFullYear();
  return (same ? "" : d.getFullYear() + "년 ") + (d.getMonth() + 1) + "월 " + d.getDate() + "일";
}

async function renderNotes(){
  const box = $("#note-body");
  if(!box) return;
  noteUrls.forEach(u => { try{ URL.revokeObjectURL(u); }catch(e){} });
  noteUrls = [];

  let list;
  try { list = await NoteDB.all(); }
  catch(e){ box.innerHTML = ""; return; }   /* 저장을 못 쓰는 환경 — 조용히 접습니다 */

  const mine = myCrops();
  const shown = noteShowAll ? list : list.slice(0, 5);

  const form = noteFormOpen ? `
    <div class="card note-form">
      <label class="note-file">
        <input type="file" id="note-photo" accept="image/*">
        <span id="note-photo-label">📷 사진 고르기 (없어도 됩니다)</span>
      </label>
      <select id="note-crop" class="sel" style="margin-top:9px">
        <option value="">작물 고르기 (선택)</option>
        ${mine.map(c => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join("")}
        <option value="__etc">직접 쓰기…</option>
      </select>
      <input id="note-crop-etc" class="sel" style="margin-top:7px;display:none" placeholder="작물 이름">
      <textarea id="note-text" class="sel" style="margin-top:9px;min-height:68px;font-weight:400"
        placeholder="오늘 밭에서 본 것을 한 줄로. 예) 마늘 싹이 10cm 올라옴"></textarea>
      <div class="note-actions">
        <button class="note-btn ghost" id="note-cancel">취소</button>
        <button class="note-btn" id="note-save">저장</button>
      </div>
    </div>` : `<button class="note-add" id="note-open">📓 오늘 본 것 기록하기</button>`;

  const rows = shown.map(n => {
    let img = "";
    if(n.photo){
      try { const u = URL.createObjectURL(n.photo); noteUrls.push(u); img = `<img src="${u}" alt="">`; }
      catch(e){}
    }
    return `<div class="note-row">
      ${img}
      <div class="note-txt">
        <div class="note-head">${esc(noteDate(n.ts))}${n.crop ? ` · <b>${esc(n.crop)}</b>` : ""}</div>
        <p>${esc(n.body || "")}</p>
      </div>
      <button class="note-del" data-del="${esc(n.id)}" aria-label="지우기">×</button>
    </div>`;
  }).join("");

  box.innerHTML = `
    <h2 class="sec">관찰 일지</h2>
    <p class="sec-desc">사진 한 장, 한 줄이면 됩니다. 쌓이면 내 밭의 한 해가 됩니다.</p>
    ${form}
    ${list.length ? `<div class="card note-list">${rows}</div>` : ""}
    ${!noteShowAll && list.length > 5
      ? `<button class="note-more" id="note-more">${list.length - 5}개 더 보기</button>` : ""}
    <div class="note-actions">
      ${list.length && canExportNotes() ? `<button class="note-btn ghost" id="note-export">일지 백업하기</button>` : ""}
      <button class="note-btn ghost" id="note-import">백업 불러오기</button>
      <input type="file" id="note-import-file" accept=".json,application/json" hidden>
    </div>
    <p class="sec-desc">일지는 이 폰에만 저장됩니다. 가끔 백업해 두세요.</p>`;

  /* ── 이벤트 ── */
  const open = $("#note-open");
  if(open) open.addEventListener("click", () => { noteFormOpen = true; renderNotes(); });
  const cancel = $("#note-cancel");
  if(cancel) cancel.addEventListener("click", () => { noteFormOpen = false; renderNotes(); });
  const more = $("#note-more");
  if(more) more.addEventListener("click", () => { noteShowAll = true; renderNotes(); });

  const cropSel = $("#note-crop"), cropEtc = $("#note-crop-etc");
  if(cropSel) cropSel.addEventListener("change", () => {
    const etc = cropSel.value === "__etc";
    cropEtc.style.display = etc ? "" : "none";
    if(etc) cropEtc.focus();
  });

  const fileIn = $("#note-photo");
  if(fileIn) fileIn.addEventListener("change", () => {
    const f = fileIn.files && fileIn.files[0];
    const lab = $("#note-photo-label");
    if(lab) lab.textContent = f ? "📷 " + f.name : "📷 사진 고르기 (없어도 됩니다)";
  });

  const save = $("#note-save");
  if(save) save.addEventListener("click", async () => {
    const body = ($("#note-text").value || "").trim();
    const crop = cropSel.value === "__etc" ? (cropEtc.value || "").trim() : cropSel.value;
    if(!body && !(fileIn.files && fileIn.files[0])){
      alert("한 줄이라도 적거나 사진을 골라주세요.");
      return;
    }
    save.disabled = true; save.textContent = "저장 중…";
    let photo = null;
    const f = fileIn.files && fileIn.files[0];
    if(f){
      try {
        photo = (window.PCON && PCON.processImage)
          ? await PCON.processImage(f, 1200)   /* 폰에 담을 거라 1200px 로 줄입니다 */
          : f;
      } catch(e){ photo = null; }
    }
    try {
      await NoteDB.put({ id: String(Date.now()) + Math.random().toString(36).slice(2, 7),
                         ts: Date.now(), crop, body, photo });
      noteFormOpen = false;
      renderNotes();
    } catch(e){
      save.disabled = false; save.textContent = "저장";
      alert("저장하지 못했습니다. 저장 공간이 가득 찼을 수 있어요.");
    }
  });

  const exp = $("#note-export");
  if(exp) exp.addEventListener("click", async () => {
    exp.disabled = true;
    try { await exportNotes(); }
    catch(e){ if(!/abort|cancel/i.test((e && (e.name + e.message)) || "")) alert("백업하지 못했습니다. 다시 시도해 주세요."); }
    exp.disabled = false;
  });
  const imp = $("#note-import"), impFile = $("#note-import-file");
  if(imp) imp.addEventListener("click", () => impFile.click());
  if(impFile) impFile.addEventListener("change", async () => {
    const f = impFile.files && impFile.files[0];
    if(!f) return;
    try {
      const r = await importNotes(f);
      await renderNotes();
      alert(`${r.added}개를 불러왔습니다.` + (r.skipped ? ` ${r.skipped}개는 이미 있거나 읽을 수 없어 건너뛰었습니다.` : ""));
    } catch(e){ alert("퍼머컬처ON 일지 백업 파일이 아니거나 읽을 수 없습니다."); }
  });

  $$("#note-body [data-del]").forEach(b => b.addEventListener("click", async () => {
    if(!confirm("이 기록을 지울까요?")) return;
    try { await NoteDB.del(b.dataset.del); renderNotes(); } catch(e){}
  }));
}

function renderToday(){
  const box = $("#today-body");
  if(!box) return;
  const now = new Date();
  const mo  = now.getMonth() + 1;
  const td  = tenDay(now);
  const cal = D.calendar.find(c => +c.month === mo) || {};
  const reg = D.regions.find(r => r.id === calRegion) || D.regions[0] || {};

  /* 체크는 순(10일)마다 새로 시작합니다 */
  const key  = `pcon_todo_${now.getFullYear()}_${mo}_${td}`;
  const done = new Set(TLS.get(key, []));

  /* ── 이번 주 할 일 ── */
  const todos = [];
  const push = (label, text) => {
    if(!text || text === "-") return;
    String(text).split(",").forEach(t => {
      t = t.trim();
      if(t) todos.push({ label, text: t });
    });
  };
  push("이달의 일", cal.tasks);
  push("씨뿌리기", cal.sow_vegetables);
  push("허브 씨뿌리기", cal.sow_herbs);
  push("아주심기", cal.transplant);
  push("거두기", cal.harvest);

  const todoHTML = todos.length ? todos.map((t, i) => {
    const id = t.label + "|" + t.text;
    const on = done.has(id);
    return `<label class="todo ${on ? "on" : ""}">
      <input type="checkbox" data-todo="${esc(id)}" ${on ? "checked" : ""}>
      <span class="t-label">${esc(t.label)}</span>
      <span class="t-text">${esc(t.text)}</span>
    </label>`;
  }).join("") : `<div class="empty">이달은 쉬어가는 달이에요 🌙</div>`;

  /* ── 내 밭 ── */
  const mine = myCrops();
  let mineHTML;
  if(!mine.length){
    mineHTML = `<div class="notice">아직 설계한 텃밭이 없어요. 아래 <b>텃밭</b> 탭에서 만들면,
      여기에 내가 심은 작물의 할 일이 뜹니다.</div>`;
  } else {
    mineHTML = `<div class="card">` + mine.map(c => {
      const pd   = dogamByName(c.name);
      const sow  = Array.isArray(c.sow) ? c.sow : [];
      const harv  = pd ? monthsFromText(pd.harvest || pd.bloom, sow) : [];
      const dSow  = monthsUntil(sow,  mo);
      const dHarv = monthsUntil(harv, mo);
      /* 가을에 심어 겨울을 나는 작물 — 마늘·양파·시금치처럼 */
      const wintering = sow.some(m => m >= 8 && m <= 11) && (mo === 12 || mo <= 2);
      let say, tone = "";
      if(dHarv === 0)      { say = "거둘 때입니다";      tone = "harvest"; }
      else if(dSow === 0)  { say = "지금 심기 좋아요";    tone = "sow"; }
      else if(dSow === 1)  { say = "다음 달 파종 준비";   tone = "soon"; }
      else if(wintering)   { say = "월동 중 — 덮어주세요"; tone = "soon"; }
      else if(dHarv !== null && dHarv <= 3) { say = `${addMonth(mo, dHarv)}월 수확 예정`; }
      else if(dSow  !== null)               { say = `${addMonth(mo, dSow)}월에 심어요`; }
      else                                  { say = "자라는 중"; }
      return `<div class="my-crop ${tone}">
        <b>${esc(c.name)}</b><span>${esc(say)}</span>
      </div>`;
    }).join("") + `</div>`;
  }

  /* ── 지금 심을 수 있는 작물 ── */
  const sowable = [...D.vegetables, ...D.herbs]
    .filter(p => monthsFromText(p.sowing_mid || p.sowing, []).includes(mo))
    .slice(0, 14);
  const sowHTML = sowable.length
    ? `<div class="chips">${sowable.map(p => `<span class="chip">${esc(p.name)}</span>`).join("")}</div>`
    : `<div class="empty">이번 달은 씨를 뿌리지 않습니다</div>`;

  /* ── 우리 지역 ── */
  const regHTML = `<div class="notice">
      <b>${esc(reg.name || "")}</b> — 봄 파종 ${esc(reg.spring_adjust || "기준")} ·
      마지막 서리 ${esc(reg.last_frost || "-")} · 첫서리 ${esc(reg.first_frost || "-")}
      ${reg.notes ? `<br>${esc(reg.notes)}` : ""}
      <div style="margin-top:9px">
        <select id="today-region" class="sel">
          ${D.regions.map(r => `<option value="${esc(r.id)}" ${r.id === calRegion ? "selected" : ""}>${esc(r.name)}</option>`).join("")}
        </select>
      </div>
    </div>`;

  box.innerHTML = `
    <h2 class="sec">이번 주 할 일</h2>
    <p class="sec-desc">${mo}월 ${TENDAY_NAME[td]} · ${esc(reg.name || "")}</p>
    <div class="card todo-card">${todoHTML}</div>

    <h2 class="sec">내 밭</h2>
    ${mineHTML}

    <div id="note-body"></div>

    <h2 class="sec">지금 심을 수 있어요</h2>
    ${sowHTML}

    <h2 class="sec">우리 지역</h2>
    ${regHTML}`;

  /* 체크 */
  $$("#today-body [data-todo]").forEach(cb => cb.addEventListener("change", () => {
    const set = new Set(TLS.get(key, []));
    if(cb.checked) set.add(cb.dataset.todo); else set.delete(cb.dataset.todo);
    TLS.set(key, [...set]);
    cb.closest(".todo").classList.toggle("on", cb.checked);
  }));

  renderNotes();

  /* 지역 바꾸기 — 도감 캘린더와 같은 값을 씁니다 */
  const rsel = $("#today-region");
  if(rsel) rsel.addEventListener("change", e => {
    calRegion = e.target.value;
    localStorage.setItem("pcon_region", calRegion);
    renderToday();
    if(typeof renderDogam === "function") renderDogam();
  });
}

/* ════════════════════════════════════════
   🌱 도감
════════════════════════════════════════ */
const D = PLANT_DATA;
const nowMonth = new Date().getMonth() + 1;
let calMonth = nowMonth;
let calRegion = localStorage.getItem("pcon_region") || "south_coast"; // 기본: 남해안(고흥)

/* 이달의 밭 — 시그니처 카드 */
function renderMonthHero(){
  const m = D.calendar.find(c => +c.month === nowMonth);
  if(!m) return;
  const row = (label, val) => val && val !== "-" ? `<dt>${label}</dt><dd>${esc(val)}</dd>` : "";
  $("#month-hero").innerHTML = `
    <div class="month-hero">
      <div class="txt">
        <div class="eyebrow">이달의 밭 · ${m.month_name}</div>
        <h3>${esc(m.tasks)}</h3>
        <dl>
          ${row("씨뿌리기", m.sow_vegetables)}
          ${row("허브", m.sow_herbs)}
          ${row("아주심기", m.transplant)}
          ${row("거두기", m.harvest)}
        </dl>
      </div>
      <!-- 자라나는 새싹 -->
      <svg class="sprout" viewBox="0 0 96 120" aria-hidden="true">
        <path class="stem" d="M48 116 C 46 84 50 62 47 36"/>
        <path class="lf l1" style="--ox:47px;--oy:74px"
          d="M47 74 C 26 70 13 54 11 32 C 34 35 47 52 48 72 Z" fill="#8FC487"/>
        <path class="lf l2" style="--ox:48px;--oy:44px"
          d="M48 44 C 68 39 82 22 84 0 C 60 4 47 22 47 42 Z" fill="#A9D69C"/>
      </svg>
      <div class="seeds"><i></i><i></i><i></i><i></i><i></i><i></i></div>
    </div>`;
}

/* 도감 하위 탭 */
let dogamSub = "guild";
$$("#dogam-chips .chip").forEach(c => c.addEventListener("click", () => {
  $$("#dogam-chips .chip").forEach(x => x.classList.remove("on"));
  c.classList.add("on");
  dogamSub = c.dataset.sub;
  renderDogam();
}));

function renderDogam(){
  const body = $("#dogam-body");
  if(dogamSub === "guild") body.innerHTML = guildHTML();
  else if(dogamSub === "plants") body.innerHTML = plantsHTML();
  else if(dogamSub === "bad") body.innerHTML = badHTML();
  else body.innerHTML = calHTML();
  bindDogam();
}

/* ── 길드 조합 ── */
let guildQuery = "", guildSeason = "전체";
function guildHTML(){
  const seasons = ["전체","봄","여름","가을","겨울"];
  let list = D.combos.filter(g => {
    const hay = [g.name, g.vegetable, g.herb, g.flower, ...(g.tags||[])].join(" ");
    const okQ = !guildQuery || hay.includes(guildQuery);
    const okS = guildSeason === "전체" || (g.season||[]).includes(guildSeason);
    return okQ && okS;
  });
  return `
    <div class="search"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4"/></svg>
      <input id="guild-q" placeholder="작물 이름으로 검색 (예: 토마토)" value="${esc(guildQuery)}"></div>
    <div class="chips">${seasons.map(s=>`<button class="chip ${s===guildSeason?"on":""}" data-season="${s}">${s}</button>`).join("")}</div>
    ${list.length ? list.map(g => `
      <div class="card">
        <h3>${esc(g.name)}</h3>
        <div class="meta">${esc(g.main_effect)}</div>
        <div class="guild-trio">
          <span class="p">🍅 ${esc(g.vegetable)}</span><span class="plus">＋</span>
          <span class="p">🌿 ${esc(g.herb)}</span><span class="plus">＋</span>
          <span class="p">🌼 ${esc(g.flower)}</span>
        </div>
        <div class="tags">
          <span class="tag-pill soil">난이도 ${esc(g.difficulty)}</span>
          ${(g.tags||[]).map(t=>`<span class="tag-pill">${esc(t)}</span>`).join("")}
        </div>
        <details class="more"><summary>심는 방법 보기</summary>
          <div class="body">
            <b>배치</b> ${esc(g.layout)}<br>
            <b>심는 때</b> ${esc(g.planting_time)} · <b>수확</b> ${esc(g.harvest_time)}<br>
            <b>효과</b> ${(g.effects||[]).map(esc).join(", ")}
          </div>
        </details>
      </div>`).join("") : `<div class="empty">검색 결과가 없어요 🌱</div>`}`;
}

/* ── 작물 도감 ── */
let plantQuery = "", plantCat = "전체";
function plantsHTML(){
  const cats = ["전체","채소","허브","꽃"];
  const all = [
    ...D.vegetables.map(p=>({...p,_cat:"채소"})),
    ...D.herbs.map(p=>({...p,_cat:"허브"})),
    ...D.flowers.map(p=>({...p,_cat:"꽃"}))
  ];
  const list = all.filter(p => {
    const okC = plantCat==="전체" || p._cat===plantCat;
    const okQ = !plantQuery || (p.name+(p.name_en||"")).includes(plantQuery);
    return okC && okQ;
  });
  const row = (label,val)=> val&&val!=="-" ? `<b>${label}</b> ${esc(val)}<br>` : "";
  return `
    <div class="search"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4"/></svg>
      <input id="plant-q" placeholder="작물 이름으로 검색" value="${esc(plantQuery)}"></div>
    <div class="chips">${cats.map(c=>`<button class="chip ${c===plantCat?"on":""}" data-cat="${c}">${c}</button>`).join("")}</div>
    ${list.length ? list.map(p=>`
      <div class="card">
        <h3>${p._cat==="채소"?"🥬":p._cat==="허브"?"🌿":"🌼"} ${esc(p.name)} <span style="font-weight:400;font-size:.78rem;color:var(--muted)">${esc(p.name_en||"")}</span></h3>
        <div class="tags">
          <span class="tag-pill">${p._cat}</span>
          ${p.difficulty?`<span class="tag-pill soil">난이도 ${esc(p.difficulty)}</span>`:""}
          ${p.overwinter?`<span class="tag-pill honey">월동 가능</span>`:""}
          ${p.perennial?`<span class="tag-pill honey">여러해살이</span>`:""}
        </div>
        <details class="more"><summary>재배 정보 보기</summary>
          <div class="body">
            ${row("씨뿌리기", p.sowing || p.sowing_mid)}
            ${p.sowing_south ? row("남부지방", p.sowing_south) : ""}
            ${row("아주심기", p.transplant)}
            ${row("수확", p.harvest || p.bloom)}
            ${row("알맞은 온도", p.temp_optimal ? p.temp_optimal+"℃" : "")}
            ${row("동반 효과", p.companion_effect)}
            ${row("메모", p.notes)}
          </div>
        </details>
      </div>`).join("") : `<div class="empty">검색 결과가 없어요 🌱</div>`}`;
}

/* ── 상극 체크 ── */
function badHTML(){
  return `<p class="sec-desc" style="margin-top:4px">함께 심으면 안 되는 조합이에요. 밭을 설계하기 전에 꼭 확인하세요.</p>` +
    D.badCombos.map(b=>`
      <div class="card">
        <div class="bad-pair">${esc(b.plant_a)} <span class="x">✕</span> ${esc(b.plant_b)}</div>
        <div class="meta" style="margin-top:6px"><b style="color:var(--danger)">왜?</b> ${esc(b.reason)}</div>
        <div class="tags"><span class="tag-pill danger">${esc(b.effect)}</span></div>
      </div>`).join("");
}

/* ── 재배 캘린더 ── */
function calHTML(){
  const m = D.calendar.find(c=>+c.month===calMonth);
  const r = D.regions.find(x=>x.id===calRegion);
  const row=(l,v)=> v&&v!=="-" ? `<dt>${l}</dt><dd>${esc(v)}</dd>` : "";
  return `
    <div class="month-nav">
      <button id="cal-prev" aria-label="이전 달">‹</button>
      <span class="m">${m.month_name}</span>
      <button id="cal-next" aria-label="다음 달">›</button>
    </div>
    <select class="region" id="cal-region" aria-label="우리 지역 선택">
      ${D.regions.map(x=>`<option value="${x.id}" ${x.id===calRegion?"selected":""}>${esc(x.name)}</option>`).join("")}
    </select>
    <div class="card"><dl class="cal-grid">
      ${row("🌱 씨뿌리기 (채소)", m.sow_vegetables)}
      ${row("🌿 씨뿌리기 (허브)", m.sow_herbs)}
      ${row("🪴 아주심기", m.transplant)}
      ${row("🧺 거두기", m.harvest)}
      ${row("📝 이달의 일", m.tasks)}
    </dl></div>
    <div class="region-note">📍 <b>${esc(r.name)}</b> 기준 — 봄 ${esc(r.spring_adjust)}, 가을 ${esc(r.fall_adjust)} · 늦서리 ${esc(r.last_frost)} / 첫서리 ${esc(r.first_frost)}<br>${esc(r.notes)}</div>`;
}

/* 도감 내부 이벤트 연결 */
function bindDogam(){
  const gq = $("#guild-q");
  if(gq) gq.addEventListener("input", e => { guildQuery = e.target.value.trim(); renderDogam(); setTimeout(()=>{const i=$("#guild-q"); i.focus(); i.setSelectionRange(99,99);},0); });
  $$("#dogam-body [data-season]").forEach(c=>c.addEventListener("click",()=>{guildSeason=c.dataset.season;renderDogam();}));
  const pq = $("#plant-q");
  if(pq) pq.addEventListener("input", e => { plantQuery = e.target.value.trim(); renderDogam(); setTimeout(()=>{const i=$("#plant-q"); i.focus(); i.setSelectionRange(99,99);},0); });
  $$("#dogam-body [data-cat]").forEach(c=>c.addEventListener("click",()=>{plantCat=c.dataset.cat;renderDogam();}));
  const prev=$("#cal-prev"), next=$("#cal-next"), reg=$("#cal-region");
  if(prev) prev.addEventListener("click",()=>{calMonth=calMonth===1?12:calMonth-1;renderDogam();});
  if(next) next.addEventListener("click",()=>{calMonth=calMonth===12?1:calMonth+1;renderDogam();});
  if(reg) reg.addEventListener("change",e=>{calRegion=e.target.value;localStorage.setItem("pcon_region",calRegion);renderDogam();});
}

/* ════════════════════════════════════════
   🎬 영상
════════════════════════════════════════ */
/* 가로로 스크롤되는 칩 줄에서, 켜져 있는 칩을 보이게 끌어옵니다.
   inline 만 움직이고 block:"nearest" 라 페이지가 위아래로 튀지 않습니다. */
function showActiveChip(sel){
  const c = document.querySelector(sel + " .chip.on");
  if(c && c.scrollIntoView) c.scrollIntoView({ block:"nearest", inline:"center" });
}

let videoFilter = 0;
let videoLang = "all";                       // all | ko | en
const langOf = v => (v.lang === "en" ? "en" : "ko");
function renderVideoChips(){
  // 언어 칩 — 한국어 영상과 해외 영상을 나눠서 볼 수 있게
  const langBox = $("#video-lang-chips");
  if(langBox){
    const rows = [["all","전체"],["ko","한국어"],["en","해외 🌍"]];
    langBox.innerHTML = rows.map(([k,label])=>{
      const n = VIDEOS.filter(v=>k==="all"||langOf(v)===k).length;
      return `<button class="chip ${videoLang===k?"on":""}" data-lg="${k}">${label} ${n}</button>`;
    }).join("");
    $$("#video-lang-chips .chip").forEach(c=>c.addEventListener("click",()=>{
      videoLang = c.dataset.lg;
      videoFilter = 0;                       // 언어를 바꾸면 원리 필터는 풀어 줍니다
      renderVideos();
    }));
  }
  // 영상이 실제로 있는 원리만 칩으로 노출 (지금 고른 언어 기준)
  const pool = VIDEOS.filter(v=>videoLang==="all"||langOf(v)===videoLang);
  const used = [...new Set(pool.map(v=>v.principle))].filter(n=>n>0).sort((a,b)=>a-b);
  $("#video-chips").innerHTML =
    `<button class="chip ${videoFilter===0?"on":""}" data-pr="0">전체</button>` +
    used.map(n=>`<button class="chip ${videoFilter===n?"on":""}" data-pr="${n}">${esc(PRINCIPLES[n].split(".")[0])}원리</button>`).join("");
  $$("#video-chips .chip").forEach(c=>c.addEventListener("click",()=>{videoFilter=+c.dataset.pr;renderVideos();}));
  showActiveChip("#video-chips");
}
function renderVideos(){
  renderVideoChips();
  /* 날짜순으로 정렬하지 않습니다 — 업로드 날짜를 모르는 영상이 많아
     content.js 에 적어 둔 순서(원리별 묶음)를 그대로 보여줍니다. */
  const list = VIDEOS
    .filter(v=>videoLang==="all"||langOf(v)===videoLang)
    .filter(v=>videoFilter===0||v.principle===videoFilter);
  $("#video-list").innerHTML = list.length ? list.map((v,i)=>`
    <div class="card video-card">
      <button class="video-thumb" data-vid="${esc(v.videoId)}" aria-label="${esc(v.title)} 재생">
        <img loading="lazy" src="https://i.ytimg.com/vi/${esc(v.videoId)}/hqdefault.jpg" alt="">
        <span class="play"><svg width="20" height="20" viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg></span>
      </button>
      <div class="info">
        ${v.principle?`<span class="badge-principle">${esc(PRINCIPLES[v.principle])}</span><br>`:""}
        <h3>${esc(v.title)}</h3>
        <div class="meta">${[
            langOf(v)==="en" ? "🌍 해외 영상" : "",
            esc(v.desc||""),
            esc(v.date||"")
          ].filter(Boolean).join(" · ")}
          · <a href="https://www.youtube.com/watch?v=${esc(v.videoId)}" target="_blank" rel="noopener" style="color:var(--leaf);font-weight:700;text-decoration:none">YouTube에서 보기 ↗</a>
        </div>
      </div>
    </div>`).join("") : `<div class="empty">아직 영상이 없어요 🎬</div>`;
  // 썸네일 클릭 → 그 자리에서 재생
  $$("#video-list .video-thumb").forEach(t=>t.addEventListener("click",()=>{
    const f = document.createElement("iframe");
    // 오류 153 방지: referrerpolicy를 먼저, 가장 호환성 높은 방식으로 지정
    f.setAttribute("referrerpolicy","strict-origin-when-cross-origin");
    f.setAttribute("allow","autoplay; encrypted-media; picture-in-picture");
    f.setAttribute("allowfullscreen","");
    f.src = `https://www.youtube.com/embed/${t.dataset.vid}?autoplay=1&rel=0&playsinline=1`;
    t.replaceWith(f);
  }));
}

/* ════════════════════════════════════════
   🗺️ 농가
════════════════════════════════════════ */
let farmRegion = "전체";
function renderFarms(){
  /* 칩 순서는 content.js 의 FARM_REGIONS 를 따릅니다.
     거기 없는 지역이 들어오더라도 빠지지 않게 뒤에 붙여 줍니다. */
  const order = (typeof FARM_REGIONS !== "undefined") ? FARM_REGIONS : [];
  const have  = [...new Set(FARMS.map(f=>f.region))];
  const regions = ["전체",
    ...order.filter(r=>have.includes(r)),
    ...have.filter(r=>!order.includes(r))];
  $("#farm-chips").innerHTML = regions.map(r=>{
    const n = r==="전체" ? FARMS.length : FARMS.filter(f=>f.region===r).length;
    return `<button class="chip ${r===farmRegion?"on":""}" data-fr="${esc(r)}">${esc(r)} ${n}</button>`;
  }).join("");
  $$("#farm-chips .chip").forEach(c=>c.addEventListener("click",()=>{farmRegion=c.dataset.fr;renderFarms();}));
  showActiveChip("#farm-chips");
  const list = FARMS.filter(f=>farmRegion==="전체"||f.region===farmRegion);

  /* 지도를 어디로 보낼지 —
     ① precise: 번지까지 확인된 주소 → 그 지점
     ② 학교처럼 지도에 등록된 기관 → 이름으로 찾으면 정확히 잡힙니다
     ③ 나머지 → 시군구 중심. 번지가 공개되지 않아 더 좁힐 수 없습니다.
     예전처럼 "이름 + 시군구"로 검색하면 등록되지 않은 이름 탓에
     엉뚱한 곳이 떴습니다. 그래서 이름과 주소를 섞지 않습니다. */
  /* 공립 초·중·고만 이름으로 찾습니다. 지도에 반드시 등록돼 있으니까요.
     "퍼머컬처학교" "풀학교" "숲밭디자인학교" 처럼 학교가 아닌 모임 이름은
     지도에 없어서, 이름으로 찾으면 엉뚱한 곳이 뜹니다. 그래서 제외합니다. */
  const isPlace = f => /(초등학교|중학교|고등학교)/.test(f.name);
  const mapQuery = f => f.precise ? f.address : (isPlace(f) ? f.name : f.address);
  const pinned   = f => !!f.precise || isPlace(f);

  /* 번지가 공개되지 않은 곳이 섞여 있다는 사실은 카드마다 반복하지 않고
     목록 맨 위에 한 번만 적습니다. 카드에서는 지도 버튼 이름으로 구분됩니다 —
     "지도 보기"는 그 지점, "이 지역 지도"는 시군구 중심. */
  const vague = list.filter(f=>!pinned(f)).length;
  const notice = vague ? `<div class="notice">🗺️ 이 가운데 ${vague}곳은 정확한 번지가 공개되어 있지 않습니다. 그런 곳의 지도 버튼은 <b>‘이 지역 지도’</b>로 적혀 있고, 시군구 중심을 보여줍니다.</div>` : "";

  $("#farm-list").innerHTML = list.length ? notice + list.map(f=>`
    <div class="card">
      <div class="farm-head">
        <div><h3>${esc(f.name)}</h3><div class="meta">📍 ${esc(f.address)}</div></div>
        ${f.experience?`<span class="exp-badge">체험 가능</span>`:""}
      </div>
      <p style="font-size:.86rem;margin-top:9px">${esc(f.desc)}</p>
      <div class="tags">${(f.tags||f.crops||[]).map(c=>`<span class="tag-pill">${esc(c)}</span>`).join("")}</div>
      ${f.contact?`<div class="meta" style="margin-top:8px">연락: ${esc(f.contact)}</div>`:""}
      <div class="farm-links">
        <a class="map" href="https://map.kakao.com/?q=${encodeURIComponent(mapQuery(f))}" target="_blank" rel="noopener">${pinned(f)?"🗺️ 지도 보기":"🗺️ 이 지역 지도"}</a>
        ${f.link
          ? `<a href="${esc(f.link)}" target="_blank" rel="noopener">🔗 홈페이지</a>`
          : `<a href="https://koreapermaculture.or.kr/" target="_blank" rel="noopener">🔗 퍼머컬처네트워크</a>`}
      </div>
    </div>`).join("") : `<div class="empty">이 지역에는 아직 등록된 농가가 없어요</div>`;
}

/* ════════════════════════════════════════
   📅 이벤트
════════════════════════════════════════ */
function renderEvents(){
  const today = new Date(); today.setHours(0,0,0,0);
  const list = [...EVENTS].map(e=>{
    const d = new Date(e.date+"T00:00:00");
    const diff = Math.round((d-today)/86400000);
    return {...e, _diff:diff};
  }).sort((a,b)=>{
    const ap=a._diff<0, bp=b._diff<0;
    if(ap!==bp) return ap?1:-1;          // 진행 중인 것 먼저
    return ap ? b._diff-a._diff : a._diff-b._diff; // 다가오는 순
  });
  $("#event-list").innerHTML = list.length ? list.map(e=>{
    const past = e._diff<0;
    const dday = past?"종료":e._diff===0?"오늘!":"D-"+e._diff;
    return `
    <div class="card event-card ${past?"past":""}">
      <span class="dday ${past?"past":e._diff===0?"today":""}">${dday}</span>
      <h3 style="margin-top:8px">${esc(e.title)}</h3>
      <dl class="event-meta">
        <dt>일시</dt><dd>${esc(e.date)}</dd>
        <dt>장소</dt><dd>${esc(e.place)}</dd>
        <dt>참가비</dt><dd>${esc(e.fee||"-")}</dd>
      </dl>
      <p style="font-size:.85rem;margin-top:8px">${esc(e.desc)}</p>
      ${!past&&e.applyLink?`<a class="apply-btn" href="${esc(e.applyLink)}" target="_blank" rel="noopener">신청하기</a>`:""}
    </div>`;}).join("") : `<div class="empty">예정된 이벤트가 없어요 📅</div>`;
}

/* ── 농가 탭 안의 서브칩: 농가 / 이벤트 ── */
$$("#farm-sub-chips .chip").forEach(c => c.addEventListener("click", () => {
  $$("#farm-sub-chips .chip").forEach(x => x.classList.remove("on"));
  c.classList.add("on");
  const ev = c.dataset.fsub === "event";
  const fp = $("#farm-pane"), ep = $("#event-pane");
  if(fp) fp.hidden = ev;
  if(ep) ep.hidden = !ev;
  window.scrollTo({ top: 0 });
}));

/* ── 시작 ── */
renderMonthHero();
renderToday();
renderDogam();
renderVideos();
renderFarms();
renderEvents();
