'use strict';
/* Tennis Highlights — static front-end. Data, built by scripts/sync.py: data/meta.json, data/latest.json
   (the newest videos, shown first) and data/videos.json (everything). */

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = (s) => String(s || '')
  .replace(/[^가-힣㄰-㆏]+/g, (m) => m.normalize('NFKD').replace(/[̀-ͯ]/g, ''))
  .replace(/[łŁ]/g, 'l').toLowerCase();
const squash = (s) => fold(s).replace(/[\s.\-'’_]/g, '');

const ROUND_LABEL = { F: '결승', SF: '준결승', QF: '8강', R16: '16강', R32: '32강', R64: '64강', R128: '128강',
  '4R': '4회전', '3R': '3회전', '2R': '2회전', '1R': '1회전', RR: '조별리그', Q: '예선', BR: '동메달전' };
const ROUND_ORDER = { F: 0, BR: 0.5, SF: 1, QF: 2, R16: 3, '4R': 3, R32: 4, '3R': 4, R64: 5, '2R': 5, R128: 6, '1R': 6, RR: 7, Q: 9 };
const GROUPS = [
  ['GS', '그랜드슬램'], ['ATP1000', 'ATP 마스터스 1000'], ['WTA1000', 'WTA 1000'], ['ATP500', 'ATP 500'], ['WTA500', 'WTA 500'],
  ['FINALS', '파이널스'], ['TEAM', '단체전 · 올림픽'], ['ATP250', 'ATP 250'], ['WTA250', 'WTA 250'],
  ['CH', '챌린저 · ITF'], ['EXH', '이벤트 경기'], ['OTHER', '대회 미분류'],
];
const GROUP_LABEL = Object.fromEntries(GROUPS);
const TIER_WORDS = {
  GS: 'grandslam 그랜드슬램 메이저 major', 1000: 'masters 마스터스 1000', 500: '500', 250: '250',
  FINALS: 'finals 파이널스', TEAM: 'team 팀 단체전', EXH: 'exhibition 이벤트 시범', CH: 'challenger 챌린저', ITF: 'itf',
};
const KO_CH = ['tvn', 'ena'];
// channels that show one tour only: their singles videos need no ATP/WTA tag
const CH_TOUR = { tennistv: 'atp', wta: 'wta' };
const SURFACE_KO = { hard: '하드 코트', clay: '클레이 코트', grass: '잔디 코트' };
const PAGE = 48;
const AUTO_PAGES = 4; // pages added by scrolling; after that 더 보기 waits for a tap, so the footer can be reached
const VIEWS = ['latest', 'tournaments', 'players', 'popular'];
// 인기순: videos uploaded within the period, most viewed first ([key, label, days])
const PERIODS = [['1w', '최근 1주', 7], ['1m', '최근 1개월', 30], ['1y', '최근 1년', 365], ['all', '전체', 0]];
const DEFAULT_PERIOD = '1w';
const STALE_HOURS = 14; // updates run twice a day; older than this and the chip says the update is late
const SEEN_DWELL_MS = 15000; // a visit this long counts as having seen the new videos

const UA = navigator.userAgent;
const IS_ANDROID = /Android/i.test(UA);
const IS_IOS = /iPhone|iPad|iPod/i.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_MOBILE = IS_ANDROID || IS_IOS;
// in-app browsers (KakaoTalk, NAVER, Instagram, Android WebView …): element fullscreen is unreliable there
const IS_INAPP = /KAKAOTALK|NAVER|Line\/|FBAN|FBAV|Instagram|DaumApps|; wv\)/i.test(UA);
const IN_APP_NO_FS = IS_INAPP;
const PHONE_MQ = matchMedia('(max-width: 600px)');

const S = {
  meta: null, data: null, error: null, partial: false, fullError: false, stale: false,
  view: 'latest', tn: null, sel: [], tq: '', pq: '', tour: 'all', kind: 'all', ch: 'all', dur: 'all', full: false,
  later: false, favp: false, epic: false, koFirst: true,
  year: '', ev: 'all', period: DEFAULT_PERIOD, v: null,
  limit: PAGE, showAll: { atp: false, wta: false, etc: false }, playing: null,
  oppClosed: null, // id of the single selected player whose opponent picker the visitor folded
  findOpen: false,
};
let P = {}, T = {}, CH = {}, VIDEOS = [], BY_ID = new Map(), TOP5 = new Map();
const loadIdSet = (k) => { try { return new Set(JSON.parse(localStorage.getItem(k) || '[]')); } catch (e) { return new Set(); } };
const saveIdSet = (k, set) => { try { localStorage.setItem(k, JSON.stringify([...set])); } catch (e) {} };
let WATCHED = loadIdSet('ttv:watched');
let LATER = loadIdSet('ttv:later');
let FAV_P = loadIdSet('ttv:favp');
try {
  const kf = localStorage.getItem('ttv:kofirst');
  if (kf !== null) S.koFirst = kf === '1';
} catch (e) {}
const isEpic = (v) => {
  const t = String(v.t || '').toLowerCase();
  if (/epic|thriller|insane|unbelievable|saves?\s+\d+\s+match\s*points?|comeback|classic|drama|매치포인트|대역전|명승부|혈투/.test(t)) return true;
  return (v.vw || 0) >= 250000;
};
const durMatch = (v, d) => {
  if (d === 'all') return true;
  const s = v.dur || 0;
  if (!s) return false;
  if (d === 'short') return s < 600;
  if (d === 'mid') return s >= 600 && s <= 1800;
  return s > 1800;
};
// catch-up: videos collected since the visitor's last visit (on a first visit: in the last 24 hours)
let NEW = new Set(), NEW_N = 0, SEEN_FROM = null, SEEN_BASE = '', NEW_FROM = '', NEW_BY_VISIT = false, VISIBLE_SINCE = Date.now();

/* ------------------------------------------------------------ formatting (all times in KST) */
const kstParts = (iso, opts) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', ...opts }).formatToParts(new Date(iso))
  .reduce((o, p) => (o[p.type] = p.value, o), {});
const nowIso = () => new Date().toISOString();
function kstDay(iso) {
  const p = kstParts(iso, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return `${p.year}-${p.month}-${p.day}`;
}
// whole days from a YYYY-MM-DD (KST) day to today
const dayDiff = (key) => Math.round((Date.parse(kstDay(nowIso())) - Date.parse(key)) / 864e5);
function fmtDate(iso) {
  const p = kstParts(iso, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return `${p.year}.${p.month}.${p.day}`;
}
const FULL_OPTS = { year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
function fmtDateTime(iso) {
  const p = kstParts(iso, FULL_OPTS);
  return `${p.month}월 ${p.day}일(${p.weekday}) ${p.hour}:${p.minute}`;
}
function fmtFull(iso) {
  const p = kstParts(iso, FULL_OPTS);
  return `${p.year}년 ${p.month}월 ${p.day}일(${p.weekday}) ${p.hour}:${p.minute}`;
}
// 오늘 08:40 · 어제 23:10 · 12월 9일(화) · 3월 27일 · 2025.03.27
function fmtWhen(iso) {
  const p = kstParts(iso, FULL_OPTS);
  const d = dayDiff(kstDay(iso));
  if (d <= 0) return `오늘 ${p.hour}:${p.minute}`;
  if (d === 1) return `어제 ${p.hour}:${p.minute}`;
  if (d < 7) return `${p.month}월 ${p.day}일(${p.weekday})`;
  return p.year === kstDay(nowIso()).slice(0, 4) ? `${p.month}월 ${p.day}일` : fmtDate(iso);
}
// heading of a day in a feed: 오늘 · 12월 13일(일)
function dayLabel(key) {
  const [y, m, d] = key.split('-').map(Number);
  const wd = new Intl.DateTimeFormat('ko-KR', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
  const date = `${m}월 ${d}일(${wd})`;
  const diff = dayDiff(key);
  if (diff <= 0) return `오늘 · ${date}`;
  if (diff === 1) return `어제 · ${date}`;
  return String(y) === kstDay(nowIso()).slice(0, 4) ? date : `${y}년 ${date}`;
}
function fmtDur(sec) {
  if (!sec) return '';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
const num = (n) => Number(n || 0).toLocaleString('ko-KR');
// like YouTube in Korean: 987회, 1.2천회, 3.4만회, 152만회, 1.2억회
function fmtViews(n) {
  const cut = (x) => String(x < 10 ? Math.floor(x * 10) / 10 : Math.floor(x));
  if (n < 1e3) return `${n}회`;
  if (n < 1e4) return `${cut(n / 1e3)}천회`;
  if (n < 1e8) return `${cut(n / 1e4)}만회`;
  return `${cut(n / 1e8)}억회`;
}
const viewsOf = (v) => v.vw ?? -1;

/* ------------------------------------------------------------ data helpers */
function surfaceOf(v) {
  const t = v.tn && T[v.tn];
  if (!t) return 'none';
  return (v.tour === 'atp' && t.sa) || (v.tour === 'wta' && t.sw) || t.s || 'none';
}
function tierGroup(tour, tier) {
  if (tier === 'GS') return 'GS';
  if (['FINALS', 'TEAM', 'EXH', 'CH'].includes(tier)) return tier;
  if (tier === 'ITF') return 'CH';
  return tour.toUpperCase() + tier;
}
function tileKeys(v) {
  if (!v.tn || !T[v.tn]) return [{ id: 'other', group: 'OTHER' }];
  const t = T[v.tn];
  if (t.atp === 'GS' || t.wta === 'GS') return [{ id: v.tn, group: 'GS' }];
  const special = (x) => ['FINALS', 'TEAM', 'EXH'].includes(x);
  const tiers = [t.atp, t.wta].filter(Boolean);
  if (tiers.length && tiers.every(special)) return [{ id: v.tn, group: tiers[0] }];
  let tours = (v.tour === 'atp' || v.tour === 'wta') ? [v.tour] : ['atp', 'wta'];
  tours = tours.filter((x) => t[x]);
  if (!tours.length) tours = ['atp', 'wta'].filter((x) => t[x]);
  return tours.map((x) => ({ id: `${v.tn}~${x}`, group: tierGroup(x, t[x]), tour: x }));
}
function tileInfo(id) {
  if (id === 'other') return { name: '대회 미분류', group: 'OTHER', sf: 'none' };
  const [tn, tour] = id.split('~');
  const t = T[tn];
  if (!t) return null;
  const sf = (tour === 'atp' && t.sa) || (tour === 'wta' && t.sw) || t.s;
  const group = tour ? tierGroup(tour, t[tour]) : (t.atp === 'GS' || t.wta === 'GS' ? 'GS' : (t.atp || t.wta));
  return { tn, tour, name: t.n, group, sf, tourLabel: tour ? tour.toUpperCase() : '' };
}
const isTop5 = (pid) => TOP5.get(pid);

function prepare(data) {
  P = data.players || {};
  T = data.tournaments || {};
  CH = data.channels || {};
  VIDEOS = data.videos || [];
  BY_ID = new Map();
  termCache.clear();
  for (const [id, p] of Object.entries(P)) {
    p.id = id;
    p._q = [p.n, p.s, ...(p.ko || [])].map(squash).join('|');
    p._cnt = 0;
  }
  for (const [id, t] of Object.entries(T)) {
    t.id = id;
    const tw = [t.atp, t.wta].filter(Boolean).map((x) => TIER_WORDS[x] || x).join(' ');
    t._q = [t.n, ...(t.al || []), tw, t.atp ? 'atp' : '', t.wta ? 'wta' : ''].map(squash).join('|');
  }
  for (const v of VIDEOS) {
    v._p = [...(v.a || []), ...(v.b || [])];
    v._xa = v.xa ? squash(v.xa) : '';
    v._xb = v.xb ? squash(v.xb) : '';
    v._tiles = tileKeys(v);
    BY_ID.set(v.id, v);
    for (const pid of v._p) if (P[pid]) P[pid]._cnt++;
  }
  TOP5 = new Map();
  for (const tour of ['atp', 'wta']) for (const r of (S.meta?.top5?.[tour] || [])) if (r.id) TOP5.set(r.id, { rank: r.rank, tour });
  assignMatchGroups();
  if (!S.partial) S.sel = S.sel.filter((id) => P[id]); // the small file has only some players
  fillLists();
}

// Videos of one match (same tournament edition, event and both sides) share v._g. The round must match too;
// a video whose round is unknown joins the match when that pair played only one round there.
function assignMatchGroups() {
  const byPair = new Map();
  for (const v of VIDEOS) {
    v._g = null;
    if (v.k !== 'm' || v.mu || !v.tn || !v.yr || v.xa || v.xb || !v.a?.length || !v.b?.length) continue;
    const a = [...v.a].sort().join('+'), b = [...v.b].sort().join('+');
    const key = [v.tn, v.yr, v.ev || 'S', a < b ? `${a}|${b}` : `${b}|${a}`].join('~');
    if (!byPair.has(key)) byPair.set(key, []);
    byPair.get(key).push(v);
  }
  for (const [key, vs] of byPair) {
    if (vs.length < 2) continue;
    const rounds = new Set(vs.map((v) => v.rd).filter(Boolean));
    const groups = new Map();
    for (const v of vs) {
      const g = rounds.size <= 1 ? key : `${key}~${v.rd || '?'}`;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(v);
    }
    for (const [g, members] of groups) if (members.length > 1) for (const v of members) v._g = g;
  }
}

/* ------------------------------------------------------------ catch-up
   seenRun: the update the visitor last looked at (a visit of 15 s or more). seenFrom: where 'new' began on
   that look ('' when it was the first visit's last 24 hours). Until the next update comes in, a return visit
   shows the same videos as new: a quick look from a KakaoTalk link does not empty the morning's list. */
function initSeen() {
  if (SEEN_FROM !== null) return;
  try {
    SEEN_FROM = localStorage.getItem('seenRun') || '';
    SEEN_BASE = localStorage.getItem('seenFrom') || '';
  } catch (err) { SEEN_FROM = ''; }
}
function computeNew() {
  NEW = new Set();
  NEW_N = 0;
  const m = S.meta;
  if (!m) return;
  // the same update as on the last look: what was new then is still new; a later update: all since that look
  NEW_FROM = SEEN_FROM && SEEN_FROM === m.updated ? SEEN_BASE : SEEN_FROM;
  NEW_BY_VISIT = !!NEW_FROM;
  const from = NEW_FROM ? Date.parse(NEW_FROM) : Date.parse(m.updated) - 864e5; // first visit: the last 24 hours
  for (const u of m.updates || []) {
    if (!(Date.parse(u.at) > from) || u.mode === 'initial') continue; // the first collection is the archive, not news
    NEW_N += u.n || 0;
    for (const id of u.ids || []) NEW.add(id);
  }
}
const newCount = () => (VIDEOS.length ? [...NEW].filter((id) => BY_ID.has(id)).length : NEW_N);
// remember the update the visitor has now seen (only after a real look, not a bounce)
function markSeen() {
  if (!S.meta || Date.now() - VISIBLE_SINCE < SEEN_DWELL_MS) return;
  if (SEEN_FROM === S.meta.updated) return; // this update was looked at before: keep where 'new' began
  try {
    localStorage.setItem('seenRun', S.meta.updated);
    localStorage.setItem('seenFrom', NEW_FROM);
  } catch (err) { /* private mode */ }
}

/* ------------------------------------------------------------ filtering */
const termCache = new Map();
function playersMatching(term) {
  const q = squash(term);
  if (q.length < 2) return null;
  if (termCache.has(q)) return termCache.get(q);
  const set = new Set(Object.values(P).filter((p) => p._q.includes(q)).map((p) => p.id));
  termCache.set(q, set);
  return set;
}
function parsePlayerQuery(q) {
  q = q.trim();
  if (!q) return null;
  let terms = q.split(/\s+(?:vs\.?|v\.?|대)\s+|,|·|\/|&/i).map((s) => s.trim()).filter(Boolean);
  if (terms.length === 1 && /\s/.test(terms[0]) && !(playersMatching(terms[0])?.size)) {
    const words = terms[0].split(/\s+/);
    if (words.every((w) => playersMatching(w)?.size)) terms = words;
  }
  return terms.slice(0, 2).map((t) => ({ ids: playersMatching(t) || new Set(), q: squash(t), raw: t }));
}
function parseTournamentQuery(q) {
  q = q.trim();
  if (!q) return null;
  const ym = q.match(/(?:^|\D)(19\d\d|20\d\d)(?!\d)/);
  const year = ym ? Number(ym[1]) : null;
  const text = squash(q.replace(/(19|20)\d\d/, ''));
  return { year, text };
}
const has = (arr, set) => (arr || []).some((x) => set.has(x));
// a side matches a search term by player id, or by the raw name text of players we could not identify
const sideHas = (ids, raw, term) => has(ids, term.ids) || (term.q.length >= 2 && !!raw && raw.includes(term.q));
function matchPlayers(v, terms) {
  if (!terms) return true;
  const A = (t) => sideHas(v.a, v._xa, t), B = (t) => sideHas(v.b, v._xb, t);
  if (terms.length === 1) return A(terms[0]) || B(terms[0]);
  const [t1, t2] = terms;
  if ((v.a || v.xa) && (v.b || v.xb)) return (A(t1) && B(t2)) || (A(t2) && B(t1));
  if (v.mu) return false; // several different matches in one video: not a head-to-head
  return has(v._p, t1.ids) && has(v._p, t2.ids);
}
function makeFilter({ ignorePlayerQuery = false } = {}) {
  const tq = parseTournamentQuery(S.tq);
  const pq = ignorePlayerQuery ? null : parsePlayerQuery(S.pq);
  return (v) => {
    if (S.tour !== 'all' && v.tour !== S.tour && v.tour !== 'mix') return false;
    if (S.kind === 'S' && !(v.k === 'm' && v.ev === 'S')) return false;
    if (S.kind === 'D' && !(v.k === 'm' && (v.ev === 'D' || v.ev === 'X'))) return false;
    if (S.kind === 'top' && v.k !== 't') return false;
    if (S.full && !v.full) return false;
    if (!durMatch(v, S.dur)) return false;
    if (S.later && !LATER.has(v.id)) return false;
    if (S.favp && !(v._p || []).some((pid) => FAV_P.has(pid))) return false;
    if (S.epic && !isEpic(v)) return false;
    if (S.ch === 'ko' ? !KO_CH.includes(v.ch) : (S.ch !== 'all' && v.ch !== S.ch)) return false;
    if (tq) {
      if (tq.year && v.yr !== tq.year) return false;
      if (tq.text && !(v.tn && T[v.tn] && T[v.tn]._q.includes(tq.text))) return false;
    }
    if (pq) {
      // a head-to-head is match videos only, the same as two players picked in 선수별
      if (pq.length === 2 && v.k !== 'm') return false;
      if (!matchPlayers(v, pq)) return false;
    }
    return true;
  };
}
const activeCount = () => [S.tq, S.pq, S.tour !== 'all', S.kind !== 'all', S.ch !== 'all', S.dur !== 'all', S.full, S.later, S.favp, S.epic].filter(Boolean).length;
const isFiltered = () => activeCount() > 0;

// edit distance, for 'did you mean' on a misspelt player name
function lev(a, b) {
  if (a === b) return 0;
  if (!a.length || !b.length) return a.length || b.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function nearestName(raw) {
  const q = squash(raw);
  if (q.length < 2) return null;
  let best = null, bd = Infinity;
  for (const p of Object.values(P)) {
    if (!p._cnt) continue;
    // full name, surname, Korean names (short names look like "J. Sinner", so the surname is taken from the full name)
    for (const name of [p.n, p.n.split(' ').pop(), ...(p.ko || [])]) {
      const k = squash(name);
      if (Math.abs(k.length - q.length) > 2) continue;
      const d = lev(q, k);
      if (d < bd || (d === bd && best && p._cnt > best.p._cnt)) [bd, best] = [d, { p, name: p.n }];
    }
  }
  return best && bd <= Math.max(1, Math.floor(q.length / 3)) ? best : null;
}

/* ------------------------------------------------------------ routing */
function buildHash() {
  let path = S.view;
  if (S.view === 'tournaments' && S.tn) path += '/' + encodeURIComponent(S.tn);
  if (S.view === 'players' && S.sel.length) path += '/' + S.sel.map(encodeURIComponent).join(',');
  const q = new URLSearchParams();
  if (S.tq) q.set('t', S.tq);
  if (S.pq) q.set('p', S.pq);
  if (S.tour !== 'all') q.set('tour', S.tour);
  if (S.kind !== 'all') q.set('kind', S.kind);
  if (S.dur !== 'all') q.set('dur', S.dur);
  if (S.full) q.set('full', '1');
  if (S.later) q.set('later', '1');
  if (S.favp) q.set('favp', '1');
  if (S.epic) q.set('epic', '1');
  if (S.ch !== 'all') q.set('ch', S.ch);
  if (S.view === 'popular' && S.period !== DEFAULT_PERIOD) q.set('pd', S.period);
  if (S.view === 'tournaments' && S.tn) {
    if (S.year) q.set('y', S.year);
    if (S.ev !== 'all') q.set('ev', S.ev);
  }
  if (S.v) q.set('v', S.v);
  const qs = q.toString();
  return '#' + path + (qs ? '?' + qs : '');
}
function parseHash() {
  const raw = location.hash.replace(/^#/, '');
  const [path, qs = ''] = raw.split('?');
  const [view, ...rest] = path.split('/');
  const sub = rest.join('/');
  S.view = VIEWS.includes(view) ? view : 'latest';
  S.tn = S.view === 'tournaments' && sub ? decodeURIComponent(sub) : null;
  S.sel = S.view === 'players' && sub ? sub.split(',').map(decodeURIComponent).filter(Boolean).slice(0, 2) : (S.view === 'players' ? S.sel : []);
  const q = new URLSearchParams(qs);
  S.tq = q.get('t') || '';
  S.pq = q.get('p') || '';
  S.tour = q.get('tour') || 'all';
  S.kind = q.get('kind') || 'all';
  S.dur = q.get('dur') || 'all';
  S.full = q.get('full') === '1';
  S.later = q.get('later') === '1';
  S.favp = q.get('favp') === '1';
  S.epic = q.get('epic') === '1';
  if (S.kind === 'full') [S.kind, S.full] = ['all', true]; // links made before 풀매치 became its own switch
  S.ch = q.get('ch') || 'all';
  S.year = q.get('y') || '';
  S.ev = q.get('ev') || 'all';
  S.period = PERIODS.some(([k]) => k === q.get('pd')) ? q.get('pd') : DEFAULT_PERIOD;
  S.v = q.get('v') || null;
}
function nav(patch, { push = true, scroll = false } = {}) {
  if ('sel' in patch) S.oppClosed = null; // a new selection starts with the opponent picker open
  Object.assign(S, patch);
  S.limit = PAGE;
  const h = buildHash();
  if (push && h !== location.hash) {
    location.hash = h;
  } else {
    history.replaceState(history.state, '', h);
    render();
  }
  if (scroll) window.scrollTo({ top: 0 });
}
// the desktop header stays on screen; anything scrolled to must clear it
const headerOffset = () => {
  const bar = $('.topbar');
  return getComputedStyle(bar).position === 'sticky' ? bar.offsetHeight : 0;
};
function scrollToEl(el, { block = 'start' } = {}) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const off = headerOffset() + 8;
  if (block === 'center') window.scrollTo({ top: scrollY + r.top - Math.max(off, (innerHeight - r.height) / 2) });
  else if (r.top < off || r.top > innerHeight * 0.6) window.scrollTo({ top: scrollY + r.top - off });
}

/* ------------------------------------------------------------ cards */
function nameHtml(pid, tail = '') {
  const p = P[pid];
  if (!p) return '';
  const top = isTop5(pid);
  return `<span class="who">${top ? `<b class="rk" title="${top.tour.toUpperCase()} 단식 랭킹 ${top.rank}위">${top.rank}위</b>` : ''}${esc(p.s)}${tail}</span>`;
}
// several players in one video (Top Plays, a day's matches): the first three, then how many more
const NAMES_SHOWN = 3;
function namesHtml(ids) {
  const known = (ids || []).filter((x) => P[x]);
  const shown = known.slice(0, NAMES_SHOWN);
  const html = shown.map((x, i) => nameHtml(x, i < shown.length - 1 ? ',' : '')).join('');
  return known.length > shown.length ? `${html}<span class="more-n">외 ${known.length - shown.length}명</span>` : html;
}
function sideHtml(ids, raw, sep = '/') {
  const parts = (ids || []).map((x) => nameHtml(x));
  if (raw) for (const r of raw.split('/')) parts.push(`<span class="who raw">${esc(r)}</span>`);
  return parts.join(`<span class="pair-sep">${sep}</span>`);
}
function playersLine(v) {
  if (v.k === 't') return `<span class="tp">Top Plays</span>${namesHtml(v.a)}`;
  if (v.mu) return `<span class="tp">여러 경기</span>${namesHtml(v.a)}`;
  const left = sideHtml(v.a, v.xa), right = sideHtml(v.b, v.xb);
  if (left && right) return `${left}<span class="vs">vs</span>${right}`;
  if (left || right) return left || right;
  return `<span class="muted">${esc(CH[v.ch] || '')}</span>`;
}
function ribbonName(v) {
  const t = v.tn && T[v.tn];
  if (t) return `${t.n} ${v.yr}`;
  return `${v.k === 't' ? '모음 영상' : '기타 경기'}${v.yr ? ` ${v.yr}` : ''}`;
}
function sideText(ids, raw) {
  return [...(ids || []).map((x) => P[x]?.s).filter(Boolean), ...(raw ? raw.split('/') : [])].join('/');
}
// Wimbledon 2026 결승 · Sinner vs Alcaraz
function matchLabel(v) {
  const t = v.tn && T[v.tn];
  const where = [t ? `${t.n} ${v.yr}` : '', v.rd ? ROUND_LABEL[v.rd] || v.rd : ''].filter(Boolean).join(' ');
  const l = sideText(v.a, v.xa), r = sideText(v.b, v.xb);
  const who = v.k === 't' ? 'Top Plays' : v.mu ? (v.a || []).map((x) => P[x]?.s).filter(Boolean).join(', ') : (l && r ? `${l} vs ${r}` : l || r);
  return [where, who].filter(Boolean).join(' · ');
}
function evTag(v) {
  if (v.k === 't') return '';
  const sameAsChannel = CH_TOUR[v.ch] && CH_TOUR[v.ch] === v.tour;
  if (v.ev === 'X') return '혼합복식';
  if (v.ev === 'D') return sameAsChannel || !['atp', 'wta'].includes(v.tour) ? '복식' : `${v.tour.toUpperCase()} 복식`;
  if (sameAsChannel) return '';
  return v.tour === 'atp' ? 'ATP' : v.tour === 'wta' ? 'WTA' : '';
}
const webUrl = (id) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
function appUrl(id) {
  if (IS_ANDROID) return `intent://www.youtube.com/watch?v=${encodeURIComponent(id)}#Intent;scheme=https;package=com.google.android.youtube;S.browser_fallback_url=${encodeURIComponent(webUrl(id))};end`;
  if (IS_IOS) return `youtube://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  return webUrl(id);
}
const YT_ICON = '<svg viewBox="0 0 28 20" aria-hidden="true"><rect width="28" height="20" rx="5"/><path d="M11 5.5v9l8-4.5z"/></svg>'; // colours: .act.ytb in styles.css
const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v16l14-8z"/></svg>';
const EYE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3.2"/></svg>';
const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="M8.3 10.7l7.4-4.3M8.3 13.3l7.4 4.3"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const BOOKMARK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v17l-6-4-6 4z"/></svg>';

// slim: a card inside a same-match rail (the match header above it carries tournament, round and players)
function card(v, { cls = '', attrs = '', slim = false } = {}) {
  const tn = ribbonName(v);
  const rd = v.rd ? ROUND_LABEL[v.rd] || v.rd : '';
  const sf = surfaceOf(v);
  const ko = KO_CH.includes(v.ch);
  const chName = CH[v.ch] || v.ch || '';
  const tags = [];
  tags.push(`<span class="tag ch${ko ? ' ch-ko' : ''}"${chName ? ` title="${esc(chName)}"` : ''}>${ko ? '한국어 중계' : esc(chName)}</span>`);
  if (isEpic(v)) tags.push('<span class="tag epic">🔥 명승부</span>');
  if (NEW.has(v.id)) tags.push('<span class="tag new">새 영상</span>');
  if (v.full) tags.push('<span class="tag full">풀매치</span>');
  if (WATCHED.has(v.id)) tags.push('<span class="tag watched">시청함</span>');
  if (!slim) {
    const ev = evTag(v);
    if (ev) tags.push(`<span class="tag">${esc(ev)}</span>`);
  }
  const id = esc(v.id);
  const saved = LATER.has(v.id);
  const watchedCls = WATCHED.has(v.id) ? ' is-watched' : '';
  // phones hand the video to the YouTube app; computers open YouTube in a new tab
  const out = IS_MOBILE ? '' : ' target="_blank" rel="noopener"';
  const appLabel = IS_MOBILE ? 'YouTube 앱으로 보기' : 'YouTube에서 보기';
  const stats = [];
  if (!slim && v.vw != null) stats.push(`<span class="vw"><span class="sr-only">조회수 </span>${EYE_ICON}${fmtViews(v.vw)}</span>`);
  if (v.dur) stats.push(`<span class="dur"><span class="sr-only">길이 </span>${fmtDur(v.dur)}</span>`);
  const playNav = `<span class="play-nav">
      <button type="button" data-playstep="-1">‹ 이전</button>
      <button type="button" data-playstep="1">다음 ›</button>
    </span>`;
  const acts = `<span class="acts">
      <button type="button" class="act stop" data-stop>${STOP_ICON}<span>닫기</span></button>
      <button type="button" class="act${saved ? ' on' : ''}" data-later="${id}" aria-pressed="${saved}" aria-label="${saved ? '북마크 영상 해제' : '북마크 영상 저장'}" title="${saved ? '북마크 영상 해제' : '북마크 영상 저장'}">${BOOKMARK_ICON}</button>
      <button type="button" class="act" data-sharev="${id}" aria-label="이 영상 공유" title="이 영상 공유">${SHARE_ICON}</button>
      <a class="act ytb" href="${esc(appUrl(v.id))}" data-app="${id}"${out} aria-label="${appLabel}" title="${appLabel}">${YT_ICON}</a>
    </span>`;
  const media = `<div class="media">
    <a class="thumb" href="${esc(appUrl(v.id))}" data-app="${id}"${out} aria-label="영상 보기: ${esc(matchLabel(v) || v.t)}"><img loading="lazy" decoding="async" width="480" height="360" src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt=""></a>
    <div class="tags">${tags.join('')}</div>
    ${stats.length ? `<div class="stats">${stats.join('')}</div>` : ''}
    <span class="play" aria-hidden="true">${PLAY_ICON}</span>
  </div>`;
  const body = slim
    ? `<div class="rc-body">
    <a class="yt rc-title" href="${webUrl(v.id)}" target="_blank" rel="noopener" tabindex="-1">${esc(v.t)}</a>
    <div class="rc-meta">
      <time datetime="${esc(v.at)}" title="${esc(fmtFull(v.at))} 업로드">${esc(fmtWhen(v.at))}</time>
      ${v.vw != null ? `<span aria-hidden="true">·</span><span>조회 ${fmtViews(v.vw)}</span>` : ''}
    </div>
    <div class="rc-foot">${playNav}${acts}</div>
  </div>`
    : `<div class="foot">
    <a class="yt" href="${webUrl(v.id)}" target="_blank" rel="noopener" tabindex="-1">${esc(v.t)}</a>
    ${playNav}
    ${acts}
  </div>`;
  const head = slim ? '' : `<div class="rb"><span class="tn">${esc(tn)}</span>${rd ? `<span class="rd">${esc(rd)}</span>` : ''}${SURFACE_KO[sf] ? `<span class="sr-only">${SURFACE_KO[sf]}</span>` : ''}<time datetime="${esc(v.at)}" title="${esc(fmtFull(v.at))} 업로드">${esc(fmtWhen(v.at))}</time></div>
  <h3 class="pl">${playersLine(v)}</h3>`;
  return `<article class="card s-${sf}${watchedCls}${slim ? ' rail' : ''}${cls}" data-id="${id}"${attrs}>
  ${head}
  ${media}
  ${body}
</article>`;
}

/* ------------------------------------------------------------ same-match groups
   Phones: the videos of one match sit side by side in a carousel (arrows + dots).
   Wider screens: one card stands for the match; 같은 경기 영상 N개 folds out a full-width row with every video. */
const STACK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="13" height="12" rx="2"/><path d="M7 4.5h11.5a2 2 0 0 1 2 2V16"/></svg>';
const chevron = (d) => `<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
// the plain highlight leads, then extended, condensed, the full match, and anything else
function versionRank(v) {
  if (S.koFirst && KO_CH.includes(v.ch) && !v.full) return -1;
  if (v.full) return 4;
  const t = v.t.toLowerCase();
  if (t.includes('condensed')) return 3;
  if (t.includes('extended')) return 2;
  if (KO_CH.includes(v.ch)) return 1;
  return /\bhighlights?\b/.test(t) ? 0 : 5;
}
// byViews (인기순): the most viewed video of a match leads it, and matches go by that count
// byDate (최신, 선수별): the newest video of a match leads it, so the date on the card is where the match sits
function groupItems(list, { byViews = false, byDate = false } = {}) {
  const items = [], at = new Map();
  for (const v of list) {
    if (v._g && at.has(v._g)) items[at.get(v._g)].push(v);
    else {
      if (v._g) at.set(v._g, items.length);
      items.push([v]);
    }
  }
  const order = byViews
    ? (x, y) => viewsOf(y) - viewsOf(x) || versionRank(x) - versionRank(y)
    : byDate
      ? (x, y) => (x.at < y.at) - (x.at > y.at) || versionRank(x) - versionRank(y)
      : (x, y) => versionRank(x) - versionRank(y);
  for (const vs of items) if (vs.length > 1) vs.sort(order);
  if (byViews) items.sort((x, y) => viewsOf(y[0]) - viewsOf(x[0])); // stable: equal counts stay newest first
  return items;
}
const videoCount = (items) => items.reduce((n, vs) => n + vs.length, 0);
function matchTitle(v) {
  if (v.k === 't') return 'Top Plays';
  if (v.mu) return (v.a || []).map((x) => P[x]?.s).filter(Boolean).join(', ') || v.t;
  const l = sideText(v.a, v.xa), r = sideText(v.b, v.xb);
  return l && r ? `${l} vs ${r}` : (l || r || ribbonName(v));
}
function matchGroup(vs) {
  const n = vs.length;
  const v0 = vs[0];
  const t = v0.tn && T[v0.tn];
  const tnBadge = t
    ? `<span class="ms-badge">${esc(t.n)}${v0.yr ? ` ${esc(String(v0.yr))}` : ''}</span>`
    : `<span class="ms-badge">${esc(v0.k === 't' ? 'Top Plays' : '기타 경기')}</span>`;
  const rdBadge = v0.rd ? `<span class="ms-badge rd">${esc(ROUND_LABEL[v0.rd] || v0.rd)}</span>` : '';
  const slides = vs.map((v, i) => card(v, {
    cls: ` slide${i ? '' : ' is-active'}`,
    attrs: ` aria-roledescription="slide" aria-label="${i + 1} / ${n}"`,
    slim: true,
  })).join('');
  const dots = vs.map((_, i) => `<button type="button" class="mg-dot${i ? '' : ' on'}" data-mgdot="${i}" aria-label="${i + 1}번 영상 보기" title="${i + 1}번 영상"${i ? '' : ' aria-current="true"'}>${i + 1}</button>`).join('');
  return `<section class="mgroup" data-ids="${esc(vs.map((v) => v.id).join(','))}" role="group" aria-roledescription="carousel" aria-label="같은 경기 영상 ${n}개">
  <header class="ms-head">
    <div class="ms-top">
      <div class="ms-badges">${tnBadge}${rdBadge}</div>
      <span class="mg-counter" aria-live="polite">1 / ${n}</span>
    </div>
    <h3 class="ms-title">${esc(matchTitle(v0))}</h3>
  </header>
  <div class="mg-track">${slides}</div>
  <div class="mg-nav">
    <button type="button" class="mg-arrow" data-mgstep="-1" aria-label="이전 영상" disabled>${chevron('M15 5l-7 7 7 7')}</button>
    <div class="mg-dots" role="group" aria-label="영상 선택">${dots}</div>
    <button type="button" class="mg-arrow" data-mgstep="1" aria-label="다음 영상">${chevron('M9 5l7 7-7 7')}</button>
  </div>
</section>`;
}
const gridItem = (vs) => (vs.length > 1 ? matchGroup(vs) : card(vs[0]));
const matchOf = (v) => (v._g ? VIDEOS.filter((x) => x._g === v._g) : [v]);

// swipe rail (all screen sizes): one card sits at the left edge, snap scrolling brings the next one
// true only while a video (not the whole page) is fullscreen
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const isFullscreen = () => { const el = fsElement(); return !!el && el !== document.documentElement; };
function applyRail(group, at) {
  const track = group.querySelector('.mg-track');
  const slides = [...track.children];
  if (!slides.length) return;
  at = Math.max(0, Math.min(slides.length - 1, at));
  group.dataset.i = at;
  slides.forEach((s, i) => s.classList.toggle('is-active', i === at));
  group.querySelectorAll('.mg-dot').forEach((d, i) => {
    d.classList.toggle('on', i === at);
    if (i === at) d.setAttribute('aria-current', 'true');
    else d.removeAttribute('aria-current');
  });
  const counter = group.querySelector('.mg-counter');
  if (counter) counter.textContent = `${at + 1} / ${slides.length}`;
  const [prev, next] = group.querySelectorAll('[data-mgstep]');
  if (prev) prev.disabled = at === 0;
  if (next) next.disabled = at === slides.length - 1;
  if (S.playing && group.contains(S.playing) && !slides[at].contains(S.playing)) stopPlaying();
}
function mgGo(group, i, behavior = 'smooth') {
  const track = group.querySelector('.mg-track');
  const slides = [...track.children];
  if (!slides.length) return;
  const idx = Math.max(0, Math.min(slides.length - 1, i));
  const s = slides[idx];
  const pad = parseFloat(getComputedStyle(track).scrollPaddingLeft) || 0;
  const max = Math.max(0, track.scrollWidth - track.clientWidth);
  const left = Math.max(0, Math.min(max, s.offsetLeft - pad));
  // a dot tap sets the card right away even when the rail is too wide to put it at the left edge
  group._mgTarget = idx;
  clearTimeout(group._mgTimer);
  group._mgTimer = setTimeout(() => { group._mgTarget = null; }, behavior === 'smooth' ? 500 : 90);
  applyRail(group, idx);
  track.scrollTo({ left, behavior });
}
// after the screen changed size (rotation, leaving fullscreen) keep the same card in front
function mgRecenter() {
  if (isFullscreen()) return;
  for (const g of document.querySelectorAll('#view .mgroup')) {
    const w = g.querySelector('.mg-track').clientWidth;
    if (g.dataset.w && Number(g.dataset.w) !== w) {
      g.dataset.w = w;
      mgGo(g, Number(g.dataset.i || 0), 'auto');
    }
  }
}
function mgSync(group) {
  // a video going fullscreen resizes the page and moves the track: that is not a swipe to another card
  if (isFullscreen()) return;
  const track = group.querySelector('.mg-track');
  if (group.dataset.w && Number(group.dataset.w) !== track.clientWidth) {
    group.dataset.w = track.clientWidth;
    mgGo(group, Number(group.dataset.i || 0), 'auto');
    return;
  }
  if (group._mgTarget != null) return; // programmatic jump from a dot / arrow
  group.dataset.w = track.clientWidth;
  const slides = [...track.children];
  const pad = parseFloat(getComputedStyle(track).scrollPaddingLeft) || 0;
  const edge = track.scrollLeft + pad;
  let at = 0, best = Infinity;
  slides.forEach((s, i) => {
    const d = Math.abs(s.offsetLeft - edge);
    if (d < best) [best, at] = [d, i];
  });
  // the last card on a phone nearly fills the track: at the end of the track it is the one in front
  const last = slides[slides.length - 1];
  if (last && track.scrollLeft + track.clientWidth >= track.scrollWidth - 2 && Math.abs(last.offsetLeft - edge) <= 40) at = slides.length - 1;
  if (Number(group.dataset.i || 0) === at) return;
  applyRail(group, at);
}

/* ------------------------------------------------------------ grids, sections, paging */
// sec(vs) -> { key, label }: a heading goes in whenever the key changes (days, rounds, years)
let PAGED = null;
function renderItems(items, st) {
  let html = '';
  for (const vs of items) {
    if (st.sec) {
      const s = st.sec(vs);
      if (s && s.key !== st.last) {
        html += `<h3 class="sec-h">${esc(s.label)}</h3>`;
        st.last = s.key;
      }
    }
    html += gridItem(vs);
  }
  return html;
}
const moreLabel = (left) => `더 보기 (${num(left)}개 남음)`;
function grid(list, { paged = true, byViews = false, byDate = false, sec = null, auto = true, items = null, cls = '' } = {}) {
  items = items || groupItems(list, { byViews, byDate });
  const st = { items, sec, last: null, auto };
  if (paged) PAGED = st;
  const shown = paged ? items.slice(0, S.limit) : items;
  const body = renderItems(shown, st);
  const more = paged && items.length > shown.length
    ? `<button class="more" type="button" data-more>${moreLabel(videoCount(items.slice(shown.length)))}</button>` : '';
  return `<div class="grid${cls}"${paged ? ' data-paged' : ''}>${body}</div>${more}`;
}
const daySec = (vs) => {
  const k = kstDay(vs[0].at);
  return { key: k, label: dayLabel(k) };
};
const yearSec = (vs) => {
  const y = kstDay(vs[0].at).slice(0, 4);
  return { key: y, label: `${y}년` };
};
const emptyState = (title, sub = '', acts = '') =>
  `<div class="state"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}${acts ? `<div class="state-acts">${acts}</div>` : ''}</div>`;
const errorState = () => emptyState('데이터를 불러오지 못했어요.', '인터넷 연결을 확인하고 다시 시도해 주세요.',
  '<button type="button" class="primary-btn" data-retry>다시 시도</button>');
// what to say when a search finds nothing: name the cause, and offer the way out
function emptyForSearch(title = '조건에 맞는 영상이 없어요.', sub = '검색어나 필터를 바꿔 보세요.') {
  const pq = parsePlayerQuery(S.pq);
  const bad = (pq || []).find((t) => !t.ids.size);
  if (bad) {
    const hit = nearestName(bad.raw);
    const acts = (hit ? `<button type="button" class="primary-btn" data-pq="${esc(S.pq.replace(bad.raw, hit.name))}">‘${esc(hit.name)}’로 찾기</button>` : '') +
      '<button type="button" class="ghost-btn" data-clearq>검색어 지우기</button>';
    return emptyState(`‘${bad.raw}’ 선수를 찾지 못했어요.`, hit ? '혹시 이 선수인가요?' : '이름을 다르게 적어 보세요. 영어 이름도 돼요.', acts);
  }
  if (isFiltered()) return emptyState(title, sub, '<button type="button" class="ghost-btn" data-reset>검색 · 필터 초기화</button>');
  return emptyState(title);
}
const VIEW_TITLE = { latest: '최신 하이라이트', tournaments: '대회별', players: '선수별', popular: '인기 하이라이트' };
const skeleton = (title) => `<div class="result-head"><h2>${esc(title)}</h2><span class="cnt">영상을 불러오는 중…</span></div>
  <div class="grid skel" aria-hidden="true">${'<div class="sk"></div>'.repeat(6)}</div>`;

/* ------------------------------------------------------------ views */
function renderLatest() {
  const list = VIDEOS.filter(makeFilter());
  if (isFiltered()) {
    const pq = parsePlayerQuery(S.pq);
    const title = pq && pq.length === 2 ? '맞대결' : '검색 결과';
    return `<div class="result-head"><h2>${title}</h2><span class="cnt">영상 ${num(list.length)}개</span></div>` +
      (list.length ? grid(list, { byDate: true, sec: daySec }) : emptyForSearch());
  }
  // catch-up: what came in since the last visit leads, then a line, then the rest by day
  const items = groupItems(list, { byDate: true });
  const isNew = (vs) => vs.some((v) => NEW.has(v.id));
  const fresh = items.filter(isNew);
  if (fresh.length && fresh.length <= PAGE) {
    const n = fresh.reduce((c, vs) => c + vs.filter((v) => NEW.has(v.id)).length, 0);
    const since = NEW_BY_VISIT ? '지난 방문 뒤 들어온 영상' : '최근 24시간 동안 들어온 영상';
    return `<div class="result-head catch"><h2>새 영상 ${num(n)}개</h2><span class="cnt">${since}</span></div>` +
      `<div class="grid">${fresh.map(gridItem).join('')}</div>` +
      '<div class="seen-line" role="separator"><span>여기까지 새 영상이에요</span></div>' +
      '<div class="result-head"><h2>지난 영상</h2></div>' +
      grid(null, { items: items.filter((vs) => !isNew(vs)), sec: daySec });
  }
  // the update's time is on the chip just above
  const sub = fresh.length ? `새 영상 ${num(newCount())}개` : NEW_BY_VISIT ? '지난 방문 뒤 새 영상 없음' : '최근 24시간 동안 새 영상 없음';
  return `<div class="result-head"><h2>최신 하이라이트</h2><span class="cnt">${esc(sub)}</span></div>` +
    (items.length ? grid(null, { items, sec: daySec }) : emptyState('아직 영상이 없어요.'));
}

function renderPopular() {
  const [key, label, days] = PERIODS.find(([k]) => k === S.period) || PERIODS[0];
  const from = days ? new Date(Date.now() - days * 864e5).toISOString().slice(0, 19) + 'Z' : '';
  const list = VIDEOS.filter(makeFilter()).filter((v) => !from || v.at >= from);
  const chips = `<div class="detail-filters chips" role="group" aria-label="올라온 기간">${PERIODS.map(([k, l]) =>
    `<button type="button" class="chip${k === key ? ' on' : ''}" data-period="${k}" aria-pressed="${k === key}">${l}</button>`).join('')}</div>`;
  const note = VIDEOS.some((v) => v.vw != null) ? ''
    : '<p class="pop-note">조회수는 다음 자동 업데이트부터 모여요. 그 전까지는 최신순으로 보여요.</p>';
  let empty;
  if (isFiltered()) empty = emptyForSearch();
  else empty = emptyState(`${label} 동안 올라온 영상이 없어요.`, '기간을 늘려 보세요.',
    key !== 'all' ? '<button type="button" class="ghost-btn" data-period="all">전체 기간 보기</button>' : '');
  return `<div class="result-head"><h2>인기 하이라이트</h2><span class="cnt">${esc(label)} · 영상 ${num(list.length)}개 · 조회수 순</span></div>` +
    chips + note + (list.length ? grid(list, { byViews: true }) : empty);
}

function renderTournamentTiles() {
  const filter = makeFilter();
  const tiles = new Map();
  for (const v of VIDEOS) {
    if (!filter(v)) continue;
    for (const k of v._tiles) {
      let t = tiles.get(k.id);
      if (!t) tiles.set(k.id, t = { id: k.id, group: k.group, n: 0, years: new Set() });
      t.n++;
      if (v.yr) t.years.add(v.yr);
    }
  }
  if (!tiles.size) return emptyForSearch('조건에 맞는 대회가 없어요.');
  let html = '';
  for (const [gid, label] of GROUPS) {
    const items = [...tiles.values()].filter((t) => t.group === gid).map((t) => ({ ...t, info: tileInfo(t.id) })).filter((t) => t.info);
    if (!items.length) continue;
    items.sort((a, b) => (T[a.info.tn]?.o ?? 999) - (T[b.info.tn]?.o ?? 999));
    const total = items.reduce((s, t) => s + t.n, 0);
    html += `<h2 class="group-h">${esc(label)} <span class="n">영상 ${num(total)}개</span></h2><div class="tiles">`;
    for (const t of items) {
      const ys = [...t.years].sort();
      const yr = ys.length ? (ys[0] === ys[ys.length - 1] ? ys[0] : `${ys[0]}–${ys[ys.length - 1]}`) : '';
      const sf = { hard: '하드', clay: '클레이', grass: '잔디' }[t.info.sf] || '';
      html += `<button type="button" class="tile s-${esc(t.info.sf)}" data-tile="${esc(t.id)}">
        <span class="nm">${esc(t.info.name)}</span><span class="sub">${sf ? `<i class="sf-dot" aria-hidden="true"></i>${sf} · ` : ''}${esc(yr)}</span>
        <span class="cnt"><span class="sr-only">영상 </span>${num(t.n)}<span class="sr-only">개</span></span></button>`;
    }
    html += '</div>';
  }
  return html;
}

const EV_FILTERS = [
  ['all', '전체'], ['MS', '남자 단식'], ['WS', '여자 단식'], ['MD', '남자 복식'], ['WD', '여자 복식'], ['XD', '혼합복식'], ['top', 'Top Plays'],
];
function evKey(v) {
  if (v.k === 't') return 'top';
  if (v.ev === 'X') return 'XD';
  const g = v.tour === 'wta' ? 'W' : v.tour === 'atp' ? 'M' : '?';
  return g + (v.ev === 'D' ? 'D' : 'S');
}
const roundRank = (v) => (v.k === 't' ? 50 : (ROUND_ORDER[v.rd] ?? 20));
function renderTournamentDetail() {
  const info = tileInfo(S.tn);
  if (!info) return emptyState('대회를 찾을 수 없어요.', '', '<button type="button" class="ghost-btn" data-back>대회 목록으로</button>');
  const base = VIDEOS.filter(makeFilter()).filter((v) => v._tiles.some((k) => k.id === S.tn));
  const years = [...new Set(base.map((v) => v.yr).filter(Boolean))].sort((a, b) => b - a);
  // one edition at a time (the latest unless the visitor picks another): a slam is thousands of videos
  const year = S.year === 'all' ? 'all' : (years.includes(Number(S.year)) ? Number(S.year) : (years[0] ?? 'all'));
  const evs = new Set(base.map(evKey));
  const list = base.filter((v) => (year === 'all' || v.yr === year) && (S.ev === 'all' || evKey(v) === S.ev));
  const head = `<div class="result-head"><button class="back-btn" type="button" data-back>${chevron('M15 5l-7 7 7 7')}대회 목록</button>
    <h2>${esc(info.name)}${info.tourLabel ? ' · ' + info.tourLabel : ''}</h2>
    <span class="sf-badge s-${esc(info.sf || 'none')}">${esc(GROUP_LABEL[info.group] || '')}${SURFACE_KO[info.sf] ? ` · ${SURFACE_KO[info.sf]}` : ''}</span>
    <span class="cnt">영상 ${num(list.length)}개</span></div>`;
  const perYear = new Map();
  for (const v of base) if (S.ev === 'all' || evKey(v) === S.ev) perYear.set(v.yr, (perYear.get(v.yr) || 0) + 1);
  const yearSel = years.length > 1 ? `<label class="sel-field"><span class="sr-only">연도</span><select data-yearsel>${['all', ...years].map((y) =>
    `<option value="${y}"${String(y) === String(year) ? ' selected' : ''}>${y === 'all' ? `전체 연도 (${num(base.filter((v) => S.ev === 'all' || evKey(v) === S.ev).length)})` : `${y}년 (${num(perYear.get(y) || 0)})`}</option>`).join('')}</select></label>` : '';
  const evChips = evs.size > 1 ? EV_FILTERS.filter(([k]) => k === 'all' || evs.has(k)).map(([k, l]) =>
    `<button type="button" class="chip${S.ev === k ? ' on' : ''}" data-ev="${k}" aria-pressed="${S.ev === k}">${l}</button>`).join('') : '';
  const filters = yearSel || evChips ? `<div class="detail-filters chips">${yearSel}${evChips}</div>` : '';
  if (!list.length) return head + filters + emptyForSearch();
  const sorted = [...list].sort((a, b) => (year === 'all' ? b.yr - a.yr : 0) || roundRank(a) - roundRank(b) || (a.at < b.at ? 1 : -1));
  let roundBar = '';
  if (year !== 'all') {
    const rkeys = [...new Set(sorted.map((v) => v.k === 't' ? 'top' : (v.rd || '?')))];
    if (rkeys.length > 1) {
      roundBar = `<div class="round-bar" aria-label="라운드 바로 이동">${rkeys.map((rk) => `<button type="button" class="chip" data-rjump="${esc(rk)}">${esc(rk === 'top' ? 'Top Plays' : rk === '?' ? '기타' : (ROUND_LABEL[rk] || rk))}</button>`).join('')}</div>`;
    }
  }
  const sec = year === 'all'
    ? (vs) => ({ key: vs[0].yr, label: `${vs[0].yr}년` })
    : (vs) => {
      const v = vs[0];
      const key = v.k === 't' ? 'top' : (v.rd || '?');
      return { key, label: key === 'top' ? 'Top Plays' : key === '?' ? '라운드 정보 없음' : ROUND_LABEL[key] || key };
    };
  return head + filters + roundBar + grid(sorted, { sec });
}

function chipList(players, tourKey) {
  const limit = 40;
  const all = S.showAll[tourKey];
  const shown = all ? players : players.slice(0, limit);
  const chips = shown.map((p) => {
    const on = S.sel.includes(p.id);
    const top = isTop5(p.id);
    return `<button type="button" class="chip${on ? ' on' : ''}" data-player="${esc(p.id)}" aria-pressed="${on}">${top ? `<b class="rk">${top.rank}위</b>` : ''}${esc(p.n)}<span class="n"><span class="sr-only">영상 </span>${p._n}</span></button>`;
  }).join('');
  const more = players.length > limit
    ? `<button type="button" class="link-btn" data-showall="${tourKey}">${all ? '접기' : `모두 보기 (${players.length}명)`}</button>` : '';
  return `<div class="chips">${chips}${more}</div>`;
}

// Players who faced `id` in a match video, counted the same way the head-to-head view counts them
function opponentsOf(id, base) {
  const cnt = new Map();
  for (const v of base) {
    if (v.k !== 'm') continue;
    let opp = null;
    if ((v.a || v.xa) && (v.b || v.xb)) {
      if ((v.a || []).includes(id)) opp = v.b;
      else if ((v.b || []).includes(id)) opp = v.a;
    } else if (!v.mu && v._p.includes(id)) opp = v._p;
    for (const pid of new Set(opp || [])) if (pid !== id && P[pid]) cnt.set(pid, (cnt.get(pid) || 0) + 1);
  }
  return [...cnt].map(([pid, n]) => ({ p: P[pid], n }))
    .sort((x, y) => y.n - x.n || (x.p.r || 9999) - (y.p.r || 9999) || x.p.n.localeCompare(y.p.n));
}
const oppLimit = () => (PHONE_MQ.matches ? 10 : 30);
const ARROW_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>';
const oppLabel = (open) => (open ? '맞대결 상대 목록 접기' : '맞대결 상대 펼치기');
function oppPanel(id, base, open) {
  const opps = opponentsOf(id, base);
  const lim = oppLimit();
  const chips = opps.map(({ p, n }, i) => {
    const top = isTop5(p.id);
    return `<button type="button" class="chip${i >= lim ? ' extra' : ''}" data-player="${esc(p.id)}">${top ? `<b class="rk">${top.rank}위</b>` : ''}${esc(p.n)}<span class="n"><span class="sr-only">맞대결 영상 </span>${n}</span></button>`;
  }).join('');
  const more = opps.length > lim
    ? `<button type="button" class="link-btn" data-oppall data-total="${opps.length}">모두 보기 (${opps.length}명)</button>` : '';
  const body = opps.length
    ? `<div class="chips opp-list">${chips}${more}</div>`
    : '<p class="opp-empty">지금 조건에서는 맞대결 영상이 있는 상대가 없어요.</p>';
  return `<div id="opp-panel" class="opp-panel"${open ? '' : ' hidden'}>
    <div class="opp-head">맞대결 상대 <span>${opps.length}명</span><em>숫자는 맞대결 영상 수</em></div>${body}</div>`;
}
function toggleOpp(btn) {
  const open = S.oppClosed === S.sel[0];
  S.oppClosed = open ? null : S.sel[0];
  const panel = $('#opp-panel');
  if (panel) panel.hidden = !open;
  btn.classList.toggle('open', open);
  btn.setAttribute('aria-expanded', String(open));
  btn.setAttribute('aria-label', oppLabel(open));
  btn.title = oppLabel(open);
}
function toggleOppAll(btn) {
  const all = $('#opp-panel .opp-list').classList.toggle('all');
  btn.textContent = all ? '접기' : `모두 보기 (${btn.dataset.total}명)`;
}

function renderPlayers() {
  const filter = makeFilter({ ignorePlayerQuery: true });
  const base = VIDEOS.filter(filter);
  const counts = new Map();
  for (const v of base) for (const pid of v._p) counts.set(pid, (counts.get(pid) || 0) + 1);
  const q = squash(S.pq);
  const pool = [...counts.entries()].map(([id, n]) => (P[id] ? Object.assign(P[id], { _n: n }) : null))
    .filter((p) => p && (!q || q.length < 2 || p._q.includes(q)));
  const sortFn = (a, b) => (a.r || 9999) - (b.r || 9999) || b._n - a._n || a.n.localeCompare(b.n);
  const groups = [['atp', 'ATP · 랭킹순'], ['wta', 'WTA · 랭킹순'], ['etc', '기타']].map(([k, l]) => [k, l, pool.filter((p) => (k === 'etc' ? !['atp', 'wta'].includes(p.t) : p.t === k)).sort(sortFn)]);

  const selNames = S.sel.map((id) => P[id]).filter(Boolean);
  let selBar;
  if (!selNames.length) {
    selBar = '<div class="sel-bar"><span class="hint">선수 이름을 누르면 그 선수의 경기만 모아 봐요. 두 명을 고르면 맞대결만 보여 줘요.</span></div>';
  } else {
    const chips = selNames.map((p) => {
      const fav = FAV_P.has(p.id);
      return `<button type="button" class="chip on" data-player="${esc(p.id)}" aria-label="${esc(p.n)} 선택 해제">${esc(p.n)}<span class="x" aria-hidden="true">×</span></button><button type="button" class="fav-star${fav ? ' on' : ''}" data-fav="${esc(p.id)}" aria-pressed="${fav}" title="${fav ? '관심 선수 해제' : '관심 선수 찜'}">${fav ? '★' : '☆'}</button>`;
    });
    const one = selNames.length === 1;
    // one player picked: the opponents to pick from sit right here, above the results
    const open = one && S.oppClosed !== selNames[0].id;
    const toggle = one
      ? `<button type="button" class="opp-toggle${open ? ' open' : ''}" data-opp aria-expanded="${open}" aria-controls="opp-panel" aria-label="${oppLabel(open)}" title="${oppLabel(open)}">${ARROW_SVG}</button>` : '';
    selBar = `<div class="sel-bar">${selNames.length === 2 ? '<span class="h2h">맞대결</span>' : ''}${chips.join('<span class="vs">vs</span>')}
      <span class="sel-tail">${one ? '<span class="hint">상대를 고르면 두 선수의 맞대결만 보여 줘요.</span>' : ''}<span class="sel-actions"><button type="button" class="link-btn" data-clearsel>선택 해제</button>${toggle}</span></span>
      ${one ? oppPanel(selNames[0].id, base, open) : ''}</div>`;
  }

  let results = '';
  if (selNames.length) {
    const sets = S.sel.map((id) => ({ ids: new Set([id]), q: '' }));
    const list = base.filter((v) => matchPlayers(v, sets) && (sets.length === 1 || v.k === 'm'));
    const title = selNames.length === 2 ? `${selNames[0].s} vs ${selNames[1].s}` : selNames[0].n;
    results = `<div class="result-head"><h2>${esc(title)}</h2><span class="cnt">${selNames.length === 2 ? '맞대결 ' : ''}영상 ${num(list.length)}개</span></div>` +
      (list.length ? grid(list, { byDate: true, sec: yearSec, auto: false })
        : emptyState(selNames.length === 2 ? '두 선수의 맞대결 영상이 없어요.' : '조건에 맞는 영상이 없어요.'));
  }

  let chipsHtml = '';
  for (const [k, l, ps] of groups) {
    if (!ps.length) continue;
    chipsHtml += `<div class="chip-sec">${l} <span>${ps.length}명</span></div>${chipList(ps, k)}`;
  }
  if (!chipsHtml) chipsHtml = emptyState(`‘${S.pq.trim()}’ 선수를 찾지 못했어요.`, '이름을 다르게 적어 보세요.', '<button type="button" class="ghost-btn" data-clearq>검색어 지우기</button>');
  let quickTop = '';
  if (!S.pq) {
    const atpTop = Object.values(P).filter((p) => p.t === 'atp' && p.r && p.r <= 10 && p._cnt).sort((a, b) => a.r - b.r);
    const wtaTop = Object.values(P).filter((p) => p.t === 'wta' && p.r && p.r <= 10 && p._cnt).sort((a, b) => a.r - b.r);
    const favList = [...FAV_P].map((id) => P[id]).filter(Boolean);
    const mk = (arr) => arr.map((p) => `<button type="button" class="chip${S.sel.includes(p.id) ? ' on' : ''}" data-player="${esc(p.id)}">${p.r ? `<b class="rk">${p.r}위</b>` : ''}${esc(p.s || p.n)}</button>`).join('');
    if (favList.length || atpTop.length || wtaTop.length) {
      quickTop = `<div class="quick-players">` +
        (favList.length ? `<div class="qp-row"><span class="qp-lbl">★ 관심 선수</span>${mk(favList)}</div>` : '') +
        (atpTop.length ? `<div class="qp-row"><span class="qp-lbl">ATP TOP10</span>${mk(atpTop)}</div>` : '') +
        (wtaTop.length ? `<div class="qp-row"><span class="qp-lbl">WTA TOP10</span>${mk(wtaTop)}</div>` : '') +
      `</div>`;
    }
  }
  return selBar + quickTop + results + '<div class="result-head"><h2>선수</h2><span class="cnt">이름을 눌러 선택 · 숫자는 영상 수</span></div>' + chipsHtml;
}

// a video sent from a card's share button: it opens on top of the page
function focusBlock() {
  const v = BY_ID.get(S.v);
  if (!v) return '';
  const vs = matchOf(v).sort((a, b) => (a.id === S.v ? -1 : b.id === S.v ? 1 : versionRank(a) - versionRank(b)));
  return `<section class="focus" aria-label="공유받은 영상"><div class="result-head"><h2>공유받은 영상</h2>
    <button type="button" class="back-btn" data-unfocus>닫기</button></div><div class="grid">${gridItem(vs)}</div></section>`;
}

/* ------------------------------------------------------------ chrome */
function renderChrome() {
  for (const b of document.querySelectorAll('.tabs button')) {
    if (b.dataset.view === S.view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  const setVal = (sel, val) => {
    const el = $(sel);
    if (document.activeElement !== el && el.value !== val) el.value = val;
  };
  setVal('#q-tournament', S.tq);
  setVal('#q-player', S.pq);
  for (const [sel, key] of [['#f-tour', 'tour'], ['#f-kind', 'kind'], ['#f-ch', 'ch'], ['#f-dur', 'dur']]) {
    const el = $(sel);
    if (!el) continue;
    el.value = S[key];
    if (el.value !== S[key]) el.value = 'all';
    el.classList.toggle('active', S[key] !== 'all');
  }
  for (const [sel, key] of [['#f-full', 'full'], ['#f-later', 'later'], ['#f-favp', 'favp'], ['#f-epic', 'epic'], ['#f-kofirst', 'koFirst']]) {
    const el = $(sel);
    if (!el) continue;
    el.checked = S[key];
    el.closest('.chk')?.classList.toggle('active', S[key]);
  }
  const n = activeCount();
  $('#reset').hidden = !(n || S.sel.length);
  const badge = $('#find-toggle .find-n');
  badge.hidden = !n;
  badge.textContent = n ? String(n) : '';
  $('#find-toggle').setAttribute('aria-label', n ? `찾기 · 조건 ${n}개 적용 중` : '찾기');
  $('#controls').classList.toggle('find-open', S.findOpen);
  $('#find-toggle').setAttribute('aria-expanded', String(S.findOpen));
  // in 선수별 the name field narrows the list of players instead of the videos
  $('#q-player').placeholder = S.view === 'players' ? '선수 찾기 (예: 시너, Swiatek)' : '예: Sinner, 알카라스, Sinner vs Alcaraz';
}
const needsFull = () => S.view !== 'latest' || isFiltered() || !!S.v;
let lastStatus = '';
let AFTER_RENDER = null; // something to do once the next render is on screen (e.g. scroll to the picked player)
function announce() {
  // the list's own heading and count (not the shared-video block, not the buttons)
  const h = [...document.querySelectorAll('#view .result-head')].find((x) => !x.closest('.focus'));
  const text = h ? [...h.querySelectorAll('h2, .cnt')].map((x) => x.textContent).join(' · ').replace(/\s+/g, ' ').trim() : '';
  clearTimeout(announce.t);
  announce.t = setTimeout(() => {
    if (text && text !== lastStatus) $('#sr-status').textContent = lastStatus = text;
  }, 600);
}
function render() {
  stopPlaying();
  renderChrome();
  S.stale = false;
  const view = $('#view');
  if (S.error) {
    view.innerHTML = S.error;
    return;
  }
  if (!S.data || (S.partial && needsFull())) {
    // the 최신 tab can show from the small file; everything else waits for the full archive
    view.innerHTML = S.fullError ? errorState() : skeleton(VIEW_TITLE[S.view]);
    return;
  }
  PAGED = null;
  if (!VIDEOS.length) {
    view.innerHTML = emptyState('아직 모은 영상이 없어요.', '첫 자동 업데이트가 끝나면 이곳에 하이라이트가 채워져요.');
    return;
  }
  let html;
  if (S.view === 'tournaments') html = S.tn ? renderTournamentDetail() : renderTournamentTiles();
  else if (S.view === 'players') html = renderPlayers();
  else if (S.view === 'popular') html = renderPopular();
  else html = renderLatest();
  view.innerHTML = (S.v ? focusBlock() : '') + html;
  observeMore();
  announce();
  const after = AFTER_RENDER;
  AFTER_RENDER = null;
  if (after) requestAnimationFrame(after);
}

let moreObserver = null;
function observeMore() {
  moreObserver?.disconnect();
  const btn = $('#view [data-more]');
  if (!btn || !PAGED?.auto || S.limit >= PAGE * AUTO_PAGES || !('IntersectionObserver' in window)) return;
  moreObserver = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) loadMore();
  }, { rootMargin: '600px' });
  moreObserver.observe(btn);
}
function loadMore() {
  const g = $('#view .grid[data-paged]');
  const btn = $('#view [data-more]');
  if (!PAGED || !g || !btn) return false;
  const next = PAGED.items.slice(S.limit, S.limit + PAGE);
  S.limit += PAGE;
  g.insertAdjacentHTML('beforeend', renderItems(next, PAGED));
  if (PAGED.items.length > S.limit) {
    btn.textContent = moreLabel(videoCount(PAGED.items.slice(S.limit)));
    if (S.limit >= PAGE * AUTO_PAGES) moreObserver?.disconnect();
  } else {
    moreObserver?.disconnect();
    btn.remove();
  }
  return true;
}

/* ------------------------------------------------------------ update chip + panel */
const isStale = () => S.meta && Date.now() - Date.parse(S.meta.updated) > STALE_HOURS * 3600e3;
// Last Update YYYY-MM-DD HH:mm KST (the last collection run, or the newest video if meta has no time)
function fmtKstStamp(iso) {
  const p = kstParts(iso, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
function renderLastUpdate() {
  const el = $('#last-update');
  if (!el) return;
  let iso = S.meta?.updated || '';
  if (!iso) for (const v of VIDEOS) if (v.at && (!iso || v.at > iso)) iso = v.at;
  el.textContent = iso ? `${fmtKstStamp(iso)} KST` : '—';
  el.title = iso ? '마지막 업데이트 시각 (한국 시간)' : '';
}
function renderUpdateChip() {
  const m = S.meta;
  renderLastUpdate();
  const el = $('#update-text');
  const chip = $('#update-chip');
  if (!m) {
    el.textContent = '업데이트 정보 없음';
    return;
  }
  const stale = isStale();
  const n = newCount();
  chip.classList.toggle('has-new', n > 0 && !stale);
  chip.classList.toggle('stale', !!stale);
  const since = NEW_BY_VISIT ? '지난 방문 뒤' : '최근 24시간 동안';
  chip.title = stale ? '자동 업데이트가 늦어지고 있어요' : `마지막 업데이트 ${fmtFull(m.updated)}, ${since} 새 영상 ${num(n)}개`;
  const when = esc(fmtWhen(m.updated));
  el.innerHTML = stale
    ? `업데이트 늦어짐<span class="sr-only">, </span><span class="uc-n">${when}</span>`
    : `${when}<span class="w-upd"> 업데이트</span><span class="sr-only">, </span><span class="uc-n">${n ? `새 영상 <b>${num(n)}</b>개` : '새 영상 없음'}</span>`;
}
function updateLine(v) {
  const t = v.tn && T[v.tn];
  const where = [t ? `${t.n} ${v.yr}` : (v.k === 't' ? 'Top Plays' : ''), v.rd ? ROUND_LABEL[v.rd] : ''].filter(Boolean).join(' ');
  const l = sideText(v.a, v.xa), r = sideText(v.b, v.xb);
  const who = v.mu ? (v.a || []).map((x) => P[x]?.s).join(', ') : (l && r ? `${l} vs ${r}` : l || r);
  return `<li><a href="${webUrl(v.id)}" data-reveal="${esc(v.id)}"><span class="what">${esc([where, who].filter(Boolean).join(' · ') || v.t)}</span><span class="meta">${esc(CH[v.ch] || '')}</span></a></li>`;
}
function renderUpdatePanel() {
  const m = S.meta;
  const panel = $('#update-panel');
  const head = '<div class="upd-head"><h2>업데이트 내역</h2><button type="button" class="upd-x" data-updclose aria-label="닫기">' + STOP_ICON + '</button></div>';
  if (!m) {
    panel.innerHTML = head + '<p class="sub">업데이트 정보를 불러오지 못했어요.</p>';
    return;
  }
  const rows = [];
  let empty = 0, first = true;
  for (const u of m.updates || []) {
    // runs that brought nothing new (or only older videos found by a back-fill) are folded into one line
    if (!u.n) {
      empty++;
      continue;
    }
    const items = (u.ids || []).map((id) => BY_ID.get(id)).filter(Boolean);
    const label = u.mode === 'initial' ? `처음 모은 영상 ${num(u.n)}개` : `새 영상 ${num(u.n)}개${u.old ? ` <span class="old">· 예전 영상 ${num(u.old)}개 보충</span>` : ''}`;
    if (!items.length) {
      rows.push(`<div class="upd"><div class="row"><time>${esc(fmtDateTime(u.at))}</time><span class="n">${label}</span></div></div>`);
      continue;
    }
    const extra = u.n > items.length ? `<li class="meta">외 ${num(u.n - items.length)}개</li>` : '';
    rows.push(`<details class="upd"${first ? ' open' : ''}><summary><time>${esc(fmtDateTime(u.at))}</time><span class="n">${label}</span></summary><ul>${items.map(updateLine).join('')}${extra}</ul></details>`);
    first = false;
  }
  if (empty) rows.push(`<p class="sub upd-empty">새 영상이 없던 업데이트 ${empty}번은 접어 두었어요.</p>`);
  const warn = [...(isStale() ? ['자동 업데이트가 늦어지고 있어요. 다음 업데이트 때 한꺼번에 들어와요.'] : []), ...(m.warnings || [])];
  panel.innerHTML = `${head}
    <p class="sub">하루 두 번, 한국시간 04:00와 16:00 무렵에 새 영상을 모아요.<br>전체 영상 ${num(m.total)}개${m.rankings?.atp ? `, 랭킹 기준 ${esc(fmtDate(m.rankings.atp))}` : ''}</p>
    ${warn.length ? `<p class="warn">${warn.map(esc).join('<br>')}</p>` : ''}${rows.join('') || '<p class="sub">내역이 없어요.</p>'}`;
}
function toggleUpdatePanel(force) {
  const panel = $('#update-panel');
  const chip = $('#update-chip');
  const open = force ?? panel.hidden;
  panel.hidden = !open;
  chip.setAttribute('aria-expanded', String(open));
  if (!open) return;
  renderUpdatePanel();
  // a sheet just below the chip, whatever the scroll position
  const r = chip.getBoundingClientRect();
  const top = r.bottom > 0 && r.bottom < innerHeight / 2 ? r.bottom + 8 : 8;
  panel.style.top = `${Math.round(top)}px`;
  panel.style.maxHeight = `${Math.round(innerHeight - top - 12)}px`;
}
// an update's video in the panel: show its card on the page instead of leaving for YouTube
function revealCard(id) {
  toggleUpdatePanel(false);
  const go = () => {
    const sel = `#view .card[data-id="${CSS.escape(id)}"]`;
    let el = $(sel);
    for (let i = 0; !el && i < 40 && loadMore(); i++) el = $(sel);
    if (!el) {
      window.open(webUrl(id), '_blank', 'noopener');
      return;
    }
    const g = el.closest('.mgroup');
    let target = el;
    if (g) {
      mgGo(g, [...el.parentElement.children].indexOf(el), 'auto');
      target = g;
    }
    scrollToEl(target, { block: 'center' });
    target.classList.remove('flash');
    void target.offsetWidth;
    target.classList.add('flash');
  };
  if (S.view !== 'latest' || isFiltered() || S.v) {
    nav({ view: 'latest', tq: '', pq: '', tour: 'all', kind: 'all', ch: 'all', full: false, v: null });
    requestAnimationFrame(() => requestAnimationFrame(go));
  } else go();
}

/* ------------------------------------------------------------ embed + app */
function stopPlaying() {
  if (S.playing && S.playing.isConnected) {
    S.playing.innerHTML = S.playing.dataset.html;
    S.playing.classList.remove('playing', 'loading');
  }
  if (S.playing) S.playing.closest('.card')?.classList.remove('is-playing');
  S.playing = null;
}
function markWatched(id) {
  if (!id || WATCHED.has(id)) return;
  WATCHED.add(id);
  if (WATCHED.size > 500) {
    const arr = [...WATCHED].slice(-500);
    WATCHED = new Set(arr);
  }
  saveIdSet('ttv:watched', WATCHED);
  document.querySelectorAll(`.card[data-id="${CSS.escape(id)}"]`).forEach((c) => c.classList.add('is-watched'));
}
/* ------------------------------------------------------------ card tap → fullscreen player (phones, tablets) */
// iPhone Safari cannot put an element in fullscreen: there the video plays in iOS's own fullscreen player (playsinline=0)
const CAN_EL_FS = !!(Element.prototype.requestFullscreen || Element.prototype.webkitRequestFullscreen);
const IOS_NATIVE_FS = IS_IOS && !CAN_EL_FS;
// Custom fullscreen (our own rotate/exit icons over a fullscreen .media box) is used only where it is reliable:
// Android outside in-app browsers. iOS, computers, in-app browsers and any environment whose fullscreen request
// fails fall back to YouTube's own fullscreen button (fs=1) so that fullscreen is never lost.
let customFsBlocked = false;
const useCustomFs = () => IS_ANDROID && CAN_EL_FS && !IN_APP_NO_FS && !customFsBlocked;
const ROTATE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="13" height="13" rx="2"/><path d="M13 3a8 8 0 0 1 8 8"/><path d="M21 7v4h-4"/></svg>';
const FS_EXIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6"/></svg>';
const FS_ENTER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
// icons only (no text): the label lives in aria-label/title
const FS_BAR = `<div class="fs-bar">
    <button type="button" class="fs-btn" data-fsrot aria-label="세로로 돌리기" title="세로로 돌리기">${ROTATE_ICON}</button>
    <button type="button" class="fs-btn" data-fsexit aria-label="전체화면 나가기" title="전체화면 나가기">${FS_EXIT_ICON}</button>
  </div>`;
// fullscreen button on the inline player (bottom-right of the video) shown after leaving fullscreen
const FS_ENTER = `<button type="button" class="fs-enter" data-fsenter aria-label="전체화면" title="전체화면">${FS_ENTER_ICON}</button>`;
let fsOrient = 'landscape';
let fsPending = null;
let fsPendingTimer = 0;
const lockOrientation = (o) => (screen.orientation && screen.orientation.lock ? screen.orientation.lock(o) : Promise.reject(new Error('no lock')));
const screenIsPortrait = () => {
  const t = screen.orientation && screen.orientation.type;
  return t ? /^portrait/i.test(t) : innerHeight >= innerWidth;
};
function embedSrc(id, customFs) {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&playsinline=${IOS_NATIVE_FS ? 0 : 1}&fs=${customFs ? 0 : 1}`;
}
function syncRotBtn(media) {
  const btn = media && media.querySelector ? media.querySelector('[data-fsrot]') : null;
  if (!btn) return;
  const toLandscape = fsOrient === 'portrait';
  const label = toLandscape ? '가로로 돌리기' : '세로로 돌리기';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  btn.classList.toggle('is-portrait', toLandscape);
}
function syncFsOrient(media) {
  fsOrient = screenIsPortrait() ? 'portrait' : 'landscape';
  syncRotBtn(media);
}
// element fullscreen did not work here (webview / PWA restriction): remember it for this session,
// put YouTube's own fullscreen button back (fs=0 → fs=1) and drop our controls
function customFsFallback(media) {
  if (customFsBlocked) return;
  customFsBlocked = true;
  fsPending = null;
  clearTimeout(fsPendingTimer);
  const leave = document.exitFullscreen || document.webkitExitFullscreen;
  try { if (fsElement() && leave) Promise.resolve(leave.call(document)).catch(() => {}); } catch (err) { /* ignore */ }
  const active = S.playing && S.playing.isConnected ? S.playing : media;
  if (!active) return;
  active.querySelectorAll('.fs-bar, .fs-enter').forEach((el) => el.remove());
  const frame = active.querySelector('iframe');
  const id = active.closest('.card')?.dataset.id;
  if (frame && id) {
    active.classList.add('loading');
    frame.addEventListener('load', () => active.classList.remove('loading'), { once: true });
    frame.src = embedSrc(id, false);
  }
}
function settleFsEntry(media) {
  if (fsPending !== media) return;
  fsPending = null;
  clearTimeout(fsPendingTimer);
  syncFsOrient(media);
  lockOrientation('landscape').catch(() => {
    // this browser cannot turn the screen: only the turn button goes, exit stays
    const btn = media.querySelector('[data-fsrot]');
    if (btn) btn.hidden = true;
  });
}
function videoFullscreen(media) {
  if (!useCustomFs()) return false;
  const req = media.requestFullscreen || media.webkitRequestFullscreen;
  if (!req) { customFsFallback(media); return false; }
  fsOrient = 'landscape';
  const rot = media.querySelector('[data-fsrot]');
  if (rot) rot.hidden = false;
  syncRotBtn(media);
  clearTimeout(fsPendingTimer);
  fsPending = media;
  fsPendingTimer = setTimeout(() => {
    // the request neither entered fullscreen nor rejected: treat element fullscreen as unavailable
    if (fsPending === media && fsElement() !== media) customFsFallback(media);
  }, 900);
  let ret;
  try {
    ret = req.call(media, { navigationUI: 'hide' });
  } catch (err) {
    customFsFallback(media);
    return false;
  }
  Promise.resolve(ret).then(
    () => { if (fsElement() === media) settleFsEntry(media); },
    () => customFsFallback(media),
  );
  return true;
}
function bindFsBar(media) {
  const rot = media.querySelector('[data-fsrot]');
  const exit = media.querySelector('[data-fsexit]');
  const enter = media.querySelector('[data-fsenter]');
  rot?.addEventListener('click', (e) => {
    e.stopPropagation();
    const next = fsOrient === 'landscape' ? 'portrait' : 'landscape';
    lockOrientation(next).then(() => { fsOrient = next; syncRotBtn(media); }).catch(() => { rot.hidden = true; });
  });
  exit?.addEventListener('click', (e) => {
    e.stopPropagation();
    const leave = document.exitFullscreen || document.webkitExitFullscreen;
    if (leave && fsElement()) Promise.resolve(leave.call(document)).catch(() => {});
  });
  enter?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    videoFullscreen(media);
  });
}
// entering / leaving fullscreen and turning the screen: keep the bar state and the turn label in step
function bindVideoFullscreen() {
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(type, () => {
      const el = fsElement();
      if (el) {
        if (S.playing && el === S.playing) {
          if (fsPending === S.playing) settleFsEntry(S.playing);
          else syncFsOrient(S.playing);
        }
        return;
      }
      if (fsPending) { fsPending = null; clearTimeout(fsPendingTimer); }
      try { screen.orientation?.unlock?.(); } catch (err) { /* not supported */ }
      fsOrient = 'landscape';
      if (S.playing) syncRotBtn(S.playing);
      const card = S.playing?.closest('.card');
      if (card) setTimeout(() => card.scrollIntoView({ block: 'center', inline: 'nearest' }), 350);
    });
  }
  const onTurn = () => {
    const el = fsElement();
    if (el && S.playing && el === S.playing) syncFsOrient(S.playing);
  };
  window.addEventListener('orientationchange', onTurn);
  if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', onTurn);
}
function play(media) {
  const cardEl = media.closest('.card');
  const id = cardEl.dataset.id;
  const v = BY_ID.get(id);
  stopPlaying();
  markWatched(id);
  media.dataset.html = media.innerHTML;
  media.classList.add('playing', 'loading');
  cardEl.classList.add('is-playing');
  const cards = [...document.querySelectorAll('#view .card')];
  const idx = cards.indexOf(cardEl);
  const prevBtn = cardEl.querySelector('[data-playstep="-1"]');
  const nextBtn = cardEl.querySelector('[data-playstep="1"]');
  if (prevBtn) prevBtn.disabled = idx <= 0;
  if (nextBtn) nextBtn.disabled = idx < 0 || idx >= cards.length - 1;
  const customFs = useCustomFs();
  media.innerHTML = `<span class="spin" aria-hidden="true"></span>${customFs ? FS_BAR + FS_ENTER : ''}<iframe src="${embedSrc(id, customFs)}" title="YouTube 영상: ${esc(v ? v.t : '')}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  const frame = media.querySelector('iframe');
  frame.addEventListener('load', () => media.classList.remove('loading'), { once: true });
  frame.focus({ preventScroll: true });
  S.playing = media;
  bindFsBar(media);
  if (customFs) videoFullscreen(media);
}
function openInApp(e, a) {
  if (!IS_IOS) return;
  const id = a.dataset.app;
  let timer = setTimeout(() => {
    if (document.visibilityState === 'visible') location.href = webUrl(id);
  }, 1600);
  const cancel = () => {
    if (document.visibilityState === 'hidden') {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', cancel);
    }
  };
  document.addEventListener('visibilitychange', cancel);
}

/* ------------------------------------------------------------ zoom lock */
// 모바일에서 손가락으로 확대·축소하지 못하게 합니다(운영자 결정). 대신 글자는 확대 없이 읽히는 크기로 둡니다.
// iOS Safari는 viewport 설정(user-scalable=no)을 무시하므로 두 손가락 제스처 자체를 막습니다.
function lockZoom() {
  const stop = (e) => e.preventDefault();
  document.addEventListener('gesturestart', stop, { passive: false });
  document.addEventListener('gesturechange', stop, { passive: false });
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1) e.preventDefault();
  }, { passive: false });
}

/* ------------------------------------------------------------ feedback (의견 보내기) */
// 의견은 운영자의 Google 설문지로 전송되고, 응답은 연결된 Google 스프레드시트에 한 줄씩 쌓입니다.
// action: 설문지 주소의 .../viewform 을 .../formResponse 로 바꾼 것. fields: 질문별 entry 번호.
// action 이 비어 있으면 의견 보내기 버튼을 숨깁니다.
const FEEDBACK = {
  action: 'https://docs.google.com/forms/d/e/1FAIpQLSfT0hLztIY4mhMz3xWkL6_c-i72BmKPhqc4uKxXCA7pIh9ugQ/formResponse',
  fields: { type: '1423328377', body: '405467950', contact: '1055389040', page: '895461424', device: '1119908743' },
};
const REPORT_GAP_MS = 20 * 1000; // 연속 전송 방지

function deviceInfo() {
  const os = IS_IOS ? 'iOS' : IS_ANDROID ? 'Android' : /Windows/i.test(UA) ? 'Windows' : /Mac OS X/i.test(UA) ? 'macOS' : 'PC';
  const br = /KAKAOTALK/i.test(UA) ? 'KakaoTalk 인앱' : /NAVER/i.test(UA) ? 'NAVER 인앱' : /SamsungBrowser/i.test(UA) ? 'Samsung Internet'
    : /Edg\//.test(UA) ? 'Edge' : /Firefox|FxiOS/i.test(UA) ? 'Firefox' : /CriOS|Chrome/i.test(UA) ? 'Chrome' : /Safari/i.test(UA) ? 'Safari' : '기타';
  const ver = (document.querySelector('script[src*="app.js"]')?.getAttribute('src') || '').split('v=')[1] || '';
  return `${os} · ${br} · ${innerWidth}x${innerHeight} · ${document.documentElement.getAttribute('data-theme')} · app v${ver}`;
}
function reportMsg(text) {
  $('#report .report-msg').textContent = text;
}
function bodyError(text) {
  const ta = $('#report textarea');
  $('#report-body-err').textContent = text;
  if (text) ta.setAttribute('aria-invalid', 'true');
  else ta.removeAttribute('aria-invalid');
}
function openReport() {
  const dlg = $('#report');
  reportMsg('');
  bodyError('');
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
  // phones: no keyboard yet, so the choice of type stays in sight
  const first = IS_MOBILE ? $('#report-title') : dlg.querySelector('textarea');
  setTimeout(() => first.focus({ preventScroll: true }), 50);
}
function closeReport() {
  const dlg = $('#report');
  if (typeof dlg.close === 'function') dlg.close();
  else dlg.removeAttribute('open');
}
async function sendReport(form) {
  const body = form.body.value.trim();
  if (body.length < 5) {
    bodyError(body ? '5자 이상 적어 주세요.' : '내용을 적어 주세요.');
    form.body.focus();
    return;
  }
  const done = () => {
    form.reset();
    closeReport();
    toast('보내 주셔서 고마워요! 확인 후 반영할게요');
  };
  if (form.website.value) return done(); // 자동 입력 프로그램(스팸)
  if (!FEEDBACK.action) {
    reportMsg('아직 접수 창구가 연결되지 않았어요. 잠시 후 다시 시도해 주세요.');
    return;
  }
  const last = Number(localStorage.getItem('reportAt') || 0);
  if (Date.now() - last < REPORT_GAP_MS) {
    reportMsg('방금 보내 주셨어요. 20초쯤 뒤에 다시 보내 주세요.');
    return;
  }
  const values = {
    type: form.type.value,
    body,
    contact: form.contact.value.trim(),
    page: location.origin + location.pathname + location.hash,
    device: deviceInfo(),
  };
  const data = new URLSearchParams();
  for (const [k, entry] of Object.entries(FEEDBACK.fields)) if (entry) data.append(`entry.${entry}`, values[k]);
  const btn = form.querySelector('[type="submit"]');
  btn.disabled = true;
  reportMsg('');
  btn.textContent = '보내는 중…';
  try {
    // Google 설문지는 다른 사이트에 응답 내용을 돌려주지 않으므로(no-cors) 네트워크 오류만 확인합니다.
    await fetch(FEEDBACK.action, { method: 'POST', mode: 'no-cors', body: data });
    localStorage.setItem('reportAt', String(Date.now()));
    done();
  } catch (err) {
    reportMsg('보내지 못했어요. 인터넷 연결을 확인하고 다시 보내 주세요. 적은 내용은 그대로 있어요.');
  } finally {
    btn.disabled = false;
    btn.textContent = '보내기';
  }
}
function bindReport() {
  const dlg = $('#report');
  $('#report-btn').hidden = !FEEDBACK.action;
  const bugToggle = $('#bug-toggle');
  if (bugToggle) bugToggle.hidden = !FEEDBACK.action;
  $('#report-btn').addEventListener('click', openReport);
  bugToggle?.addEventListener('click', () => {
    closePopover();
    openReport();
  });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) closeReport(); // 바깥 영역 · 닫기 버튼
  });
  dlg.querySelector('textarea').addEventListener('input', () => bodyError(''));
  $('#report-form').addEventListener('submit', (e) => {
    e.preventDefault();
    sendReport(e.target);
  });
}

/* ------------------------------------------------------------ share */
// 카카오 developers 앱의 [JavaScript 키] (웹페이지에 공개되는 키이며, 앱에 등록한 도메인에서만 작동합니다).
// 비워 두면 휴대폰에서는 기기 공유 창(카카오톡 선택 가능), PC에서는 링크 복사로 대신합니다.
const KAKAO_JS_KEY = '2829ee32b3fd19a2daf6278b26694ef1';
const KAKAO_SDK = {
  src: 'https://t1.kakaocdn.net/kakao_js_sdk/2.8.5/kakao.min.js',
  integrity: 'sha384-v6JKY3z4FUkWq21oZDHZe74YvuPk/WUrVLrDHTBojHXClOSa3iXy7sCXPY1jkFbj',
};
let kakaoLoading = null;
let toastTimer = null;
let SHARE_FOR = null; // a video id when a card's share button opened the menu; null for the page
let SHARE_TRIGGER = null;
let OPEN_POPOVER = null; // { menu, trigger } — the dark popover currently open (share or menu)

function shareContext() {
  if (S.view === 'tournaments' && S.tn) {
    const info = tileInfo(S.tn);
    if (info) return [info.name, info.tourLabel, S.year && S.year !== 'all' ? S.year : ''].filter(Boolean).join(' ');
  }
  if (S.view === 'players' && S.sel.length) return S.sel.map((id) => P[id]?.n).filter(Boolean).join(' vs ');
  const search = [S.tq.trim(), S.pq.trim()];
  if (S.view === 'popular') {
    const p = PERIODS.find(([k]) => k === S.period);
    return ['인기 하이라이트', p ? p[1] : '', ...search].filter(Boolean).join(' · ');
  }
  return search.filter(Boolean).join(' · ');
}
// 공유 링크는 어느 주소(github.io / pages.dev)에서 열었든 항상 대표 주소로 나가게 함
const SITE_URL = 'https://tennistv.pages.dev/';
function shareData() {
  const page = SITE_URL;
  const v = SHARE_FOR && BY_ID.get(SHARE_FOR);
  if (v) {
    const ctx = matchLabel(v) || v.t;
    return {
      ctx,
      url: `${page}#latest?v=${encodeURIComponent(v.id)}`,
      image: `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`, imageW: 480, imageH: 360,
      title: `${ctx} — Tennis Highlights`,
      text: '테니스 하이라이트 영상',
    };
  }
  const ctx = shareContext();
  return {
    ctx,
    url: page + location.hash,
    image: new URL('og.png?v=3', page).href, imageW: 1200, imageH: 630,
    title: ctx ? `${ctx} — Tennis Highlights` : 'Tennis Highlights',
    text: ctx ? `${ctx} 테니스 하이라이트 모음` : '투어 · 그랜드슬램 테니스 하이라이트를 대회별 · 선수별로 모아 보기',
  };
}
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    toastTimer = setTimeout(() => { el.hidden = true; }, 250);
  }, 2800);
}
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) { /* fall back below */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
  ta.remove();
  return ok;
}
function loadKakao() {
  if (!KAKAO_JS_KEY) return Promise.resolve(null);
  kakaoLoading ||= new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = KAKAO_SDK.src;
    s.integrity = KAKAO_SDK.integrity;
    s.crossOrigin = 'anonymous';
    s.async = true;
    s.onload = () => {
      try {
        if (!window.Kakao.isInitialized()) window.Kakao.init(KAKAO_JS_KEY);
        resolve(window.Kakao);
      } catch (err) { resolve(null); }
    };
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
  return kakaoLoading;
}
function kakaoSend(d) {
  const K = window.Kakao;
  if (!K || !K.Share || !K.isInitialized()) return false;
  const link = { mobileWebUrl: d.url, webUrl: d.url };
  K.Share.sendDefault({
    objectType: 'feed',
    content: { title: d.title, description: d.text, imageUrl: d.image, imageWidth: d.imageW, imageHeight: d.imageH, link },
    buttons: [{ title: '하이라이트 보기', link }],
  });
  return true;
}
async function nativeShare(d) {
  try {
    await navigator.share({ title: d.title, text: d.text, url: d.url });
  } catch (err) { /* closed by the user */ }
}
async function shareTo(kind) {
  const d = shareData();
  if (kind === 'copy') {
    toast(await copyText(d.url) ? '링크를 복사했어요' : '복사하지 못했어요. 주소창의 주소를 복사해 주세요');
  } else if (kind === 'kakao') {
    if (KAKAO_JS_KEY && (kakaoSend(d) || (await loadKakao() && kakaoSend(d)))) return;
    if (IS_MOBILE && navigator.share) return nativeShare(d);
    toast(await copyText(d.url) ? '링크를 복사했어요. 카카오톡 대화창에 붙여넣어 보내세요' : '복사하지 못했어요. 주소창의 주소를 복사해 주세요');
  } else if (kind === 'sms') {
    location.href = `sms:${IS_IOS ? '&' : '?'}body=${encodeURIComponent(`${d.title}\n${d.url}`)}`;
  } else if (kind === 'mail') {
    location.href = `mailto:?subject=${encodeURIComponent(d.title)}&body=${encodeURIComponent(`${d.text}\n${d.url}`)}`;
  } else if (kind === 'more') {
    await nativeShare(d);
  }
}
// the popover sits under the button that opened it, kept inside the screen
function placePopover(menu, trigger) {
  const r = trigger.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  const left = Math.min(Math.max(8, r.right - w), innerWidth - w - 8);
  let top = r.bottom + 8;
  if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 8);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}
