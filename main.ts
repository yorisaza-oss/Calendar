import './style.css';
import { flowerOf } from './flowers';

// かれんだー（通知なしPWA）
// データはすべてこの端末の localStorage に保存される。サーバー送信は一切しない。

export interface CalEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  start: string; // HH:MM or ''
  end: string; // HH:MM or ''
  memo: string;
  updatedAt: number;
}
interface AppState {
  events: CalEvent[];
  theme: string;
  photo: string | null; // dataURL (縮小済みJPEG)
  photoX: number; // 0-100
  photoY: number; // 0-100
  photoZoom: number; // 1-3
  hiddenHistory: string[]; // 履歴から隠した予定名
}

const THEMES: Record<string, { name: string; color: string; dark: string }> = {
  sakura: { name: 'さくら色', color: '#e77a9b', dark: '#c85a7e' },
  mizuiro: { name: '水色', color: '#56a8d8', dark: '#357ca9' },
  wakaba: { name: '若葉色', color: '#7cb668', dark: '#578a45' },
  himawari: { name: 'ひまわり色', color: '#e9a13b', dark: '#b97a1d' },
  budou: { name: 'ぶどう色', color: '#9b7bc0', dark: '#75589c' },
  akane: { name: 'あかね色', color: '#d95f4e', dark: '#b03f30' },
};

const KEY = 'mother-calendar-pwa-v1';
const defaultState = (): AppState => ({
  events: [], theme: 'sakura', photo: null, photoX: 50, photoY: 50, photoZoom: 1, hiddenHistory: [],
});
function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    return { ...defaultState(), ...(JSON.parse(raw) as Partial<AppState>) };
  } catch { return defaultState(); }
}
let state: AppState = load();
function save() { localStorage.setItem(KEY, JSON.stringify(state)); }

// ---------- 日付ユーティリティ ----------
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
function addDays(s: string, n: number): string {
  const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d);
}
function jpDate(s: string): string {
  const d = new Date(s + 'T00:00:00');
  return `${d.getMonth() + 1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）`;
}
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };

// ---------- 画面状態 ----------
const now = new Date();
let viewYear = now.getFullYear();
let viewMonth = now.getMonth(); // 0-11
let selectedDate = todayStr();
let panelOpen = false;
let showSettings = false;
let editingId: string | null = null;
// 設定画面での写真調整の下書き
let draft = { x: 50, y: 50, zoom: 1 };

const app = document.getElementById('app')!;

function eventsOn(date: string): CalEvent[] {
  return state.events.filter((e) => e.date === date)
    .sort((a, b) => (a.start || '99') .localeCompare(b.start || '99'));
}
function historyItems(): CalEvent[] {
  const byTitle = new Map<string, CalEvent>();
  for (const e of [...state.events].sort((a, b) => a.updatedAt - b.updatedAt)) byTitle.set(e.title, e);
  return [...byTitle.values()].filter((e) => !state.hiddenHistory.includes(e.title)).reverse();
}
function photoStyle(x: number, y: number, z: number): string {
  return `object-position:${x}% ${y}%;transform:scale(${z});`;
}

// ---------- 描画 ----------
function render() {
  const theme = THEMES[state.theme] ?? THEMES.sakura;
  document.documentElement.style.setProperty('--theme', theme.color);
  document.documentElement.style.setProperty('--theme-dark', theme.dark);
  app.innerHTML = showSettings ? settingsHtml() : homeHtml();
  bind();
}

function bannerHtml(): string {
  if (state.photo) {
    return `<div class="banner"><img src="${state.photo}" alt="好きな写真" style="${photoStyle(state.photoX, state.photoY, state.photoZoom)}">
      <button class="banner-edit" data-act="settings">写真を変える・位置を直す</button></div>`;
  }
  return `<div class="banner"><button class="banner-empty" data-act="settings">
    <strong>＋ 好きな写真を入れる</strong><span>押すと設定が開きます</span></button></div>`;
}

