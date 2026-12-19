import './style.css';
import { flowerOf } from './flowers';

// かれんだー（通知なしPWA）
// データはこの端末の localStorage に保存される。天気の取得時だけ、設定した地域の緯度・経度（検索時は市区町村名）を Open-Meteo に送る。

export interface CalEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD（始まりの日）
  endDate?: string; // YYYY-MM-DD（終わりの日、数日続く予定のみ）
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
  weatherPlace: WeatherPlace | null; // 天気を表示する地域（未設定なら表示しない）
}
interface WeatherPlace {
  name: string;
  lat: number;
  lon: number;
}

const THEMES: Record<string, { name: string; color: string; dark: string }> = {
  sakura: { name: 'さくら色', color: '#e77a9b', dark: '#c85a7e' },
  mizuiro: { name: '空色', color: '#56a8d8', dark: '#2f89c1' },
  wakaba: { name: '若葉色', color: '#7cb668', dark: '#578a45' },
  himawari: { name: 'ひまわり色', color: '#e9a13b', dark: '#b97a1d' },
  budou: { name: 'ぶどう色', color: '#9b7bc0', dark: '#75589c' },
  akane: { name: 'あかね色', color: '#d95f4e', dark: '#b03f30' },
};

const KEY = 'mother-calendar-pwa-v1';
const defaultState = (): AppState => ({
  events: [], theme: 'sakura', photo: null, photoX: 50, photoY: 50, photoZoom: 1, hiddenHistory: [], weatherPlace: null,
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

// 数日続く予定かどうか・その日に含まれるか
const isRange = (e: CalEvent) => !!e.endDate && e.endDate > e.date;
const covers = (e: CalEvent, date: string) => e.date <= date && date <= (e.endDate && e.endDate > e.date ? e.endDate : e.date);
function periodText(e: CalEvent): string {
  if (!isRange(e)) return '';
  const f = (x: string) => { const d = new Date(x + 'T00:00:00'); return `${d.getMonth() + 1}月${d.getDate()}日`; };
  return `${f(e.date)}〜${f(e.endDate!)}`;
}

// ---------- 日本の祝日（アプリ内で計算、通信なし） ----------
const holidayCache = new Map<number, Map<string, string>>();
function holidaysOf(year: number): Map<string, string> {
  const hit = holidayCache.get(year);
  if (hit) return hit;
  const map = new Map<string, string>();
  const put = (m: number, d: number, name: string) => map.set(`${year}-${pad(m)}-${pad(d)}`, name);
  // 固定日
  put(1, 1, '元日'); put(2, 11, '建国記念の日'); put(2, 23, '天皇誕生日');
  put(4, 29, '昭和の日'); put(5, 3, '憲法記念日'); put(5, 4, 'みどりの日'); put(5, 5, 'こどもの日');
  put(8, 11, '山の日'); put(11, 3, '文化の日'); put(11, 23, '勤労感謝の日');
  // ハッピーマンデー（第n月曜日）
  const nthMonday = (m: number, n: number) => {
    const first = new Date(year, m - 1, 1).getDay();
    return 1 + ((8 - first) % 7) + (n - 1) * 7;
  };
  put(1, nthMonday(1, 2), '成人の日');
  put(7, nthMonday(7, 3), '海の日');
  put(9, nthMonday(9, 3), '敬老の日');
  put(10, nthMonday(10, 2), 'スポーツの日');
  // 春分・秋分（1980〜2099年で使える近似式）
  const equinox = (base: number) => Math.floor(base + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  put(3, equinox(20.8431), '春分の日');
  put(9, equinox(23.2488), '秋分の日');
  // 国民の休日（祝日に挟まれた平日）
  for (const key of [...map.keys()]) {
    const mid = addDays(key, 1);
    if (!map.has(mid) && map.has(addDays(key, 2))) {
      const dow = new Date(mid + 'T00:00:00').getDay();
      if (dow !== 0 && dow !== 6) map.set(mid, '国民の休日');
    }
  }
  // 振替休日（日曜と重なった祝日は、次に来る祝日でない日に移る）
  for (const key of [...map.keys()].sort()) {
    if (new Date(key + 'T00:00:00').getDay() === 0) {
      let sub = addDays(key, 1);
      while (map.has(sub)) sub = addDays(sub, 1);
      map.set(sub, '振替休日');
    }
  }
  holidayCache.set(year, map);
  return map;
}
function holidayName(date: string): string | undefined {
  return holidaysOf(Number(date.slice(0, 4))).get(date);
}

// ---------- 画面状態 ----------
const now = new Date();
let viewYear = now.getFullYear();
let viewMonth = now.getMonth(); // 0-11
let selectedDate = todayStr();
let panelOpen = false;
let showSettings = false;
// 横スワイプ用：次の描画でカレンダーをどちら側から滑らせるか（1回だけ使う）
let slideDir: 'from-right' | 'from-left' | null = null;
// スワイプ直後に発生するクリックを無効にするための旗
let suppressClick = false;
let editingId: string | null = null;
// 設定画面での写真調整の下書き
let draft = { x: 50, y: 50, zoom: 1 };

const app = document.getElementById('app')!;

function eventsOn(date: string): CalEvent[] {
  return state.events.filter((e) => covers(e, date))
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

// ---------- 今日の天気（Open-Meteo、地域は設定画面で手動設定） ----------
interface WeatherCache {
  date: string;
  placeName: string;
  lat: number;
  lon: number;
  code: number;
  tmax: number;
  tmin: number;
  precip: number | null;
  fetchedAt: number;
}
const WEATHER_CACHE_KEY = 'mother-calendar-weather-cache-v1';
function weatherLabel(code: number): { emoji: string; label: string } {
  if (code === 0) return { emoji: '☀️', label: '晴れ' };
  if (code === 1) return { emoji: '🌤️', label: 'ほぼ晴れ' };
  if (code === 2) return { emoji: '⛅', label: '曇りがち' };
  if (code === 3) return { emoji: '☁️', label: '曇り' };
  if (code === 45 || code === 48) return { emoji: '🌫️', label: '霧' };
  if (code >= 51 && code <= 57) return { emoji: '🌦️', label: '霧雨' };
  if (code >= 61 && code <= 67) return { emoji: '🌧️', label: '雨' };
  if (code >= 71 && code <= 77) return { emoji: '🌨️', label: '雪' };
  if (code >= 80 && code <= 82) return { emoji: '🌦️', label: 'にわか雨' };
  if (code === 85 || code === 86) return { emoji: '🌨️', label: 'にわか雪' };
  if (code >= 95) return { emoji: '⛈️', label: '雷雨' };
  return { emoji: '🌡️', label: '天気' };
}
function loadWeatherCache(): WeatherCache | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    return raw ? (JSON.parse(raw) as WeatherCache) : null;
  } catch { return null; }
}
function weatherText(c: WeatherCache): string {
  const w = weatherLabel(c.code);
  const precip = c.precip != null ? `　降水確率${Math.round(c.precip)}%` : '';
  const stale = c.date !== todayStr() ? '（前回の情報）' : '';
  return `今日の天気（${esc(c.placeName)}）${w.emoji} ${w.label}　最高${Math.round(c.tmax)}°／最低${Math.round(c.tmin)}°${precip}${stale}`;
}
function cacheMatchesPlace(c: WeatherCache | null, place: WeatherPlace): c is WeatherCache {
  return !!c && c.lat === place.lat && c.lon === place.lon;
}
function weatherStripHtml(): string {
  const place = state.weatherPlace;
  if (!place) return '';
  const cache = loadWeatherCache();
  const initial = cacheMatchesPlace(cache, place)
    ? weatherText(cache)
    : `今日の天気（${esc(place.name)}）を取得しています…`;
  return `<div class="weather-strip" id="weather-strip">${initial}</div>`;
}
async function updateWeatherStrip() {
  const place = state.weatherPlace;
  const el = document.getElementById('weather-strip');
  if (!place || !el) return;
  const cache = loadWeatherCache();
  // 今日の分を30分以内に取得済みなら、再取得しない
  if (cacheMatchesPlace(cache, place) && cache.date === todayStr() && Date.now() - cache.fetchedAt < 30 * 60 * 1000) {
    el.innerHTML = weatherText(cache);
    return;
  }
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}`
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
      + '&timezone=Asia%2FTokyo&forecast_days=1';
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json() as {
      daily?: {
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: (number | null)[];
      };
    };
    const d = data.daily;
    if (!d || d.weather_code?.[0] == null || d.temperature_2m_max?.[0] == null || d.temperature_2m_min?.[0] == null) {
      throw new Error('unexpected response');
    }
    const fresh: WeatherCache = {
      date: todayStr(), placeName: place.name, lat: place.lat, lon: place.lon,
      code: d.weather_code[0], tmax: d.temperature_2m_max[0], tmin: d.temperature_2m_min[0],
      precip: d.precipitation_probability_max?.[0] ?? null, fetchedAt: Date.now(),
    };
    try { localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(fresh)); } catch { /* 保存できなくても表示は続ける */ }
    // 取得中に画面が切り替わっていたら、今の帯にだけ反映する
    const cur = document.getElementById('weather-strip');
    if (cur && state.weatherPlace && state.weatherPlace.lat === place.lat && state.weatherPlace.lon === place.lon) {
      cur.innerHTML = weatherText(fresh);
    }
  } catch {
    const cur = document.getElementById('weather-strip');
    if (!cur) return;
    const c = loadWeatherCache();
    cur.innerHTML = cacheMatchesPlace(c, place) ? weatherText(c) : '天気を取得できませんでした';
  }
}
// 設定画面での地域検索の候補
let weatherCandidates: WeatherPlace[] = [];
async function searchWeatherPlace() {
  const input = document.getElementById('weather-q') as HTMLInputElement | null;
  const results = document.getElementById('weather-results');
  if (!input || !results) return;
  const q = input.value.trim();
  if (!q) { results.innerHTML = '<p class="hint">市区町村名を入れてください。</p>'; return; }
  results.innerHTML = '<p class="hint">探しています…</p>';
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=ja&format=json`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json() as {
      results?: { name: string; latitude: number; longitude: number; admin1?: string; country?: string }[];
    };
    const found = data.results ?? [];
    if (!found.length) {
      weatherCandidates = [];
      results.innerHTML = '<p class="hint">見つかりませんでした。市区町村名を変えてお試しください。</p>';
      return;
    }
    weatherCandidates = found.map((r) => ({
      name: r.admin1 && r.admin1 !== r.name ? `${r.name}（${r.admin1}）` : r.name,
      lat: r.latitude, lon: r.longitude,
    }));
    results.innerHTML = weatherCandidates.map((c, i) =>
      `<button class="placebtn" data-place-idx="${i}">${esc(c.name)}</button>`).join('');
    results.querySelectorAll<HTMLElement>('[data-place-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const picked = weatherCandidates[Number(el.dataset.placeIdx)];
        if (!picked) return;
        state.weatherPlace = picked;
        save(); render();
        msg(`天気の地域を「${picked.name}」に設定しました`);
      });
    });
  } catch {
    weatherCandidates = [];
    results.innerHTML = '<p class="hint">うまく探せませんでした。電波の良いところで、もう一度お試しください。</p>';
  }
}