function openPopover(menu, trigger) {
  if (OPEN_POPOVER) closePopover();
  menu.hidden = false;
  trigger?.setAttribute('aria-expanded', 'true');
  OPEN_POPOVER = { menu, trigger };
  placePopover(menu, trigger);
  menu.querySelector('button:not([hidden])')?.focus({ preventScroll: true });
}
function closePopover({ refocus = false } = {}) {
  if (!OPEN_POPOVER) return;
  const { menu, trigger } = OPEN_POPOVER;
  OPEN_POPOVER = null;
  menu.hidden = true;
  trigger?.setAttribute('aria-expanded', 'false');
  if (refocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
}
function toggleShareMenu(force, trigger = $('#share-btn'), vid = null) {
  const menu = $('#share-menu');
  const isOpen = OPEN_POPOVER?.menu === menu && SHARE_TRIGGER === trigger;
  const open = force ?? !isOpen;
  if (!open) {
    if (isOpen) closePopover({ refocus: true });
    return;
  }
  if (OPEN_POPOVER) closePopover();
  SHARE_FOR = vid;
  SHARE_TRIGGER = trigger;
  const { ctx } = shareData();
  $('#share-what').textContent = ctx ? ` · ${ctx}` : '';
  loadKakao();
  openPopover(menu, trigger);
}
function closeShareMenu({ refocus = false } = {}) {
  if (OPEN_POPOVER?.menu === $('#share-menu')) closePopover({ refocus });
}
function toggleMoreMenu(force, trigger = $('#more-btn')) {
  const menu = $('#more-menu');
  const isOpen = OPEN_POPOVER?.menu === menu;
  const open = force ?? !isOpen;
  if (!open) {
    if (isOpen) closePopover({ refocus: true });
    return;
  }
  openPopover(menu, trigger);
}
function bindShare() {
  $('[data-share="sms"]').hidden = !IS_MOBILE;
  $('[data-share="more"]').hidden = !navigator.share;
  $('#share-btn').addEventListener('click', (e) => toggleShareMenu(undefined, e.currentTarget, null));
  $('#share-menu').addEventListener('click', (e) => {
    const b = e.target.closest('[data-share]');
    if (!b) return;
    const kind = b.dataset.share;
    closeShareMenu();
    shareTo(kind);
  });
  $('#more-btn').addEventListener('click', (e) => toggleMoreMenu(undefined, e.currentTarget));
  for (const menu of [$('#share-menu'), $('#more-menu')]) {
    menu.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = [...menu.querySelectorAll('button:not([hidden])')];
      const i = items.indexOf(document.activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    });
  }
  document.addEventListener('click', (e) => {
    if (!OPEN_POPOVER) return;
    if (e.target.closest('.popover-menu, #share-btn, #more-btn, [data-sharev]')) return;
    closePopover();
  });
  addEventListener('scroll', () => { if (OPEN_POPOVER) closePopover(); }, { passive: true });
  addEventListener('resize', () => { if (OPEN_POPOVER) closePopover(); });
}