function homeHtml(): string {
  const first = new Date(viewYear, viewMonth, 1);
  const startOffset = first.getDay(); // 日曜始まり
  const gridStart = new Date(viewYear, viewMonth, 1 - startOffset);
  const today = todayStr();
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart); d.setDate(gridStart.getDate() + i);
    const ds = ymd(d);
    const evs = eventsOn(ds);
    const cls = ['cell', d.getDay() === 0 ? 'sun' : '', d.getDay() === 6 ? 'sat' : '',
      d.getMonth() !== viewMonth ? 'other' : '', ds === today ? 'today' : '', ds === selectedDate ? 'selected' : ''].join(' ');
    const firstTitle = evs.length ? `<span class="evtitle">${esc(evs[0].title)}</span>` : '';
    const dots = evs.length ? `<span class="dots">${evs.slice(0, 3).map(() => '<span class="dot"></span>').join('')}</span>` : '';
    cells += `<button class="${cls}" data-date="${ds}"><span class="dnum">${d.getDate()}</span>${firstTitle}${dots}</button>`;
  }
  const t = new Date();
  const fl = flowerOf(t.getMonth() + 1, t.getDate());
  const soonCard = (label: string, date: string) => {
    const evs = eventsOn(date);
    const items = evs.length
      ? `<ul>${evs.map((e) => `<li>${e.start ? esc(e.start) + ' ' : ''}${esc(e.title)}</li>`).join('')}</ul>`
      : '<span class="none">予定はありません</span>';
    return `<div class="soon-card"><h2>${label}（${jpDate(date)}）</h2>${items}</div>`;
  };
  return `
  ${bannerHtml()}
  <div class="monthnav">
    <button class="navbtn" data-act="prev">← 前の月</button>
    <h1>${viewYear}年 ${viewMonth + 1}月</h1>
    <button class="navbtn" data-act="next">次の月 →</button>
  </div>
  <div class="layout">
    <div class="cal-wrap">
      <div class="weekrow"><div class="sun">日</div><div>月</div><div>火</div><div>水</div><div>木</div><div>金</div><div class="sat">土</div></div>
      <div class="grid">${cells}</div>
      <div class="flower-strip">🌸 今日は何の花？ <strong>${esc(fl.name)}</strong>（花言葉：${esc(fl.language)}）</div>
      <div class="soon">${soonCard('今日の予定', today)}${soonCard('明日の予定', addDays(today, 1))}</div>
      <div class="topbar"><button class="textbtn" data-act="settings">⚙ 設定（色・写真・履歴・保存）</button></div>
    </div>
    ${panelHtml()}
  </div>
  <div class="backdrop ${panelOpen ? 'show' : ''}" data-act="close-panel"></div>`;
}