// ---------- 描画 ----------
function render() {
  const theme = THEMES[state.theme] ?? THEMES.sakura;
  document.documentElement.style.setProperty('--theme', theme.color);
  document.documentElement.style.setProperty('--theme-dark', theme.dark);
  app.innerHTML = showSettings ? settingsHtml() : homeHtml();
  bind();
  if (!showSettings) void updateWeatherStrip();
}

function bannerHtml(): string {
  if(state.photo){
    return `<div class="banner" data-act="settings" role="button" aria-label="写真の設定を開く"><img src="${state.photo}" alt="好きな写真" style="${photoStyle(state.photoX, state.photoY, state.photoZoom)}"></div>`;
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
    const hol = holidayName(ds);
    const cls = ['cell', d.getDay() === 0 ? 'sun' : '', d.getDay() === 6 ? 'sat' : '', hol ? 'holiday' : '',
      d.getMonth() !== viewMonth ? 'other' : '', ds === today ? 'today' : '', ds === selectedDate ? 'selected' : ''].join(' ');
    // 予定名がある日は予定名を優先し、祝日名は省略する（日付の赤色は残る）
    const holLine = hol ? `<span class="holname">${esc(hol)}</span>` : '';
　　const firstTitle = evs.length ? `<span class="evtitle">${esc(evs[0].title)}</span>` : '';
    const dots = evs.length ? `<span class="dots">${evs.slice(0, 3).map(() => '<span class="dot"></span>').join('')}</span>` : '';
    cells += `<button class="${cls}" data-date="${ds}"><span class="dnum">${d.getDate()}</span>${holLine}${firstTitle}${dots}</button>`;
  }
  const t = new Date();
  const fl = flowerOf(t.getMonth() + 1, t.getDate());
  const soonCard = (label: string, date: string) => {
    const evs = eventsOn(date);
    const items = evs.length
      ? `<ul>${evs.map((e) => `<li>${e.start ? esc(e.start) + ' ' : ''}${esc(e.title)}${isRange(e) ? `（${periodText(e)}）` : ''}</li>`).join('')}</ul>`
      : '<span class="none">予定はありません</span>';
    return `<div class="soon-card"><h2>${label}（${jpDate(date)}）</h2>${items}</div>`;
  };
  // 月移動直後だけスライド用クラスを付け、使い終わったら消す（毎回アニメーションしないため）
  const gridCls = slideDir ? `grid slide-${slideDir}` : 'grid';
  slideDir = null;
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
      <div class="${gridCls}">${cells}</div>
      ${weatherStripHtml()}
      <div class="flower-strip">🌸 今日は何の花？ <strong>${esc(fl.name)}</strong>（花言葉：${esc(fl.language)}）</div>
      <div class="soon">${soonCard('今日の予定', today)}${soonCard('明日の予定', addDays(today, 1))}</div>
      <div class="topbar"><button class="textbtn" data-act="settings">⚙ 設定（色・写真・天気・履歴・保存）</button></div>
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
    <div class="s">${isRange(e) ? periodText(e) + ' ・ ' : ''}${e.start ? esc(e.start) + (e.end ? '〜' + esc(e.end) : '') : '時間なし'}${e.memo ? ' ・ ' + esc(e.memo) : ''}</div></div>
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
    <h2>${jpDate(selectedDate)}${holidayName(selectedDate) ? ` <span class="panel-holiday">${esc(holidayName(selectedDate)!)}</span>` : ''}</h2>
    ${untimed.length ? `<div class="untimed">${untimed.map((e) => `<button class="chip" data-edit="${e.id}">🕐 ${esc(e.title)}${isRange(e) ? `（${periodText(e)}）` : ''}</button>`).join('')}</div>` : ''}
    <div class="tt" style="height:${height}px">${hours}${bands}</div>
    <div class="evlist"><h3>この日の予定</h3>${rows || '<p class="hint">予定はありません</p>'}</div>
    <div class="formbox">
      <h3>${ed ? '予定を直す' : '予定を入れる'}</h3>
      <label>予定の名前</label>
      <input type="text" id="f-title" value="${ed ? esc(ed.title) : ''}" placeholder="例：病院、買い物">
      <label>日付</label>
      <input type="date" id="f-date" value="${ed ? ed.date : selectedDate}">
      <label>終わりの日（数日続く予定だけ）</label>
      <input type="date" id="f-enddate" value="${ed && ed.endDate ? ed.endDate : ''}">
      <p class="hint">数日続く予定は、終わりの日を選んでください。1日だけの予定は空欄のままで大丈夫です。</p>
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
    <h3>天気の地域</h3>
    ${state.weatherPlace
      ? `<p class="weather-current">いまの地域：<strong>${esc(state.weatherPlace.name)}</strong>
         <button class="smallbtn danger" data-act="weather-clear">天気を表示しない</button></p>`
      : '<p class="hint">地域を設定すると、カレンダーの下に今日の天気が表示されます。</p>'}
    <div class="weather-search">
      <input type="text" id="weather-q" placeholder="市区町村名（例：横浜市）" aria-label="市区町村名">
      <button class="smallbtn" data-act="weather-search">探す</button>
    </div>
    <div id="weather-results"></div>
    <div class="histmanage">
      <h3>履歴の管理</h3>
      <p class="hint">履歴から消しても、入力済みの予定は消えません。</p>
      ${histRows || '<p class="hint">表示中の履歴はありません</p>'}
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
      if (suppressClick) return; // スワイプ直後のクリックで日付が開かないように
      selectedDate = el.dataset.date!;
      const d = new Date(selectedDate + 'T00:00:00');
      viewYear = d.getFullYear(); viewMonth = d.getMonth();
      editingId = null; panelOpen = true; render();
    });
  });
  app.querySelectorAll<HTMLElement>('[data-act]').forEach((el) => {
    el.addEventListener('click', () => {
      if (suppressClick) return; // スワイプ直後のクリックを無効にする
      handleAction(el.dataset.act!);
    });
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
  const weatherQ = document.getElementById('weather-q') as HTMLInputElement | null;
  weatherQ?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); void searchWeatherPlace(); }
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
  bindSwipe();
}