/* ------------------------------------------------------------ lists */
function fillLists() {
  const tOpts = new Set();
  for (const t of Object.values(T)) {
    tOpts.add(t.n);
    const ko = (t.al || []).find((a) => /[가-힣]/.test(a));
    if (ko) tOpts.add(ko);
  }
  $('#dl-tournaments').innerHTML = [...tOpts].map((o) => `<option value="${esc(o)}"></option>`).join('');
  const ps = Object.values(P).filter((p) => p._cnt).sort((a, b) => (a.r || 9999) - (b.r || 9999) || b._cnt - a._cnt).slice(0, 400);
  $('#dl-players').innerHTML = ps.map((p) => `<option value="${esc(p.n)}">${esc((p.ko || [])[0] || '')}</option>`).join('');
  const chSel = $('#f-ch');
  const cur = chSel.value;
  chSel.innerHTML = '<option value="all">채널 전체</option><option value="ko">한국어 중계 (tvN · ENA)</option>' +
    Object.entries(CH).map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('');
  chSel.value = cur || 'all';
}

/* ------------------------------------------------------------ theme */
function syncThemeButton() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const label = dark ? '라이트 모드로 전환' : '다크 모드로 전환';
  const btn = $('#theme-toggle');
  if (!btn) return;
  const text = $('#theme-toggle-label');
  if (text) text.textContent = label;
  btn.setAttribute('aria-label', label);
  btn.title = label;
}
function setTheme(next, save) {
  document.documentElement.setAttribute('data-theme', next);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', next === 'dark' ? '#070914' : '#141833');
  if (save) try { localStorage.setItem('theme', next); } catch (err) { /* private mode */ }
  syncThemeButton();
}