const TT_START = 6, TT_END = 22, ROW = 40; // 6:00〜22:00
function panelHtml(): string {
  const evs = eventsOn(selectedDate);
  const untimed = evs.filter((e) => !e.start);
  const timed = evs.filter((e) => e.start);
  // 重なりレイアウト
  const laid = layoutBands(timed);
  const height = (TT_END - TT_START) * ROW;
  let hours = '';
  for (let h = TT_START; h <= TT_END; h++) hours += `<div class="hour" style="top:${(h - TT_START) * ROW}px"><span>${h}時</span></div>`;
  const bands = laid.map(({ e, col, cols }) => {
    const s = Math.max(toMin(e.start), TT_START * 60);
    const en = Math.min(e.end ? toMin(e.end) : toMin(e.start) + 60, TT_END * 60);
    const top = ((s - TT_START * 60) / 60) * ROW;
    const hgt = Math.max(((en - s) / 60) * ROW, 18);
    const width = `calc(${100 / cols}% - 4px)`;
    const left = `calc(44px + (100% - 48px) * ${col} / ${cols})`;
    const w2 = `calc((100% - 48px) / ${cols} - 3px)`;
    void width;
    return `<button class="band" data-edit="${e.id}" style="top:${top}px;height:${hgt}px;left:${left};width:${w2}">${esc(e.title)}</button>`;
  }).join('');
  const rows = evs.map((e) => `
    <div class="evrow"><div class="grow"><div class="t">${esc(e.title)}</div>
    <div class="s">${e.start ? esc(e.start) + (e.end ? '〜' + esc(e.end) : '') : '時間なし'}${e.memo ? ' ・ ' + esc(e.memo) : ''}</div></div>
    <button class="smallbtn" data-edit="${e.id}">直す</button>
    <button class="smallbtn danger" data-del="${e.id}">消す</button></div>`).join('');
  const hist = historyItems();
  const histChips = hist.length
    ? `<div class="histchips">${hist.map((h) => `<button class="histchip" data-hist="${h.id}">${esc(h.title)}</button>`).join('')}</div>`
    : '<p class="hint">まだ履歴がありません。予定を入れると、ここから選べるようになります。</p>';
  const ed = editingId ? state.events.find((e) => e.id === editingId) : undefined;
  return `
  <aside class="panel ${panelOpen ? 'open' : ''}">
    <button class="closebtn" data-act="close-panel">閉じる ✕</button>
    <h2>${jpDate(selectedDate)}</h2>
    ${untimed.length ? `<div class="untimed">${untimed.map((e) => `<button class="chip" data-edit="${e.id}">🕐 ${esc(e.title)}</button>`).join('')}</div>` : ''}
    <div class="tt" style="height:${height}px">${hours}${bands}</div>
    <div class="evlist"><h3>この日の予定</h3>${rows || '<p class="hint">予定はありません</p>'}</div>
    <div class="formbox">
      <h3>${ed ? '予定を直す' : '予定を入れる'}</h3>
      <label>予定の名前</label>
      <input type="text" id="f-title" value="${ed ? esc(ed.title) : ''}" placeholder="例：病院、買い物">
      <label>日付</label>
      <input type="date" id="f-date" value="${ed ? ed.date : selectedDate}">
      <div class="timerow">
        <div><label>開始（任意）</label><input type="time" id="f-start" value="${ed ? esc(ed.start) : ''}"></div>
        <div><label>終了（任意）</label><input type="time" id="f-end" value="${ed ? esc(ed.end) : ''}"></div>
      </div>
      <label>メモ（任意）</label>
      <textarea id="f-memo" rows="2">${ed ? esc(ed.memo) : ''}</textarea>
      <p style="margin:10px 0"><button class="primarybtn" data-act="save-event">${ed ? '変更を保存' : '予定を入れる'}</button></p>
      ${ed ? '<button class="textbtn" data-act="cancel-edit">入力をやめる</button>' : ''}
      <h3>前に入れた予定から選ぶ</h3>
      ${histChips}
    </div>
  </aside>`;
}

function layoutBands(timed: CalEvent[]): { e: CalEvent; col: number; cols: number }[] {
  const sorted = [...timed].sort((a, b) => toMin(a.start) - toMin(b.start));
  const result: { e: CalEvent; col: number; cols: number }[] = [];
  let cluster: { e: CalEvent; col: number }[] = [];
  let clusterEnd = -1; let colEnds: number[] = [];
  const flush = () => {
    const cols = colEnds.length || 1;
    for (const c of cluster) result.push({ e: c.e, col: c.col, cols });
    cluster = []; colEnds = []; clusterEnd = -1;
  };
  for (const e of sorted) {
    const s = toMin(e.start); const en = e.end ? toMin(e.end) : s + 60;
    if (cluster.length && s >= clusterEnd) flush();
    let col = colEnds.findIndex((end) => end <= s);
    if (col === -1) { col = colEnds.length; colEnds.push(en); } else colEnds[col] = en;
    cluster.push({ e, col });
    clusterEnd = Math.max(clusterEnd, en);
  }
  flush();
  return result;
}