// ---------- 横スワイプで月移動 ----------
// カレンダー部分（.cal-wrap）の上で指を左右に払うと前月・次月へ。
// touch-action: pan-y（CSS側）で縦スクロールはブラウザに任せ、横の動きだけをここで判定する。
function bindSwipe() {
  const area = app.querySelector<HTMLElement>('.cal-wrap');
  if (!area) return; // 設定画面にはカレンダーがないので何もしない
  let start: { x: number; y: number } | null = null;
  area.addEventListener('touchstart', (ev) => {
    // 設定画面・日付パネルが開いているときや、2本指以上のときは反応しない
    if (showSettings || panelOpen || ev.touches.length !== 1) { start = null; return; }
    const t = ev.changedTouches[0];
    start = { x: t.clientX, y: t.clientY };
  }, { passive: true });
  area.addEventListener('touchmove', (ev) => {
    if (ev.touches.length > 1) start = null; // 途中で2本指になったら中止
  }, { passive: true });
  area.addEventListener('touchend', (ev) => {
    if (!start || showSettings || panelOpen) { start = null; return; }
    const t = ev.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    start = null;
    // 横に60px以上、かつ縦の動きの1.5倍以上横に動いたときだけスワイプとみなす
    // （縦スクロールのつもりの操作で月が変わらないようにするため）
    if (Math.abs(dx) < 60 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
    // 指を離した直後に発生するクリックで日付が開かないよう、短時間だけ無効にする
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 400);
    moveMonth(dx < 0 ? 1 : -1); // 左へ払う＝次の月、右へ払う＝前の月
  }, { passive: true });
  area.addEventListener('touchcancel', () => { start = null; }, { passive: true });
}