/* ------------------------------------------------------------ menu settings: embed, push, install */
const INSTALL_HIDDEN_KEY = 'ttv:installBannerHidden';
const INSTALLED_KEY = 'ttv:installed';
const PUSH_KEY = 'ttv:push';
function syncEmbedUI() {
  $('#embed-toggle-btn')?.setAttribute('aria-checked', String(document.body.classList.contains('embed')));
}
function setEmbed(on, save = true) {
  document.body.classList.toggle('embed', on);
  if (save) try { localStorage.setItem('embed', on ? '1' : '0'); } catch (err) { /* private mode */ }
  if (!on) stopPlaying();
  syncEmbedUI();
  if (on && save) {
    let hinted = '';
    try { hinted = localStorage.getItem('embedHint') || ''; } catch (err) { /* private mode */ }
    if (!hinted) {
      toast('이제 썸네일을 누르면 이 페이지에서 바로 재생돼요');
      try { localStorage.setItem('embedHint', '1'); } catch (err) { /* private mode */ }
    }
  }
}
function pushOn() {
  if (!('Notification' in window)) return false;
  try { return Notification.permission === 'granted' && localStorage.getItem(PUSH_KEY) === '1'; } catch (err) { return false; }
}
function syncPushUI() {
  $('#push-toggle')?.setAttribute('aria-checked', String(pushOn()));
}
async function showLocalNotification(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  try {
    if (navigator.serviceWorker) {
      const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 1500))]);
      if (reg?.showNotification) {
        await reg.showNotification(title, { body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: 'ttv-new', data: { url: '/' } });
        return true;
      }
    }
    new Notification(title, { body, icon: '/icons/icon-192.png' });
    return true;
  } catch (err) { return false; }
}
async function togglePush() {
  const btn = $('#push-toggle');
  if (pushOn()) {
    try { localStorage.setItem(PUSH_KEY, '0'); } catch (err) { /* private mode */ }
    syncPushUI();
    toast('새 영상 푸시알림을 껐어요');
    return;
  }
  if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않아요'); return; }
  if (IS_IOS && !isStandalone()) { toast('iPhone은 홈 화면에 앱으로 설치한 뒤에 알림을 켤 수 있어요'); return; }
  let perm = Notification.permission;
  if (perm === 'default') {
    btn?.setAttribute('aria-busy', 'true');
    try { perm = await Notification.requestPermission(); } catch (err) { perm = 'denied'; }
    btn?.removeAttribute('aria-busy');
  }
  if (perm !== 'granted') {
    toast(perm === 'denied' ? '알림 권한이 차단되어 있어요. 브라우저 설정에서 허용으로 바꿔 주세요' : '알림 권한이 허용되지 않아 켜지 못했어요');
    syncPushUI();
    return;
  }
  try { localStorage.setItem(PUSH_KEY, '1'); } catch (err) { /* private mode */ }
  syncPushUI();
  toast('새 영상 알림을 켰어요. 사이트를 열었을 때 새 영상이 있으면 브라우저 알림으로 알려드려요');
}
// a static page has no push server: when the visitor opens the page and new videos are waiting, tell them locally
function maybeNotifyNew() {
  if (!pushOn() || !S.meta) return;
  const n = newCount();
  if (!n) return;
  let last = '';
  try { last = localStorage.getItem('ttv:pushNotified') || ''; } catch (err) { /* private mode */ }
  if (last === S.meta.updated) return;
  showLocalNotification('Tennis Highlights 새 영상', `새 테니스 하이라이트 ${num(n)}개가 올라왔어요`).then((ok) => {
    if (ok) try { localStorage.setItem('ttv:pushNotified', S.meta.updated); } catch (err) { /* private mode */ }
  });
}
// beforeinstallprompt may already have fired before app.js ran: the head inline script stores it here
let deferredInstall = window.__deferredInstallPrompt || null;
const IS_KAKAO_INAPP = /KAKAOTALK/i.test(UA);
const IS_NAVER_INAPP = /NAVER/i.test(UA);
function isStandalone() {
  return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches || window.navigator.standalone === true;
}
function currentInstallPrompt() {
  return deferredInstall || window.__deferredInstallPrompt || null;
}
function installBannerAllowed() {
  if (isStandalone()) return false;
  try {
    if (localStorage.getItem(INSTALLED_KEY) === '1') return false;
    if (localStorage.getItem(INSTALL_HIDDEN_KEY) === '1') return false;
  } catch (err) { /* private mode */ }
  return true;
}
function openExternalChrome() {
  const cleanUrl = location.href.replace(/^https?:\/\//i, '');
  location.href = 'intent://' + cleanUrl + '#Intent;scheme=https;package=com.android.chrome;end';
}
function syncInstallBanner() {
  const el = $('#install-banner');
  if (!el) return;
  if (!installBannerAllowed()) { el.hidden = true; return; }
  const text = $('#install-text');
  const action = $('#install-action');
  if (currentInstallPrompt()) {
    if (text) text.textContent = '홈 화면에 추가해 앱처럼 보세요';
    if (action) action.textContent = '앱 설치';
    el.hidden = false;
  } else if (IS_ANDROID && IS_KAKAO_INAPP) {
    if (text) text.textContent = 'Chrome에서 앱으로 바로 설치하세요';
    if (action) action.textContent = 'Chrome 열기';
    el.hidden = false;
  } else if (IS_ANDROID || IS_IOS) {
    if (text) text.textContent = '홈 화면에 추가해 앱처럼 보세요';
    if (action) action.textContent = '설치 방법';
    el.hidden = false;
  } else {
    // desktop: only offer install while the browser has handed us a native prompt
    el.hidden = true;
  }
}
function describeInstall() {
  if (IS_IOS) {
    return {
      desc: 'Safari의 공유 버튼을 눌러 홈 화면에 추가하면 앱처럼 열 수 있어요.',
      steps: ['Safari 하단(또는 상단)의 공유 버튼을 누릅니다.', '목록을 내려 “홈 화면에 추가”를 선택합니다.', '오른쪽 위 “추가”를 누르면 홈 화면에 아이콘이 생깁니다.'],
    };
  }
  if (IS_ANDROID) {
    if (/KAKAOTALK|NAVER/i.test(UA)) {
      return {
        desc: '지금 브라우저에서는 설치가 제한돼요. Chrome으로 열면 앱처럼 설치할 수 있어요.',
        steps: ['아래 “Chrome에서 열기” 버튼을 누르거나, 오른쪽 위 메뉴에서 “다른 브라우저에서 열기” → Chrome을 선택합니다.', 'Chrome에서 상단 “앱 설치” 버튼 또는 ⋮ 메뉴 → “앱 설치”를 누릅니다.', '“설치”를 누르면 홈 화면에 추가됩니다.'],
      };
    }
    if (/SamsungBrowser/i.test(UA)) {
      return {
        desc: 'Samsung Internet 메뉴에서 홈 화면에 추가할 수 있어요.',
        steps: ['오른쪽 아래 ≡ 메뉴를 누릅니다.', '“홈 화면에 추가”를 누릅니다.', '“추가”를 눌러 완료합니다.'],
      };
    }
    return {
      desc: 'Chrome 메뉴에서 앱처럼 설치할 수 있어요.',
      steps: ['오른쪽 위 ⋮ 메뉴를 누릅니다.', '“앱 설치” 또는 “홈 화면에 추가”를 누릅니다.', '“설치”를 눌러 완료합니다.'],
    };
  }
  return {
    desc: '브라우저의 설치 기능으로 홈 화면이나 바탕화면에 앱처럼 추가할 수 있어요.',
    steps: ['주소창 오른쪽의 설치 아이콘을 누르거나 브라우저 메뉴를 엽니다.', 'Chrome·Edge는 “앱 설치”, Safari는 “홈 화면에 추가”를 선택합니다.'],
  };
}
function openInstallModal() {
  const dlg = $('#install-modal');
  if (!dlg) return;
  const info = describeInstall();
  $('#install-desc').textContent = info.desc;
  $('#install-steps').innerHTML = info.steps.map((x) => `<li>${esc(x)}</li>`).join('');
  const chromeBtn = $('#install-open-chrome');
  if (chromeBtn) chromeBtn.hidden = !(IS_ANDROID && (IS_KAKAO_INAPP || IS_NAVER_INAPP));
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
}
function closeInstallModal() {
  const dlg = $('#install-modal');
  if (!dlg) return;
  if (typeof dlg.close === 'function') dlg.close();
  else dlg.removeAttribute('open');
}
async function promptInstall() {
  const ev = currentInstallPrompt();
  if (!ev) { openInstallModal(); return; }
  deferredInstall = null;
  window.__deferredInstallPrompt = null;
  try {
    ev.prompt();
    const r = await ev.userChoice.catch(() => null);
    if (r && r.outcome === 'accepted') {
      try { localStorage.setItem(INSTALLED_KEY, '1'); } catch (err) { /* private mode */ }
      toast('앱을 설치했어요. 홈 화면에서 Tennis Highlights를 열어 보세요');
      closeInstallModal();
    }
  } catch (err) { openInstallModal(); }
  syncInstallBanner();
}
// Both install buttons (top banner and ≡ menu) run this same handler.
function startInstall() {
  if (isStandalone()) { toast('이미 앱처럼 사용 중이에요'); return; }
  if (currentInstallPrompt()) { promptInstall(); return; }
  if (IS_ANDROID && IS_KAKAO_INAPP) { openExternalChrome(); return; }
  openInstallModal();
}
function bindMoreMenu() {
  let embedSaved = false;
  try { embedSaved = localStorage.getItem('embed') === '1'; } catch (err) { /* private mode */ }
  // phones and tablets always play a tapped card here, in fullscreen: the 바로보기 setting is for computers
  document.body.classList.toggle('embed', IS_MOBILE || embedSaved);
  if (IS_MOBILE) $('#embed-toggle-btn').hidden = true;
  $('#push-toggle').addEventListener('click', togglePush);
  $('#embed-toggle-btn').addEventListener('click', () => setEmbed(!document.body.classList.contains('embed')));
  $('#theme-toggle').addEventListener('click', () => {
    setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
  });
  $('#install-menu-btn').addEventListener('click', () => { closePopover(); startInstall(); });
  $('#install-action').addEventListener('click', startInstall);
  $('#install-open-chrome')?.addEventListener('click', openExternalChrome);
  $('#install-close').addEventListener('click', () => {
    try { localStorage.setItem(INSTALL_HIDDEN_KEY, '1'); } catch (err) { /* private mode */ }
    syncInstallBanner();
  });
  const dlg = $('#install-modal');
  dlg?.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-install-close]')) closeInstallModal();
  });
  $('#install-form')?.addEventListener('submit', (e) => { e.preventDefault(); closeInstallModal(); });
  syncEmbedUI();
  syncPushUI();
  syncInstallBanner();
}

