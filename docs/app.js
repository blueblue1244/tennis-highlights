'use strict';
/* Tennis Highlights — static front-end. Data: data/meta.json + data/videos.json (built by scripts/sync.py). */

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = (s) => String(s || '')
  .replace(/[^가-힣㄰-㆏]+/g, (m) => m.normalize('NFKD').replace(/[̀-ͯ]/g, ''))
  .replace(/[łŁ]/g, 'l').toLowerCase();
const squash = (s) => fold(s).replace(/[\s.\-'’_]/g, '');

const ROUND_LABEL = { F: 'Final', SF: 'SF', QF: 'QF', R16: 'R16', R32: 'R32', R64: 'R64', R128: 'R128',
  '4R': 'R4', '3R': 'R3', '2R': 'R2', '1R': 'R1', RR: 'RR', Q: 'Q', BR: 'Bronze' };
const ROUND_TITLE = { F: 'Final 결승', SF: 'Semifinal 준결승', QF: 'Quarterfinal 8강', R16: 'Round of 16', R32: 'Round of 32',
  R64: 'Round of 64', R128: 'Round of 128', RR: 'Round Robin 조별리그', Q: 'Qualifying 예선', BR: 'Bronze medal match' };
const ROUND_ORDER = { F: 0, BR: 0.5, SF: 1, QF: 2, R16: 3, '4R': 3, R32: 4, '3R': 4, R64: 5, '2R': 5, R128: 6, '1R': 6, RR: 7, Q: 9 };
const GROUPS = [
  ['GS', 'Grand Slam'], ['ATP1000', 'ATP Masters 1000'], ['WTA1000', 'WTA 1000'], ['ATP500', 'ATP 500'], ['WTA500', 'WTA 500'],
  ['FINALS', 'Finals'], ['TEAM', 'Team Events & Olympics'], ['ATP250', 'ATP 250'], ['WTA250', 'WTA 250'],
  ['CH', 'Challenger · ITF'], ['EXH', 'Exhibitions'], ['OTHER', '기타 · 대회 미분류'],
];
const GROUP_LABEL = Object.fromEntries(GROUPS);
const TIER_WORDS = {
  GS: 'grandslam 그랜드슬램 메이저 major', 1000: 'masters 마스터스 1000', 500: '500', 250: '250',
  FINALS: 'finals 파이널스', TEAM: 'team 팀 단체전', EXH: 'exhibition 이벤트 시범', CH: 'challenger 챌린저', ITF: 'itf',
};
const KO_CH = ['tvn', 'ena'];
const PAGE = 48;
const VIEWS = ['latest', 'tournaments', 'players', 'popular'];
// 인기순: videos uploaded within the period, most viewed first ([key, label, days])
const PERIODS = [['1w', '최근 1주', 7], ['1m', '최근 1개월', 30], ['1y', '최근 1년', 365], ['all', '전체', 0]];

const UA = navigator.userAgent;
const IS_ANDROID = /Android/i.test(UA);
const IS_IOS = /iPhone|iPad|iPod/i.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_MOBILE = IS_ANDROID || IS_IOS;

const S = {
  meta: null, data: null, error: null,
  view: 'latest', tn: null, sel: [], tq: '', pq: '', tour: 'all', kind: 'all', ch: 'all', year: 'all', ev: 'all', period: 'all',
  limit: PAGE, showAll: { atp: false, wta: false, etc: false }, playing: null,
  oppOpen: null, // id of the single selected player whose opponent picker is expanded
};
let P = {}, T = {}, CH = {}, VIDEOS = [], BY_ID = new Map(), TOP5 = new Map();

/* ------------------------------------------------------------ formatting */
const kstParts = (iso, opts) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', ...opts }).formatToParts(new Date(iso))
  .reduce((o, p) => (o[p.type] = p.value, o), {});
function fmtDate(iso) {
  const p = kstParts(iso, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return `${p.year}.${p.month}.${p.day}`;
}
function fmtDateTime(iso) {
  const p = kstParts(iso, { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${p.month}월 ${p.day}일(${p.weekday}) ${p.hour}:${p.minute}`;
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
  S.sel = S.sel.filter((id) => P[id]);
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
  return terms.slice(0, 2).map((t) => ({ ids: playersMatching(t) || new Set(), q: squash(t) }));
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
    if (S.kind === 'full' && !v.full) return false;
    if (S.ch === 'ko' ? !KO_CH.includes(v.ch) : (S.ch !== 'all' && v.ch !== S.ch)) return false;
    if (tq) {
      if (tq.year && v.yr !== tq.year) return false;
      if (tq.text && !(v.tn && T[v.tn] && T[v.tn]._q.includes(tq.text))) return false;
    }
    if (pq && !matchPlayers(v, pq)) return false;
    return true;
  };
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
  if (S.ch !== 'all') q.set('ch', S.ch);
  if (S.view === 'popular' && S.period !== 'all') q.set('pd', S.period);
  if (S.view === 'tournaments' && S.tn) {
    if (S.year !== 'all') q.set('y', S.year);
    if (S.ev !== 'all') q.set('ev', S.ev);
  }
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
  S.ch = q.get('ch') || 'all';
  S.year = q.get('y') || 'all';
  S.ev = q.get('ev') || 'all';
  S.period = PERIODS.some(([k]) => k === q.get('pd')) ? q.get('pd') : 'all';
}
function nav(patch, { push = true, scroll = false } = {}) {
  if ('sel' in patch) S.oppOpen = null; // a new selection starts with the opponent picker folded
  Object.assign(S, patch);
  S.limit = PAGE;
  const h = buildHash();
  if (push && h !== location.hash) {
    location.hash = h;
  } else {
    history.replaceState(null, '', h);
    render();
  }
  if (scroll) window.scrollTo({ top: 0 });
}

/* ------------------------------------------------------------ cards */
function nameHtml(pid) {
  const p = P[pid];
  if (!p) return '';
  const top = isTop5(pid);
  return `<span class="who">${top ? `<b class="rk" title="${top.tour.toUpperCase()} 랭킹 ${top.rank}위">#${top.rank}</b>` : ''}${esc(p.s)}</span>`;
}
function sideHtml(ids, raw, sep = '/') {
  const parts = (ids || []).map(nameHtml);
  if (raw) for (const r of raw.split('/')) parts.push(`<span class="who raw" title="선수 사전에 없는 이름">${esc(r)}</span>`);
  return parts.join(`<span class="pair-sep">${sep}</span>`);
}
function playersLine(v) {
  if (v.k === 't') {
    const who = (v.a || []).map(nameHtml).join(' ');
    return `<span class="tp">Top Plays</span>${who}`;
  }
  if (v.mu) return `<span class="tp">Multi</span>${sideHtml(v.a, null, '·')}`;
  const left = sideHtml(v.a, v.xa), right = sideHtml(v.b, v.xb);
  if (left && right) return `${left}<span class="vs">vs</span>${right}`;
  if (left || right) return left || right;
  return `<span class="muted">${esc(CH[v.ch] || '')}</span>`;
}
function sideText(ids, raw) {
  return [...(ids || []).map((x) => P[x]?.s).filter(Boolean), ...(raw ? raw.split('/') : [])].join('/');
}
function evTag(v) {
  if (v.k === 't') return '';
  if (v.ev === 'X') return 'Mixed';
  if (v.ev === 'D') return v.tour === 'wta' ? 'WTA Doubles' : v.tour === 'atp' ? 'ATP Doubles' : 'Doubles';
  return v.tour === 'atp' ? 'ATP' : v.tour === 'wta' ? 'WTA' : '';
}
const webUrl = (id) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
function appUrl(id) {
  if (IS_ANDROID) return `intent://www.youtube.com/watch?v=${encodeURIComponent(id)}#Intent;scheme=https;package=com.google.android.youtube;S.browser_fallback_url=${encodeURIComponent(webUrl(id))};end`;
  if (IS_IOS) return `youtube://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  return webUrl(id);
}
const YT_ICON = '<svg viewBox="0 0 28 20" aria-hidden="true"><rect width="28" height="20" rx="5" fill="#ff0033"/><path d="M11 5.5v9l8-4.5z" fill="#fff"/></svg>';
const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v16l14-8z"/></svg>';
const EYE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3.2"/></svg>';

// group: number of videos of the same match, for the card that stands for them
function card(v, { cls = '', attrs = '', group = 0 } = {}) {
  const t = v.tn && T[v.tn];
  const tn = t ? `${t.n} ${v.yr}` : (v.k === 't' ? `Top Plays ${v.yr || ''}` : (CH[v.ch] || ''));
  const rd = v.rd ? ROUND_LABEL[v.rd] || v.rd : '';
  const tags = [`<span class="tag ch">${esc(CH[v.ch] || v.ch)}</span>`];
  const ev = evTag(v);
  if (ev) tags.push(`<span class="tag">${esc(ev)}</span>`);
  if (v.full) tags.push('<span class="tag full">풀매치</span>');
  if (v.k === 't') tags.push('<span class="tag top">Top Plays</span>');
  const id = esc(v.id);
  const appLabel = IS_MOBILE ? 'YouTube 앱으로 보기' : 'YouTube에서 보기';
  return `<article class="card s-${surfaceOf(v)}${cls}" data-id="${id}"${attrs}>
  <div class="rb"><span class="tn" title="${esc(tn)}">${esc(tn)}</span>${rd ? `<span class="rd" title="${esc(ROUND_TITLE[v.rd] || rd)}">${esc(rd)}</span>` : ''}<time datetime="${esc(v.at)}">${fmtDate(v.at)}</time></div>
  <div class="pl">${playersLine(v)}</div>
  <div class="media">
    <a class="thumb" href="${webUrl(v.id)}" target="_blank" rel="noopener" aria-label="유튜브에서 열기: ${esc(v.t)}"><img loading="lazy" decoding="async" src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt=""></a>
    <div class="tags">${tags.join('')}</div>
    ${v.vw != null || v.dur ? `<div class="stats">${v.vw != null ? `<span class="vw" title="조회수 ${fmtViews(v.vw)}">${EYE_ICON}${fmtViews(v.vw)}</span>` : ''}${v.dur ? `<span class="dur">${fmtDur(v.dur)}</span>` : ''}</div>` : ''}
    ${group ? `<span class="mg-count" aria-hidden="true">${STACK_ICON}${group}</span>` : ''}
    <button class="play" type="button" data-play="${id}" aria-label="이 페이지에서 재생">${PLAY_ICON}</button>
  </div>
  <h3><a href="${webUrl(v.id)}" target="_blank" rel="noopener">${esc(v.t)}</a></h3>
  <a class="app-btn" href="${esc(appUrl(v.id))}" data-app="${id}"${IS_MOBILE ? '' : ' target="_blank" rel="noopener"'}>${YT_ICON}<span>${appLabel}</span></a>
  ${group ? `<button type="button" class="mg-open" data-mgopen aria-expanded="false">같은 경기 영상 ${group}개${chevron('M6 9.5l6 6 6-6')}</button>` : ''}
</article>`;
}

/* ------------------------------------------------------------ same-match groups
   Phones: the videos of one match sit side by side in a carousel (arrows + dots).
   Wider screens: one card stands for the match; it folds out a full-width row with every video below its row. */
const PHONE_MQ = matchMedia('(max-width: 600px)');
const STACK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="13" height="12" rx="2"/><path d="M7 4.5h11.5a2 2 0 0 1 2 2V16"/></svg>';
const chevron = (d) => `<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
// the plain highlight leads, then extended, condensed, the full match, and anything else
function versionRank(v) {
  if (v.full) return 4;
  const t = v.t.toLowerCase();
  if (t.includes('condensed')) return 3;
  if (t.includes('extended')) return 2;
  if (KO_CH.includes(v.ch)) return 1;
  return /\bhighlights?\b/.test(t) ? 0 : 5;
}
// byViews (인기순): the most viewed video of a match leads it, and matches go by that count
// byDate (최신): the newest video of a match leads it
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
function matchGroup(vs) {
  const n = vs.length;
  const slides = vs.map((v, i) => card(v, {
    cls: i ? ' slide' : ' slide rep is-active',
    attrs: ` aria-roledescription="slide" aria-label="${i + 1} / ${n}"`,
    group: i ? 0 : n,
  })).join('');
  const dots = vs.map((_, i) => `<button type="button" class="mg-dot${i ? '' : ' on'}" data-mgdot="${i}" aria-label="${i + 1}번째 영상"${i ? '' : ' aria-current="true"'}></button>`).join('');
  return `<div class="mgroup" data-ids="${esc(vs.map((v) => v.id).join(','))}" role="group" aria-roledescription="carousel" aria-label="같은 경기 영상 ${n}개">
  <div class="mg-track">${slides}</div>
  <div class="mg-nav">
    <button type="button" class="mg-arrow" data-mgstep="-1" aria-label="이전 영상" disabled>${chevron('M15 5l-7 7 7 7')}</button>
    <div class="mg-dots">${dots}</div>
    <button type="button" class="mg-arrow" data-mgstep="1" aria-label="다음 영상">${chevron('M9 5l7 7-7 7')}</button>
  </div>
</div>`;
}
const gridItem = (vs) => (vs.length > 1 ? matchGroup(vs) : card(vs[0]));

// phone carousel
const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
function mgGo(group, i, behavior = 'smooth') {
  const track = group.querySelector('.mg-track');
  const s = track.children[Math.max(0, Math.min(track.children.length - 1, i))];
  track.scrollTo({ left: s.offsetLeft - (track.clientWidth - s.offsetWidth) / 2, behavior });
}
// after the screen changed size (rotation, leaving fullscreen) keep the same card in the middle
function mgRecenter() {
  if (isFullscreen() || !PHONE_MQ.matches) return;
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
  if (isFullscreen() || !PHONE_MQ.matches) return;
  const track = group.querySelector('.mg-track');
  if (group.dataset.w && Number(group.dataset.w) !== track.clientWidth) {
    group.dataset.w = track.clientWidth;
    mgGo(group, Number(group.dataset.i || 0), 'auto');
    return;
  }
  group.dataset.w = track.clientWidth;
  const slides = [...track.children];
  const mid = track.scrollLeft + track.clientWidth / 2;
  let at = 0, best = Infinity;
  slides.forEach((s, i) => {
    const d = Math.abs(s.offsetLeft + s.offsetWidth / 2 - mid);
    if (d < best) [best, at] = [d, i];
  });
  if (Number(group.dataset.i || 0) === at) return;
  group.dataset.i = at;
  slides.forEach((s, i) => s.classList.toggle('is-active', i === at));
  group.querySelectorAll('.mg-dot').forEach((d, i) => {
    d.classList.toggle('on', i === at);
    if (i === at) d.setAttribute('aria-current', 'true');
    else d.removeAttribute('aria-current');
  });
  const [prev, next] = group.querySelectorAll('[data-mgstep]');
  prev.disabled = at === 0;
  next.disabled = at === slides.length - 1;
  if (S.playing && group.contains(S.playing) && !slides[at].contains(S.playing)) stopPlaying();
}

// wider screens: the fold-out row
let DRAWER = null;
function matchLabel(v) {
  const t = v.tn && T[v.tn];
  const where = [t ? `${t.n} ${v.yr}` : '', v.rd ? ROUND_LABEL[v.rd] || v.rd : ''].filter(Boolean).join(' · ');
  return [where, `${sideText(v.a, v.xa)} vs ${sideText(v.b, v.xb)}`].filter(Boolean).join(' · ');
}
function closeDrawer() {
  if (!DRAWER) return;
  const { el, group } = DRAWER;
  if (S.playing && el.contains(S.playing)) stopPlaying();
  el.remove();
  group.classList.remove('open');
  group.querySelector('[data-mgopen]')?.setAttribute('aria-expanded', 'false');
  DRAWER = null;
}
function placeDrawer() {
  // never move the row while one of its videos is fullscreen: moving an iframe reloads it
  if (!DRAWER || isFullscreen()) return;
  const { el, group } = DRAWER;
  if (!group.isConnected) return closeDrawer();
  el.style.setProperty('--mini', `${Math.round(group.offsetWidth * 0.8)}px`);
  // it goes after the last item on the same row as the group (measured as if the row were not there)
  el.style.display = 'none';
  let last = group;
  for (let n = group.nextElementSibling; n; n = n.nextElementSibling) {
    if (n === el) continue;
    if (n.offsetTop !== group.offsetTop) break;
    last = n;
  }
  el.style.display = '';
  if (last.nextElementSibling !== el) {
    if (S.playing && el.contains(S.playing)) stopPlaying();
    last.after(el);
  }
  const g = group.parentElement.getBoundingClientRect(), c = group.getBoundingClientRect();
  el.style.setProperty('--caret', `${Math.round(c.left + c.width / 2 - g.left)}px`);
}
function toggleDrawer(group) {
  const same = DRAWER?.group === group;
  closeDrawer();
  if (same) return;
  const vs = group.dataset.ids.split(',').map((id) => BY_ID.get(id)).filter(Boolean);
  const el = document.createElement('section');
  el.className = 'mg-drawer';
  el.setAttribute('aria-label', `같은 경기 영상 ${vs.length}개`);
  el.innerHTML = `<div class="mg-head"><b>같은 경기 영상 ${vs.length}개</b><span>${esc(matchLabel(vs[0]))}</span>
    <button type="button" class="mg-close" data-mgclose aria-label="접기" title="접기">${chevron('M6 14.5l6-6 6 6')}</button></div>
    <div class="mg-list">${vs.map((v) => card(v, { cls: ' mini' })).join('')}</div>`;
  DRAWER = { el, group };
  group.classList.add('open');
  group.querySelector('[data-mgopen]').setAttribute('aria-expanded', 'true');
  placeDrawer();
  const r = el.getBoundingClientRect();
  if (r.bottom > innerHeight) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

let PAGED = null;
const moreLabel = (left) => `더 보기 (${num(left)}개 남음)`;
function grid(list, { paged = true, byViews = false, byDate = false } = {}) {
  const items = groupItems(list, { byViews, byDate });
  if (paged) PAGED = items;
  const shown = paged ? items.slice(0, S.limit) : items;
  const more = paged && items.length > shown.length
    ? `<button class="more" type="button" data-more>${moreLabel(videoCount(items.slice(shown.length)))}</button>` : '';
  return `<div class="grid"${paged ? ' data-paged' : ''}>${shown.map(gridItem).join('')}</div>${more}`;
}
const emptyState = (title, sub = '') => `<p class="state"><b>${esc(title)}</b>${esc(sub)}</p>`;

/* ------------------------------------------------------------ views */
function renderLatest() {
  const list = VIDEOS.filter(makeFilter());
  const filtered = S.tq || S.pq || S.tour !== 'all' || S.kind !== 'all' || S.ch !== 'all';
  const pq = parsePlayerQuery(S.pq);
  let title = filtered ? '검색 결과' : '최신 하이라이트';
  if (pq && pq.length === 2) title = '맞대결';
  return `<div class="result-head"><h2>${title}</h2><span class="cnt">영상 ${num(list.length)}개</span></div>` +
    (list.length ? grid(list, { byDate: true }) : emptyState('조건에 맞는 영상이 없습니다.', ' 검색어나 필터를 바꿔 보세요.'));
}

function renderPopular() {
  const [key, , days] = PERIODS.find(([k]) => k === S.period) || PERIODS[PERIODS.length - 1];
  const from = days ? new Date(Date.now() - days * 864e5).toISOString().slice(0, 19) + 'Z' : '';
  const list = VIDEOS.filter(makeFilter()).filter((v) => !from || v.at >= from);
  const chips = `<div class="detail-filters chips" role="group" aria-label="올라온 기간">${PERIODS.map(([k, l]) =>
    `<button type="button" class="chip${k === key ? ' on' : ''}" data-period="${k}" aria-pressed="${k === key}">${l}</button>`).join('')}</div>`;
  const note = VIDEOS.some((v) => v.vw != null) ? ''
    : '<p class="pop-note">조회수는 다음 자동 업데이트부터 모입니다. 그 전까지는 최신순으로 보입니다.</p>';
  return `<div class="result-head"><h2>인기 하이라이트</h2><span class="cnt">영상 ${num(list.length)}개 · 조회수 순</span></div>` +
    chips + note +
    (list.length ? grid(list, { byViews: true }) : emptyState('이 기간에 올라온 영상이 없습니다.', ' 기간이나 필터를 바꿔 보세요.'));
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
  if (!tiles.size) return emptyState('조건에 맞는 대회가 없습니다.');
  let html = '';
  for (const [gid, label] of GROUPS) {
    const items = [...tiles.values()].filter((t) => t.group === gid).map((t) => ({ ...t, info: tileInfo(t.id) })).filter((t) => t.info);
    if (!items.length) continue;
    items.sort((a, b) => (T[a.info.tn]?.o ?? 999) - (T[b.info.tn]?.o ?? 999));
    const total = items.reduce((s, t) => s + t.n, 0);
    html += `<h2 class="group-h">${esc(label)} <span class="n">${num(total)}</span></h2><div class="tiles">`;
    for (const t of items) {
      const ys = [...t.years].sort();
      const yr = ys.length ? (ys[0] === ys[ys.length - 1] ? ys[0] : `${ys[0]}–${ys[ys.length - 1]}`) : '';
      html += `<button type="button" class="tile s-${esc(t.info.sf)}" data-tile="${esc(t.id)}">
        <span class="nm">${esc(t.info.name)}</span><span class="sub">${esc(yr)}${t.info.sf && t.info.sf !== 'none' ? ' · ' + ({ hard: '하드', clay: '클레이', grass: '잔디' }[t.info.sf] || '') : ''}</span>
        <span class="cnt">${num(t.n)}</span></button>`;
    }
    html += '</div>';
  }
  return html;
}

const EV_FILTERS = [
  ['all', '전체'], ['MS', '남자 단식'], ['WS', '여자 단식'], ['MD', '남자 복식'], ['WD', '여자 복식'], ['XD', '혼합 복식'], ['top', 'Top Plays'],
];
function evKey(v) {
  if (v.k === 't') return 'top';
  if (v.ev === 'X') return 'XD';
  const g = v.tour === 'wta' ? 'W' : v.tour === 'atp' ? 'M' : '?';
  return g + (v.ev === 'D' ? 'D' : 'S');
}
function renderTournamentDetail() {
  const info = tileInfo(S.tn);
  if (!info) return emptyState('대회를 찾을 수 없습니다.');
  const base = VIDEOS.filter(makeFilter()).filter((v) => v._tiles.some((k) => k.id === S.tn));
  const years = [...new Set(base.map((v) => v.yr))].sort((a, b) => b - a);
  const evs = new Set(base.map(evKey));
  const list = base.filter((v) => (S.year === 'all' || String(v.yr) === S.year) && (S.ev === 'all' || evKey(v) === S.ev));
  const head = `<div class="result-head"><button class="back-btn" type="button" data-back>← 대회 목록</button>
    <h2>${esc(info.name)}${info.tourLabel ? ' · ' + info.tourLabel : ''}</h2>
    <span class="sf-badge s-${esc(info.sf || 'none')}">${esc(GROUP_LABEL[info.group] || '')}</span>
    <span class="cnt">영상 ${num(list.length)}개</span></div>`;
  const yearChips = years.length > 1 ? `<div class="detail-filters chips">${['all', ...years].map((y) =>
    `<button type="button" class="chip${String(S.year) === String(y) ? ' on' : ''}" data-year="${y}">${y === 'all' ? '전체 연도' : y}</button>`).join('')}</div>` : '';
  const evChips = evs.size > 1 ? `<div class="detail-filters chips">${EV_FILTERS.filter(([k]) => k === 'all' || evs.has(k)).map(([k, l]) =>
    `<button type="button" class="chip${S.ev === k ? ' on' : ''}" data-ev="${k}">${l}</button>`).join('')}</div>` : '';
  if (!list.length) return head + yearChips + evChips + emptyState('조건에 맞는 영상이 없습니다.');
  const byYear = new Map();
  for (const v of list) {
    if (!byYear.has(v.yr)) byYear.set(v.yr, []);
    byYear.get(v.yr).push(v);
  }
  let body = '';
  for (const y of [...byYear.keys()].sort((a, b) => b - a)) {
    const vs = byYear.get(y).sort((a, b) => {
      const ra = a.k === 't' ? 50 : (ROUND_ORDER[a.rd] ?? 20), rb = b.k === 't' ? 50 : (ROUND_ORDER[b.rd] ?? 20);
      return ra - rb || (a.at < b.at ? 1 : -1);
    });
    body += `<h3 class="year-h">${y}<span class="n">${num(vs.length)}개</span></h3>${grid(vs, { paged: false })}`;
  }
  return head + yearChips + evChips + body;
}

function chipList(players, tourKey) {
  const limit = 40;
  const all = S.showAll[tourKey];
  const shown = all ? players : players.slice(0, limit);
  const chips = shown.map((p) => {
    const on = S.sel.includes(p.id);
    const top = isTop5(p.id);
    return `<button type="button" class="chip${on ? ' on' : ''}" data-player="${esc(p.id)}" title="${esc(p.n)}">${top ? `<b class="rk">#${top.rank}</b>` : ''}${esc(p.n)}<span class="n">${p._n}</span></button>`;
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
const OPP_LIMIT = 30;
const ARROW_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>';
const oppLabel = (open) => (open ? '맞대결 상대 목록 접기' : '맞대결 상대 고르기');
function oppPanel(id, base, open) {
  const opps = opponentsOf(id, base);
  const chips = opps.map(({ p, n }, i) => {
    const top = isTop5(p.id);
    return `<button type="button" class="chip${i >= OPP_LIMIT ? ' extra' : ''}" data-player="${esc(p.id)}" title="${esc(p.n)} · 맞대결 영상 ${n}개">${top ? `<b class="rk">#${top.rank}</b>` : ''}${esc(p.n)}<span class="n">${n}</span></button>`;
  }).join('');
  const more = opps.length > OPP_LIMIT
    ? `<button type="button" class="link-btn" data-oppall data-total="${opps.length}">모두 보기 (${opps.length}명)</button>` : '';
  const body = opps.length
    ? `<div class="chips opp-list">${chips}${more}</div>`
    : '<p class="opp-empty">지금 조건에서는 맞대결 영상이 있는 상대가 없습니다.</p>';
  return `<div id="opp-panel" class="opp-panel"${open ? '' : ' hidden'}>
    <div class="opp-head">맞대결 상대 <span>${opps.length}명</span><em>숫자는 맞대결 영상 수</em></div>${body}</div>`;
}
function toggleOpp(btn) {
  const open = S.oppOpen !== S.sel[0];
  S.oppOpen = open ? S.sel[0] : null;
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
  const groups = [['atp', 'ATP'], ['wta', 'WTA'], ['etc', '기타']].map(([k, l]) => [k, l, pool.filter((p) => (k === 'etc' ? !['atp', 'wta'].includes(p.t) : p.t === k)).sort(sortFn)]);

  const selNames = S.sel.map((id) => P[id]).filter(Boolean);
  let selBar;
  if (!selNames.length) {
    selBar = '<div class="sel-bar"><span class="hint">선수 이름을 누르면 그 선수의 경기만 모아 봅니다. 두 명을 고르면 맞대결만 보여 줍니다.</span></div>';
  } else {
    const chips = selNames.map((p) => `<button type="button" class="chip on" data-player="${esc(p.id)}">${esc(p.n)}<span class="x" aria-label="선택 해제">×</span></button>`);
    const one = selNames.length === 1;
    const open = one && S.oppOpen === selNames[0].id;
    const toggle = one
      ? `<button type="button" class="opp-toggle${open ? ' open' : ''}" data-opp aria-expanded="${open}" aria-controls="opp-panel" aria-label="${oppLabel(open)}" title="${oppLabel(open)}">${ARROW_SVG}</button>` : '';
    selBar = `<div class="sel-bar">${selNames.length === 2 ? '<span class="h2h">H2H</span>' : ''}${chips.join('<span class="vs">vs</span>')}
      <span class="sel-tail">${one ? '<span class="hint">한 명 더 고르면 맞대결만 보여 줍니다.</span>' : ''}<span class="sel-actions"><button type="button" class="link-btn" data-clearsel>선택 해제</button>${toggle}</span></span>
      ${one ? oppPanel(selNames[0].id, base, open) : ''}</div>`;
  }

  let results = '';
  if (selNames.length) {
    const sets = S.sel.map((id) => ({ ids: new Set([id]), q: '' }));
    const list = base.filter((v) => matchPlayers(v, sets) && (sets.length === 1 || v.k === 'm'));
    const title = selNames.length === 2 ? `${selNames[0].s} vs ${selNames[1].s}` : selNames[0].n;
    results = `<div class="result-head"><h2>${esc(title)}</h2><span class="cnt">${selNames.length === 2 ? '맞대결 ' : ''}영상 ${num(list.length)}개</span></div>` +
      (list.length ? grid(list) : emptyState(selNames.length === 2 ? '두 선수의 맞대결 영상이 없습니다.' : '조건에 맞는 영상이 없습니다.'));
  }

  let chipsHtml = '';
  for (const [k, l, ps] of groups) {
    if (!ps.length) continue;
    chipsHtml += `<div class="chip-sec">${l} <span>${ps.length}</span></div>${chipList(ps, k)}`;
  }
  if (!chipsHtml) chipsHtml = emptyState('조건에 맞는 선수가 없습니다.');
  return selBar + results + `<div class="result-head"><h2>선수</h2><span class="cnt">이름을 눌러 선택</span></div>` + chipsHtml;
}

/* ------------------------------------------------------------ chrome */
function renderTop5() {
  const box = $('#top5');
  const groups = ['atp', 'wta'].map((tour) => {
    const rows = (S.meta?.top5?.[tour] || []).filter((r) => r.id && P[r.id]);
    if (!rows.length) return '';
    const chips = rows.map((r) => `<button type="button" class="rank-chip${S.view === 'players' && S.sel.includes(r.id) ? ' on' : ''}" data-top="${esc(r.id)}" title="${esc(P[r.id].n)}"><span class="no">${r.rank}</span>${esc(P[r.id].s)}</button>`).join('');
    return `<div class="grp"><span class="lbl">${tour.toUpperCase()} Top 5</span>${chips}</div>`;
  }).join('');
  box.innerHTML = groups;
  box.hidden = !groups;
}
function renderChrome() {
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.view === S.view));
  const setVal = (sel, val) => {
    const el = $(sel);
    if (document.activeElement !== el && el.value !== val) el.value = val;
  };
  setVal('#q-tournament', S.tq);
  setVal('#q-player', S.pq);
  for (const [sel, key] of [['#f-tour', 'tour'], ['#f-kind', 'kind'], ['#f-ch', 'ch']]) {
    const el = $(sel);
    el.value = S[key];
    if (el.value !== S[key]) el.value = 'all';
    el.classList.toggle('active', S[key] !== 'all');
  }
  $('#reset').hidden = !(S.tq || S.pq || S.tour !== 'all' || S.kind !== 'all' || S.ch !== 'all' || S.sel.length);
  renderTop5();
}
function render() {
  stopPlaying();
  closeDrawer();
  renderChrome();
  const view = $('#view');
  if (S.error) {
    view.innerHTML = S.error;
    return;
  }
  if (!S.data) return;
  PAGED = null;
  if (!VIDEOS.length) {
    view.innerHTML = emptyState('아직 수집된 영상이 없습니다.', ' 첫 자동 업데이트가 끝나면 이곳에 하이라이트가 채워집니다.');
    return;
  }
  if (S.view === 'tournaments') view.innerHTML = S.tn ? renderTournamentDetail() : renderTournamentTiles();
  else if (S.view === 'players') view.innerHTML = renderPlayers();
  else if (S.view === 'popular') view.innerHTML = renderPopular();
  else view.innerHTML = renderLatest();
  observeMore();
}

let moreObserver = null;
function observeMore() {
  moreObserver?.disconnect();
  const btn = $('#view [data-more]');
  if (!btn || !('IntersectionObserver' in window)) return;
  moreObserver = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) loadMore();
  }, { rootMargin: '600px' });
  moreObserver.observe(btn);
}
function loadMore() {
  const g = $('#view .grid[data-paged]');
  const btn = $('#view [data-more]');
  if (!PAGED || !g || !btn) return;
  const next = PAGED.slice(S.limit, S.limit + PAGE);
  S.limit += PAGE;
  g.insertAdjacentHTML('beforeend', next.map(gridItem).join(''));
  placeDrawer();
  if (PAGED.length > S.limit) {
    btn.textContent = moreLabel(videoCount(PAGED.slice(S.limit)));
  } else {
    moreObserver?.disconnect();
    btn.remove();
  }
}

/* ------------------------------------------------------------ update panel */
function renderUpdateChip() {
  const m = S.meta;
  const el = $('#update-text');
  if (!m) {
    el.textContent = '업데이트 정보 없음';
    return;
  }
  el.innerHTML = `업데이트 ${esc(fmtDateTime(m.updated))} · 새 영상 <b>${num(m.added)}</b>개`;
}
function updateLine(v) {
  const t = v.tn && T[v.tn];
  const where = [t ? `${t.n} ${v.yr}` : (v.k === 't' ? 'Top Plays' : ''), v.rd ? ROUND_LABEL[v.rd] : ''].filter(Boolean).join(' · ');
  const l = sideText(v.a, v.xa), r = sideText(v.b, v.xb);
  const who = v.mu ? (v.a || []).map((x) => P[x]?.s).join(', ') : (l && r ? `${l} vs ${r}` : l || r);
  return `<li><a href="${webUrl(v.id)}" target="_blank" rel="noopener"><span class="meta">${esc(CH[v.ch] || '')}</span><span class="what">${esc([where, who].filter(Boolean).join(' — ') || v.t)}</span></a></li>`;
}
function renderUpdatePanel() {
  const m = S.meta;
  const panel = $('#update-panel');
  if (!m) {
    panel.innerHTML = '<p class="sub">업데이트 정보를 불러오지 못했습니다.</p>';
    return;
  }
  const rows = (m.updates || []).map((u) => {
    // u.old = older uploads found by a back-fill (e.g. when the collection was extended back to 2022): not news
    const label = u.mode === 'initial' ? `초기 수집 ${num(u.n)}개`
      : [u.n || !u.old ? (u.n ? `새 영상 ${num(u.n)}개` : '새 영상 없음') : '', u.old ? `지난 영상 ${num(u.old)}개 추가` : ''].filter(Boolean).join(' · ');
    const items = (u.ids || []).map((id) => BY_ID.get(id)).filter(Boolean);
    if (!items.length) return `<div class="upd"><div class="row"><time>${esc(fmtDateTime(u.at))}</time><span class="n${u.n || u.old ? '' : ' zero'}">${label}</span></div></div>`;
    const extra = u.n > items.length ? `<li class="meta">외 ${num(u.n - items.length)}개</li>` : '';
    return `<details class="upd"><summary><time>${esc(fmtDateTime(u.at))}</time><span class="n">${label}</span></summary><ul>${items.map(updateLine).join('')}${extra}</ul></details>`;
  }).join('');
  const warn = (m.warnings || []).length ? `<p class="warn">${m.warnings.map(esc).join('<br>')}</p>` : '';
  panel.innerHTML = `<h2>업데이트 내역</h2>
    <p class="sub">매일 한국시간 04:00 · 16:00 자동 수집 · 전체 영상 ${num(m.total)}개 · 수집 방식 ${esc(m.source || '')}${m.rankings?.atp ? ` · 랭킹 기준 ${esc(fmtDate(m.rankings.atp))}` : ''}</p>${warn}${rows || '<p class="sub">내역이 없습니다.</p>'}`;
}
function toggleUpdatePanel(force) {
  const panel = $('#update-panel');
  const open = force ?? panel.hidden;
  panel.hidden = !open;
  $('#update-chip').setAttribute('aria-expanded', String(open));
  if (open) renderUpdatePanel();
}

/* ------------------------------------------------------------ embed + app */
function stopPlaying() {
  if (S.playing && S.playing.isConnected) {
    S.playing.innerHTML = S.playing.dataset.html;
    S.playing.classList.remove('playing');
  }
  if (S.playing) {
    S.playing.closest('.card')?.classList.remove('is-playing');
    S.playing.closest('.mgroup')?.classList.remove('has-playing');
  }
  S.playing = null;
}
function play(btn) {
  const media = btn.closest('.media');
  const id = btn.dataset.play;
  stopPlaying();
  media.dataset.html = media.innerHTML;
  media.classList.add('playing');
  // a carousel card that is playing stays shown even if the layout flips (phone turned sideways for fullscreen)
  media.closest('.card')?.classList.add('is-playing');
  media.closest('.mgroup')?.classList.add('has-playing');
  media.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&playsinline=1" title="YouTube 영상" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  S.playing = media;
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
// 모바일에서 손가락으로 확대·축소하지 못하게 합니다. iOS Safari는 viewport 설정(user-scalable=no)을
// 무시하므로 두 손가락 제스처 자체를 막습니다.
function lockZoom() {
  const stop = (e) => e.preventDefault();
  document.addEventListener('gesturestart', stop, { passive: false });
  document.addEventListener('gesturechange', stop, { passive: false });
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1) e.preventDefault();
  }, { passive: false });
}

/* ------------------------------------------------------------ bug report */
// 버그 리포트는 운영자의 Google 설문지로 전송되고, 응답은 연결된 Google 스프레드시트에 한 줄씩 쌓입니다.
// action: 설문지 주소의 .../viewform 을 .../formResponse 로 바꾼 것. fields: 질문별 entry 번호.
// action 이 비어 있으면 버그 리포트 버튼을 숨깁니다.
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
function openReport() {
  const dlg = $('#report');
  reportMsg('');
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
  setTimeout(() => dlg.querySelector('textarea').focus({ preventScroll: true }), 50);
}
function closeReport() {
  const dlg = $('#report');
  if (typeof dlg.close === 'function') dlg.close();
  else dlg.removeAttribute('open');
}
async function sendReport(form) {
  const body = form.body.value.trim();
  if (body.length < 5) {
    reportMsg('내용을 조금 더 자세히 적어 주세요.');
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
    reportMsg('방금 보내 주셨어요. 잠시 후에 다시 보내 주세요.');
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
    reportMsg('보내지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.');
  } finally {
    btn.disabled = false;
    btn.textContent = '보내기';
  }
}
function bindReport() {
  const dlg = $('#report');
  $('#report-btn').hidden = !FEEDBACK.action;
  $('#report-btn').addEventListener('click', openReport);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) closeReport(); // 바깥 영역 · 닫기 버튼
  });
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

function shareContext() {
  if (S.view === 'tournaments' && S.tn) {
    const info = tileInfo(S.tn);
    if (info) return [info.name, info.tourLabel, S.year !== 'all' ? S.year : ''].filter(Boolean).join(' ');
  }
  if (S.view === 'players' && S.sel.length) return S.sel.map((id) => P[id]?.n).filter(Boolean).join(' vs ');
  const search = [S.tq.trim(), S.pq.trim()];
  if (S.view === 'popular') {
    const p = PERIODS.find(([k]) => k === S.period);
    return ['인기 하이라이트', p && p[0] !== 'all' ? p[1] : '', ...search].filter(Boolean).join(' · ');
  }
  return search.filter(Boolean).join(' · ');
}
// 공유 링크는 어느 주소(github.io / pages.dev)에서 열었든 항상 대표 주소로 나가게 함
const SITE_URL = 'https://tennistv.pages.dev/';
function shareData() {
  const page = SITE_URL;
  const ctx = shareContext();
  return {
    ctx,
    url: page + location.hash,
    image: new URL('og.png?v=3', page).href,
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
    content: { title: d.title, description: d.text, imageUrl: d.image, imageWidth: 1200, imageHeight: 630, link },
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
function toggleShareMenu(force) {
  const menu = $('#share-menu');
  const open = force ?? menu.hidden;
  menu.hidden = !open;
  $('#share-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    const { ctx } = shareData();
    $('#share-what').textContent = ctx ? ` · ${ctx}` : '';
    loadKakao();
    menu.querySelector('button:not([hidden])')?.focus({ preventScroll: true });
  }
}
function bindShare() {
  $('[data-share="sms"]').hidden = !IS_MOBILE;
  $('[data-share="more"]').hidden = !navigator.share;
  $('#share-btn').addEventListener('click', () => toggleShareMenu());
  $('#share-menu').addEventListener('click', (e) => {
    const b = e.target.closest('[data-share]');
    if (!b) return;
    toggleShareMenu(false);
    $('#share-btn').focus({ preventScroll: true });
    shareTo(b.dataset.share);
  });
  $('#share-menu').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...$('#share-menu').querySelectorAll('button:not([hidden])')];
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  });
  document.addEventListener('click', (e) => {
    if (!$('#share-menu').hidden && !e.target.closest('.share')) toggleShareMenu(false);
  });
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
  chSel.innerHTML = '<option value="all">채널 전체</option><option value="ko">한국어 중계 (tvN · ENA)</option>' +
    Object.entries(CH).map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('');
}