function settingsHtml(): string {
  const swatches = Object.entries(THEMES).map(([key, t]) => `
    <button class="swatch ${state.theme === key ? 'sel' : ''}" data-theme="${key}">
      <span class="circle" style="background:${t.color}"></span>${t.name}</button>`).join('');
  const photoBlock = state.photo ? `
    <div class="preview" id="preview">
      <img id="preview-img" src="${state.photo}" alt="写真のプレビュー" style="${photoStyle(draft.x, draft.y, draft.zoom)}">
      <span class="drag-hint">ドラッグで位置を動かせます</span>
    </div>
    <label>大きさ（拡大）<span id="zoom-val">${draft.zoom.toFixed(1)}倍</span></label>
    <input type="range" id="zoom" min="1" max="3" step="0.1" value="${draft.zoom}">
    <div class="btnrow">
      <button class="smallbtn" data-act="photo-center">真ん中にもどす</button>
      <button class="primarybtn" data-act="photo-save">この位置で保存</button>
      <button class="smallbtn danger" data-act="photo-remove">写真を消す</button>
    </div>` : '<p class="hint">まだ写真がありません。下のボタンから選んでください。</p>';
  const visible = historyItems();
  const histRows = visible.map((h) => `
    <div class="evrow"><div class="grow"><div class="t">${esc(h.title)}</div></div>
    <button class="smallbtn" data-hide="${esc(h.title)}">履歴から消す</button></div>`).join('');
  const hiddenRows = state.hiddenHistory.map((t) => `
    <div class="evrow"><div class="grow"><div class="t">${esc(t)}</div></div>
    <button class="smallbtn" data-restore="${esc(t)}">履歴に戻す</button></div>`).join('');
  return `
  <div class="settings">
    <h2>⚙ 設定</h2>
    <h3>テーマカラー</h3>
    <div class="swatches">${swatches}</div>
    <h3>好きな写真</h3>
    ${photoBlock}
    <div class="btnrow">
      <label class="primarybtn" style="display:inline-flex;align-items:center;justify-content:center;cursor:pointer">
        写真を選ぶ<input type="file" id="photo-file" accept="image/*" hidden></label>
    </div>
    <p class="hint">写真はホーム画面のいちばん上に大きく表示されます（カレンダーの背景にはなりません）。写真はこの端末の中だけに保存されます。</p>
    <div class="histmanage">
      <h3>履歴の管理</h3>
      <p class="hint">履歴から消しても、入力済みの予定は消えません。</p>
      ${histRows || '<p class="hint">表示中の履歴はありません</p>'}
      ${hiddenRows ? `<h3>隠れている履歴</h3>${hiddenRows}` : ''}
    </div>
    <h3>データの保存・引っ越し</h3>
    <p class="hint">予定・設定・写真を1つのファイルに書き出せます。機種変更のときは、新しい端末で読み込んでください。</p>
    <div class="btnrow">
      <button class="primarybtn" data-act="export">データを書き出す</button>
      <label class="smallbtn" style="display:inline-flex;align-items:center;cursor:pointer">
        データを読み込む<input type="file" id="import-file" accept="application/json" hidden></label>
    </div>
    <p class="msg" id="msg"></p>
    <div class="btnrow"><button class="primarybtn" data-act="home">← カレンダーに戻る</button></div>
  </div>`;
}

function msg(text: string) {
  const el = document.getElementById('msg');
  if (el) el.textContent = text;
}