/* ------------------------------------------------------------ events */
function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}
function clearSearch() {
  $('#q-tournament').value = '';
  $('#q-player').value = '';
}
function bind() {
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (!b) return;
    const patch = { view: b.dataset.view, v: null };
    if (b.dataset.view === 'tournaments') Object.assign(patch, { tn: null, year: '', ev: 'all' });
    nav(patch, { scroll: true });
  });
  $('#find-toggle').addEventListener('click', () => {
    S.findOpen = !S.findOpen;
    renderChrome();
  });
  $('#q-tournament').addEventListener('input', debounce((e) => nav({ tq: e.target.value }, { push: false }), 180));
  $('#q-player').addEventListener('input', debounce((e) => nav({ pq: e.target.value }, { push: false }), 180));
  $('#f-tour').addEventListener('change', (e) => nav({ tour: e.target.value }, { push: false }));
  $('#f-kind').addEventListener('change', (e) => nav({ kind: e.target.value }, { push: false }));
  $('#f-ch').addEventListener('change', (e) => nav({ ch: e.target.value }, { push: false }));
  $('#f-dur').addEventListener('change', (e) => nav({ dur: e.target.value }, { push: false }));
  $('#f-full').addEventListener('change', (e) => nav({ full: e.target.checked }, { push: false }));
  $('#f-later').addEventListener('change', (e) => nav({ later: e.target.checked }, { push: false }));
  $('#f-favp').addEventListener('change', (e) => nav({ favp: e.target.checked }, { push: false }));
  $('#f-epic').addEventListener('change', (e) => nav({ epic: e.target.checked }, { push: false }));
  $('#f-kofirst').addEventListener('change', (e) => {
    S.koFirst = e.target.checked;
    try { localStorage.setItem('ttv:kofirst', S.koFirst ? '1' : '0'); } catch (err) {}
    render();
  });
  // 초기화 clears the search and filters but stays in the tournament or view the visitor is in
  $('#reset').addEventListener('click', () => {
    clearSearch();
    nav({ tq: '', pq: '', tour: 'all', kind: 'all', ch: 'all', dur: 'all', full: false, later: false, favp: false, epic: false, ev: 'all', sel: [] });
  });
  const view = $('#view');
  view.addEventListener('click', (e) => {
    // with 영상 바로 보기 on, the whole thumbnail plays the video here
    const thumb = e.target.closest('.thumb');
    if (thumb && document.body.classList.contains('embed')) {
      e.preventDefault();
      play(thumb.closest('.media'));
      return;
    }
    const el = e.target.closest('[data-stop],[data-later],[data-fav],[data-rjump],[data-playstep],[data-sharev],[data-unfocus],[data-retry],[data-pq],[data-clearq],[data-reset],[data-more],[data-tile],[data-back],[data-ev],[data-player],[data-clearsel],[data-opp],[data-oppall],[data-mgstep],[data-mgdot],[data-showall],[data-app],[data-period]');
    if (!el) return;
    if (el.hasAttribute('data-stop')) {
      const c = el.closest('.card');
      stopPlaying();
      c.querySelector('.thumb')?.focus({ preventScroll: true });
    } else if (el.dataset.later) {
      const id = el.dataset.later;
      if (LATER.has(id)) { LATER.delete(id); toast('북마크 영상에서 뺐어요'); }
      else { LATER.add(id); toast('북마크 영상에 저장했어요'); }
      saveIdSet('ttv:later', LATER);
      if (S.later) render();
      else {
        const on = LATER.has(id);
        el.classList.toggle('on', on);
        el.setAttribute('aria-pressed', String(on));
      }
    } else if (el.dataset.fav) {
      const pid = el.dataset.fav;
      if (FAV_P.has(pid)) { FAV_P.delete(pid); toast('관심 선수에서 뺐어요'); }
      else { FAV_P.add(pid); toast('관심 선수로 찜했어요'); }
      saveIdSet('ttv:favp', FAV_P);
      render();
    } else if (el.dataset.rjump) {
      const rk = el.dataset.rjump;
      const targetName = rk === 'top' ? 'Top Plays' : rk === '?' ? '라운드 정보 없음' : (ROUND_LABEL[rk] || rk);
      const hd = [...document.querySelectorAll('#view .sec-head h3, #view .sec-head')].find((h) => h.textContent.trim().startsWith(targetName));
      if (hd) scrollToEl(hd);
    } else if (el.dataset.playstep) {
      const cardEl = el.closest('.card');
      const cards = [...document.querySelectorAll('#view .card')];
      const ni = cards.indexOf(cardEl) + Number(el.dataset.playstep);
      if (ni >= 0 && ni < cards.length) {
        const target = cards[ni];
        play(target.querySelector('.media'));
        scrollToEl(target, { block: 'center' });
      }
    } else if (el.dataset.sharev) toggleShareMenu(undefined, el, el.dataset.sharev);
    else if (el.hasAttribute('data-unfocus')) nav({ v: null });
    else if (el.hasAttribute('data-retry')) {
      S.error = null;
      S.fullError = false;
      render();
      load();
    } else if (el.hasAttribute('data-pq')) {
      $('#q-player').value = el.dataset.pq;
      nav({ pq: el.dataset.pq }, { push: false });
    } else if (el.hasAttribute('data-clearq')) {
      clearSearch();
      nav({ tq: '', pq: '' }, { push: false });
    } else if (el.hasAttribute('data-reset')) $('#reset').click();
    else if (el.hasAttribute('data-opp')) toggleOpp(el);
    else if (el.hasAttribute('data-oppall')) toggleOppAll(el);
    else if (el.dataset.mgstep) {
      const g = el.closest('.mgroup');
      mgGo(g, Number(g.dataset.i || 0) + Number(el.dataset.mgstep));
    } else if (el.dataset.mgdot) mgGo(el.closest('.mgroup'), Number(el.dataset.mgdot));
    else if (el.hasAttribute('data-more')) {
      loadMore();
      observeMore();
    } else if (el.dataset.tile) nav({ tn: el.dataset.tile, year: '', ev: 'all' }, { scroll: true });
    else if (el.hasAttribute('data-back')) nav({ tn: null, year: '', ev: 'all' });
    else if (el.dataset.ev) nav({ ev: el.dataset.ev }, { push: false });
    else if (el.dataset.period) nav({ period: el.dataset.period }, { push: false });
    else if (el.dataset.player) {
      AFTER_RENDER = () => scrollToEl($('#view .sel-bar'));
      nav({ sel: toggleSel(el.dataset.player, S.sel) });
    } else if (el.hasAttribute('data-clearsel')) nav({ sel: [] });
    else if (el.dataset.showall) {
      S.showAll[el.dataset.showall] = !S.showAll[el.dataset.showall];
      render();
    } else if (el.dataset.app) {
      markWatched(el.dataset.app);
      openInApp(e, el);
    }
  });
  // iOS Safari draws :active (the pressed look) only once the page listens for touches
  document.addEventListener('touchstart', () => {}, { passive: true });
  view.addEventListener('change', (e) => {
    if (e.target.matches('[data-yearsel]')) nav({ year: e.target.value }, { push: false });
  });

  const panel = $('#update-panel');
  $('#update-chip').addEventListener('click', () => toggleUpdatePanel());
  panel.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.closest('[data-updclose]')) {
      toggleUpdatePanel(false);
      $('#update-chip').focus({ preventScroll: true });
      return;
    }
    const a = e.target.closest('[data-reveal]');
    if (a) {
      e.preventDefault();
      revealCard(a.dataset.reveal);
    }
  });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !e.target.closest('#update-chip')) toggleUpdatePanel(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (OPEN_POPOVER) closePopover({ refocus: true });
    else if (!panel.hidden) {
      toggleUpdatePanel(false);
      $('#update-chip').focus({ preventScroll: true });
    }
  });
  bindMatchGroups();
  bindShare();
  bindReport();
  bindMoreMenu();
  lockZoom();
  syncThemeButton();
  // no theme picked here: follow the phone's light/dark setting as it changes
  matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', (e) => {
    let saved = null;
    try { saved = localStorage.getItem('theme'); } catch (err) { /* private mode */ }
    if (!saved) setTheme(e.matches ? 'light' : 'dark', false);
  });
  window.addEventListener('hashchange', () => {
    parseHash();
    // back/forward: the fields show what the page shows, even if one of them has focus
    $('#q-tournament').value = S.tq;
    $('#q-player').value = S.pq;
    S.limit = PAGE;
    render();
  });
  $('#refresh-btn').addEventListener('click', () => {
    $('#refresh-bar').hidden = true;
    load();
  });
  $('#refresh-x').addEventListener('click', () => { $('#refresh-bar').hidden = true; });
}
function bindMatchGroups() {
  const view = $('#view');
  // phones: a tap on a side card of a carousel brings it to the front instead of opening it
  view.addEventListener('click', (e) => {
    const slide = e.target.closest('.mg-track > .slide');
    if (!slide || !PHONE_MQ.matches || slide.classList.contains('is-active')) return;
    e.preventDefault();
    e.stopPropagation();
    mgGo(slide.closest('.mgroup'), [...slide.parentElement.children].indexOf(slide));
  }, true);
  let frame = 0;
  const dirty = new Set();
  view.addEventListener('scroll', (e) => {
    if (!e.target.classList?.contains('mg-track')) return;
    dirty.add(e.target.parentElement);
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      for (const g of dirty) if (g.isConnected) mgSync(g);
      dirty.clear();
    });
  }, { capture: true, passive: true });
  let timer = 0;
  const relayout = () => {
    if (isFullscreen()) return;
    mgRecenter();
  };
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(relayout, 120);
  });
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(type, () => {
      clearTimeout(timer);
      if (!isFullscreen()) timer = setTimeout(relayout, 150);
    });
  }
}