/* ------------------------------------------------------------ events */
function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}
function bind() {
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (!b) return;
    const patch = { view: b.dataset.view };
    if (b.dataset.view === 'tournaments') Object.assign(patch, { tn: null, year: 'all', ev: 'all' });
    nav(patch, { scroll: true });
  });
  $('#q-tournament').addEventListener('input', debounce((e) => nav({ tq: e.target.value }, { push: false }), 180));
  $('#q-player').addEventListener('input', debounce((e) => nav({ pq: e.target.value }, { push: false }), 180));
  $('#f-tour').addEventListener('change', (e) => nav({ tour: e.target.value }, { push: false }));
  $('#f-kind').addEventListener('change', (e) => nav({ kind: e.target.value }, { push: false }));
  $('#f-ch').addEventListener('change', (e) => nav({ ch: e.target.value }, { push: false }));
  $('#reset').addEventListener('click', () => {
    $('#q-tournament').value = '';
    $('#q-player').value = '';
    nav({ tq: '', pq: '', tour: 'all', kind: 'all', ch: 'all', year: 'all', ev: 'all', sel: [], tn: null });
  });
  $('#top5').addEventListener('click', (e) => {
    const b = e.target.closest('[data-top]');
    if (!b) return;
    nav({ view: 'players', sel: toggleSel(b.dataset.top, S.view === 'players' ? S.sel : []) }, { scroll: true });
  });
  $('#view').addEventListener('click', (e) => {
    const el = e.target.closest('[data-play],[data-more],[data-tile],[data-back],[data-year],[data-ev],[data-player],[data-clearsel],[data-opp],[data-oppall],[data-mgopen],[data-mgclose],[data-mgstep],[data-mgdot],[data-showall],[data-app],[data-period]');
    if (!el) return;
    if (el.hasAttribute('data-opp')) toggleOpp(el);
    else if (el.hasAttribute('data-oppall')) toggleOppAll(el);
    else if (el.hasAttribute('data-mgopen')) toggleDrawer(el.closest('.mgroup'));
    else if (el.hasAttribute('data-mgclose')) {
      const g = DRAWER?.group;
      closeDrawer();
      g?.querySelector('[data-mgopen]')?.focus({ preventScroll: true });
    } else if (el.dataset.mgstep) {
      const g = el.closest('.mgroup');
      mgGo(g, Number(g.dataset.i || 0) + Number(el.dataset.mgstep));
    } else if (el.dataset.mgdot) mgGo(el.closest('.mgroup'), Number(el.dataset.mgdot));
    else if (el.dataset.play) play(el);
    else if (el.hasAttribute('data-more')) loadMore();
    else if (el.dataset.tile) nav({ tn: el.dataset.tile, year: 'all', ev: 'all' }, { scroll: true });
    else if (el.hasAttribute('data-back')) nav({ tn: null, year: 'all', ev: 'all' });
    else if (el.dataset.year) nav({ year: el.dataset.year }, { push: false });
    else if (el.dataset.ev) nav({ ev: el.dataset.ev }, { push: false });
    else if (el.dataset.period) nav({ period: el.dataset.period }, { push: false });
    else if (el.dataset.player) nav({ sel: toggleSel(el.dataset.player, S.sel) });
    else if (el.hasAttribute('data-clearsel')) nav({ sel: [] });
    else if (el.dataset.showall) {
      S.showAll[el.dataset.showall] = !S.showAll[el.dataset.showall];
      render();
    } else if (el.dataset.app) openInApp(e, el);
  });
  $('#update-chip').addEventListener('click', () => toggleUpdatePanel());
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#share-menu').hidden) {
      toggleShareMenu(false);
      $('#share-btn').focus();
    } else if (!$('#update-panel').hidden) toggleUpdatePanel(false);
    else if (DRAWER) closeDrawer();
  });
  bindMatchGroups();
  bindShare();
  bindReport();
  lockZoom();
  $('#update-panel').addEventListener('click', (e) => e.stopPropagation());

  const embed = $('#embed-toggle');
  embed.checked = localStorage.getItem('embed') === '1';
  document.body.classList.toggle('embed', embed.checked);
  embed.addEventListener('change', () => {
    localStorage.setItem('embed', embed.checked ? '1' : '0');
    document.body.classList.toggle('embed', embed.checked);
    if (!embed.checked) stopPlaying();
  });
  $('#theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    document.querySelector('meta[name="theme-color"]').setAttribute('content', next === 'dark' ? '#080b12' : '#f2f4f8');
    try { localStorage.setItem('theme', next); } catch (err) { /* private mode */ }
  });
  window.addEventListener('hashchange', () => {
    parseHash();
    S.limit = PAGE;
    render();
  });
}
function bindMatchGroups() {
  const view = $('#view');
  // phones: a tap on a side card of a carousel brings it to the middle instead of opening it;
  // wider screens: the thumbnail or title of a match card folds out its videos instead of opening YouTube
  view.addEventListener('click', (e) => {
    const slide = e.target.closest('.mg-track > .slide');
    if (!slide) return;
    if (PHONE_MQ.matches) {
      if (slide.classList.contains('is-active')) return;
      e.preventDefault();
      e.stopPropagation();
      mgGo(slide.closest('.mgroup'), [...slide.parentElement.children].indexOf(slide));
    } else if (e.target.closest('.thumb, h3 a')) {
      e.preventDefault();
      e.stopPropagation();
      toggleDrawer(slide.closest('.mgroup'));
    }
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
    if (PHONE_MQ.matches) closeDrawer();
    else placeDrawer();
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
async function load() {
  try {
    const r = await fetch('data/meta.json', { cache: 'no-store' });
    if (r.status === 404) {
      S.data = { videos: [] };
      S.error = emptyState('데이터 준비 중입니다.', ' 첫 자동 업데이트가 끝나면 하이라이트가 표시됩니다.');
      renderUpdateChip();
      render();
      return;
    }
    if (!r.ok) throw new Error(`meta ${r.status}`);
    S.meta = await r.json();
    renderUpdateChip();
    const d = await fetch(`data/videos.json?v=${encodeURIComponent(S.meta.version || Date.now())}`);
    if (!d.ok) throw new Error(`videos ${d.status}`);
    S.data = await d.json();
    prepare(S.data);
    S.error = null;
  } catch (err) {
    console.error(err);
    S.error = emptyState('데이터를 불러오지 못했습니다.', ' 잠시 후 새로고침해 주세요.');
  }
  render();
}

parseHash();
bind();
render();
load();
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !S.meta) return;
  try {
    const m = await fetch('data/meta.json', { cache: 'no-store' }).then((r) => r.json());
    if (m.version && m.version !== S.meta.version) load();
  } catch (err) { /* offline */ }
});