// 月を delta か月分ずらして再描画する（ボタンとスワイプの共通処理）
function moveMonth(delta: number) {
  const d = new Date(viewYear, viewMonth + delta, 1);
  viewYear = d.getFullYear(); viewMonth = d.getMonth();
  slideDir = delta > 0 ? 'from-right' : 'from-left';
  render();
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
function applyDraftToPreview() {
  const img = document.getElementById('preview-img') as HTMLImageElement | null;
  if (img) img.style.cssText = photoStyle(draft.x, draft.y, draft.zoom);
}

function handleAction(act: string) {
  if (act === 'prev' || act === 'next') {
    moveMonth(act === 'prev' ? -1 : 1);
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
  else if (act === 'weather-search') void searchWeatherPlace();
  else if (act === 'weather-clear') { state.weatherPlace = null; save(); render(); }
}

function saveEvent() {
  const title = (document.getElementById('f-title') as HTMLInputElement).value.trim();
  const date = (document.getElementById('f-date') as HTMLInputElement).value;
  const endDateRaw = (document.getElementById('f-enddate') as HTMLInputElement).value;
  const start = (document.getElementById('f-start') as HTMLInputElement).value;
  const end = (document.getElementById('f-end') as HTMLInputElement).value;
  const memo = (document.getElementById('f-memo') as HTMLTextAreaElement).value.trim();
  if (!title) { alert('予定の名前を入れてください'); return; }
  if (!date) { alert('日付を選んでください'); return; }
  if (start && end && toMin(end) <= toMin(start)) { alert('終了は開始より後の時間にしてください'); return; }
  if (endDateRaw && endDateRaw < date) { alert('終わりの日は、日付と同じか後の日にしてください'); return; }
  const endDate = endDateRaw && endDateRaw > date ? endDateRaw : undefined;
  if (editingId) {
    const e = state.events.find((x) => x.id === editingId);
    if (e) Object.assign(e, { title, date, endDate, start, end, memo, updatedAt: Date.now() });
    editingId = null;
  } else {
    state.events.push({ id: crypto.randomUUID(), title, date, endDate, start, end, memo, updatedAt: Date.now() });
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