function toggleSel(id, current) {
  const sel = [...current];
  const i = sel.indexOf(id);
  if (i >= 0) sel.splice(i, 1);
  else if (sel.length < 2) sel.push(id);
  else sel[1] = id;
  return sel;
}

/* ------------------------------------------------------------ boot */
function setData(d, partial) {
  S.data = d;
  S.partial = partial;
  prepare(d);
}
async function load() {
  try {
    const r = await fetch('data/meta.json', { cache: 'no-store' });
    if (r.status === 404) {
      S.data = { videos: [] };
      S.error = emptyState('데이터를 준비하고 있어요.', '첫 자동 업데이트가 끝나면 하이라이트가 표시돼요.');
      renderUpdateChip();
      render();
      return;
    }
    if (!r.ok) throw new Error(`meta ${r.status}`);
    S.meta = await r.json();
    initSeen();
    computeNew();
    renderUpdateChip();
    const ver = encodeURIComponent(S.meta.version || Date.now());
    // first visit of the page: the small file first, so the newest videos show while the archive loads
    if (!S.data) {
      try {
        const lr = await fetch(`data/latest.json?v=${ver}`);
        if (lr.ok) {
          setData(await lr.json(), true);
          renderUpdateChip();
          render();
        }
      } catch (err) { /* no small file: wait for the full one */ }
    }
    const d = await fetch(`data/videos.json?v=${ver}`);
    if (!d.ok) throw new Error(`videos ${d.status}`);
    const full = await d.json();
    const swap = S.partial && !!S.data;
    setData(full, false);
    S.error = null;
    S.fullError = false;
    renderUpdateChip();
    setTimeout(maybeNotifyNew, 800);
    if (swap && S.playing) {
      S.stale = true; // a video is playing: switch to the full list on the next change instead of now
      return;
    }
    const y = scrollY;
    render();
    if (swap) window.scrollTo(0, y);
    return;
  } catch (err) {
    console.error(err);
    if (S.data && S.partial) S.fullError = true;
    else if (!S.data) S.error = errorState();
    else toast('새 영상을 불러오지 못했어요. 잠시 후 다시 시도해 주세요');
  }
  render();
}