// ---------- イベント binding ----------
function bind() {
  app.querySelectorAll<HTMLElement>('[data-date]').forEach((el) => {
    el.addEventListener('click', () => {
      selectedDate = el.dataset.date!;
      const d = new Date(selectedDate + 'T00:00:00');
      viewYear = d.getFullYear(); viewMonth = d.getMonth();
      editingId = null; panelOpen = true; render();
    });
  });
  app.querySelectorAll<HTMLElement>('[data-act]').forEach((el) => {
    el.addEventListener('click', () => handleAction(el.dataset.act!));
  });
  app.querySelectorAll<HTMLElement>('[data-edit]').forEach((el) => {
    el.addEventListener('click', () => { editingId = el.dataset.edit!; panelOpen = true; render(); });
  });
  app.querySelectorAll<HTMLElement>('[data-del]').forEach((el) => {
    el.addEventListener('click', () => {
      const e = state.events.find((x) => x.id === el.dataset.del);
      if (e && confirm(`「${e.title}」を消しますか？`)) {
        state.events = state.events.filter((x) => x.id !== e.id);
        if (editingId === e.id) editingId = null;
        save(); render();
      }
    });
  });
  app.querySelectorAll<HTMLElement>('[data-hist]').forEach((el) => {
    el.addEventListener('click', () => {
      const h = state.events.find((x) => x.id === el.dataset.hist);
      if (!h) return;
      (document.getElementById('f-title') as HTMLInputElement).value = h.title;
      (document.getElementById('f-start') as HTMLInputElement).value = h.start;
      (document.getElementById('f-end') as HTMLInputElement).value = h.end;
      (document.getElementById('f-memo') as HTMLTextAreaElement).value = h.memo;
      document.getElementById('f-title')?.focus();
    });
  });
  app.querySelectorAll<HTMLElement>('[data-theme]').forEach((el) => {
    el.addEventListener('click', () => { state.theme = el.dataset.theme!; save(); render(); });
  });
  app.querySelectorAll<HTMLElement>('[data-hide]').forEach((el) => {
    el.addEventListener('click', () => {
      const t = el.dataset.hide!;
      if (!state.hiddenHistory.includes(t)) state.hiddenHistory.push(t);
      save(); render();
    });
  });
  app.querySelectorAll<HTMLElement>('[data-restore]').forEach((el) => {
    el.addEventListener('click', () => {
      state.hiddenHistory = state.hiddenHistory.filter((t) => t !== el.dataset.restore);
      save(); render();
    });
  });
  const photoFile = document.getElementById('photo-file') as HTMLInputElement | null;
  photoFile?.addEventListener('change', () => {
    const f = photoFile.files?.[0];
    if (f) void setPhoto(f);
  });
  const importFile = document.getElementById('import-file') as HTMLInputElement | null;
  importFile?.addEventListener('change', () => {
    const f = importFile.files?.[0];
    if (f) void importData(f);
  });
  const zoom = document.getElementById('zoom') as HTMLInputElement | null;
  zoom?.addEventListener('input', () => {
    draft.zoom = Number(zoom.value);
    applyDraftToPreview();
    const zv = document.getElementById('zoom-val');
    if (zv) zv.textContent = `${draft.zoom.toFixed(1)}倍`;
  });
  const preview = document.getElementById('preview');
  if (preview) {
    let dragging = false; let lx = 0; let ly = 0;
    preview.addEventListener('pointerdown', (ev) => {
      dragging = true; lx = ev.clientX; ly = ev.clientY;
      preview.setPointerCapture(ev.pointerId);
    });
    preview.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const r = preview.getBoundingClientRect();
      draft.x = clamp(draft.x - ((ev.clientX - lx) / r.width) * 100, 0, 100);
      draft.y = clamp(draft.y - ((ev.clientY - ly) / r.height) * 100, 0, 100);
      lx = ev.clientX; ly = ev.clientY;
      applyDraftToPreview();
    });
    const stop = () => { dragging = false; };
    preview.addEventListener('pointerup', stop);
    preview.addEventListener('pointercancel', stop);
  }
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
function applyDraftToPreview() {
  const img = document.getElementById('preview-img') as HTMLImageElement | null;
  if (img) img.style.cssText = photoStyle(draft.x, draft.y, draft.zoom);
}