parseHash();
// a shared link that searches or filters opens with the 찾기 panel showing what is applied
S.findOpen = isFiltered();
bind();
bindVideoFullscreen();
renderLastUpdate();
render();
load();
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') {
    markSeen();
    return;
  }
  VISIBLE_SINCE = Date.now();
  if (!S.meta) return;
  renderUpdateChip(); // 오늘 / 어제 may have changed while the page was hidden
  try {
    const m = await fetch('data/meta.json', { cache: 'no-store' }).then((r) => r.json());
    // new data: offer it instead of re-drawing under the visitor (a video may be playing)
    if (m.version && m.version !== S.meta.version) {
      $('#refresh-text').textContent = m.added ? `새 영상 ${num(m.added)}개가 들어왔어요` : '새 업데이트가 있어요';
      $('#refresh-bar').hidden = false;
    }
  } catch (err) { /* offline */ }
});

/* ------------------------------------------------------------ PWA install & double-back exit */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  window.__deferredInstallPrompt = e;
  syncInstallBanner();
});
window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  window.__deferredInstallPrompt = null;
  try { localStorage.setItem(INSTALLED_KEY, '1'); } catch (err) { /* private mode */ }
  syncInstallBanner();
  closeInstallModal();
});

let lastBackAt = 0;
let exitingApp = false;
function ensureBackGuard() {
  try {
    if (exitingApp) return;
    if (history.state && history.state.ttvGuard) return;
    if (!history.state || !history.state.ttvBase) history.replaceState({ ttvBase: true }, '', location.href);
    history.pushState({ ttvGuard: true }, '', location.href);
  } catch (e) {}
}
window.addEventListener('touchend', ensureBackGuard, { passive: true });
window.addEventListener('click', ensureBackGuard);
window.addEventListener('keydown', ensureBackGuard);
window.addEventListener('popstate', (e) => {
  if (exitingApp) return;
  if (OPEN_POPOVER) {
    closePopover();
    try { history.forward(); } catch (err) {}
    return;
  }
  if (S.playing) {
    stopPlaying();
    try { history.forward(); } catch (err) {}
    return;
  }
  if (!e.state || !e.state.ttvGuard) {
    const now = Date.now();
    if (now - lastBackAt < 2000) {
      exitingApp = true;
      try { history.back(); } catch (err) {}
      return;
    }
    lastBackAt = now;
    toast('뒤로 버튼을 한 번 더 누르시면 종료됩니다.');
    try { history.forward(); } catch (err) {}
    setTimeout(() => { if (!exitingApp && (!history.state || !history.state.ttvGuard)) ensureBackGuard(); }, 60);
  }
});
addEventListener('pagehide', markSeen);