function handleAction(act: string) {
  if (act === 'prev' || act === 'next') {
    const d = new Date(viewYear, viewMonth + (act === 'prev' ? -1 : 1), 1);
    viewYear = d.getFullYear(); viewMonth = d.getMonth(); render();
  } else if (act === 'close-panel') { panelOpen = false; render(); }
  else if (act === 'settings') {
    draft = { x: state.photoX, y: state.photoY, zoom: state.photoZoom };
    showSettings = true; render(); window.scrollTo({ top: 0 });
  } else if (act === 'home') { showSettings = false; render(); }
  else if (act === 'cancel-edit') { editingId = null; render(); }
  else if (act === 'save-event') saveEvent();
  else if (act === 'photo-center') { draft = { x: 50, y: 50, zoom: draft.zoom }; applyDraftToPreview(); render(); }
  else if (act === 'photo-save') {
    state.photoX = Math.round(draft.x); state.photoY = Math.round(draft.y); state.photoZoom = draft.zoom;
    save(); msg('写真の位置を保存しました'); render();
  } else if (act === 'photo-remove') {
    if (confirm('写真を消しますか？')) { state.photo = null; save(); render(); }
  } else if (act === 'export') exportData();
}

function saveEvent() {
  const title = (document.getElementById('f-title') as HTMLInputElement).value.trim();
  const date = (document.getElementById('f-date') as HTMLInputElement).value;
  const start = (document.getElementById('f-start') as HTMLInputElement).value;
  const end = (document.getElementById('f-end') as HTMLInputElement).value;
  const memo = (document.getElementById('f-memo') as HTMLTextAreaElement).value.trim();
  if (!title) { alert('予定の名前を入れてください'); return; }
  if (!date) { alert('日付を選んでください'); return; }
  if (start && end && toMin(end) <= toMin(start)) { alert('終了は開始より後の時間にしてください'); return; }
  if (editingId) {
    const e = state.events.find((x) => x.id === editingId);
    if (e) Object.assign(e, { title, date, start, end, memo, updatedAt: Date.now() });
    editingId = null;
  } else {
    state.events.push({ id: crypto.randomUUID(), title, date, start, end, memo, updatedAt: Date.now() });
  }
  // 同じ予定名が履歴で隠れていたら、再入力を機に戻す
  state.hiddenHistory = state.hiddenHistory.filter((t) => t !== title);
  selectedDate = date;
  const d = new Date(date + 'T00:00:00');
  viewYear = d.getFullYear(); viewMonth = d.getMonth();
  save(); render();
}

async function setPhoto(file: File) {
  const bmp = await createImageBitmap(file);
  const max = 1280;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  state.photo = canvas.toDataURL('image/jpeg', 0.82);
  state.photoX = 50; state.photoY = 50; state.photoZoom = 1;
  draft = { x: 50, y: 50, zoom: 1 };
  try { save(); } catch { alert('写真が大きすぎて保存できませんでした。小さめの写真でお試しください。'); state.photo = null; return; }
  render();
}

function exportData() {
  const blob = new Blob([JSON.stringify({ app: 'mother-calendar-pwa', version: 1, ...state }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'calendar-backup.json';
  a.click();
  URL.revokeObjectURL(a.href);
  msg('データを書き出しました');
}

async function importData(file: File) {
  try {
    const parsed = JSON.parse(await file.text()) as Partial<AppState> & { app?: string };
    if (!Array.isArray(parsed.events)) throw new Error('bad format');
    if (!confirm('今のデータを、読み込むデータで上書きしますか？')) return;
    state = { ...defaultState(), ...parsed } as AppState;
    save(); showSettings = false; render();
  } catch { alert('読み込めませんでした。書き出したファイルを選んでください。'); }
}

render();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* オフライン対応なしで継続 */ });
  });
}
