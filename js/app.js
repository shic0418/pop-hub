'use strict';
/* ===== 화면: 라우터, 페이지, 이벤트 처리 ===== */

const $app = () => document.getElementById('app');
const ui = { editor: null, editors: {}, after: [] };

/* ---------- 아이콘 (Lucide) ---------- */
const ICON_CACHE = new Map();
/** Lucide 아이콘을 인라인 SVG로. 크기·선 두께는 전체에서 통일한다. */
function icon(name, size = 16) {
  const key = name + size;
  if (!ICON_CACHE.has(key)) {
    const node = window.lucide?.icons?.[name];
    const kids = node ? node[2].map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('') : '';
    ICON_CACHE.set(key, `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${kids}</svg>`);
  }
  return raw(ICON_CACHE.get(key));
}

/* ---------- 공용 조각 ---------- */
// 직책(복수 보유). 표시 이름은 store.js 의 ROLE_DEFS. 직책이 없으면 "부원".
const ROLE_LABEL = Object.fromEntries(ROLE_DEFS.map((r) => [r.code, r.label]));
// 화면 표시용 도우미 (보이고 숨기는 용도일 뿐, 실제 권한 검사는 서버가 한다)
const hasRole = (u, code) => Api.hasRole(u, code);
const isAdmin = (u) => Api.isAdmin(u);
const isStaff = (u) => Api.isStaff(u);
const STATUS_LABEL = { active: '활동', pending: '승인 대기', graduated: '졸업생' };
const PERM_LABEL = { free: '수정 자유', approval: '승인 필요', view: '보기만 가능' };
const PERM_DESC = { free: '누구나 수정본을 만들 수 있습니다', approval: '수정본을 만들려면 원작자 승인이 필요합니다', view: '보기와 다운로드만 가능합니다' };
const PERM_ICON = { free: 'GitFork', approval: 'ShieldCheck', view: 'Lock' };
const MR_LABEL = { pending: '대기', approved: '승인', rejected: '거절', closed: '닫힘' };
const MR_BADGE = { pending: 'badge-warn', approved: 'badge-ok', rejected: 'badge-muted', closed: 'badge-muted' };

function avatarColor(id) {
  let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 28% 46%)`;
}
function avatar(u, cls = '') {
  return html`<span class="avatar ${cls}" style="background:${avatarColor(u.id)}" aria-hidden="true">${(u.name || '?')[0]}</span>`;
}
function userChip(u) {
  return html`<a class="user-chip" href="#/member/${u.id}">${avatar(u)}<span class="user-name">${u.name}</span>${u.status === 'graduated' ? html`<span class="badge badge-muted">졸업생</span>` : ''}</a>`;
}
const roleText = (u) => (roleCodesOf(u).length ? roleCodesOf(u).map((c) => ROLE_LABEL[c]).join(' · ') : '부원');
const roleBadge = (u) => (roleCodesOf(u).length ? roleCodesOf(u).map((c) => html`<span class="badge">${ROLE_LABEL[c]}</span> `) : html`<span class="badge badge-muted">부원</span>`);
const typeBadge = (p) => (p.parentId ? html`<span class="badge badge-fork">${icon('GitFork', 12)}수정본</span>` : html`<span class="badge badge-root">원본</span>`);
const permBadge = (p) => html`<span class="badge" title="${PERM_DESC[p.permission]}">${icon(PERM_ICON[p.permission], 12)}${PERM_LABEL[p.permission]}</span>`;
const genText = (g) => (g != null ? `${g}기` : '기수 미지정');
// 삭제된 프로젝트의 제목은 운영진에게만 보여 준다 (삭제한 내용이 계보·목록으로 다시 드러나지 않게)
const deletedForMe = (p) => !!p && p.deleted && !Api.isStaff(Api.me());
// 수정본의 첫 버전 설명에는 원본 제목이 들어 있으므로, 원본이 삭제됐으면 일반 부원에게는 제목을 빼고 보여 준다
function vMsg(v) {
  if (!v || !v.forkedFromVersionId) return v ? v.message : '';
  const proj = Api.rawProject(v.projectId);
  const src = proj && proj.parentId ? Api.rawProject(proj.parentId) : null;
  if (deletedForMe(src)) return '삭제된 원본에서 수정본 생성';
  if (src && src.hidden && !Api.isStaff(Api.me())) return '숨김 처리된 원본에서 수정본 생성';
  return v.message;
}
function projTitle(p) {
  if (!p) return '(없음)';
  if (p.hidden && !Api.isStaff(Api.me())) return '(숨김 처리된 프로젝트)';
  if (deletedForMe(p)) return '(삭제된 프로젝트)';
  return p.title;
}
function projLink(p) {
  if (!p) return html`<span class="faint">(없음)</span>`;
  if (!Api.canSee(p)) return html`<span class="faint">숨김 처리된 프로젝트</span>`;
  if (deletedForMe(p)) return html`<span class="faint">삭제된 프로젝트</span>`;
  return html`<a class="link" href="#/p/${p.id}">${p.title}</a>${p.deleted ? html` <span class="badge badge-danger">삭제됨</span>` : ''}`;
}
/* [v2.3] 수정 종류 */
const FORK_KIND_LABEL = { feature: '기능 추가', fix: '버그 수정', design: '디자인·모양', practice: '연습·학습', assignment: '차시 과제' };
const FORK_KIND_ICON = { feature: 'Sparkles', fix: 'Bug', design: 'Palette', practice: 'GraduationCap', assignment: 'CalendarDays' };
const kindBadge = (p) => (p && p.forkKind && FORK_KIND_LABEL[p.forkKind] ? html`<span class="badge badge-kind">${icon(FORK_KIND_ICON[p.forkKind], 12)}${FORK_KIND_LABEL[p.forkKind]}</span>` : '');
const kindSelect = (cur = '') => html`<label class="field"><span>수정 종류 <span class="faint">(선택)</span></span><select name="kind">
  <option value="">고르지 않음</option>${Object.entries(FORK_KIND_LABEL).filter(([k]) => k !== 'assignment' || cur === 'assignment').map(([k, l]) => html`<option value="${k}" ${k === cur ? raw('selected') : ''}>${l}</option>`)}</select></label>`;
/** 이 수정본이 원본의 어느 버전까지 확인·반영했는가 (예전 데이터는 수정본을 만든 시점의 원본 버전) */
function syncBaseOf(p) {
  if (!p || !p.parentId) return null;
  if (p.syncedParentVersionId) return p.syncedParentVersionId;
  const vs = Store.db.versions.filter((v) => v.projectId === p.id && v.forkedFromVersionId);
  return vs.length ? vs[0].forkedFromVersionId : null;
}
const versionOrNull = (id) => (id ? Store.db.versions.find((v) => v.id === id) || null : null);
/** 수정본이 원본(확인한 버전) 대비 바꾼 줄 수. 버전은 바뀌지 않으므로 결과를 기억해 둔다. */
const lineStatsCache = new Map();
// 계보 트리는 수정본마다 줄 수를 세므로, 큰 파일은 정확한 비교(LCS) 대신 줄 개수 비교로 대략 센다
const EXACT_DIFF_CELLS = 250000;
function countChangedLines(aText, bText) {
  const toLines = (t) => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));
  const a = toLines(aText), b = toLines(bText);
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const A = a.slice(s, ea), B = b.slice(s, eb);
  if (A.length * B.length <= EXACT_DIFF_CELLS) {
    let plus = 0, minus = 0;
    diffLines(A.join('\n'), B.join('\n')).forEach((o) => { if (o.t === 'add') plus++; else if (o.t === 'del') minus++; });
    // 한쪽이 비어 있으면 diffLines 가 빈 줄 하나를 세므로 바로잡는다
    if (!A.length) minus = 0; if (!B.length) plus = 0;
    return { plus, minus, approx: false };
  }
  const left = new Map();
  A.forEach((x) => left.set(x, (left.get(x) || 0) + 1));
  let plus = 0;
  B.forEach((x) => { const n = left.get(x) || 0; if (n) left.set(x, n - 1); else plus++; });
  let minus = 0; left.forEach((n) => { minus += n; });
  return { plus, minus, approx: true };
}
/* ---------- [v2.4] 줄별 작성자 (계보를 거슬러 올라가는 blame) ----------
 * 버전 v 의 파일 각 줄을 처음 쓴 버전을 찾는다. 같은 프로젝트의 이전 버전 → 첫 버전이면 원본의 갈라진 버전으로 거슬러 올라간다.
 * 반영 요청으로 들어온 줄은 그 수정본 쪽 기록까지 따라간다. 볼 수 없는(숨김·삭제) 원본에서는 멈춘다. */
const blameCache = new Map();
const BLAME_MAX_VERSIONS = 300;
const BLAME_EXACT_CELLS = 1000000; // 이보다 큰 변경 구간은 같은 내용의 줄을 차례로 짝지어 대략 계산
/** 이 사용자가 기록을 따라갈 수 있는 버전인가 (숨김·삭제 프로젝트는 운영진만) */
function canTraceVersion(ver) {
  if (!ver) return false;
  const proj = Api.rawProject(ver.projectId);
  if (!proj) return false;
  return !(proj.deleted || proj.hidden) || Api.isStaff(Api.me());
}
/** 캐시가 유효한 조건: 같은 사용자·권한, 같은 버전 목록, 같은 숨김·삭제 상태 */
function blameToken() {
  const me = Api.me();
  const gone = Store.db.projects.filter((x) => x.hidden || x.deleted).map((x) => x.id + (x.hidden ? 'h' : 'd')).join(',');
  return `${me ? me.id : ''}|${Api.isStaff(me) ? 1 : 0}|${Store.db.versions.length}|${gone}`;
}
/** 프로젝트별 버전 순서 (만든 시각, 같으면 목록에 들어온 순서) */
function versionOrder() {
  const byProj = new Map();
  Store.db.versions.forEach((v, i) => { if (!byProj.has(v.projectId)) byProj.set(v.projectId, []); byProj.get(v.projectId).push([v, i]); });
  const idx = new Map();
  byProj.forEach((arr) => {
    arr.sort((x, y) => x[0].createdAt.localeCompare(y[0].createdAt) || x[1] - y[1]);
    arr.forEach(([v], k) => idx.set(v.id, { list: arr, k }));
  });
  return idx;
}
function prevVersionOf(ver, order) {
  const o = order.get(ver.id);
  if (o && o.k > 0) return { ver: o.list[o.k - 1][0] };
  if (!ver.forkedFromVersionId) return null;
  const up = versionOrNull(ver.forkedFromVersionId);
  return canTraceVersion(up) ? { ver: up } : { blocked: true };
}
/** prev → cur 줄 맞추기: cur 의 각 줄(0부터)이 prev 의 몇 번째 줄과 같은지 (-1 = 새로 쓴 줄). 너무 크면 대략 계산 */
function alignLines(prevText, curText) {
  const a = prevText.split('\n'), b = curText.split('\n');
  const map = new Array(b.length).fill(-1);
  let s0 = 0;
  while (s0 < a.length && s0 < b.length && a[s0] === b[s0]) { map[s0] = s0; s0++; }
  let ea = a.length, eb = b.length;
  while (ea > s0 && eb > s0 && a[ea - 1] === b[eb - 1]) { ea--; eb--; map[eb] = ea; }
  const n = ea - s0, m = eb - s0;
  if (!n || !m) return { map, approx: false };
  if (n * m <= BLAME_EXACT_CELLS) {
    diffLines(a.slice(s0, ea).join('\n'), b.slice(s0, eb).join('\n')).forEach((o) => { if (o.t === 'eq') map[s0 + o.b - 1] = s0 + o.a - 1; });
    return { map, approx: false };
  }
  // 같은 내용의 줄을 위에서부터 차례로 짝짓는다 (순서가 뒤바뀌지 않게)
  const where = new Map();
  for (let i = s0; i < ea; i++) { if (!where.has(a[i])) where.set(a[i], []); where.get(a[i]).push(i); }
  let last = s0 - 1;
  for (let j = s0; j < eb; j++) {
    const q = where.get(b[j]); if (!q) continue;
    while (q.length && q[0] <= last) q.shift();
    if (q.length) { map[j] = q.shift(); last = map[j]; }
  }
  return { map, approx: true };
}
function fileTextOf(ver, path) {
  const f = ver && ver.files.find((x) => x.path === path);
  return f ? f.content : null;
}
function blameFile(v, path, depth = 0, order = null) {
  const key = blameToken() + '|' + v.id + '|' + path;
  if (!depth && blameCache.has(key)) return blameCache.get(key);
  order = order || versionOrder();
  const text = fileTextOf(v, path) ?? '';
  const result = new Array(text.split('\n').length).fill(null);
  let map = result.map((_, i) => i); // 지금 보고 있는 버전의 줄 → 대상 파일의 줄
  let ver = v; let curText = text; let steps = 0; let stop = null; let approx = false;
  while (ver) {
    if (steps >= BLAME_MAX_VERSIONS) { stop = 'limit'; break; }
    const back = prevVersionOf(ver, order);
    if (!back) break;
    if (back.blocked) { stop = 'hidden'; break; }
    const prevText = fileTextOf(back.ver, path);
    if (prevText == null) break; // 이 버전에서 파일이 처음 생김
    const al = alignLines(prevText, curText); approx = approx || al.approx;
    // 반영 요청 버전: 새로 들어온 줄은 그 수정본의 기록으로 찾는다 (파일 내용이 같을 때)
    const mr = ver.mergeRequestId ? (Store.db.mergeRequests || []).find((x) => x.id === ver.mergeRequestId) : null;
    const from = mr && depth < 4 ? versionOrNull(mr.fromVersionId) : null;
    const fromBlame = from && canTraceVersion(from) && fileTextOf(from, path) === curText ? blameFile(from, path, depth + 1, order) : null;
    if (fromBlame?.approx) approx = true;
    const next = new Array(prevText.split('\n').length).fill(null);
    map.forEach((t, i) => {
      if (t == null) return;
      if (al.map[i] >= 0) next[al.map[i]] = t;
      else result[t] = fromBlame?.lines[i] || ver;
    });
    map = next; ver = back.ver; curText = prevText; steps++;
    if (!map.some((x) => x != null)) { ver = null; break; }
  }
  // 남은 줄은 거슬러 올라간 가장 오래된 버전에서 쓴 것으로 본다
  if (ver) map.forEach((t) => { if (t != null) result[t] = ver; });
  const out = { lines: result, stop, approx };
  if (!depth) {
    if (blameCache.size > 100) blameCache.delete(blameCache.keys().next().value);
    blameCache.set(key, out);
  }
  return out;
}
// 파일의 줄 수 (끝의 줄바꿈 하나는 줄로 세지 않는다)
const countLines = (s) => (s === '' ? 0 : s.replace(/\n$/, '').split('\n').length);
function forkLineStats(p) {
  // 원본이 삭제·숨김이면 일반 부원에게는 그 원본과의 차이도 보여 주지 않는다
  const parent = p && p.parentId ? Api.rawProject(p.parentId) : null;
  if (!parent || ((parent.deleted || parent.hidden) && !Api.isStaff(Api.me()))) return null;
  const base = versionOrNull(syncBaseOf(p)); const head = versionOrNull(p.headVersionId);
  if (!base || !head) return null;
  const key = base.id + '|' + head.id;
  if (!lineStatsCache.has(key)) {
    let plus = 0, minus = 0, approx = false;
    compareFileSets(base.files, head.files).forEach((f) => {
      if (f.status === 'same') return;
      if (f.status === 'added') { plus += countLines(f.b); return; }
      if (f.status === 'removed') { minus += countLines(f.a); return; }
      const d = countChangedLines(f.a, f.b); plus += d.plus; minus += d.minus; approx = approx || d.approx;
    });
    lineStatsCache.set(key, { plus, minus, approx });
  }
  return lineStatsCache.get(key);
}
/** 원본에 아직 확인하지 않은 새 버전이 있는가 (작성자 본인에게만 의미가 있다) */
function parentUpdateOf(p) {
  if (!p || !p.parentId || p.deleted) return null;
  const parent = Api.rawProject(p.parentId);
  if (!parent || parent.deleted || !Api.canSee(parent) || !parent.headVersionId) return null;
  const base = syncBaseOf(p);
  if (!base || base === parent.headVersionId) return null;
  const all = Api.versionsOf(parent.id); // 최신이 앞
  const idx = all.findIndex((v) => v.id === base);
  return { parent, base, head: parent.headVersionId, count: idx < 0 ? null : idx };
}
/** 간결한 빈 상태: 거대한 상자 대신 한 줄 제목 + 설명 + (선택) 행동 */
function empty(title, desc = '', action = '') {
  return html`<div class="empty"><div class="empty-title">${icon('Inbox')}${title}</div>${desc ? html`<div>${desc}</div>` : ''}${action}</div>`;
}
const emptyInline = (text) => html`<div class="empty-inline">${text}</div>`;
function fileIconName(path) {
  const ext = path.split('.').pop().toLowerCase();
  if (['md', 'txt'].includes(ext)) return 'FileText';
  if (['py', 'js', 'ts', 'html', 'htm', 'css', 'json', 'c', 'cpp', 'h', 'java', 'sh'].includes(ext)) return 'FileCode';
  return 'File';
}
const fileIcon = (path) => icon(fileIconName(path), 15);

function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = icon(type === 'error' ? 'CircleAlert' : 'Check', 15).s;
  const t = document.createElement('span'); t.textContent = msg; el.appendChild(t);
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3600);
}

/* ---------- 라우터 ---------- */
function parseHash() {
  const h = decodeURI(location.hash.slice(1)) || '/';
  const qi = h.indexOf('?');
  const path = qi >= 0 ? h.slice(0, qi) : h;
  const q = Object.fromEntries(new URLSearchParams(qi >= 0 ? location.hash.slice(location.hash.indexOf('?') + 1) : ''));
  return { parts: path.split('/').filter(Boolean), q };
}
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

function render() {
  if (ui.bootFailed) { renderBootFailure(); return; }
  const u = Api.me();
  ui.after = [];
  document.body.classList.remove('nav-open');
  let body, parts = [];
  try {
    let q;
    try { ({ parts, q } = parseHash()); } catch { throw new Error('잘못된 주소입니다.'); }
    if (!u) body = parts[0] === 'status' ? html`<div style="max-width:640px;margin:32px auto;padding:0 16px;width:100%">${viewStatus()}</div>` : viewLogin();
    else if (u.status === 'pending') body = viewPending(u);
    else body = route(parts, q, u);
  } catch (e) {
    console.error(e);
    body = html`<div class="page-header"><div><h1>페이지를 열 수 없습니다</h1><p>${e.message}</p></div></div>
      <a class="btn" href="#/">${icon('ArrowLeft')}탐색으로 돌아가기</a>`;
  }
  $app().innerHTML = layout(u, body, parts[0] || '').s;
  const h1 = ($app().querySelector('h1 .t-text') || $app().querySelector('h1'))?.textContent.trim().replace(/\s+/g, ' ');
  const club = Api.settings().clubName;
  document.title = h1 && h1 !== club ? `${h1} · ${club}` : club;
  ui.after.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  if (ui.present) applyPresent();
  hydrateImages();
}
function route(parts, q, u) {
  const [a, b, c] = parts;
  switch (a) {
    case undefined: return viewHome(q);
    case 'archive': return viewArchive();
    case 'hall': return viewHall(b);
    case 'search': return viewSearch(q);
    case 'stats': return viewStats(q);
    case 'activity': return b ? (c ? viewSession(b, c, q) : viewYear(b, q)) : viewYears();
    case 'status': return viewStatus();
    case 'me': return viewActivity(u.id, q);
    case 'u': case 'member': return viewActivity(b, q);
    case 'teams': return b === 'new' ? viewTeamNew() : viewTeams(q);
    case 'team': return viewTeam(b, q);
    case 'board': return b === 'new' ? viewPostEdit(null, q) : viewBoard(q);
    case 'post': return c === 'edit' ? viewPostEdit(b, q) : viewPost(b);
    case 'new': return viewNew();
    case 'notifications': return viewNotifications();
    case 'admin': return viewAdmin(q);
    case 'p':
      if (c === 'edit') return viewEdit(b);
      if (c === 'fork') return viewFork(b, q);
      if (c === 'sync') return viewSync(b);
      return viewProject(b, c || 'code', q);
    default: throw new Error('페이지를 찾을 수 없습니다.');
  }
}

/* ---------- 공통 레이아웃 ---------- */
function brand(club) {
  return html`<span class="brand-mark">${icon('GitFork', 14)}</span><span>${club}</span>`;
}
function layout(u, body, section) {
  const club = Api.settings().clubName;
  if (!u || u.status === 'pending') return html`<main class="auth-wrap">${body}</main>`;
  const unread = Api.unreadCount();
  const staff = Api.isStaff(u);
  const incoming = incomingTransfers(u);
  // 상위 메뉴(기획서 §12): 홈(프로젝트) · 게시판 · 팀 프로젝트 · 활동 · 아카이브 · 관리. 내 기여는 [내 정보]로 계정 메뉴에 있다.
  const items = [['#/', '홈', '', 'Compass'], ['#/board', '게시판', 'board', 'Newspaper'], ['#/teams', '팀 프로젝트', 'teams', 'Users'],
    ['#/activity', '활동', 'activity', 'CalendarDays'], ['#/archive', '기수 아카이브', 'archive', 'Layers']];
  if (staff) items.push(['#/admin', '관리', 'admin', 'Settings']);
  const SECTION_OF = { post: 'board', team: 'teams', hall: 'archive' };
  const isOn = (key) => (SECTION_OF[section] || section) === key || (key === '' && section === 'p');
  return html`
  <button class="skip-link" data-act="skipToMain">본문으로 건너뛰기</button>
  <header class="topbar"><div class="topbar-in">
    <a class="brand" href="#/" aria-label="${club} 처음으로">${brand(club)}</a>
    <nav class="nav" aria-label="주 메뉴">
      ${items.map(([href, label, key]) => html`<a href="${href}" class="${isOn(key) ? 'on' : ''}" ${isOn(key) ? raw('aria-current="page"') : ''}>${label}</a>`)}
    </nav>
    <div class="nav-right">
      <form class="topbar-search" data-form="globalSearch" role="search"><label class="input-icon"><span class="sr-only">전체 검색</span>${icon('Search', 14)}<input type="search" name="gq" placeholder="전체 검색" aria-keyshortcuts="/"></label></form>
      <a href="#/search" class="icon-btn search-icon-btn" aria-label="검색">${icon('Search', 18)}</a>
      ${u.status === 'active' ? html`<a href="#/new" class="btn btn-primary btn-sm" aria-label="새 프로젝트">${icon('Plus', 15)}<span class="new-label">새 프로젝트</span></a>` : ''}
      <a href="#/notifications" class="icon-btn" aria-label="알림${unread ? ` ${unread}개 안 읽음` : ''}">${icon('Bell', 18)}${unread ? html`<span class="dot">${unread > 9 ? '9+' : unread}</span>` : ''}</a>
      <details class="dropdown">
        <summary class="user-trigger">${avatar(u)}<span class="name ellipsis">${u.name}</span><span class="sr-only">계정 메뉴</span>${icon('ChevronDown', 14)}</summary>
        <div class="dropdown-menu">
          <div class="menu-head"><b>${u.name}</b><span class="xs faint">${u.email}</span>
            <div class="row" style="margin-top:6px">${roleBadge(u)}${u.memberNo ? html`<span class="badge mono">${u.memberNo}</span>` : ''}${u.generation ? html`<span class="badge">${u.generation}기</span>` : ''}</div></div>
          <a href="#/me">${icon('User', 15)}내 정보</a>
          <a href="#/notifications">${icon('Bell', 15)}알림</a>
          <hr>
          <button data-act="logout">${icon('LogOut', 15)}로그아웃</button>
        </div>
      </details>
      <button class="icon-btn menu-toggle" data-act="toggleMenu" aria-label="메뉴" aria-expanded="false" aria-controls="mobile-nav">${icon('Menu', 20)}</button>
    </div>
  </div></header>
  <nav class="mobile-nav" id="mobile-nav" aria-label="모바일 메뉴">
    ${items.map(([href, label, key, ic]) => html`<a href="${href}" class="${isOn(key) ? 'on' : ''}" ${isOn(key) ? raw('aria-current="page"') : ''}>${icon(ic, 18)}${label}</a>`)}
    ${u.status === 'active' ? html`<a href="#/new">${icon('Plus', 18)}새 프로젝트</a>` : ''}
    <a href="#/search">${icon('Search', 18)}검색</a>
    <a href="#/hall">${icon('Award', 18)}명예의 전당</a>
    <a href="#/stats">${icon('ChartColumn', 18)}통계</a>
    <a href="#/me" class="${section === 'me' || section === 'member' || section === 'u' ? 'on' : ''}">${icon('User', 18)}내 정보</a>
    <a href="#/notifications">${icon('Bell', 18)}알림${unread ? html` <span class="counter counter-accent">${unread}</span>` : ''}</a>
  </nav>
  ${Remote.enabled && Remote.failed ? html`<div class="banner banner-warn" role="status">${icon('TriangleAlert', 15)}서버에서 최신 내용을 불러오지 못했습니다. 화면은 마지막으로 불러온 내용입니다. <a class="link" href="#/status">서버 상태 확인</a></div>` : ''}
  ${incoming.map((t) => html`<div class="banner banner-warn" role="status">${icon('Info', 15)}<span><b>${Api.user(t.fromMember).name}</b> 님이 최고 관리자 이양을 제안했습니다.</span>
    <button class="btn btn-sm btn-primary" data-act="acceptTransfer" data-id="${t.id}">수락</button><button class="btn btn-sm" data-act="cancelTransfer" data-id="${t.id}">거절</button></div>`)}
  ${u.status === 'graduated' ? html`<div class="banner">${icon('Info', 15)}졸업생 계정입니다. 올린 프로젝트는 그대로 남아 있으며, 읽기만 가능합니다.</div>` : ''}
  <main id="main" tabindex="-1" class="container ${section === 'p' ? 'wide' : ''}">${body}</main>
  ${Remote.enabled
    ? html`<footer class="foot"><span class="status-dot" aria-hidden="true"></span>서버에 연결됨<span class="dot-sep"></span><button data-act="reloadData">새로 불러오기</button><span class="dot-sep"></span><a href="#/status">서버 상태</a><span class="dot-sep"></span><a href="privacy.html">개인정보처리방침</a></footer>`
    : html`<footer class="foot">데모 모드 · 데이터는 이 브라우저에만 저장됩니다<span class="dot-sep"></span><button data-act="resetDemo">데모 데이터 초기화</button><span class="dot-sep"></span><a href="#/status">서버 상태</a><span class="dot-sep"></span><a href="privacy.html">개인정보처리방침</a></footer>`}`;
}
/** 페이지 머리: 설명은 꼭 필요한 화면에만. 개수는 제목 옆에 작게 붙인다 */
function pageHeader(title, desc = '', actions = '', count = null) {
  return html`<header class="page-header"><div><h1><span class="t-text">${title}</span>${count != null ? html`<span class="h-count">${count}</span>` : ''}</h1>${desc ? html`<p>${desc}</p>` : ''}</div>${actions ? html`<div class="actions">${actions}</div>` : ''}</header>`;
}

/* ---------- 로그인 ---------- */
const GOOGLE_G = raw('<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-2.9-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C1 16.6 0 20.2 0 24s.9 7.4 2.6 10.8l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.7l-7.9 6.2C6.6 42.6 14.6 48 24 48z"/></svg>');

function viewLogin() {
  const s = Api.settings();
  const foot = html`<p class="auth-foot"><b>@${s.domain}</b> 계정만 가입할 수 있습니다.
    ${s.signupMode === 'approval' ? '처음 로그인하면 운영진 승인 후 이용할 수 있습니다.' : '운영진이 등록한 부원 명단에 있어야 가입할 수 있습니다.'}
    <br><a class="link" href="privacy.html">개인정보처리방침</a> · <a class="link" href="#/status">서버 상태</a></p>`;
  if (Remote.enabled) {
    return html`<div class="auth">
      <div class="auth-brand">${brand(s.clubName)}</div>
      <div class="auth-box">
        <h1>로그인</h1>
        <p>부원의 코드를 모으고, 원본과 수정본의 관계를 계보로 기록합니다.</p>
        ${Remote.loginError ? html`<div class="callout callout-danger" style="margin-top:16px">${icon('CircleAlert')}<div>${Remote.loginError}</div></div>` : ''}
        ${Remote.orphanSession ? html`<div class="callout callout-warn" style="margin-top:16px">${icon('TriangleAlert')}<div>로그인은 되었지만 가입 정보가 없습니다. 운영진에게 Supabase의 Authentication → Users에서 이 계정을 지워 달라고 요청한 뒤 다시 로그인하세요.
          <div style="margin-top:8px"><button class="btn btn-sm" data-act="logout">로그아웃</button></div></div></div>` : ''}
        <button class="btn btn-google wide" data-act="googleLogin">${GOOGLE_G}학교 Google 계정으로 계속하기</button>
        ${foot}
      </div></div>`;
  }
  const demo = Store.db.users;
  return html`<div class="auth">
    <div class="auth-brand">${brand(s.clubName)}</div>
    <div class="auth-box">
      <h1>로그인</h1>
      <p>데모 모드에서는 Google 로그인 대신 학교 이메일을 입력합니다.</p>
      <form data-form="login" class="stack" style="margin-top:20px">
        <label class="field"><span>학교 이메일</span><input name="email" type="email" placeholder="이름@${s.domain}" required autocomplete="off"></label>
        <label class="field"><span>이름 <span class="faint">(처음 로그인할 때만)</span></span><input name="name" placeholder="홍길동"></label>
        <button class="btn btn-primary wide btn-lg">계속하기</button>
      </form>
      ${foot}
      <div class="demo-list">
        <div class="label">데모 계정으로 바로 들어가기</div>
        ${demo.map((u) => html`<button class="demo-btn" data-act="quickLogin" data-email="${u.email}">${avatar(u)}<span class="n">${u.name}</span><span class="r">${roleText(u)} · ${STATUS_LABEL[u.status] || u.status}</span></button>`)}
      </div>
    </div></div>`;
}
function viewPending(u) {
  return html`<div class="auth">
    <div class="auth-brand">${brand(Api.settings().clubName)}</div>
    <div class="auth-box">
      <h1>가입 승인을 기다리는 중입니다</h1>
      <p>${u.name} 님(${u.email})의 가입 요청이 운영진에게 전달되었습니다. 승인되면 바로 이용할 수 있습니다.</p>
      <div class="row" style="margin-top:20px">
        ${Remote.enabled ? html`<button class="btn btn-primary" data-act="reloadData">${icon('RefreshCw', 15)}승인 여부 확인</button>` : ''}
        <button class="btn btn-tertiary" data-act="logout">다른 계정으로 로그인</button></div>
    </div></div>`;
}

/* ---------- 탐색 ---------- */
function viewHome(q) {
  const me = Api.me();
  // 범위: 전체 / 원본만 / 내 프로젝트 (내 프로젝트는 화면에서만 거르는 필터 — API 변경 없음)
  const scope = q.mine === '1' ? 'mine' : q.roots === '1' ? 'roots' : '';
  let list = Api.listProjects({ q: q.q || '', gen: q.gen || '', rootsOnly: scope === 'roots' });
  if (scope === 'mine') list = list.filter((p) => p.ownerId === me.id);
  const all = Api.listProjects({});
  const gens = Api.generations();
  const filtered = !!(q.q || q.gen || scope);
  const canCreate = me.status === 'active';
  const scopes = [['', '전체'], ['roots', '원본'], ['mine', '내 프로젝트']];
  return html`
  ${filtered ? '' : homeTop()}
  ${pageHeader('프로젝트', '', '', all.length)}
  <form class="toolbar" data-form="search" role="search">
    <label class="input-icon search-field"><span class="sr-only">검색</span>${icon('Search', 15)}<input type="search" name="q" value="${q.q || ''}" placeholder="제목, 설명, 작성자 검색" aria-keyshortcuts="/"><kbd class="kbd" aria-hidden="true">/</kbd></label>
    <div class="segmented" role="radiogroup" aria-label="보기 범위">
      ${scopes.map(([v, label]) => html`<label><input type="radio" name="scope" value="${v}" data-change="submitForm" ${scope === v ? raw('checked') : ''}><span>${label}</span></label>`)}
    </div>
    <label><span class="sr-only">기수</span><select name="gen" data-change="submitForm">
      <option value="">모든 기수</option>${gens.map((g) => html`<option value="${g}" ${String(g) === q.gen ? raw('selected') : ''}>${g}기</option>`)}</select></label>
    <button class="btn btn-tertiary search-btn">검색</button>
    ${filtered ? html`<span class="result-count" aria-live="polite">${list.length}개 · <a class="link" href="#/">초기화</a></span>` : ''}
  </form>
  ${list.length ? html`<div class="plist">
      <div class="plist-head" aria-hidden="true"><span>프로젝트</span><span>작성자</span><span>기수</span><span class="r">수정본</span><span class="r">업데이트</span></div>
      <ul style="list-style:none;margin:0;padding:0" aria-label="프로젝트 목록">${list.map((p) => html`<li>${projectRow(p)}</li>`)}</ul></div>`
    : filtered ? empty('조건에 맞는 프로젝트가 없습니다', '검색어나 기수 필터를 바꿔 보세요.', html`<a class="btn btn-sm" href="#/">필터 초기화</a>`)
    : empty('아직 올라온 프로젝트가 없습니다', '첫 번째 원본 프로젝트를 올려 계보를 시작해 보세요.', canCreate ? html`<a class="btn btn-primary btn-sm" href="#/new">${icon('Plus', 15)}새 프로젝트</a>` : '')}`;
}
function projectRow(p) {
  const parent = p.parentId ? Api.rawProject(p.parentId) : null;
  const forks = Api.childrenOf(p.id).length;
  const owner = Api.user(p.ownerId);
  return html`<a class="prow" href="#/p/${p.id}">
    <div class="prow-main ${p.coverPath ? 'has-thumb' : ''}">
      ${p.coverPath ? html`<span class="prow-thumb"><img data-path="${p.coverPath}" alt="" loading="lazy" hidden></span>` : ''}
      <div class="prow-title">${p.parentId ? icon('GitFork', 15) : icon('BookMarked', 15)}<span class="t">${p.title}</span>
        ${p.permission !== 'free' ? html`<span class="badge" title="${PERM_DESC[p.permission]}">${icon(PERM_ICON[p.permission], 12)}${PERM_LABEL[p.permission]}</span>` : ''}</div>
      ${p.description ? html`<div class="prow-desc">${p.description}</div>` : ''}
      ${parent ? html`<div class="prow-lineage">${icon('CornerDownRight', 13)}<span class="ellipsis">${projTitle(parent)}에서 이어짐</span>${parent.deleted ? html`<span class="badge badge-muted">원본 삭제됨</span>` : ''}</div>` : ''}
      <div class="prow-mobile meta"><span>${owner.name}</span><span>${genText(p.generation)}</span></div>
    </div>
    <div class="prow-cell c-owner"><span class="user-chip">${avatar(owner)}<span class="ellipsis">${owner.name}</span></span></div>
    <div class="prow-cell c-gen">${p.generation != null ? `${p.generation}기` : '—'}</div>
    <div class="prow-cell c-forks r"><span class="fork-count ${forks ? '' : 'zero'}" title="수정본 ${forks}개">${icon('GitFork', 13)}<span class="num">${forks}</span></span></div>
    <div class="prow-cell c-updated r faint">${timeAgo(p.updatedAt)}</div>
  </a>`;
}

/* ---------- 프로젝트 상세 ---------- */
const TABS = [['code', '코드', 'FileCode'], ['tree', '계보', 'GitBranch'], ['versions', '버전 기록', 'History'], ['compare', '비교', 'GitCompare'], ['merge', '반영 요청', 'GitPullRequest'], ['sessions', '차시', 'CalendarDays'], ['run', '실행', 'Play']];

function viewProject(id, tab, q) {
  const p = Api.getProject(id);
  const u = Api.me();
  if (p.deleted && !Api.isStaff(u)) {
    return html`
    <div class="eyebrow"><a href="#/">프로젝트</a>${icon('ChevronRight', 13)}<span>삭제된 프로젝트</span></div>
    ${pageHeader('삭제된 프로젝트', `${fmtDate(p.deletedAt)}에 삭제되었습니다. 이 프로젝트에서 이어진 수정본은 그대로 남아 있습니다.`)}
    <section class="section"><div class="section-head"><h2>계보</h2></div>${renderTree(p.rootId, p.id)}</section>`;
  }
  if (!TABS.some(([k]) => k === tab)) throw new Error('없는 탭입니다.');
  const pendingIn = Api.mergeRequestsTo(p.id).filter((m) => m.status === 'pending').length
    + (Api.canResolveFor(p) ? Api.forkRequestsFor(p.id).filter((r) => r.status === 'pending').length : 0);
  const body = { code: tabCode, tree: tabTree, versions: tabVersions, compare: tabCompare, merge: tabMerge, sessions: tabSessions, run: tabRun }[tab](p, q);
  return html`
  ${projectHeader(p, u)}
  <nav class="tabs" aria-label="프로젝트 메뉴">${TABS.map(([k, label, ic]) => html`<a href="#/p/${p.id}${k === 'code' ? '' : '/' + k}" class="${k === tab ? 'on' : ''}" ${k === tab ? raw('aria-current="page"') : ''}>${icon(ic, 15)}${label}${k === 'merge' && pendingIn ? html` <span class="counter counter-accent">${pendingIn}</span>` : ''}</a>`)}</nav>
  <section>${body}</section>`;
}

function projectHeader(p, u) {
  const owner = Api.user(p.ownerId);
  const root = Api.rawProject(p.rootId);
  const rootOwner = root && root.ownerId ? Api.user(root.ownerId) : null;
  const parent = p.parentId ? Api.rawProject(p.parentId) : null;
  const contributors = Api.contributors(p.id);
  const lineage = Api.lineage(p).reverse(); // 최초 원본 → 바로 위 원본
  const isOwner = u.id === p.ownerId;
  const active = u.status === 'active';
  const fc = Api.forkCheck(p, u);
  const staff = Api.isStaff(u);
  const primary = isOwner && active && !p.deleted ? html`<a class="btn btn-primary" href="#/p/${p.id}/edit">${icon('Pencil', 15)}편집</a>`
    : !isOwner && active && !p.deleted ? (fc.ok
      ? html`<a class="btn btn-primary" href="#/p/${p.id}/fork">${icon('GitFork', 15)}${fc.needsApproval ? '수정본 요청' : '수정본 만들기'}</a>`
      : html`<button class="btn" disabled aria-describedby="fork-reason">${icon('Lock', 15)}수정본 불가</button>`) : '';
  const forkNote = !isOwner && active && !p.deleted && !fc.ok ? html`<p class="proj-note" id="fork-reason">${icon('Info', 14)}${fc.reason}</p>` : '';
  return html`
  <div class="eyebrow"><a href="#/">프로젝트</a>${icon('ChevronRight', 13)}<a href="#/u/${owner.id}">${owner.name}</a>${icon('ChevronRight', 13)}<span>${p.title}</span></div>
  <div class="proj-head">
    <div class="grow">
      <h1><span class="t-text">${p.title}</span> ${typeBadge(p)}${kindBadge(p)}${p.hidden ? html`<span class="badge badge-warn">${icon('EyeOff', 12)}숨김 처리됨</span>` : ''}${p.deleted ? html`<span class="badge badge-danger">삭제됨 · 운영진에게만 보임</span>` : ''}</h1>
      ${p.parentId ? html`<div class="origin">
        ${icon('CornerDownRight', 14)}<span class="path">${lineage.map((x, i) => html`${i ? html`<span class="sep" aria-hidden="true">/</span>` : ''}${projLink(x)}`)}</span>
        ${rootOwner ? html`<span class="faint">원작자 <a class="link" href="#/u/${rootOwner.id}">${rootOwner.name}</a></span>` : ''}
        ${parent && parent.deleted ? html`<span class="badge badge-muted">바로 위 원본 삭제됨</span>` : ''}
        <span class="badge" title="원본의 권리는 원작자에게 있으며, 출처 표기는 자동으로 기록되어 지우거나 바꿀 수 없습니다.">${icon('Lock', 11)}출처 자동 표기</span>
      </div>` : ''}
      ${p.description ? html`<p class="desc">${p.description}</p>` : ''}
      <div class="meta">${userChip(owner)}<span>${genText(p.generation)}</span><span title="${PERM_DESC[p.permission]}">${icon(PERM_ICON[p.permission], 13)}${PERM_LABEL[p.permission]}</span><span>${fmtDate(p.createdAt).slice(0, 10)} 생성</span>${Api.sessionsOfProject(p.id).length ? html`<span>${icon('CalendarDays', 13)}${Api.sessionsOfProject(p.id).map((s, i) => html`${i ? ', ' : ''}<a class="link" href="#/activity/${s.year}/${s.no}">${s.year} ${s.no}차시</a>`)}</span>` : ''}${contributors.length ? html`<span>기여 ${contributors.map((c, i) => html`${i ? ', ' : ''}<a class="link" href="#/u/${c.userId}">${Api.user(c.userId).name}</a>`)}</span>` : ''}</div>
      ${forkNote}
      ${isOwner && active ? syncCallout(p) : ''}
    </div>
    <div class="proj-actions">
      ${isOwner && active && p.parentId && !p.deleted ? html`<a class="btn" href="#/p/${p.id}/merge">${icon('GitPullRequest', 15)}반영 요청</a>` : ''}
      ${primary}
      <button class="btn btn-icon" data-act="zip" data-id="${p.id}" aria-label="ZIP으로 내려받기" title="ZIP으로 내려받기">${icon('Download', 15)}</button>
      <details class="dropdown more"><summary class="btn btn-icon" aria-label="더 보기">${icon('Ellipsis', 16)}</summary><div class="dropdown-menu">
        ${isOwner && active ? html`<button data-act="editInfo" data-id="${p.id}">${icon('Settings2', 15)}정보·허용 범위 변경</button>` : ''}
        ${staff && !isOwner && !p.deleted ? html`<button data-act="editGen" data-id="${p.id}">${icon('Layers', 15)}아카이브 기수 변경</button>` : ''}
        ${p.parentId && !p.deleted && active && (isOwner || staff) && (staff || p.forkKind !== 'assignment') ? html`<button data-act="editKind" data-id="${p.id}">${icon('Tag', 15)}수정 종류 변경</button>` : ''}
        ${staff ? html`<button data-act="hide" data-id="${p.id}" data-v="${p.hidden ? '0' : '1'}">${icon(p.hidden ? 'Eye' : 'EyeOff', 15)}${p.hidden ? '숨김 해제' : '숨김 처리'}</button>
          <button data-act="hideTree" data-id="${p.id}">${icon('EyeOff', 15)}하위 수정본까지 숨김</button>` : ''}
        ${!isOwner && active ? html`<button data-act="report" data-id="${p.id}">${icon('Flag', 15)}신고</button>` : ''}
        ${((isOwner && active) || staff) && !p.deleted ? html`<hr><button class="danger" data-act="delete" data-id="${p.id}">${icon('Trash2', 15)}삭제</button>` : ''}
        ${!active && !staff ? html`<div class="menu-head xs faint">읽기 전용 계정입니다</div>` : ''}
      </div></details>
    </div>
  </div>`;
}

/* --- 코드 탭 --- */
function tabCode(p, q) {
  const versions = Api.versionsOf(p.id);
  const v = q.v ? Api.getVersion(q.v) : Api.headOf(p);
  if (v.projectId !== p.id) throw new Error('이 프로젝트의 버전이 아닙니다.');
  const files = sortFiles(v.files);
  const path = q.file && files.some((f) => f.path === q.file) ? q.file : null;
  const readme = files.find((f) => /^readme\.md$/i.test(f.path));
  const isHead = v.id === p.headVersionId;
  const vq = isHead ? '' : `v=${v.id}&`;
  return html`
  ${!isHead ? html`<div class="callout callout-warn" style="margin-bottom:12px">${icon('History')}<div>과거 버전 <b>v${Api.versionNumber(v)}</b>을 보고 있습니다. <a class="inline-link" href="#/p/${p.id}">최신 버전으로 이동</a></div></div>` : ''}
  <div class="code-browser ${presentCls('code')}" data-present="code">
    ${ui.present === 'code' ? presentBar() : ''}
    <div class="cb-bar">
      <div class="cb-commit">${userChip(Api.user(v.authorId))}<span class="cb-msg ellipsis">${vMsg(v)}</span></div>
      <div class="cb-side">
        <span class="faint xs">${timeAgo(v.createdAt)}</span>
        <label><span class="sr-only">버전 선택</span><select class="cb-select" data-change="pickVersion" data-id="${p.id}">
          ${versions.map((x, i) => html`<option value="${x.id}" ${x.id === v.id ? raw('selected') : ''}>v${versions.length - i}${x.id === p.headVersionId ? ' (최신)' : ''} · ${vMsg(x).slice(0, 24)}</option>`)}
        </select></label>
        <a class="btn btn-sm btn-tertiary" href="#/p/${p.id}/versions">${icon('History', 14)}버전 ${versions.length}</a>
        ${presentBtn('code')}
      </div>
    </div>
    <aside class="file-side" aria-label="파일 목록">
      ${fileTree(files, path, (f) => `#/p/${p.id}?${vq}file=${encodeURIComponent(f.path)}${q.blame === '1' ? '&blame=1' : ''}`)}
    </aside>
    <div class="code-main">
      ${path ? codeView(p, v, files.find((f) => f.path === path), q)
        : readme ? html`<div class="panel-head"><span class="title">${icon('BookOpen', 15)}README.md</span></div><div class="readme md">${renderMarkdown(readme.content)}</div>`
        : html`<div class="panel-body">${empty('README가 없습니다', '왼쪽 목록에서 파일을 선택하세요.')}</div>`}
    </div>
  </div>`;
}
function fileTree(files, current, hrefOf) {
  let lastDir = null;
  return html`<ul class="ftree">${files.map((f) => {
    const dir = dirName(f.path); const depth = f.path.split('/').length - 1;
    const dirRow = dir !== lastDir && dir ? html`<li class="fdir" style="padding-left:${(depth - 1) * 14 + 8}px">${icon('Folder', 15)}${dir.split('/').pop()}</li>` : '';
    lastDir = dir;
    return html`${dirRow}<li><a href="${hrefOf(f)}" class="${f.path === current ? 'on' : ''}" ${f.path === current ? raw('aria-current="true"') : ''} style="padding-left:${depth * 14 + 8}px">${fileIcon(f.path)}${baseName(f.path)}</a></li>`;
  })}</ul>`;
}
function codeView(p, v, file, q) {
  const lines = highlightLines(file.content, file.path);
  const comments = Api.commentsOf(v.id, file.path);
  const byLine = {};
  comments.forEach((c) => { (byLine[c.line] = byLine[c.line] || []).push(c); });
  const u = Api.me();
  const canComment = u.status === 'active' && !p.deleted;
  const formLine = Number(q.cl || 0);
  if (q.line) ui.after.push(() => document.getElementById('L' + q.line)?.scrollIntoView({ block: 'center' }));
  if (formLine) ui.after.push(() => document.querySelector('.cmt-form textarea')?.focus());
  const blameOn = q.blame === '1';
  const plain = `#/p/${p.id}?${v.id === p.headVersionId ? '' : `v=${v.id}&`}file=${encodeURIComponent(file.path)}`;
  const base = plain + (blameOn ? '&blame=1' : '');
  const bl = blameOn ? blameFile(v, file.path) : null;
  const blameCell = (i) => {
    const bv = bl.lines[i];
    if (!bv) return html`<td class="bl"></td>`;
    const same = i > 0 && bl.lines[i - 1] === bv;
    const a = Api.user(bv.authorId);
    const bp = Api.rawProject(bv.projectId);
    const other = bv.projectId !== p.id;
    const tip = `${a.name} · ${other ? projTitle(bp) + ' · ' : ''}${fmtDate(bv.createdAt).slice(0, 10)} · ${vMsg(bv)}`;
    return html`<td class="bl ${same ? 'cont' : 'first'} ${other ? 'other' : ''}" style="--who:${avatarColor(a.id)}">${same ? ''
      : html`<a href="#/p/${bv.projectId}?v=${bv.id}&file=${encodeURIComponent(file.path)}" title="${tip}">${avatar(a)}<span class="bl-name">${a.name}</span>${other ? html`<span class="bl-proj">${projTitle(bp)}</span>` : ''}</a>`}</td>`;
  };
  const blameSummary = () => {
    const count = new Map();
    // 끝 줄바꿈 뒤의 빈 줄은 세지 않는다
    const real = bl.lines.length > 1 && file.content.endsWith('\n') ? bl.lines.slice(0, -1) : bl.lines;
    real.forEach((bv) => { if (bv) count.set(bv.authorId, (count.get(bv.authorId) || 0) + 1); });
    const total = real.length || 1;
    return html`<div class="bl-summary"><span class="faint xs">각 줄을 처음 쓴 사람 (원본까지 거슬러 찾음)</span>
      ${[...count.entries()].sort((x, y) => y[1] - x[1]).map(([id, n]) => html`<span class="bl-chip" style="--who:${avatarColor(id)}">${avatar(Api.user(id))}${Api.user(id).name}<span class="num faint">${n}줄 · ${Math.round((n / total) * 100)}%</span></span>`)}
      ${bl.stop === 'hidden' ? html`<span class="faint xs">그 이전 원본은 볼 수 없어서, 거기서 온 줄은 볼 수 있는 가장 오래된 버전의 작성자로 표시합니다.</span>` : ''}
      ${bl.stop === 'limit' ? html`<span class="faint xs">버전이 너무 많아 최근 ${BLAME_MAX_VERSIONS}개 버전까지만 거슬러 올라갔습니다.</span>` : ''}
      ${bl.approx ? html`<span class="faint xs">크게 바뀐 구간이 있어 일부 줄은 대략 계산했습니다.</span>` : ''}
      <span class="faint xs">파일 이름을 바꾸면 그 버전부터 새로 쓴 줄로 보고, [원본 변경 가져오기]로 받은 줄은 가져온 사람으로 표시됩니다.</span></div>`;
  };
  return html`
    <div class="panel-head"><span class="title ellipsis">${fileIcon(file.path)}${file.path}</span>
      <span class="row" style="gap:8px"><span class="faint xs">${file.content.split('\n').length}줄 · ${fmtSize(byteSize(file.content))}${canComment ? ' · 줄 번호를 눌러 댓글' : ''}</span>
        <a class="btn btn-sm ${blameOn ? '' : 'btn-tertiary'}" href="${blameOn ? plain : plain + '&blame=1'}" ${blameOn ? raw('aria-current="true"') : ''}>${icon('UserRoundPen', 14)}줄별 작성자</a></span></div>
    ${blameOn ? blameSummary() : ''}
    <div class="code-scroll"><table class="code hljs ${blameOn ? 'with-blame' : ''}">${lines.map((l, i) => {
      const n = i + 1;
      const cs = byLine[n] || [];
      return html`<tr id="L${n}" class="${String(n) === q.line ? 'hl' : ''}">
        ${blameOn ? blameCell(i) : ''}<td class="ln">${canComment ? html`<a href="${base}&cl=${n}" aria-label="${n}번 줄에 댓글">${n}</a>` : n}</td>
        <td class="lc"><code>${raw(l || ' ')}</code></td></tr>
        ${cs.length ? html`<tr class="cmt-row">${blameOn ? raw('<td class="bl"></td>') : ''}<td></td><td>${cs.map((c) => commentBox(c, u))}</td></tr>` : ''}
        ${formLine === n ? html`<tr class="cmt-row">${blameOn ? raw('<td class="bl"></td>') : ''}<td></td><td>
          <form class="cmt-form" data-form="comment" data-version="${v.id}" data-path="${file.path}" data-line="${n}" data-back="${base}">
            <label><span class="sr-only">${n}번 줄 댓글</span><textarea name="text" rows="2" placeholder="${n}번 줄에 대한 리뷰를 남겨 주세요"></textarea></label>
            <div class="row-end"><a class="btn btn-sm btn-tertiary" href="${base}">취소</a><button class="btn btn-sm btn-primary">댓글 달기</button></div>
          </form></td></tr>` : ''}`;
    })}</table></div>`;
}
function commentBox(c, u) {
  const a = Api.user(c.authorId);
  return html`<div class="cmt"><div class="cmt-head">${userChip(a)}<span class="faint xs">${timeAgo(c.createdAt)}</span>
    ${(c.authorId === u.id || Api.isStaff(u)) && u.status === 'active' ? html`<button class="text-btn" data-act="delComment" data-id="${c.id}">삭제</button>` : ''}</div>
    <div class="cmt-text">${c.text}</div></div>`;
}

/* --- 계보 트리 --- */
function tabTree(p, q = {}) {
  const all = Api.treeOf(p.rootId);
  const graph = q.view === 'graph';
  return html`<div class="section-head"><h2>계보<span class="count">${all.filter((x) => !x.deleted).length}개 프로젝트</span></h2>
    <span class="faint small">「${projTitle(Api.rawProject(p.rootId))}」에서 이어진 원본–수정본 관계</span></div>
    <div class="tree-tools">
      <nav class="segmented" aria-label="계보 보기 방식">
        <a href="#/p/${p.id}/tree" ${graph ? '' : raw('aria-current="page"')}>${icon('ListTree', 14)}목록</a>
        <a href="#/p/${p.id}/tree?view=graph" ${graph ? raw('aria-current="page"') : ''}>${icon('Network', 14)}그림</a>
      </nav>
      ${graph ? presentBtn('tree') : ''}
    </div>
    ${graph ? html`<div class="tree-graph ${presentCls('tree')}" data-present="tree">${ui.present === 'tree' ? presentBar() : ''}${renderTreeGraph(p.rootId, p.id)}</div>` : renderTree(p.rootId, p.id)}
    <p class="tree-note">${icon('Lock', 13)}원본의 권리는 원작자에게 있습니다. 출처 표기는 자동으로 기록되어 지우거나 바꿀 수 없고, 각 수정본에서 바뀐 부분의 기여는 그 수정본의 작성자에게 기록됩니다.</p>`;
}
/** [v2.4] 계보 전체 그림: 왼쪽 원본에서 오른쪽으로 수정본이 이어지는 노드·선 그래프 (SVG) */
function renderTreeGraph(rootId, currentId) {
  const all = Api.treeOf(rootId);
  const root = all.find((x) => x.id === rootId);
  if (!root) return emptyInline('계보를 찾을 수 없습니다.');
  const kids = {};
  all.forEach((x) => { if (x.parentId) (kids[x.parentId] = kids[x.parentId] || []).push(x); });
  Object.values(kids).forEach((arr) => arr.sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  const staff = Api.isStaff(Api.me());
  const NW = 196, NH = 54, GX = 52, GY = 14, PAD = 16;
  // 자리 잡기: 잎은 위에서부터 차례로, 부모는 자식들의 가운데
  const pos = new Map(); let leaf = 0; let maxDepth = 0;
  const place = (x, d, seen) => {
    if (seen.has(x.id)) return null; seen.add(x.id);
    maxDepth = Math.max(maxDepth, d);
    const ys = (kids[x.id] || []).map((c) => place(c, d + 1, seen)).filter((y) => y != null);
    const y = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : leaf++;
    pos.set(x.id, { x: PAD + d * (NW + GX), y: PAD + y * (NH + GY), d });
    return y;
  };
  const seen = new Set();
  place(root, 0, seen);
  // 원본 자리가 없어 이어지지 않는 프로젝트도 빠뜨리지 않고 아래쪽에 따로 그린다
  all.filter((x) => !seen.has(x.id) && !(x.parentId && all.some((y) => y.id === x.parentId))).forEach((x) => place(x, 0, seen));
  const W = PAD * 2 + (maxDepth + 1) * NW + maxDepth * GX;
  const H = PAD * 2 + Math.max(1, leaf) * NH + Math.max(0, leaf - 1) * GY;
  // 글자 폭(한글 ≈ 1em, 영문 ≈ 0.6em)으로 재서 상자 안에 들어가게 자른다
  const cw = (ch, size) => (/[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch) ? size : /[\u{1F000}-\u{1FFFF}]/u.test(ch) ? size * 1.2 : size * 0.6);
  const textW = (str, size) => [...str].reduce((w, ch) => w + cw(ch, size), 0);
  const fit = (str, px, size) => {
    if (textW(str, size) <= px) return str;
    let w = size; const out = [];
    for (const ch of str) { w += cw(ch, size); if (w > px) break; out.push(ch); }
    return out.join('') + '…';
  };
  // 원본에서 현재 프로젝트까지 이어지는 선을 강조한다
  const onPath = new Set(); const byId = new Map(all.map((x) => [x.id, x]));
  for (let c = byId.get(currentId); c && !onPath.has(c.id); c = byId.get(c.parentId)) onPath.add(c.id);
  const edges = all.filter((x) => x.parentId && pos.has(x.id) && pos.has(x.parentId)).map((x) => {
    const a = pos.get(x.parentId), b = pos.get(x.id);
    const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y + NH / 2, mx = (x1 + x2) / 2;
    return html`<path class="tg-edge ${onPath.has(x.id) ? 'is-current' : ''}" d="M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}"/>`;
  });
  const nodes = all.filter((x) => pos.has(x.id)).map((x) => {
    const { x: nx, y: ny } = pos.get(x.id);
    const gone = (x.hidden && !staff) || (x.deleted && !staff);
    const owner = !gone && x.ownerId ? Api.user(x.ownerId) : null;
    const st = !gone && x.parentId ? forkLineStats(x) : null;
    const title = gone ? (x.deleted ? '삭제된 프로젝트' : '숨김 처리된 프로젝트') : x.title;
    const kind = x.forkKind && FORK_KIND_LABEL[x.forkKind];
    const sub = owner ? `${owner.name}${kind ? ' · ' + kind : x.parentId ? '' : ' · 원본'}` : '';
    const stat = st && (st.plus || st.minus) ? `${st.approx ? '약 ' : ''}+${st.plus} −${st.minus}` : '';
    const cls = `tg-node ${x.parentId ? '' : 'is-root'} ${x.id === currentId ? 'is-current' : ''} ${gone ? 'is-gone' : ''} ${x.deleted && staff ? 'is-deleted' : ''}`;
    const body = html`<rect x="${nx}" y="${ny}" width="${NW}" height="${NH}" rx="8"/>
      ${owner ? html`<circle cx="${nx + 18}" cy="${ny + NH / 2}" r="9" style="fill:${avatarColor(owner.id)}"/><text class="tg-ini" x="${nx + 18}" y="${ny + NH / 2 + 4}" text-anchor="middle">${(owner.name || '?')[0]}</text>` : ''}
      <text class="tg-title" x="${nx + (owner ? 34 : 12)}" y="${ny + 22}">${fit(title, NW - (owner ? 34 : 12) - 10, 13)}</text>
      <text class="tg-sub" x="${nx + (owner ? 34 : 12)}" y="${ny + 40}">${fit(sub, NW - (owner ? 34 : 12) - 10 - (stat ? textW(stat, 11) + 8 : 0), 11)}</text>
      ${stat ? html`<text class="tg-sub tg-stat" x="${nx + NW - 10}" y="${ny + 40}" text-anchor="end">${stat}</text>` : ''}`;
    return gone ? html`<g class="${cls}"><title>${title}</title>${body}</g>`
      : html`<a class="${cls}" href="#/p/${x.id}/tree?view=graph" aria-label="${x.title}${owner ? ' · ' + owner.name : ''}${x.id === currentId ? ' (현재)' : ''}"><title>${x.title}${owner ? ' · ' + owner.name : ''} · ${fmtDate(x.createdAt).slice(0, 10)}</title>${body}</a>`;
  });
  // 현재 프로젝트가 보이도록 그림 안에서만 스크롤한다
  ui.after.push(() => {
    const sc = document.querySelector('.tg-scroll'); const cur = pos.get(currentId);
    if (!sc || !cur) return;
    sc.scrollLeft = Math.max(0, cur.x + NW / 2 - sc.clientWidth / 2);
    sc.scrollTop = Math.max(0, cur.y + NH / 2 - sc.clientHeight / 2);
  });
  return html`<div class="tg-scroll"><svg class="tg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="--gw:${W}px" role="group" aria-label="계보 그림 · 프로젝트 ${all.filter((x) => !x.deleted).length}개">
    <g class="tg-edges">${edges}</g><g>${nodes}</g></svg></div>
    <p class="faint xs" style="margin:8px 0 0">왼쪽이 원본, 오른쪽으로 갈수록 그 수정본입니다. 노드를 누르면 그 프로젝트로 이동합니다. +/− 는 원본 대비 바꾼 줄 수.</p>`;
}
/** 원본에서 이어진 수정본을 계보선으로 그린다. compact: 아카이브용 작은 크기 */
function renderTree(rootId, currentId, { compact = false, skipRoot = false } = {}) {
  const all = Api.treeOf(rootId);
  const kids = {};
  all.forEach((x) => { if (x.parentId) (kids[x.parentId] = kids[x.parentId] || []).push(x); });
  Object.values(kids).forEach((arr) => arr.sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  const staff = Api.isStaff(Api.me());
  const node = (x) => {
    const hiddenForMe = x.hidden && !staff;
    const goneForMe = hiddenForMe || (x.deleted && !staff);
    const label = hiddenForMe ? html`<span class="tname gone">숨김 처리된 프로젝트</span>`
      : x.deleted && !staff ? html`<span class="tname gone">삭제된 프로젝트</span>`
      : html`<a class="tname" href="#/p/${x.id}">${x.title}</a>`;
    const ch = kids[x.id] || [];
    const owner = !goneForMe && x.ownerId ? Api.user(x.ownerId) : null;
    const st = !goneForMe && x.parentId && !compact ? forkLineStats(x) : null;
    return html`<li><div class="tnode ${x.parentId ? '' : 'is-root'} ${x.id === currentId ? 'current' : ''}" ${x.id === currentId ? raw('aria-current="true"') : ''}>
      <span class="tdot" aria-hidden="true"></span>${label}
      ${owner ? html`<span class="tmeta">${owner.name}${x.generation != null ? ` · ${x.generation}기` : ''} · ${fmtDate(x.createdAt).slice(0, 10)}</span>` : ''}
      ${!goneForMe ? kindBadge(x) : ''}
      ${st ? html`<span class="tstat num" title="${st.approx ? '원본 대비 바꾼 줄, 큰 파일이 있어 대략 계산 (추가 / 삭제)' : '원본 대비 바꾼 줄 (추가 / 삭제)'}">${st.plus || st.minus ? html`${st.approx ? '약 ' : ''}<span class="plus">+${st.plus}</span> <span class="minus">−${st.minus}</span>` : html`<span class="faint">바꾼 줄 없음</span>`}</span>` : ''}
      ${!x.parentId && !compact ? html`<span class="badge badge-root">원본</span>` : ''}
      ${x.deleted && staff ? html`<span class="badge badge-danger">삭제됨</span>` : ''}
      ${x.hidden && staff ? html`<span class="badge badge-warn">숨김</span>` : ''}
      ${x.id === currentId ? html`<span class="badge badge-accent">현재</span>` : ''}
    </div>${ch.length ? html`<ul>${ch.map(node)}</ul>` : ''}</li>`;
  };
  const root = all.find((x) => x.id === rootId);
  if (!root) return emptyInline('계보를 찾을 수 없습니다.');
  const cls = `tree ${compact ? 'tree-compact' : ''}`;
  if (skipRoot) {
    const ch = kids[root.id] || [];
    return ch.length ? html`<ul class="${cls} tree-branches">${ch.map(node)}</ul>` : '';
  }
  return html`<ul class="${cls}">${node(root)}</ul>`;
}

/* --- 버전 기록 --- */
function tabVersions(p) {
  const versions = Api.versionsOf(p.id);
  const parent = p.parentId ? Api.rawProject(p.parentId) : null;
  const parentAlive = parent && !parent.deleted && Api.canSee(parent);
  return html`<div class="section-head"><h2>버전 기록<span class="count">${versions.length}</span></h2></div>
  <div>${versions.map((v, i) => {
    const prev = versions[i + 1];
    const n = versions.length - i;
    return html`<div class="vrow">
      <div class="vnum">v${n}</div>
      <div class="grow"><div class="vmsg">${vMsg(v)}${v.id === p.headVersionId ? html`<span class="badge badge-root">최신</span>` : ''}${v.mergeRequestId ? html`<span class="badge badge-ok">${icon('GitMerge', 12)}반영됨</span>` : ''}</div>
        <div class="meta" style="margin-top:4px">${userChip(Api.user(v.authorId))}<span>${fmtDate(v.createdAt)}</span><span>파일 ${v.files.length}개</span>${v.approvedBy ? html`<span>승인 ${Api.user(v.approvedBy).name}</span>` : ''}</div></div>
      <div class="vact"><a class="btn btn-sm" href="#/p/${p.id}?v=${v.id}">보기</a>
        ${prev ? html`<a class="btn btn-sm btn-tertiary" href="#/p/${p.id}/compare?a=${prev.id}&b=${v.id}">${icon('GitCompare', 14)}이전과 비교</a>` : ''}
        ${!prev && v.forkedFromVersionId && parentAlive ? html`<a class="btn btn-sm btn-tertiary" href="#/p/${p.id}/compare?a=${v.forkedFromVersionId}&b=${v.id}">${icon('GitCompare', 14)}원본과 비교</a>` : ''}</div>
    </div>`;
  })}</div>`;
}

/* --- 비교 --- */
function compareOptions(p) {
  const opts = [];
  const add = (proj, label) => {
    if (!proj || proj.deleted || !Api.canSee(proj)) return;
    const vs = Api.versionsOf(proj.id);
    vs.forEach((v, i) => opts.push({ id: v.id, label: `${label} · ${projTitle(proj)} v${vs.length - i} · ${vMsg(v).slice(0, 30)}` }));
  };
  add(p, '이 프로젝트');
  if (p.parentId) add(Api.rawProject(p.parentId), '원본');
  Api.childrenOf(p.id).forEach((c) => add(c, '수정본'));
  return opts;
}
function tabCompare(p, q) {
  const versions = Api.versionsOf(p.id);
  const parent = p.parentId ? Api.rawProject(p.parentId) : null;
  let a = q.a, b = q.b;
  if (!a || !b) {
    if (parent && !parent.deleted && Api.canSee(parent)) { a = parent.headVersionId; b = p.headVersionId; }
    else if (versions.length > 1) { a = versions[1].id; b = versions[0].id; }
    else { a = b = versions[0].id; }
  }
  let va, vb;
  try { va = Api.getVersion(a); vb = Api.getVersion(b); }
  catch (e) {
    return html`<div class="callout callout-warn">${icon('TriangleAlert')}<div>비교할 버전을 열 수 없습니다: ${e.message} 원본이 삭제되었거나 숨김 처리되었을 수 있습니다.
      <div style="margin-top:8px"><a class="btn btn-sm" href="#/p/${p.id}/compare?a=${versions[versions.length - 1].id}&b=${versions[0].id}">이 프로젝트의 첫 버전과 최신 버전 비교</a></div></div></div>`;
  }
  const opts = compareOptions(p);
  [va, vb].forEach((v) => { if (!opts.some((o) => o.id === v.id)) { const pr = Api.rawProject(v.projectId); opts.push({ id: v.id, label: `${projTitle(pr)} v${Api.versionNumber(v)} · ${vMsg(v).slice(0, 30)}` }); } });
  const sel = (name, cur) => html`<select name="${name}">${opts.map((o) => html`<option value="${o.id}" ${o.id === cur ? raw('selected') : ''}>${o.label}</option>`)}</select>`;
  return html`
  <form class="compare-form" data-form="compare" data-id="${p.id}">
    <label class="field"><span>기준</span>${sel('a', va.id)}</label>
    <span class="arrow" aria-hidden="true">${icon('ArrowRight')}</span>
    <label class="field"><span>비교 대상</span>${sel('b', vb.id)}</label>
    <button class="btn">${icon('GitCompare', 15)}비교</button>
  </form>
  ${renderDiff(va.files, vb.files)}`;
}
function renderDiff(aFiles, bFiles) {
  const cmp = compareFileSets(aFiles, bFiles);
  const changed = cmp.filter((x) => x.status !== 'same');
  if (!changed.length) return empty('두 버전의 내용이 같습니다');
  const count = (s) => cmp.filter((x) => x.status === s).length;
  const ST = { added: ['추가', 'badge-ok'], removed: ['삭제', 'badge-danger'], modified: ['수정', 'badge'] };
  return html`
  <div class="diff-summary"><span>바뀐 파일 <b>${changed.length}</b>개</span><span class="faint">수정 ${count('modified')} · 추가 ${count('added')} · 삭제 ${count('removed')} · 같음 ${count('same')}</span></div>
  ${changed.map((f) => {
    const ops = diffLines(f.a, f.b);
    const plus = ops.filter((o) => o.t === 'add').length, minus = ops.filter((o) => o.t === 'del').length;
    return html`<div class="panel diff-file">
      <div class="panel-head"><span class="title ellipsis">${fileIcon(f.path)}${f.path}<span class="badge ${ST[f.status][1]}">${ST[f.status][0]}</span></span>
        <span class="xs num"><span class="plus">+${plus}</span> <span class="minus">−${minus}</span></span></div>
      ${diffTable(sideBySide(ops))}</div>`;
  })}`;
}
function diffTable(rows) {
  const CONTEXT = 3;
  const changed = rows.map((r) => !(r.l && r.r && r.l.t === 'eq'));
  const show = rows.map((_, i) => {
    for (let k = Math.max(0, i - CONTEXT); k <= Math.min(rows.length - 1, i + CONTEXT); k++) if (changed[k]) return true;
    return false;
  });
  const out = []; let skip = 0;
  const cell = (c) => (c ? html`<td class="ln">${c.n}</td><td class="dc d-${c.t}"><code>${c.t === 'del' ? '- ' : c.t === 'add' ? '+ ' : '  '}${c.text}</code></td>` : html`<td class="ln"></td><td class="dc d-empty"></td>`);
  rows.forEach((r, i) => {
    if (!show[i]) { skip++; return; }
    if (skip) { out.push(html`<tr class="d-skip"><td colspan="4">같은 줄 ${skip}개 생략</td></tr>`); skip = 0; }
    out.push(html`<tr>${cell(r.l)}${cell(r.r)}</tr>`);
  });
  if (skip) out.push(html`<tr class="d-skip"><td colspan="4">같은 줄 ${skip}개 생략</td></tr>`);
  return html`<div class="code-scroll"><table class="diff">${out}</table></div>`;
}

/* --- 반영 요청 --- */
function tabMerge(p) {
  const u = Api.me();
  const incoming = Api.mergeRequestsTo(p.id);
  const outgoing = Api.mergeRequestsFrom(p.id);
  const parent = p.parentId ? Api.rawProject(p.parentId) : null;
  const canResolve = Api.canResolveFor(p, u);
  const forkReqs = Api.forkRequestsFor(p.id).filter((r) => canResolve || r.requesterId === u.id);
  const isOwner = u.id === p.ownerId && u.status === 'active';
  const pendingOut = outgoing.some((m) => m.status === 'pending');
  return html`
  ${isOwner && parent ? html`<section class="section">
    <div class="section-head"><h2>원본에 반영 요청 보내기</h2></div>
    ${parent.deleted ? html`<p class="muted small">원본이 삭제되어 반영 요청을 보낼 수 없습니다.</p>`
      : pendingOut ? html`<p class="muted small">이미 대기 중인 요청이 있습니다. 원작자가 처리하면 알림이 옵니다.</p>`
      : html`<div class="narrow stack">
        <p class="muted small">원본 「${parent.title}」의 작성자가 변경점을 확인하고 승인하면, 원본의 새 버전이 이 수정본 내용으로 교체되고 기여자 목록에 이름이 올라갑니다. 자동 병합은 하지 않습니다.</p>
        <a class="inline-link small" href="#/p/${p.id}/compare?a=${parent.headVersionId}&b=${p.headVersionId}">원본과 지금 내 코드 비교하기</a>
        <form data-form="createMR" data-id="${p.id}" class="stack-sm">
          <label class="field"><span>요청 설명</span><textarea name="message" rows="3" placeholder="무엇을, 왜 바꿨는지 적어 주세요" required></textarea></label>
          <div><button class="btn btn-primary">${icon('GitPullRequest', 15)}반영 요청 보내기</button></div>
        </form></div>`}
  </section>` : ''}
  ${p.permission === 'approval' || forkReqs.length ? html`<section class="section">
    <div class="section-head"><h2>수정본 만들기 요청<span class="count">${forkReqs.length}</span></h2></div>
    ${canResolve && u.id !== p.ownerId ? html`<div class="callout" style="margin-bottom:12px">${icon('Info')}<div>원작자가 졸업생이어서 운영진이 대신 처리할 수 있습니다.</div></div>` : ''}
    ${forkReqs.length ? html`<div>${forkReqs.map((r) => html`<div class="req">
      <div class="req-main">
        <div class="req-line">${userChip(Api.user(r.requesterId))}<b>${r.title || '(제목 없음)'}</b><span class="badge ${MR_BADGE[r.status]}">${MR_LABEL[r.status]}</span></div>
        ${r.message ? html`<div class="req-msg muted small">${r.message}</div>` : ''}
        <div class="meta" style="margin-top:6px"><span>${timeAgo(r.createdAt)}</span>${r.forkId ? html`<span>${projLink(Api.rawProject(r.forkId))}</span>` : ''}</div></div>
      ${r.status === 'pending' && canResolve ? html`<div class="row-end"><button class="btn btn-sm" data-act="forkReq" data-id="${r.id}" data-v="0">거절</button>
        <button class="btn btn-sm btn-primary" data-act="forkReq" data-id="${r.id}" data-v="1">승인</button></div>` : ''}
    </div>`)}</div>` : emptyInline('수정본 만들기 요청이 없습니다.')}</section>` : ''}
  <section class="section">
    <div class="section-head"><h2>들어온 반영 요청<span class="count">${incoming.length}</span></h2></div>
    ${incoming.length ? html`<div>${incoming.map((m) => mrItem(m, p, canResolve))}</div>` : emptyInline('이 프로젝트로 들어온 반영 요청이 없습니다.')}</section>
  ${outgoing.length ? html`<section class="section"><div class="section-head"><h2>보낸 반영 요청<span class="count">${outgoing.length}</span></h2></div><div>${outgoing.map((m) => mrItem(m, p, false))}</div></section>` : ''}`;
}
function mrItem(m, p, canResolve) {
  const from = Api.rawProject(m.fromProjectId), to = Api.rawProject(m.toProjectId);
  const baseChanged = m.status === 'pending' && to.headVersionId !== m.baseVersionId;
  return html`<div class="req">
    <div class="req-main">
      <div class="req-line"><span class="badge ${MR_BADGE[m.status]}">${MR_LABEL[m.status]}</span>${projLink(from)}${icon('ArrowRight', 14)}${projLink(to)}</div>
      <div class="req-msg">${m.message}</div>
      <div class="meta" style="margin-top:6px">${userChip(Api.user(m.authorId))}<span>${fmtDate(m.createdAt)}</span>${m.resolvedBy ? html`<span>처리 ${Api.user(m.resolvedBy).name}</span>` : ''}${m.note ? html`<span>사유: ${m.note}</span>` : ''}</div>
      ${baseChanged ? html`<div class="callout callout-warn">${icon('TriangleAlert')}<div>요청 이후 원본에 새 버전이 올라왔습니다. 승인하면 원본의 최신 변경은 이 수정본 내용으로 교체됩니다.</div></div>` : ''}
    </div>
    <div class="row-end">
      ${!to.deleted && Api.canSee(to) ? html`<a class="btn btn-sm btn-tertiary" href="#/p/${to.id}/compare?a=${to.headVersionId}&b=${m.fromVersionId}">${icon('GitCompare', 14)}변경점</a>` : ''}
      ${m.status === 'pending' && canResolve ? html`<button class="btn btn-sm" data-act="mr" data-id="${m.id}" data-v="0">거절</button>
        <button class="btn btn-sm btn-primary" data-act="mr" data-id="${m.id}" data-v="1">${icon('GitMerge', 14)}승인하고 반영</button>` : ''}
    </div></div>`;
}

/* --- 실행 --- */
/* ---------- [v2.4] 발표 모드 ----------
 * ui.present: 'code' | 'run' | null. 대상 영역(data-present)을 화면 전체로 크게 띄운다.
 * 페이지 전체를 전체화면으로 바꾸므로 그 안에서 파일을 바꿔 보거나 실행해도 유지된다. 전체화면을 못 쓰는 브라우저는 화면을 덮는 방식만 쓴다. */
const PRESENT_SCALES = [1, 1.25, 1.5, 1.75, 2, 2.5];
function presentBar() {
  const s = ui.presentScale ?? 2;
  return html`<div class="present-bar" role="toolbar" aria-label="발표 모드">
    <span class="present-hint">${icon('Presentation', 16)}발표 모드</span>
    <div class="present-tools">
      <button type="button" class="btn btn-sm" data-act="presentZoom" data-d="-1" aria-label="글자 작게" ${s <= 0 ? raw('disabled') : ''}>${icon('ZoomOut', 15)}</button>
      <span class="num present-scale">${Math.round(PRESENT_SCALES[s] * 100)}%</span>
      <button type="button" class="btn btn-sm" data-act="presentZoom" data-d="1" aria-label="글자 크게" ${s >= PRESENT_SCALES.length - 1 ? raw('disabled') : ''}>${icon('ZoomIn', 15)}</button>
      <button type="button" class="btn btn-sm btn-primary" data-act="exitPresent">${icon('Minimize2', 14)}나가기<kbd>Esc</kbd></button>
    </div></div>`;
}
const presentCls = (kind) => (ui.present === kind ? 'present-target' : '');
const presentBtn = (kind) => html`<button type="button" class="btn btn-sm btn-tertiary present-open" data-act="enterPresent" data-kind="${kind}">${icon('Presentation', 14)}발표 모드</button>`;
function applyPresent() {
  const target = ui.present ? $app().querySelector(`[data-present="${ui.present}"]`) : null;
  if (ui.present && !target) { exitPresent(); return; }
  document.body.classList.toggle('presenting', !!target);
  document.documentElement.style.setProperty('--present-scale', String(PRESENT_SCALES[ui.presentScale ?? 2]));
}
/** 다시 그리지 않고 지금 화면에서 바로 켜고 끈다 (실행 결과가 지워지지 않도록) */
function enterPresent(kind) {
  const target = $app().querySelector(`[data-present="${kind}"]`);
  if (!target) return;
  ui.present = kind;
  if (ui.presentScale == null) ui.presentScale = 2;
  target.classList.add('present-target');
  target.insertAdjacentHTML('afterbegin', presentBar().s);
  applyPresent();
  const root = document.documentElement;
  if (root.requestFullscreen && !document.fullscreenElement) root.requestFullscreen().catch(() => { /* 전체화면을 막은 브라우저는 화면 덮기만 쓴다 */ });
  target.querySelector('.present-bar [data-act=exitPresent]')?.focus({ preventScroll: true });
}
function exitPresent() {
  if (!ui.present) return;
  ui.present = null;
  document.querySelectorAll('.present-target').forEach((el) => el.classList.remove('present-target'));
  document.querySelectorAll('.present-bar').forEach((el) => el.remove());
  document.body.classList.remove('presenting');
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
}
function zoomPresent(d) {
  ui.presentScale = Math.max(0, Math.min(PRESENT_SCALES.length - 1, (ui.presentScale ?? 2) + d));
  const focused = document.activeElement?.closest?.('.present-bar') ? document.activeElement.dataset.d : null;
  document.querySelectorAll('.present-bar').forEach((el) => el.outerHTML = presentBar().s);
  applyPresent();
  if (focused) {
    const b = document.querySelector(`.present-bar [data-act=presentZoom][data-d="${focused}"]`);
    (b && !b.disabled ? b : document.querySelector('.present-bar [data-act=exitPresent]'))?.focus({ preventScroll: true });
  }
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && ui.present) exitPresent(); });

/* ---------- 실행 탭 ---------- */
/** [v2.4] 실행 화면에서 고쳐 보는 중인 코드 (저장 전). 원본 최신 버전이 바뀌면 버린다. */
function scratchOf(p) {
  const sc = ui.scratch;
  return sc && sc.projectId === p.id && sc.baseId === p.headVersionId ? sc : null;
}
const runFilesOf = (p) => (scratchOf(p) || Api.headOf(p)).files;
function tabRun(p) {
  const head = Api.headOf(p);
  const sc = scratchOf(p);
  const files = sc ? sc.files : head.files;
  const htmlEntry = files.find((f) => /^index\.html?$/i.test(f.path)) || files.find((f) => /\.html?$/i.test(f.path));
  const pyFiles = files.filter((f) => /\.py$/i.test(f.path));
  if (!htmlEntry && !pyFiles.length) return empty('브라우저에서 실행할 수 있는 파일이 없습니다', '.py 또는 .html 파일이 있으면 여기서 바로 실행할 수 있습니다.');
  const pyDefault = pyFiles.find((f) => f.path === ui.pyEntry?.[p.id]) || pyFiles.find((f) => /(^|\/)main\.py$/i.test(f.path)) || pyFiles[0];
  const changed = !!sc && !sameFileSet(sc.files, head.files);
  const usesGfx = pyFiles.some((f) => /^\s*(import|from)\s+(turtle|matplotlib)\b/m.test(f.content));
  return html`<div class="run-area ${sc ? 'has-scratch' : ''} ${presentCls('run')}" data-present="run">
    ${ui.present === 'run' ? presentBar() : ''}
    <div class="run-tools">
      ${sc ? html`<span id="scratchBadge" class="badge ${changed ? 'badge-warn' : ''}">${icon('FlaskConical', 12)}${changed ? '고쳐 보는 중 · 아직 저장 안 됨' : '고쳐 보는 중 · 바뀐 내용 없음'}</span>`
        : html`<span class="faint small">코드를 저장하지 않고 고쳐서 바로 실행해 볼 수 있습니다.</span>`}
      <div class="row">
        ${sc ? html`<button type="button" class="btn btn-sm" data-act="scratchClose" data-id="${p.id}">${icon('RotateCcw', 14)}원래 코드로</button>`
          : html`<button type="button" class="btn btn-sm" data-act="scratchOpen" data-id="${p.id}">${icon('Pencil', 14)}코드 고쳐 보기</button>`}
        ${presentBtn('run')}
      </div>
    </div>
    ${sc ? scratchPanel(p, sc) : ''}
    <div class="run-outputs">
    ${pyFiles.length ? html`<section class="run-block">
      <div class="section-head"><h2>Python 실행</h2><span class="faint xs">Pyodide · 앱과 분리된 격리 환경에서 실행</span></div>
      <div class="row"><label><span class="sr-only">실행할 파일</span><select id="pyEntry" data-change="pyEntry" data-id="${p.id}" style="width:auto;min-width:180px">${pyFiles.map((f) => html`<option ${f === pyDefault ? raw('selected') : ''}>${f.path}</option>`)}</select></label>
        <button class="btn btn-primary" data-act="runPy" data-id="${p.id}">${icon('Play', 15)}${sc ? '고친 코드 실행' : '실행'}</button>
        <button class="btn" data-act="stopPy">${icon('Square', 14)}중지</button>
        <span class="faint xs">처음 실행할 때 Python 엔진(약 10MB)을 내려받습니다.${usesGfx ? ' turtle 그림과 matplotlib 그래프는 결과 창 아래에 나옵니다. turtle 의 키보드·마우스 입력과 타이머(ontimer)는 지원하지 않고, 그래프 글자는 영어로 쓰는 것이 좋습니다(한글은 네모로 보일 수 있음).' : ''}</span></div>
      <details class="stdin"><summary>${icon('Keyboard', 15)}input() 입력값 (한 줄에 하나)</summary><textarea id="pyStdin" rows="3" placeholder="예:&#10;10&#10;홍길동"></textarea></details>
      <pre id="pyOut" class="console" aria-live="polite">실행 버튼을 누르세요.</pre>
      <div id="pyGfx" class="py-gfx"></div></section>` : ''}
    ${htmlEntry ? html`<section class="run-block">
      <div class="section-head"><h2>HTML 미리보기</h2><span class="faint xs">격리된 iframe에서 실행</span></div>
      <button class="btn btn-primary" data-act="runHtml" data-id="${p.id}" data-entry="${htmlEntry.path}">${icon('Play', 15)}${htmlEntry.path} ${sc ? '고친 코드 실행' : '실행'}</button>
      <iframe id="htmlOut" class="preview" sandbox="allow-scripts allow-modals allow-forms" title="HTML 미리보기"></iframe></section>` : ''}
    </div>
    ${coverSection(p, pyFiles.length > 0)}
  </div>`;
}
/** [v2.4] 목록 카드 대표 이미지 (작성자만): 캡처한 이미지를 올리거나, Python 실행 결과 그림을 그대로 쓴다 */
function coverSection(p, hasPy) {
  const me = Api.me();
  if (p.ownerId !== me.id || me.status !== 'active' || p.deleted) return '';
  return html`<section class="run-block cover-set">
    <div class="section-head"><h2>목록 대표 이미지</h2><span class="faint xs">프로젝트 목록에서 제목 옆에 작게 보입니다</span></div>
    <div class="cover-set-body">
      <div class="cover-now">${p.coverPath ? html`<img data-path="${p.coverPath}" alt="지금 대표 이미지" hidden>` : html`<span class="faint xs">없음</span>`}</div>
      <div class="stack grow">
        <form data-form="projectCover" data-id="${p.id}" class="row cover-form">
          <label class="grow"><span class="sr-only">대표 이미지 파일</span><input type="file" name="cover" accept="image/png,image/jpeg,image/gif,image/webp" required></label>
          <button class="btn btn-sm">${icon('Upload', 14)}${p.coverPath ? '바꾸기' : '올리기'}</button>
        </form>
        <div class="row">
          ${hasPy ? html`<button type="button" class="btn btn-sm" data-act="coverFromRun" data-id="${p.id}">${icon('Image', 14)}실행 결과 그림으로 지정</button>` : ''}
          ${p.coverPath ? html`<button type="button" class="btn btn-sm btn-tertiary" data-act="clearCover" data-id="${p.id}">지우기</button>` : ''}
        </div>
        <p class="faint xs" style="margin:0">실행 화면을 캡처해서(Windows: Win + Shift + S) 올리면 됩니다. png, jpg, gif, webp.${hasPy ? ' turtle 그림이나 matplotlib 그래프는 실행한 뒤 바로 지정할 수 있습니다.' : ''}</p>
      </div>
    </div>
  </section>`;
}
/** [v2.4] 실행 탭을 다시 그려도 실행 결과(출력·그림·HTML 미리보기·입력값)는 그대로 둔다 */
function renderKeepRun() {
  const out = document.getElementById('pyOut'); const gfx = document.getElementById('pyGfx');
  const ho = document.getElementById('htmlOut'); const stdin = document.getElementById('pyStdin');
  const doc = ho && ho.srcdoc; const sv = stdin && stdin.value;
  render();
  if (out) document.getElementById('pyOut')?.replaceWith(out);
  if (gfx) {
    document.getElementById('pyGfx')?.replaceWith(gfx);
    if (gfx._turtle) turtlePump(gfx._turtle);
  }
  const ho2 = document.getElementById('htmlOut'); if (ho2 && doc) ho2.srcdoc = doc;
  const st2 = document.getElementById('pyStdin'); if (st2 && sv) { st2.value = sv; if (sv) st2.closest('details')?.setAttribute('open', ''); }
}
/** 고쳐 보기 편집기와 저장 방법 (작성자: 새 버전 / 다른 사람: 수정본) */
function scratchPanel(p, sc) {
  const cur = sc.files.find((f) => f.path === sc.current) || sc.files[0];
  const me = Api.me();
  const active = me.status === 'active' && !p.deleted;
  const fc = active && p.ownerId !== me.id ? Api.forkCheck(p, me) : null;
  const save = !active ? html`<p class="faint small">지금은 저장할 수 없습니다. 실행해 보는 것만 가능합니다.</p>`
    : p.ownerId === me.id ? html`<form class="scratch-save" data-form="scratchSave" data-id="${p.id}" data-mode="version">
        <label class="grow"><span class="sr-only">변경 설명</span><input name="message" maxlength="500" placeholder="변경 설명 (예: 점수 계산 버그 수정)" required></label>
        <button class="btn btn-primary">${icon('Save', 14)}새 버전으로 저장</button></form>`
    : fc.ok && !fc.needsApproval ? html`<form class="scratch-save" data-form="scratchSave" data-id="${p.id}" data-mode="fork">
        <label class="grow"><span class="sr-only">수정본 제목</span><input name="title" maxlength="100" value="${p.title} 수정본" required></label>
        <button class="btn btn-primary">${icon('GitFork', 14)}수정본으로 저장</button></form>`
    : html`<p class="faint small">${fc.ok ? '원작자 승인이 필요한 프로젝트라 바로 저장할 수 없습니다. 실행해 보는 것만 가능합니다.' : fc.reason}</p>`;
  return html`<section class="scratch" aria-label="코드 고쳐 보기">
    <div class="scratch-head">
      <label><span class="sr-only">고칠 파일</span><select data-change="scratchPick" data-id="${p.id}">${sc.files.map((f) => html`<option value="${f.path}" ${f === cur ? raw('selected') : ''}>${f.path}</option>`)}</select></label>
      <span class="faint xs">실행 버튼은 여기서 고친 코드로 실행합니다. 저장하기 전에는 기록에 남지 않습니다.</span>
    </div>
    <textarea class="ed-text scratch-text" data-input="scratchText" data-path="${cur.path}" spellcheck="false" aria-label="${cur.path} 코드">${cur.content}</textarea>
    ${save}
  </section>`;
}
/* Python 실행: 부원이 올린 코드는 앱 데이터(localStorage)에 손댈 수 없도록
 * 출처가 분리된 sandbox iframe 안의 Web Worker에서 돌린다. 무한 루프는 [중지]로 iframe째 없앤다.
 * [v2.4] Pyodide 기본 패키지(numpy, matplotlib 등)를 import 에 맞춰 불러오고, turtle 은 그리기 명령을 모아 캔버스로 보낸다. */
function pyWorkerMain() {
  /* global importScripts, loadPyodide */
  // 브라우저용 turtle: 창·마우스·키보드 입력은 지원하지 않고, 그리기 명령을 모아 화면으로 보낸다
  const TURTLE_PY = `# POP-Hub browser turtle
import math, json
from _pop_bridge import turtle as _send

_ops = []
_turtles = []
_cfg = {'w': 600, 'h': 600, 'bg': 'white'}
_mode = [1.0]

def _flush(final=False):
    global _ops
    if not _ops and not final:
        return
    msg = {'ops': _ops, 'screen': dict(_cfg), 'final': final}
    if final:
        msg['turtles'] = [[round(t._x, 2), round(t._y, 2), t._h, t._pc, t._fc] for t in _turtles if t._visible]
    _ops = []
    _send(json.dumps(msg))

def _add(op):
    _ops.append(op)
    if len(_ops) >= 200:
        _flush()

def _color(c):
    if isinstance(c, (tuple, list)):
        if len(c) != 3:
            raise TypeError('색은 (r, g, b) 세 값으로 지정하세요')
        r, g, b = c
        if _mode[0] == 1.0:
            r, g, b = r * 255, g * 255, b * 255
        return 'rgb(%d,%d,%d)' % (round(r), round(g), round(b))
    return str(c)

def _colorargs(a):
    if len(a) == 1:
        return _color(a[0])
    if len(a) == 3:
        return _color(tuple(a))
    raise TypeError('잘못된 색 지정입니다')

class Vec2D(tuple):
    def __new__(cls, x, y):
        return tuple.__new__(cls, (x, y))
    def __add__(self, o):
        return Vec2D(self[0] + o[0], self[1] + o[1])
    def __sub__(self, o):
        return Vec2D(self[0] - o[0], self[1] - o[1])
    def __mul__(self, o):
        if isinstance(o, Vec2D):
            return self[0] * o[0] + self[1] * o[1]
        return Vec2D(self[0] * o, self[1] * o)
    __rmul__ = __mul__
    def __neg__(self):
        return Vec2D(-self[0], -self[1])
    def __abs__(self):
        return math.hypot(self[0], self[1])
    def __repr__(self):
        return '(%.2f,%.2f)' % (self[0], self[1])

_SPEEDS = {'fastest': 0, 'fast': 10, 'normal': 6, 'slow': 3, 'slowest': 1}

def _r(v):
    v = float(v)
    return round(v, 2) if math.isfinite(v) else 0.0

def _xy(x, y):
    if y is None:
        if hasattr(x, '_x'):
            return x._x, x._y
        x, y = x
    return x, y

_tr = [True]

class Turtle:
    def __init__(self, shape='classic', undobuffersize=1000, visible=True):
        self._x = 0.0
        self._y = 0.0
        self._h = 0.0
        self._down = True
        self._pc = 'black'
        self._fc = 'black'
        self._w = 1
        self._fill = None
        self._fops = []
        self._speed = 3
        self._visible = visible
        _turtles.append(self)
    def clone(self):
        t = Turtle(visible=self._visible)
        for k in ('_x', '_y', '_h', '_down', '_pc', '_fc', '_w', '_speed'):
            setattr(t, k, getattr(self, k))
        return t
    def _move(self, x, y):
        x = float(x)
        y = float(y)
        if self._down:
            op = ['l', _r(self._x), _r(self._y), _r(x), _r(y), self._pc, self._w, self._speed if _tr[0] else 0]
            if self._fill is not None:
                self._fops.append(op)
            else:
                _add(op)
        self._x, self._y = x, y
        if self._fill is not None:
            self._fill.append([_r(x), _r(y)])
    def forward(self, distance):
        a = math.radians(self._h)
        self._move(self._x + distance * math.cos(a), self._y + distance * math.sin(a))
    fd = forward
    def backward(self, distance):
        self.forward(-distance)
    bk = back = backward
    def left(self, angle):
        self._h = (self._h + angle) % 360
    lt = left
    def right(self, angle):
        self._h = (self._h - angle) % 360
    rt = right
    def goto(self, x, y=None):
        x, y = _xy(x, y)
        self._move(x, y)
    setpos = setposition = goto
    def teleport(self, x=None, y=None, fill_gap=False):
        d = self._down
        self._down = False
        self._move(self._x if x is None else x, self._y if y is None else y)
        self._down = d
    def setx(self, x):
        self._move(x, self._y)
    def sety(self, y):
        self._move(self._x, y)
    def setheading(self, to_angle):
        self._h = to_angle % 360
    seth = setheading
    def home(self):
        self._move(0, 0)
        self._h = 0.0
    def position(self):
        return Vec2D(self._x, self._y)
    pos = position
    def xcor(self):
        return self._x
    def ycor(self):
        return self._y
    def heading(self):
        return self._h
    def towards(self, x, y=None):
        x, y = _xy(x, y)
        return math.degrees(math.atan2(y - self._y, x - self._x)) % 360
    def distance(self, x, y=None):
        x, y = _xy(x, y)
        return math.hypot(x - self._x, y - self._y)
    def degrees(self, fullcircle=360.0):
        pass
    def radians(self):
        pass
    def penup(self):
        self._down = False
    pu = up = penup
    def pendown(self):
        self._down = True
    pd = down = pendown
    def isdown(self):
        return self._down
    def pensize(self, width=None):
        if width is None:
            return self._w
        self._w = width
    width = pensize
    def pen(self, pen=None, **kw):
        d = dict(pen or {})
        d.update(kw)
        if 'pencolor' in d: self.pencolor(d['pencolor'])
        if 'fillcolor' in d: self.fillcolor(d['fillcolor'])
        if 'pensize' in d: self.pensize(d['pensize'])
        if 'pendown' in d: self._down = bool(d['pendown'])
        if 'speed' in d: self.speed(d['speed'])
        return {'pencolor': self._pc, 'fillcolor': self._fc, 'pensize': self._w, 'pendown': self._down, 'speed': self._speed, 'shown': self._visible}
    def pencolor(self, *args):
        if not args:
            return self._pc
        self._pc = _colorargs(args)
    def fillcolor(self, *args):
        if not args:
            return self._fc
        self._fc = _colorargs(args)
    def color(self, *args):
        if not args:
            return (self._pc, self._fc)
        if len(args) == 2:
            self._pc = _color(args[0])
            self._fc = _color(args[1])
        else:
            self._pc = self._fc = _colorargs(args)
    def begin_fill(self):
        self._flushfill()
        self._fill = [[_r(self._x), _r(self._y)]]
    def end_fill(self):
        # 채우기를 먼저, 그 사이에 그린 선을 위에 그린다 (실제 turtle 처럼 선이 가려지지 않게)
        if self._fill is not None and len(self._fill) > 2:
            _add(['f', self._fill, self._fc, self._pc, self._w, self._down])
        self._fill = None
        self._flushfill()
    def _flushfill(self):
        ops, self._fops = self._fops, []
        for op in ops:
            _add(op)
    def filling(self):
        return self._fill is not None
    def circle(self, radius, extent=None, steps=None):
        if extent is None:
            extent = 360
        frac = abs(extent) / 360.0
        if steps is None:
            steps = 1 + int(min(11 + abs(radius) / 6.0, 59.0) * frac)
        w = 1.0 * extent / steps
        w2 = 0.5 * w
        l = 2.0 * radius * math.sin(math.radians(w2))
        if radius < 0:
            l, w, w2 = -l, -w, -w2
        self.left(w2)
        for _ in range(steps):
            self.forward(l)
            self.left(w)
        self.right(w2)
    def dot(self, size=None, *color):
        if size is None:
            size = max(self._w + 4, self._w * 2)
        c = _colorargs(color) if color else self._pc
        _add(['d', _r(self._x), _r(self._y), size, c])
    def write(self, arg, move=False, align='left', font=('Arial', 8, 'normal')):
        f = list(font) if isinstance(font, (tuple, list)) else [str(font)]
        while len(f) < 3:
            f.append(8 if len(f) == 1 else 'normal')
        _add(['w', _r(self._x), _r(self._y), str(arg), self._pc, str(align), str(f[0]), f[1], str(f[2])])
    def speed(self, speed=None):
        if speed is None:
            return self._speed
        if isinstance(speed, str):
            speed = _SPEEDS.get(speed, 3)
        speed = int(round(speed))
        self._speed = speed if 1 <= speed <= 10 else 0
    def hideturtle(self):
        self._visible = False
    ht = hideturtle
    def showturtle(self):
        self._visible = True
    st = showturtle
    def isvisible(self):
        return self._visible
    def shape(self, name=None):
        return 'classic'
    def shapesize(self, *a, **k):
        return None
    turtlesize = shapesize
    def stamp(self):
        return 0
    def clearstamps(self, n=None):
        pass
    def clear(self):
        _add(['c'])
    def reset(self):
        _add(['c'])
        self._x = self._y = self._h = 0.0
        self._down = True
        self._pc = self._fc = 'black'
        self._w = 1
        self._fill = None
    def getscreen(self):
        return _SCREEN
    def onclick(self, *a, **k):
        pass
    def onrelease(self, *a, **k):
        pass
    def ondrag(self, *a, **k):
        pass
    def undo(self):
        pass
    def tilt(self, *a):
        pass

Pen = RawTurtle = RawPen = Turtle

class _Screen:
    def bgcolor(self, *args):
        if not args:
            return _cfg['bg']
        _cfg['bg'] = _colorargs(args)
        _add(['b', _cfg['bg']])
    def setup(self, width=600, height=600, startx=None, starty=None):
        if isinstance(width, float) and width <= 1:
            width = 800 * width
        if isinstance(height, float) and height <= 1:
            height = 600 * height
        _cfg['w'] = max(50, min(2000, int(width)))
        _cfg['h'] = max(50, min(2000, int(height)))
    def screensize(self, canvwidth=None, canvheight=None, bg=None):
        if canvwidth is None and canvheight is None and bg is None:
            return (_cfg['w'], _cfg['h'])
        if canvwidth:
            _cfg['w'] = max(50, min(2000, int(canvwidth)))
        if canvheight:
            _cfg['h'] = max(50, min(2000, int(canvheight)))
        if bg is not None:
            self.bgcolor(bg)
    def colormode(self, cmode=None):
        if cmode is None:
            return 255 if _mode[0] == 255 else 1.0
        _mode[0] = 255 if cmode == 255 else 1.0
    def title(self, *a):
        pass
    def tracer(self, n=None, delay=None):
        # tracer(0): 움직임 없이 한 번에 그린다
        if n is None:
            return 1 if _tr[0] else 0
        _tr[0] = bool(n)
    def update(self):
        _flush()
    def setworldcoordinates(self, *a):
        pass
    def register_shape(self, *a, **k):
        pass
    addshape = register_shape
    def bgpic(self, *a):
        return 'nopic'
    def delay(self, *a):
        pass
    def listen(self, *a):
        pass
    def onkey(self, *a, **k):
        pass
    onkeypress = onkeyrelease = onkey
    def onclick(self, *a, **k):
        pass
    onscreenclick = onclick
    def ontimer(self, *a, **k):
        pass
    def mode(self, *a):
        pass
    def window_width(self):
        return _cfg['w']
    def window_height(self):
        return _cfg['h']
    def turtles(self):
        return list(_turtles)
    def clear(self):
        _add(['c'])
    clearscreen = resetscreen = reset = clear
    def mainloop(self):
        _flush()
    done = exitonclick = mainloop
    def bye(self):
        pass
    def textinput(self, title, prompt):
        return input(prompt)
    def numinput(self, title, prompt, default=None, minval=None, maxval=None):
        s = input(prompt)
        try:
            return float(s)
        except Exception:
            return default

_SCREEN = _Screen()
def Screen():
    return _SCREEN
_default = []
def _t():
    if not _default:
        _default.append(Turtle())
    return _default[0]
def getturtle():
    return _t()
getpen = getturtle

for _n in ['forward', 'fd', 'backward', 'bk', 'back', 'left', 'lt', 'right', 'rt', 'goto', 'setpos', 'setposition', 'teleport', 'setx', 'sety',
           'setheading', 'seth', 'home', 'position', 'pos', 'xcor', 'ycor', 'heading', 'towards', 'distance', 'penup', 'pu', 'up', 'pendown', 'pd',
           'down', 'isdown', 'pensize', 'width', 'pen', 'pencolor', 'fillcolor', 'color', 'begin_fill', 'end_fill', 'filling', 'circle', 'dot',
           'write', 'speed', 'hideturtle', 'ht', 'showturtle', 'st', 'isvisible', 'shape', 'shapesize', 'turtlesize', 'stamp', 'clearstamps',
           'clear', 'reset', 'undo', 'tilt', 'onrelease', 'ondrag', 'degrees', 'radians', 'clone']:
    globals()[_n] = (lambda n: lambda *a, **k: getattr(_t(), n)(*a, **k))(_n)
for _n in ['bgcolor', 'setup', 'screensize', 'colormode', 'title', 'tracer', 'update', 'delay', 'listen', 'onkey', 'onkeypress', 'onkeyrelease',
           'setworldcoordinates', 'register_shape', 'addshape', 'bgpic',
           'onscreenclick', 'ontimer', 'mode', 'window_width', 'window_height', 'turtles', 'clearscreen', 'resetscreen', 'mainloop', 'done',
           'exitonclick', 'bye', 'textinput', 'numinput']:
    globals()[_n] = (lambda n: lambda *a, **k: getattr(_SCREEN, n)(*a, **k))(_n)
def onclick(*a, **k):
    pass
class Terminator(Exception):
    pass
class TurtleGraphicsError(Exception):
    pass
def _finish():
    for t in _turtles:
        t._flushfill()
    _flush(True)
`;
  // matplotlib: 창 대신 PNG 로 그려 화면으로 보낸다 (plt.show() 와 실행이 끝날 때)
  const MPL_PY = `# POP-Hub matplotlib bridge
import io, base64, warnings
from _pop_bridge import image as _image
_plt = []

def setup():
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    warnings.filterwarnings('ignore', message='.*Glyph.*')
    plt.close('all')
    plt.show = show
    _plt[:] = [plt]

def show(*args, **kwargs):
    if not _plt:
        return
    plt = _plt[0]
    for n in plt.get_fignums():
        fig = plt.figure(n)
        buf = io.BytesIO()
        fig.savefig(buf, format='png', dpi=100, bbox_inches='tight')
        _image(base64.b64encode(buf.getvalue()).decode('ascii'))
    plt.close('all')
`;
  let pyP = null;
  onmessage = async (e) => {
    const { files, entry, stdin } = e.data;
    try {
      if (!pyP) {
        postMessage({ t: 'status', s: 'Python 엔진을 준비하는 중입니다… (처음 한 번만)' });
        importScripts('https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js');
        pyP = loadPyodide().then((py) => {
          py.registerJsModule('_pop_bridge', { turtle: (s) => postMessage({ t: 'turtle', s }), image: (s) => postMessage({ t: 'img', s }) });
          py.FS.mkdirTree('/home/pyodide/_pop');
          py.FS.writeFile('/home/pyodide/_pop/turtle.py', TURTLE_PY);
          py.FS.writeFile('/home/pyodide/_pop/_popmpl.py', MPL_PY);
          return py;
        });
      }
      const py = await pyP;
      // 프로젝트가 import 하는 Pyodide 기본 패키지(numpy, matplotlib, pandas 등)를 불러온다
      const pyCode = files.filter((f) => /\.py$/i.test(f.path)).sort((a, b) => (b.path === entry) - (a.path === entry)).map((f) => f.content);
      const allCode = pyCode.join('\n');
      // 파일마다 따로 찾는다 (한 파일의 문법 오류 때문에 다른 파일의 패키지를 못 불러오는 일이 없도록)
      for (const code of pyCode) {
        try {
          await py.loadPackagesFromImports(code, {
            messageCallback: (m) => { if (/^Loading /.test(m)) postMessage({ t: 'status', s: '패키지를 불러오는 중입니다… (' + m.replace(/^Loading /, '') + ')' }); },
            errorCallback: () => {},
          });
        } catch (err) { postMessage({ t: 'err', s: '패키지를 불러오지 못했습니다: ' + ((err && err.message) || err) }); }
      }
      postMessage({ t: 'clear' });
      py.setStdout({ batched: (s) => postMessage({ t: 'out', s }) });
      py.setStderr({ batched: (s) => postMessage({ t: 'err', s }) });
      const lines = String(stdin || '').split('\n');
      if (lines[lines.length - 1] === '') lines.pop();
      py.setStdin({ stdin: () => (lines.length ? lines.shift() : null) });
      const dir = '/home/pyodide/run_' + Date.now();
      for (const f of files) {
        const full = dir + '/' + f.path;
        py.FS.mkdirTree(full.slice(0, full.lastIndexOf('/')));
        py.FS.writeFile(full, f.content);
      }
      const entryDir = (dir + '/' + entry).slice(0, (dir + '/' + entry).lastIndexOf('/'));
      // 이전 실행에서 불러온 프로젝트 모듈과 turtle 상태를 지워 새 코드가 쓰이도록 한다
      py.runPython(`
import sys, os
for _k in [k for k, m in list(sys.modules.items()) if (getattr(m, '__file__', '') or '').startswith('/home/pyodide/run_')]:
    del sys.modules[_k]
for _k in ('turtle', '_popmpl'):
    sys.modules.pop(_k, None)
sys.path = [p for p in sys.path if not p.startswith('/home/pyodide/run_') and p != '/home/pyodide/_pop']
sys.path.insert(0, '/home/pyodide/_pop')
sys.path.insert(0, ${JSON.stringify(entryDir)})
os.chdir(${JSON.stringify(dir)})
`);
      if (/\bmatplotlib\b/.test(allCode)) py.runPython('import _popmpl\n_popmpl.setup()');
      const g = py.toPy({ __name__: '__main__' });
      const t0 = performance.now();
      try {
        await py.runPythonAsync(files.find((f) => f.path === entry).content, { globals: g, filename: entry });
      } finally {
        g.destroy();
        // 그리다 만 그림·그래프도 보여 준다
        try { py.runPython("import sys\nfor _n, _f in (('turtle', '_finish'), ('_popmpl', 'show')):\n    _m = sys.modules.get(_n)\n    if _m: getattr(_m, _f)()"); } catch (err2) { /* 그림 내보내기 실패는 실행 결과에 영향 없음 */ }
      }
      postMessage({ t: 'done', ms: Math.round(performance.now() - t0) });
    } catch (err) {
      if (!pyP || String(err).includes('importScripts')) pyP = null;
      postMessage({ t: 'err', s: String((err && err.message) || err) });
      postMessage({ t: 'fail' });
    }
  };
}
const PY_FRAME_DOC = `<!DOCTYPE html><meta charset="utf-8"><script>
const w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify('(' + pyWorkerMain.toString() + ')()')}], { type: 'text/javascript' })));
w.onmessage = (e) => parent.postMessage(e.data, '*');
w.onerror = (e) => { e.preventDefault(); parent.postMessage({ t: 'err', s: 'Python 엔진을 불러오지 못했습니다. 인터넷 연결을 확인하세요. (' + e.message + ')' }, '*'); parent.postMessage({ t: 'fail' }, '*'); };
onmessage = (e) => { if (e.source === parent) w.postMessage(e.data); };
<\/script>`;
const PyRunner = { frame: null, ready: null, onMsg: null };
window.addEventListener('message', (e) => {
  if (PyRunner.frame && e.source === PyRunner.frame.contentWindow && e.data && typeof e.data.t === 'string') PyRunner.onMsg?.(e.data);
});
function getPyFrame() {
  if (PyRunner.frame) return PyRunner.frame;
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-scripts');
  f.style.display = 'none';
  PyRunner.ready = new Promise((r) => { f.onload = r; });
  f.srcdoc = PY_FRAME_DOC;
  document.body.appendChild(f);
  return (PyRunner.frame = f);
}
function stopPython() {
  if (!PyRunner.frame) return;
  PyRunner.frame.remove(); PyRunner.frame = null;
  PyRunner.onMsg?.({ t: 'stopped' });
}
async function runPython(files, entry, out, stdin, gfx) {
  files = files.map((f) => ({ path: f.path, content: f.content }));
  const frame = getPyFrame();
  await PyRunner.ready;
  out.textContent = '';
  if (gfx) { gfx.innerHTML = ''; delete gfx._turtle; }
  let figs = 0;
  const write = (s, err) => { const span = document.createElement('span'); if (err) span.className = 'err'; span.textContent = s + '\n'; out.appendChild(span); out.scrollTop = out.scrollHeight; };
  return new Promise((resolve) => {
    PyRunner.onMsg = (m) => {
      if (m.t === 'status') out.textContent = m.s;
      else if (m.t === 'clear') out.textContent = '';
      else if (m.t === 'out') write(m.s);
      else if (m.t === 'err') write(m.s, true);
      else if (m.t === 'img' && gfx && typeof m.s === 'string') {
        const fig = document.createElement('figure'); fig.className = 'py-fig';
        const img = document.createElement('img'); img.src = 'data:image/png;base64,' + m.s.replace(/[^A-Za-z0-9+/=]/g, ''); img.alt = `matplotlib 그래프 ${++figs}`;
        fig.appendChild(img); gfx.appendChild(fig);
      } else if (m.t === 'turtle' && gfx && typeof m.s === 'string') {
        try { turtleFeed(gfx, JSON.parse(m.s)); } catch (err) { console.warn('turtle 그림을 그리지 못했습니다', err); }
      } else if (m.t === 'done') { write(`\n실행 완료 · ${m.ms}ms`); resolve(); }
      else if (m.t === 'fail') resolve();
      else if (m.t === 'stopped') { write('\n실행을 중지했습니다.', true); resolve(); }
    };
    frame.contentWindow.postMessage({ files, entry, stdin }, '*');
  });
}
/* turtle 그림: 그리기 명령을 받아 캔버스에 차례로 그린다 (turtle 좌표: 가운데가 (0,0), 위가 +y). speed(0) 은 바로, 나머지는 속도에 맞춰 움직인다. */
function turtleFeed(gfx, msg) {
  let st = gfx._turtle;
  if (!st) {
    const wrap = document.createElement('div'); wrap.className = 'turtle-wrap';
    const c = document.createElement('canvas'); c.className = 'turtle-canvas'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'turtle 그림');
    wrap.appendChild(c); gfx.prepend(wrap);
    st = gfx._turtle = { c, ctx: c.getContext('2d'), q: [], i: 0, w: 0, h: 0, running: false, turtles: null };
  }
  const s0 = msg.screen || {};
  const clampDim = (v) => Math.max(50, Math.min(2000, Math.round(Number(v)) || 600));
  const scr = { w: clampDim(s0.w), h: clampDim(s0.h), bg: String(s0.bg || 'white') };
  if (st.w !== scr.w || st.h !== scr.h) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    st.w = scr.w; st.h = scr.h;
    st.c.width = Math.round(scr.w * dpr); st.c.height = Math.round(scr.h * dpr);
    st.c.style.aspectRatio = `${scr.w} / ${scr.h}`;
    st.c.style.maxWidth = scr.w + 'px';
    st.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (!st.bgSet) { st.c.style.background = scr.bg || 'white'; st.bgSet = true; }
  (msg.ops || []).forEach((op) => st.q.push(op));
  if (msg.final) st.turtles = msg.turtles || [];
  turtlePump(st);
}
function turtleOp(st, op) {
  const ctx = st.ctx; const X = (x) => st.w / 2 + Number(x); const Y = (y) => st.h / 2 - Number(y);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  switch (op[0]) {
    case 'l': ctx.strokeStyle = op[5]; ctx.lineWidth = Number(op[6]) || 1; ctx.beginPath(); ctx.moveTo(X(op[1]), Y(op[2])); ctx.lineTo(X(op[3]), Y(op[4])); ctx.stroke(); break;
    case 'f': {
      const pts = Array.isArray(op[1]) ? op[1] : [];
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)))); ctx.closePath();
      ctx.fillStyle = op[2]; ctx.fill('evenodd');
      break;
    }
    case 'd': ctx.beginPath(); ctx.arc(X(op[1]), Y(op[2]), Math.max(0.5, Number(op[3]) / 2), 0, Math.PI * 2); ctx.fillStyle = op[4]; ctx.fill(); break;
    case 'w': {
      const style = String(op[8] || '');
      const px = Math.max(6, Math.min(200, Math.round((Number(op[7]) || 8) * 1.33)));
      ctx.font = `${/italic/.test(style) ? 'italic ' : ''}${/bold/.test(style) ? 'bold ' : ''}${px}px "${String(op[6]).replace(/["\\;{}]/g, '')}", "Pretendard", sans-serif`;
      ctx.fillStyle = op[4]; ctx.textAlign = op[5] === 'center' ? 'center' : op[5] === 'right' ? 'right' : 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(op[3]), X(op[1]), Y(op[2])); break;
    }
    case 'b': st.c.style.background = op[1]; break;
    case 'c': ctx.clearRect(0, 0, st.w, st.h); break;
    default: break;
  }
}
function turtleArrows(st) {
  const ctx = st.ctx;
  (st.turtles || []).forEach(([x, y, h, pc, fc]) => {
    const a = (Number(h) * Math.PI) / 180; const cx = st.w / 2 + Number(x); const cy = st.h / 2 - Number(y);
    const pt = (dx, dy) => [cx + dx * Math.cos(a) + dy * Math.sin(a), cy - dx * Math.sin(a) + dy * Math.cos(a)];
    ctx.beginPath(); [pt(9, 0), pt(-5, 5), pt(-2, 0), pt(-5, -5)].forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath();
    ctx.fillStyle = fc; ctx.fill(); ctx.strokeStyle = pc; ctx.lineWidth = 1; ctx.stroke();
  });
}
function turtlePump(st) {
  if (st.running) return;
  st.running = true;
  const instant = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const frame = window.requestAnimationFrame ? (fn) => window.requestAnimationFrame(fn) : (fn) => setTimeout(fn, 16);
  const step = () => {
    if (!st.c.isConnected) { st.running = false; return; }
    let drawn = 0;
    while (st.i < st.q.length) {
      const op = st.q[st.i];
      if (!instant && op[0] === 'l' && op[7]) {
        // 속도 1~10: 한 프레임에 그리는 선 수. 남은 양이 아주 많으면 빨리 감는다
        const per = Math.max(1, Math.round((op[7] * op[7]) / 4)) * (st.q.length - st.i > 4000 ? 8 : 1);
        if (drawn >= per) break;
        drawn++;
      }
      try { turtleOp(st, op); } catch (err) { /* 잘못된 명령 하나는 건너뛴다 */ }
      st.i++;
    }
    if (st.i > 5000) { st.q = st.q.slice(st.i); st.i = 0; }
    if (st.i < st.q.length) frame(step);
    else { st.running = false; if (st.turtles) { turtleArrows(st); st.turtles = null; } }
  };
  frame(step);
}
function buildHtmlDoc(files, entry) {
  const find = (rel) => { const p = resolvePath(dirName(entry), rel); return p ? files.find((f) => f.path === p) : null; };
  let doc = files.find((f) => f.path === entry).content;
  doc = doc.replace(/<link\b[^>]*>/gi, (m) => {
    if (!/rel=["']?stylesheet/i.test(m)) return m;
    const href = (m.match(/href=["']([^"']+)["']/i) || [])[1];
    const f = href && find(href);
    return f ? `<style>\n${f.content}\n</style>` : m;
  });
  doc = doc.replace(/<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (m, a, src, b) => {
    const f = find(src);
    return f ? `<script${a}${b}>\n${f.content.replace(/<\/script/gi, '<\\/script')}\n</script>` : m;
  });
  return doc;
}

/* ---------- 수정본 만들기 ---------- */
function viewFork(id, q = {}) {
  const p = Api.getProject(id);
  const c = Api.forkCheck(p);
  if (!c.ok) throw new Error(c.reason);
  const root = Api.rawProject(p.rootId);
  // 차시 과제로 시작: 이 프로젝트가 그 차시의 시작 코드일 때만
  const sess = q.session ? Api.sessionById(q.session) : null;
  const asTask = !!sess && sess.starterProjectId === p.id && !c.needsApproval && !Api.isPastYear(sess.year);
  const me = Api.me();
  return html`
  <div class="eyebrow"><a href="#/">프로젝트</a>${icon('ChevronRight', 13)}<a href="#/p/${p.id}">${p.title}</a>${icon('ChevronRight', 13)}<span>${c.needsApproval ? '수정본 요청' : '수정본 만들기'}</span></div>
  ${pageHeader(asTask ? `${sess.no}차시 과제 시작하기` : c.needsApproval ? '수정본 만들기 요청' : '수정본 만들기',
    `「${p.title}」의 최신 버전을 복사해 내 프로젝트를 만듭니다. 새 프로젝트는 원본 아래에 이어지고, 최초 원작자(${Api.user(root.ownerId).name})가 자동으로 표기됩니다.`)}
  <div class="narrow stack">
    ${c.needsApproval ? html`<div class="callout callout-warn">${icon('ShieldCheck')}<div>원작자가 <b>승인 필요</b>로 설정한 프로젝트입니다. 요청을 보내면 원작자가 승인한 뒤 수정본이 만들어집니다.</div></div>` : ''}
    ${asTask ? html`<div class="callout">${icon('CalendarDays')}<div>만들어진 수정본은 <b>${sess.year}년 ${sess.no}차시</b>에 자동으로 연결되어 과제 제출로 집계됩니다.</div></div>` : ''}
    <form data-form="${c.needsApproval ? 'forkRequest' : 'fork'}" data-id="${p.id}" data-session="${asTask ? sess.id : ''}" class="stack">
      <label class="field"><span>수정본 제목</span><input name="title" value="${asTask ? `${p.title} - ${me.name}` : `${p.title} 수정본`}" required maxlength="100"></label>
      ${asTask ? '' : kindSelect()}
      <label class="field"><span>${c.needsApproval ? '요청 메시지' : '설명'}</span><textarea name="description" rows="3" placeholder="${c.needsApproval ? '무엇을 바꾸고 싶은지 적어 주세요' : '어떤 점을 발전시킬 예정인가요?'}"></textarea></label>
      <div class="form-footer"><a class="btn btn-tertiary" href="#/p/${p.id}">취소</a><button class="btn btn-primary">${icon('GitFork', 15)}${c.needsApproval ? '요청 보내기' : '수정본 만들기'}</button></div>
    </form></div>`;
}

/* ---------- [v2.3] 원본 업데이트 가져오기 ---------- */
function syncCallout(p) {
  const up = parentUpdateOf(p);
  if (!up) return '';
  return html`<div class="callout callout-info sync-callout">${icon('RefreshCw')}<div>원본 「${up.parent.title}」에 ${up.count ? `확인하지 않은 새 버전 ${up.count}개가` : '새 버전이'} 있습니다.
    <a class="inline-link" href="#/p/${p.id}/sync">바뀐 내용 보고 가져오기</a></div></div>`;
}
/** 확인한 원본 버전(base) → 원본 최신(theirs) 사이에 바뀐 파일과, 내 코드(mine)의 상태 */
function syncRows(baseFiles, theirsFiles, mineFiles) {
  const B = baseFiles ? new Map(baseFiles.map((f) => [f.path, f.content])) : null;
  const T = new Map(theirsFiles.map((f) => [f.path, f.content]));
  const M = new Map(mineFiles.map((f) => [f.path, f.content]));
  const paths = [...new Set([...(B ? B.keys() : []), ...T.keys(), ...M.keys()])].sort();
  const rows = [];
  for (const path of paths) {
    const b = B ? B.get(path) : undefined, t = T.get(path), m = M.get(path);
    const parentChanged = B ? b !== t : t !== m;
    if (!parentChanged || t === m) continue; // 원본이 안 바뀌었거나, 이미 내 코드와 같으면 할 일이 없다
    const mineChanged = B ? m !== b : true;   // 확인한 버전을 모르면 충돌로 보고 내 것을 지킨다
    const kind = t === undefined ? 'removed' : (B ? b === undefined : m === undefined) ? 'added' : 'modified';
    rows.push({ path, base: b ?? '', theirs: t, mine: m, kind, conflict: mineChanged });
  }
  return rows;
}
function viewSync(id) {
  const p = Api.getProject(id);
  const u = Api.me();
  if (p.deleted) throw new Error('삭제된 프로젝트입니다.');
  if (!p.parentId) throw new Error('원본이 없는 프로젝트입니다.');
  if (p.ownerId !== u.id || u.status !== 'active') throw new Error('수정본 작성자만 원본의 변경을 가져올 수 있습니다.');
  const parent = Api.rawProject(p.parentId);
  const top = html`<div class="eyebrow"><a href="#/">프로젝트</a>${icon('ChevronRight', 13)}<a href="#/p/${p.id}">${p.title}</a>${icon('ChevronRight', 13)}<span>원본 변경 가져오기</span></div>`;
  if (!parent || parent.deleted || !Api.canSee(parent)) {
    return html`${top}${pageHeader('원본 변경 가져오기')}<div class="callout callout-warn">${icon('TriangleAlert')}<div>원본이 삭제되었거나 숨김 처리되어 가져올 수 없습니다. 내 수정본은 그대로 남습니다.</div></div>`;
  }
  const up = parentUpdateOf(p);
  if (!up) {
    return html`${top}${pageHeader('원본 변경 가져오기', `원본 「${parent.title}」`)}
      ${empty('원본의 최신 버전까지 모두 확인했습니다', '원본에 새 버전이 올라오면 알림으로 알려 드립니다.', html`<a class="btn btn-sm" href="#/p/${p.id}">내 수정본으로</a>`)}`;
  }
  const baseV = versionOrNull(up.base);
  const theirs = Api.getVersion(up.head);
  const mine = Api.headOf(p);
  const rows = syncRows(baseV ? baseV.files : null, theirs.files, mine.files);
  const KIND = { modified: ['원본에서 수정', 'badge'], added: ['원본에 추가', 'badge-ok'], removed: ['원본에서 삭제', 'badge-danger'] };
  const parentVs = Api.versionsOf(parent.id);
  const newer = parentVs.slice(0, up.count ?? parentVs.length).filter((v) => v.id !== up.base);
  return html`${top}
  ${pageHeader('원본 변경 가져오기', `원본 「${parent.title}」에 올라온 새 버전의 변경을 파일별로 골라 내 수정본에 가져옵니다. 자동 병합은 하지 않습니다.`)}
  <div class="narrow stack">
    ${newer.length ? html`<section><div class="section-head"><h2>확인하지 않은 원본 버전<span class="count">${newer.length}</span></h2></div>
      <div>${newer.map((v) => html`<div class="vrow"><div class="grow"><div class="vmsg">${vMsg(v)}</div>
        <div class="meta" style="margin-top:4px">${userChip(Api.user(v.authorId))}<span>${fmtDate(v.createdAt)}</span></div></div></div>`)}</div></section>` : ''}
    ${!baseV ? html`<div class="callout callout-warn">${icon('TriangleAlert')}<div>어느 원본 버전에서 시작했는지 알 수 없어, 내 코드와 다른 파일은 모두 "내 것 유지"로 골라 두었습니다.</div></div>` : ''}
    ${rows.length ? html`<form data-form="syncParent" data-id="${p.id}" data-ver="${up.head}" class="stack">
      ${rows.map((r, i) => html`<div class="panel diff-file sync-file">
        <input type="hidden" name="path" value="${r.path}">
        <div class="panel-head"><span class="title ellipsis">${fileIcon(r.path)}${r.path}<span class="badge ${KIND[r.kind][1]}">${KIND[r.kind][0]}</span>${r.conflict ? html`<span class="badge badge-warn" title="내 수정본에서도 이 파일을 바꿨습니다">${icon('TriangleAlert', 12)}내 코드도 바뀜</span>` : ''}</span></div>
        <fieldset class="sync-choice"><legend class="sr-only">${r.path} 처리 방법</legend>
          <label><input type="radio" name="c${i}" value="take" ${r.conflict ? '' : raw('checked')}>${r.kind === 'removed' ? '원본처럼 삭제' : '원본 것으로 바꾸기'}</label>
          <label><input type="radio" name="c${i}" value="keep" ${r.conflict ? raw('checked') : ''}>${r.mine === undefined ? '가져오지 않기' : '내 것 유지'}</label>
        </fieldset>
        ${r.conflict ? html`<p class="faint xs sync-warn">${r.mine === undefined ? '내가 지운 파일입니다. 원본 것으로 바꾸면 원본 최신 내용으로 다시 생깁니다.'
          : r.theirs === undefined ? '원본에서는 지웠지만 내 수정본에서 고친 파일입니다. 원본처럼 삭제하면 내가 고친 내용도 사라집니다.'
          : '원본 것으로 바꾸면 이 파일에서 내가 고친 내용이 사라집니다. 아래 "내 코드와 비교"를 보고 필요한 부분은 가져온 뒤 직접 다시 고치세요.'}</p>` : ''}
        <div class="sync-diff-label xs faint">원본에서 바뀐 내용</div>
        ${diffTable(sideBySide(diffLines(r.base, r.theirs ?? '')))}
        ${r.conflict && r.mine !== undefined ? html`<details class="sync-mine"><summary class="xs">내 코드와 비교 (왼쪽: 내 코드 · 오른쪽: 원본 최신)</summary>${diffTable(sideBySide(diffLines(r.mine, r.theirs ?? '')))}</details>` : ''}
      </div>`)}
      <label class="field"><span>변경 설명</span><input name="message" maxlength="500" value="원본 「${parent.title}」의 변경 가져오기"></label>
      <div class="form-footer"><button type="button" class="btn btn-tertiary" data-act="syncAck" data-id="${p.id}" data-v="${up.head}">가져오지 않고 확인만 하기</button>
        <button class="btn btn-primary">${icon('Download', 15)}선택한 대로 가져오기</button></div>
    </form>` : html`${empty('원본의 변경이 이미 내 코드에 들어 있습니다', '확인만 하면 알림이 다시 뜨지 않습니다.')}
      <div class="form-footer"><button class="btn btn-primary" data-act="syncAck" data-id="${p.id}" data-v="${up.head}">${icon('Check', 15)}확인했습니다</button></div>`}
  </div>`;
}

/* ---------- 파일 편집기 (새 프로젝트 · 새 버전 공용) ---------- */
function ensureEditor(key, files) {
  // 편집기마다 따로 보관해서, 다른 화면에 다녀와도 저장 전 편집 내용이 남도록 한다
  if (!ui.editors[key]) {
    const list = sortFiles(files.map((f) => ({ ...f })));
    ui.editors[key] = { key, files: list, current: list[0]?.path || null, message: '' };
  }
  return (ui.editor = ui.editors[key]);
}
function editorPane(st) {
  const cur = st.files.find((f) => f.path === st.current);
  // 용량 현황: 전체 한도 대비 사용량과, 파일당 한도를 넘는 파일 수
  const total = st.files.reduce((n, f) => n + byteSize(f.content), 0);
  const perFile = Api.settings().maxFileKB * 1024;
  const tooBig = st.files.filter((f) => byteSize(f.content) > perFile).length;
  const pct = Math.min(100, Math.round((total / PROJECT_LIMIT) * 100));
  return html`<div class="editor">
    <aside class="ed-side" aria-label="파일">
      <div class="ed-head">
        <span class="faint xs">파일 ${st.files.length}개</span>
        <button type="button" class="btn btn-sm btn-tertiary btn-danger" data-act="edClearAll" ${st.files.length ? '' : raw('disabled')}>${icon('Trash2', 13)}전체 삭제</button>
      </div>
      <div class="ed-list">${sortFiles(st.files).map((f) => html`<div class="ed-file ${f.path === st.current ? 'on' : ''}">
        <a href="#" data-act="edSelect" data-path="${f.path}">${fileIcon(f.path)}<span class="ellipsis">${f.path}</span></a>
        <span class="ed-tools"><button type="button" aria-label="${f.path} 이름 바꾸기" title="이름 바꾸기" data-act="edRename" data-path="${f.path}">${icon('Pencil', 13)}</button>
        <button type="button" aria-label="${f.path} 빼기" title="목록에서 빼기" data-act="edDelete" data-path="${f.path}">${icon('X', 13)}</button></span></div>`)}
        ${st.files.length ? '' : html`<div class="empty-inline" style="padding:12px">파일이 없습니다.</div>`}</div>
      <div class="ed-buttons">
        <button type="button" class="btn btn-sm btn-tertiary" data-act="edAdd">${icon('FilePlus', 14)}새 파일</button>
        <label class="btn btn-sm btn-tertiary file-label">${icon('Upload', 14)}파일·ZIP 올리기<input type="file" multiple data-change="edUpload"></label>
        <label class="btn btn-sm btn-tertiary file-label">${icon('FolderUp', 14)}폴더 올리기<input type="file" webkitdirectory data-change="edUpload"></label>
      </div>
      <div class="ed-usage ${total > PROJECT_LIMIT || tooBig ? 'over' : ''}">
        <div class="row-between"><span>용량</span><span class="num">${fmtSize(total)} / ${fmtSize(PROJECT_LIMIT)}</span></div>
        <div class="bar" role="progressbar" aria-label="프로젝트 용량" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
        ${tooBig ? html`<div class="warn">파일당 한도(${fmtSize(perFile)})를 넘는 파일이 ${tooBig}개 있습니다.</div>` : ''}
      </div>
      <div class="drop-hint">파일이나 ZIP을 여기로 끌어다 놓아도 됩니다.</div>
    </aside>
    <div class="ed-main">${cur ? html`<div class="ed-path">${fileIcon(cur.path)}${cur.path}</div>
      <label class="sr-only" for="ed-text">${cur.path} 내용</label>
      <textarea id="ed-text" class="ed-text" data-input="edText" spellcheck="false">${cur.content}</textarea>`
      : empty('편집할 파일이 없습니다', '왼쪽에서 파일을 추가하세요. README.md는 꼭 있어야 합니다.')}</div>
  </div>`;
}
async function editorAddFiles(fileList) {
  const st = ui.editor; if (!st) return;
  const { files, skipped } = await readUploadFiles(fileList);
  files.forEach((f) => {
    const i = st.files.findIndex((x) => x.path === f.path);
    if (i >= 0) st.files[i] = f; else st.files.push(f);
  });
  if (files.length) st.current = files.find((f) => /^readme\.md$/i.test(f.path))?.path || files[0].path;
  render();
  toast(`${files.length}개 파일을 추가했습니다.${skipped.length ? ` 이미지 등 텍스트가 아닌 파일 ${skipped.length}개는 제외했습니다.` : ''}`, 'ok');
}

/* ---------- 새 프로젝트 ---------- */
const TEMPLATE_README = (title) => `# ${title || '프로젝트 제목'}

어떤 프로그램인지 소개해 주세요.

## 실행 방법
\`python main.py\`
`;
function viewNew() {
  const u = Api.me();
  if (u.status !== 'active') throw new Error('활동 중인 부원만 업로드할 수 있습니다.');
  const st = ensureEditor('new', [{ path: 'README.md', content: TEMPLATE_README('') }, { path: 'main.py', content: 'print("Hello, 동아리!")\n' }]);
  const d = ui.newDraft || (ui.newDraft = { title: '', description: '', permission: 'free', generation: u.generation || '' });
  return html`
  ${pageHeader('새 프로젝트', '여러 파일을 한 프로젝트로 올립니다. 이 프로젝트가 계보의 원본이 됩니다.')}
  <form data-form="newProject" class="stack" style="gap:28px">
    <div class="split split-form">
      <div class="stack">
        <div class="field-row">
          <label class="field"><span>제목</span><input name="title" value="${d.title}" data-input="draft" required maxlength="100" placeholder="예: 로켓 시뮬레이션"></label>
          <label class="field"><span>기수</span><input name="generation" type="number" min="1" value="${d.generation}" data-input="draft" placeholder="예: 4"></label>
        </div>
        <label class="field"><span>한 줄 설명</span><input name="description" value="${d.description}" data-input="draft" maxlength="1000" placeholder="어떤 프로그램인가요?"></label>
      </div>
      <fieldset><legend>다른 부원의 수정 허용 범위</legend><div class="choice-list">
        ${['free', 'approval', 'view'].map((k) => html`<label class="choice"><input type="radio" name="permission" value="${k}" data-input="draft" ${d.permission === k ? raw('checked') : ''}>
          <div><b>${PERM_LABEL[k]}</b><span>${PERM_DESC[k]}</span></div></label>`)}
      </div></fieldset>
    </div>
    <div class="stack-sm">
      <div class="row-between"><span class="field-label">파일</span><span class="faint xs">파일당 최대 ${fmtSize(Api.settings().maxFileKB * 1024)} · 프로젝트 전체 ${fmtSize(PROJECT_LIMIT)} · README.md 필수</span></div>
      ${editorPane(st)}
    </div>
    <div class="form-footer"><a class="btn btn-tertiary" href="#/">취소</a><button class="btn btn-primary btn-lg">${icon('Upload', 15)}업로드</button></div>
  </form>`;
}

/* ---------- 편집 (새 버전) ---------- */
function viewEdit(id) {
  const p = Api.getProject(id);
  const u = Api.me();
  if (p.ownerId !== u.id || u.status !== 'active') throw new Error('작성자만 편집할 수 있습니다.');
  if (p.deleted) throw new Error('삭제된 프로젝트입니다.');
  const st = ensureEditor('edit:' + p.headVersionId, Api.headOf(p).files);
  return html`
  <div class="eyebrow"><a href="#/">프로젝트</a>${icon('ChevronRight', 13)}<a href="#/p/${p.id}">${p.title}</a>${icon('ChevronRight', 13)}<span>편집</span></div>
  ${pageHeader(`${p.title} 편집`, `저장하면 새 버전(v${Api.versionsOf(p.id).length + 1})이 만들어지고, 이전 버전은 기록에 남습니다.`)}
  <form data-form="commit" data-id="${p.id}" class="stack">
    ${editorPane(st)}
    <div class="commit-bar"><label class="grow"><span class="sr-only">변경 설명</span><input name="message" value="${st.message}" data-input="edMessage" maxlength="500" placeholder="변경 설명 (예: 점수 계산 버그 수정)" required></label>
      <a class="btn btn-tertiary" href="#/p/${p.id}" data-act="edCancel">취소</a><button class="btn btn-primary">새 버전 저장</button></div>
  </form>`;
}

/* ---------- 기수 아카이브 ---------- */
function viewArchive() {
  const roots = Api.listProjects({ rootsOnly: true });
  const groups = {};
  roots.forEach((p) => { const k = p.generation ?? '미지정'; (groups[k] = groups[k] || []).push(p); });
  const keys = Object.keys(groups).sort((a, b) => (a === '미지정') - (b === '미지정') || Number(b) - Number(a));
  const forkCount = (rootId) => Api.treeOf(rootId).filter((x) => x.parentId && !x.deleted && Api.canSee(x)).length;
  const header = pageHeader('기수 아카이브', '선배의 원본과, 그 위에 이어진 수정본의 계보', html`<a class="btn btn-sm" href="#/hall">${icon('Award', 14)}명예의 전당</a><a class="btn btn-sm btn-tertiary" href="#/stats">${icon('ChartColumn', 14)}통계</a>`);
  if (!keys.length) {
    return html`${header}${empty('아직 아카이브에 올라온 원본이 없습니다', '원본 프로젝트를 올리면 작성자의 기수에 맞춰 이곳에 정리됩니다.',
      Api.me().status === 'active' ? html`<a class="btn btn-primary btn-sm" href="#/new">${icon('Plus', 15)}새 프로젝트</a>` : '')}`;
  }
  const genId = (k) => `gen-${k}`;
  return html`${header}
  <div class="archive">
    <nav class="gen-index" aria-label="기수 목록"><div class="label">기수</div>
      ${keys.map((k) => html`<button data-act="scrollTo" data-target="${genId(k)}"><span>${k === '미지정' ? '기수 미지정' : `${k}기`}</span><span class="num">${groups[k].length}</span></button>`)}
    </nav>
    <div>${keys.map((k) => {
      const list = groups[k].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const forks = list.reduce((n, p) => n + forkCount(p.id), 0);
      return html`<section class="gen" id="${genId(k)}">
        <div class="gen-head"><h2>${k === '미지정' ? '기수 미지정' : `${k}기`}</h2><div class="meta"><span>원본 ${list.length}개</span><span>이어진 수정본 ${forks}개</span></div></div>
        ${list.map((p) => {
          const owner = Api.user(p.ownerId);
          const n = forkCount(p.id);
          return html`<article class="lineage">
            <div class="lineage-root">
              <a class="title" href="#/p/${p.id}">${p.title}</a>
              ${p.description ? html`<p>${p.description}</p>` : ''}
              <div class="meta">${userChip(owner)}<span>${fmtDate(p.createdAt).slice(0, 10)}</span>${p.permission !== 'free' ? html`<span>${PERM_LABEL[p.permission]}</span>` : ''}</div>
            </div>
            <div class="lineage-body">
              ${n ? html`<div class="branch-label">이어진 수정본 ${n}</div>${renderTree(p.id, null, { compact: true, skipRoot: true })}` : html`<p class="none">아직 이어진 수정본이 없습니다.${p.permission !== 'view' && Api.me().status === 'active' && p.ownerId !== Api.me().id ? html` <a class="inline-link" href="#/p/${p.id}/fork">첫 수정본 만들기</a>` : ''}</p>`}
            </div>
          </article>`;
        })}
      </section>`;
    })}</div>
  </div>`;
}

/* ---------- 내 기여 ---------- */
const TL = {
  // 제목 뒤에 붙는 조사(을/를)가 어긋나지 않도록 "제목 + 명사형" 문장으로 쓴다
  create: ['BookMarked', (e) => html`원본 등록 · ${projLink(Api.rawProject(e.projectId))}`],
  fork: ['GitFork', (e) => html`수정본 생성 · ${projLink(Api.rawProject(e.projectId))} <span class="faint">(${projTitle(Api.rawProject(e.refId))}에서)</span>`],
  commit: ['History', (e) => html`새 버전 · ${projLink(Api.rawProject(e.projectId))} <span class="muted">— ${e.text}</span>`],
  mr: ['GitPullRequest', (e) => html`반영 요청 · ${projLink(Api.rawProject(e.projectId))}`],
  merged: ['GitMerge', (e) => html`반영 승인됨 · ${projLink(Api.rawProject(e.projectId))}`],
  comment: ['MessageSquare', (e) => html`리뷰 댓글 · ${projLink(Api.rawProject(e.projectId))} <span class="mono faint">${e.text}</span>`],
};
function viewActivity(userId, q = {}) {
  const me = Api.me();
  const target = Api.user(userId);
  if (target.status === 'deleted') throw new Error('사용자를 찾을 수 없습니다.');
  const a = Api.activity(userId);
  const p2 = Api.profile(userId);
  const mine = userId === me.id;
  const tab = ['originals', 'forks', 'merged', 'contributed', 'teams', 'credits', 'posts'].includes(q.tab) ? q.tab : 'originals';
  const base = mine ? '#/me' : `#/member/${userId}`;
  const projItem = (p) => html`<div class="item"><div class="item-main">
      <div class="item-title"><a href="#/p/${p.id}">${p.title}</a>${p.generation != null ? html`<span class="badge">${p.generation}기</span>` : ''}</div>
      <div class="item-sub">${p.parentId ? html`${icon('CornerDownRight', 13)} ${projTitle(Api.rawProject(p.parentId))}에서 이어짐` : html`이어진 수정본 ${Api.childrenOf(p.id).length}개`}${p.description ? html` · ${p.description}` : ''}</div>
    </div><div class="item-side">${fmtDate(p.createdAt).slice(0, 10)}</div></div>`;
  const panes = {
    originals: [a.originals, projItem, '아직 올린 원본이 없습니다.'],
    forks: [a.forks, projItem, '아직 만든 수정본이 없습니다.'],
    merged: [a.mergedRequests, (m) => html`<div class="item"><div class="item-main">
        <div class="item-title">${projLink(Api.rawProject(m.fromProjectId))}${icon('ArrowRight', 14)}${projLink(Api.rawProject(m.toProjectId))}</div>
        <div class="item-sub">${m.message}</div></div><div class="item-side">${fmtDate(m.resolvedAt || m.createdAt).slice(0, 10)}</div></div>`, '아직 원본에 반영된 요청이 없습니다.'],
    contributed: [a.contributedTo, (p) => html`<div class="item"><div class="item-main">
        <div class="item-title"><a href="#/p/${p.id}">${p.title}</a></div>
        <div class="item-sub">${Api.user(p.ownerId).name} 님의 프로젝트</div></div></div>`, '기여자로 등록된 프로젝트가 없습니다.'],
    teams: [p2.teams, (t) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/team/${t.id}">${t.name}</a>${teamBadge(t)}<span class="badge">${t.year}년</span></div>
        <div class="item-sub">${t.leader === userId ? '팀장' : '팀원'} · 팀장 ${Api.user(t.leader).name}</div></div></div>`, '참여 중인 팀 프로젝트가 없습니다.'],
    credits: [p2.credits, ({ credit, team }) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/team/${team.id}">${team.name}</a></div>
        <div class="item-sub">제작자 표기: ${credit.displayName}${credit.contribution ? ' · ' + credit.contribution : ''}</div></div><div class="item-side">${team.year}년</div></div>`, '확정된 제작자 기록이 없습니다. 팀 프로젝트가 게시되면 기록됩니다.'],
    posts: [p2.posts, (p) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/post/${p.id}">${p.title}</a>${boardBadge(p)}</div>
        <div class="item-sub">${p.year}년 · 좋아요 ${Api.likesOf(p.id)}</div></div><div class="item-side">${fmtDate(p.createdAt).slice(0, 10)}</div></div>`, '올린 게시물이 없습니다.'],
  };
  const [items, renderItem, none] = panes[tab];
  const TABS2 = [['originals', '만든 원본', a.originals.length], ['forks', '만든 수정본', a.forks.length], ['merged', '반영된 요청', a.mergedRequests.length], ['contributed', '기여한 프로젝트', a.contributedTo.length],
    ['teams', '팀 프로젝트', p2.teams.length], ['credits', '제작자 기록', p2.credits.length], ['posts', '게시물', p2.posts.length]];
  return html`
  <header class="page-header">
    <div class="profile-head">${avatar(target, 'avatar-lg')}<div>
      <div class="eyebrow" style="margin-bottom:2px">${mine ? '내 정보' : '회원 정보'}</div>
      <h1>${target.name}</h1>
      <div class="meta" style="margin-top:4px">${mine || Api.isStaff(me) ? html`<span>${target.email}</span>` : ''}<span>현재 직책: ${roleText(target)}</span>${target.memberNo ? html`<span class="mono">${target.memberNo}</span>` : ''}${target.generation ? html`<span>${target.generation}기</span>` : ''}${target.status !== 'active' ? html`<span>${STATUS_LABEL[target.status] || ''}</span>` : ''}</div>
    </div></div>
    <div class="actions"><button class="btn" data-act="copyReport" data-id="${userId}">${icon('Copy', 15)}활동 보고서 복사</button>${mine ? html`<button class="btn" data-act="exportMine" title="내 코드·게시물·제작자 기록·올린 팀 파일을 ZIP 으로">${icon('Download', 15)}내 데이터 내보내기</button>` : ''}</div>
  </header>
  <p class="impact">
    <span>내 작품에서 이어진 수정본 <b class="num">${a.forksOfMine}</b></span>
    <span>올린 버전 <b class="num">${a.versions}</b></span>
    <span>리뷰 댓글 <b class="num">${a.comments}</b></span>
  </p>
  <div class="split">
    <div>
      <nav class="stat-tabs" aria-label="기여 종류">${TABS2.map(([k, label, n]) => html`<a href="${base}?tab=${k}" class="${k === tab ? 'on' : ''}" ${k === tab ? raw('aria-current="page"') : ''}><span class="v num">${n}</span><span class="k">${label}</span></a>`)}</nav>
      ${items.length ? html`<div class="item-list">${items.map(renderItem)}</div>` : emptyInline(none)}
    </div>
    <aside>
      <div class="aside-title">연도별 활동</div>
      ${p2.history.length ? html`<div class="item-list" style="margin-bottom:20px">${p2.history.map((h) => html`<div class="item"><div class="item-main"><div class="item-title">${h.year}년</div>
        <div class="item-sub">${[h.generation ? `${h.generation}기` : '', h.grade ? `${h.grade}학년` : '', (h.roles || []).length ? h.roles.map((c) => ROLE_LABEL[c] || c).join(' · ') : '부원'].filter(Boolean).join(' · ')}${h.status !== 'active' ? ` · ${STATUS_LABEL[h.status] || h.status}` : ''}</div></div></div>`)}</div>`
        : emptyInline('연도별 명단 기록이 없습니다.')}
      <div class="aside-title">최근 활동</div>
      ${a.timeline.length ? html`<ol class="timeline">${a.timeline.map((e) => html`<li><span class="ticon">${icon(TL[e.type][0], 12)}</span>
        <div><div class="ttext">${TL[e.type][1](e)}</div><div class="twhen">${timeAgo(e.at)}</div></div></li>`)}</ol>`
        : emptyInline('아직 기록된 활동이 없습니다.')}
    </aside>
  </div>`;
}
function activityReport(userId) {
  const t = Api.user(userId); const a = Api.activity(userId);
  const L = [`[${Api.settings().clubName} 코드 저장소 활동 보고서]`, `이름: ${t.name}${t.generation ? ` (${t.generation}기)` : ''}`, `작성일: ${fmtDate(new Date().toISOString()).slice(0, 10)}`, ''];
  L.push(`■ 만든 원본 ${a.originals.length}개`); a.originals.forEach((p) => L.push(`  - ${p.title}: ${p.description} (수정본 ${Api.childrenOf(p.id).length}개 파생)`));
  L.push(`■ 만든 수정본 ${a.forks.length}개`); a.forks.forEach((p) => L.push(`  - ${p.title} (원본: ${projTitle(Api.rawProject(p.parentId))}): ${p.description}`));
  L.push(`■ 원본에 반영된 개선 ${a.mergedRequests.length}건`); a.mergedRequests.forEach((m) => L.push(`  - ${projTitle(Api.rawProject(m.toProjectId))}에 반영: ${m.message}`));
  L.push(`■ 기타: 버전 ${a.versions}회 업로드, 코드 리뷰 댓글 ${a.comments}개`);
  return L.join('\n');
}

/* ---------- 알림 ---------- */
function viewNotifications() {
  const list = Api.notifications();
  const unread = list.filter((n) => !n.read).length;
  return html`
  ${pageHeader('알림', '', unread ? html`<button class="btn btn-tertiary" data-act="readAll">${icon('Check', 15)}모두 읽음</button>` : '', unread || null)}
  ${list.length ? html`<div class="nlist">${list.map((n) => html`<div class="nrow ${n.read ? '' : 'unread'}">
    <span class="ndot" aria-hidden="true"></span>
    <a href="${n.link || '#/'}" data-act="openNoti" data-id="${n.id}" data-link="${n.link || '#/'}">${n.read ? '' : html`<span class="sr-only">읽지 않음: </span>`}${n.text}</a>
    <span class="faint xs">${timeAgo(n.createdAt)}</span></div>`)}</div>`
    : empty('알림이 없습니다', '내 프로젝트에 수정본·댓글·반영 요청이 생기면 여기에 표시됩니다.')}`;
}

/* ---------- 관리 ---------- */
const AUDIT_LABEL = {
  'member.approved': '가입 승인', 'member.rejected': '가입 거절', 'member.status': '회원 상태 변경',
  'role.appointed': '직책 임명', 'role.revoked': '직책 해임', 'role.permission': '직책 권한 설정', 'role.emergency_owner': '긴급 복구(최고 관리자 지정)',
  'owner.transfer_proposed': '최고 관리자 이양 제안', 'owner.transferred': '최고 관리자 이양 완료', 'owner.transfer_cancelled': '최고 관리자 이양 취소',
  'account.invited': '계정 사전 등록', 'account.linked': '계정 연결', 'account.merged': '계정 병합', 'account.unlinked': '계정 연결 해제',
  'settings.updated': '설정 변경', 'project.deleted': '프로젝트 삭제(운영진)', 'project.hidden': '프로젝트 숨김', 'project.unhidden': '프로젝트 숨김 해제',
  'report.resolved': '신고 처리', 'session.updated_past': '지난 연도 차시 수정', 'session.link_past': '지난 연도 차시 연결', 'session.starter_past': '지난 연도 과제 시작 코드 변경',
  'session.unlink_past': '지난 연도 차시 연결 해제', 'membership.updated_past': '지난 연도 명단 수정',
  'team.past_edit': '지난 연도 팀 프로젝트 수정', 'team.status': '팀 상태 변경(운영진)', 'team.leader_changed': '팀장 변경(운영진)', 'team.published': '팀 프로젝트 게시',
  'team.credits_edited': '게시 후 제작자 표시 수정', 'team.session_link_past': '팀 지난 연도 차시 연결', 'team.session_unlink_past': '팀 지난 연도 차시 연결 해제',
  'team.deleted': '팀 프로젝트 삭제(관리자)', 'team.restored': '팀 프로젝트 복구', 'hall.featured_past': '지난 연도 우수 작업물 지정', 'hall.unfeatured_past': '지난 연도 우수 작업물 해제',
  'roster.imported': '명단 가져오기(CSV)', 'storage.orphans_cleaned': '고아 파일 정리',
  'post.deleted': '게시물 삭제(운영진)', 'post.hidden': '게시물 숨김', 'post.unhidden': '게시물 숨김 해제', 'post.comment_deleted': '댓글 삭제(운영진)',
};
const DETAIL_KEY = {
  role: '직책', email: '이메일', emails: '이메일', from: '이전', to: '변경', title: '제목', year: '연도', no: '차시', perm: '권한', enabled: '켬', count: '개수',
  domain: '도메인', signup_mode: '가입 방식', club_name: '동아리 이름', max_file_kb: '파일 용량(KB)', max_upload_mb: '업로드 용량(MB)', whitelist_count: '명단 수', name: '이름',
  created: '새 회원', updated: '갱신', skipped: '제외', invites: '사전 등록', activated: '활동 전환', requested: '요청', removed: '삭제', posts: '게시물',
  from_name: '병합된 대기 회원', member_no: '회원 번호', generation: '기수', grade: '학년', action: '처리', reason: '사유',
};
function detailText(d) {
  return Object.entries(d || {}).filter(([k]) => DETAIL_KEY[k]).map(([k, v]) => {
    if ((k === 'from' || k === 'to') && !STATUS_LABEL[v]) return null;
    let t = v;
    if (k === 'role') t = ROLE_LABEL[v] || v;
    else if (k === 'from' || k === 'to') t = STATUS_LABEL[v];
    else if (Array.isArray(v)) t = v.join(', ');
    else if (typeof v === 'boolean') t = v ? '예' : '아니오';
    return `${DETAIL_KEY[k]}: ${t}`;
  }).filter(Boolean).join(' · ');
}
const memberOptions = (list) => list.map((x) => html`<option value="${x.id}">${x.name}${x.memberNo ? ` (${x.memberNo})` : ''}</option>`);
function incomingTransfers(u) {
  try { return Api.ownerTransfers().filter((t) => t.status === 'pending' && t.toMember === u.id); } catch { return []; }
}
function transferBox(t) {
  const from = Api.user(t.fromMember);
  return html`<div class="callout callout-warn">${icon('Info')}<div><b>${from.name}</b> 님이 최고 관리자 이양을 제안했습니다. 수락하면 내가 최고 관리자가 되고, ${from.name} 님은 관리자로 남습니다.
    <div class="row" style="margin-top:8px"><button class="btn btn-sm btn-primary" data-act="acceptTransfer" data-id="${t.id}">수락</button><button class="btn btn-sm" data-act="cancelTransfer" data-id="${t.id}">거절</button></div></div></div>`;
}
function viewTransferOnly(list) {
  return html`${pageHeader('최고 관리자 이양 제안')}<div class="stack narrow">${list.map(transferBox)}</div>`;
}

function viewAdmin(q) {
  const u = Api.me();
  if (!Api.isStaff(u)) {
    const inc = incomingTransfers(u);
    if (inc.length) return viewTransferOnly(inc);
    throw new Error('운영진만 볼 수 있습니다.');
  }
  const admin = isAdmin(u);
  const manager = Api.hasPerm(u, 'accounts.link');
  const users = Api.listUsers();
  const reports = Api.listReports();
  const pending = users.filter((x) => x.status === 'pending');
  const openReports = reports.filter((r) => r.status !== 'resolved').length;
  const T = [['dashboard', '대시보드', null], ['pending', '가입 승인', pending.length], ['users', '부원', users.length - pending.length], ['roles', '직책', null]];
  if (admin) T.push(['perms', '서버 관리자 권한', null]);
  if (manager) T.push(['accounts', '계정 연결', null]);
  if (admin) T.push(['years', '연도', null]);
  if (admin) T.push(['roster', '명단 가져오기', null]);
  if (admin) { const dn = Api.deletedTeams().length; T.push(['deletedTeams', '삭제된 팀', dn || null]); T.push(['storage', '저장 공간', null]); }
  T.push(['reports', '신고', openReports], ['hidden', '숨김 프로젝트', null]);
  if (admin) T.push(['audit', '감사 기록', null]);
  T.push(['settings', '설정', null]);
  const tab = T.some(([k]) => k === q.tab) ? q.tab : 'dashboard';
  const REPORT = { open: ['접수', 'badge-danger'], escalated: ['관리자 판단 대기', 'badge-warn'], resolved: ['처리 완료', 'badge-muted'] };
  let body;
  if (tab === 'dashboard') {
    body = adminDashboard(u, users);
  } else if (tab === 'pending') {
    body = pending.length ? html`<div>${pending.map((x) => html`<div class="req">
      <div class="req-main"><div class="req-line">${userChip(x)}<span class="faint small">${x.email}</span></div><div class="meta" style="margin-top:4px"><span>${timeAgo(x.createdAt)} 요청</span></div></div>
      <form class="row" data-form="approveUser" data-id="${x.id}"><label><span class="sr-only">기수</span><input name="generation" type="number" min="1" placeholder="기수" style="width:84px;height:28px"></label>
        <button type="button" class="btn btn-sm" data-act="rejectUser" data-id="${x.id}">거절</button><button class="btn btn-sm btn-primary">승인</button></form></div>`)}</div>
      ${manager ? html`<p class="faint xs" style="margin-top:12px">새 학년에 계정이 바뀐 기존 회원이라면 승인하지 말고 <a class="link" href="#/admin?tab=accounts">계정 연결</a>에서 기존 회원에 연결하세요.</p>` : ''}`
      : empty('승인을 기다리는 사람이 없습니다', '새로 가입한 학교 계정이 있으면 여기에 표시됩니다.');
  } else if (tab === 'users') {
    body = html`<div class="table-wrap"><table class="tbl"><thead><tr><th>이름</th><th>회원 번호</th><th>이메일</th><th>직책</th><th>기수</th><th>상태</th><th></th></tr></thead><tbody>
      ${users.filter((x) => x.status !== 'pending').map((x) => html`<tr>
        <td>${userChip(x)}</td><td class="muted mono">${x.memberNo}</td><td class="muted">${x.email}</td>
        <td>${roleChips(x)}</td>
        <td><label><span class="sr-only">${x.name} 기수</span><input type="number" min="1" value="${x.generation ?? ''}" data-change="setGen" data-id="${x.id}" style="width:72px"></label></td>
        <td>${x.status === 'active' ? html`<span class="badge badge-ok">활동</span>` : html`<span class="badge badge-muted">${STATUS_LABEL[x.status]}</span>`}</td>
        <td style="text-align:right">${x.id !== u.id && (!isAdmin(x) || admin) ? (x.status === 'active'
          ? html`<button class="btn btn-sm btn-tertiary" data-act="setStatus" data-id="${x.id}" data-v="graduated">졸업 처리</button>`
          : html`<button class="btn btn-sm btn-tertiary" data-act="setStatus" data-id="${x.id}" data-v="active">활동으로 복귀</button>`) : ''}</td></tr>`)}
      </tbody></table></div>
      <p class="faint xs" style="margin-top:12px">직책은 <a class="link" href="#/admin?tab=roles">직책</a> 탭에서 바꿉니다. 졸업 처리해도 올린 프로젝트와 출처 표기는 그대로 남고, 마지막 관리자는 졸업 처리할 수 없습니다.</p>`;
  } else if (tab === 'roles') {
    body = adminRolesTab(u, users);
  } else if (tab === 'perms') {
    body = adminPermsTab();
  } else if (tab === 'accounts') {
    body = adminAccountsTab(users);
  } else if (tab === 'years') {
    body = adminYearsTab(q, users);
  } else if (tab === 'roster') {
    body = adminRosterTab();
  } else if (tab === 'deletedTeams') {
    body = adminDeletedTeamsTab();
  } else if (tab === 'storage') {
    body = adminStorageTab();
  } else if (tab === 'audit') {
    const logs = Api.auditLogs();
    body = logs.length ? html`<div class="table-wrap"><table class="tbl"><thead><tr><th>시각</th><th>행위자</th><th>내용</th><th>대상</th><th>상세</th></tr></thead><tbody>
      ${logs.map((l) => html`<tr><td class="muted xs" style="white-space:nowrap">${fmtDate(l.at)}</td>
        <td>${l.actor ? Api.user(l.actor).name : html`<span class="faint">시스템</span>`}</td>
        <td>${AUDIT_LABEL[l.action] || l.action}</td>
        <td>${l.target ? Api.user(l.target).name : ''}</td>
        <td class="muted small">${detailText(l.detail)}</td></tr>`)}</tbody></table></div>
      <p class="faint xs" style="margin-top:12px">최근 200건입니다. 감사 기록은 수정하거나 지울 수 없고 관리자만 볼 수 있습니다.</p>`
      : empty('아직 기록이 없습니다');
  } else if (tab === 'reports') {
    body = reports.length ? html`<div>${reports.map((r) => html`<div class="req"><div class="req-main">
      <div class="req-line"><span class="badge ${REPORT[r.status][1]}">${REPORT[r.status][0]}</span>${r.postId ? html`<span class="badge">게시물</span> <a class="link" href="#/post/${r.postId}">${Api.rawPost(r.postId)?.title || '(없음)'}</a>` : projLink(Api.rawProject(r.projectId))}</div>
      <div class="req-msg">${r.reason}</div>
      <div class="meta" style="margin-top:6px"><span>신고자 ${Api.user(r.reporterId).name}</span><span>${timeAgo(r.createdAt)}</span>${r.action ? html`<span>결과: ${r.action === 'hide' ? '숨김' : '문제없음'}</span>` : ''}</div></div>
      ${r.status !== 'resolved' && (r.status === 'open' || admin) ? html`<div class="row-end">
        ${!admin ? html`<button class="btn btn-sm btn-tertiary" data-act="report2" data-id="${r.id}" data-v="escalate">관리자에게 넘기기</button>` : ''}
        <button class="btn btn-sm" data-act="report2" data-id="${r.id}" data-v="dismiss">문제없음</button>
        <button class="btn btn-sm btn-danger" data-act="report2" data-id="${r.id}" data-v="hide">${icon('EyeOff', 14)}숨김 처리</button></div>` : ''}</div>`)}</div>`
      : empty('접수된 신고가 없습니다');
  } else if (tab === 'hidden') {
    const hp = Api.hiddenProjects();
    body = hp.length ? html`<div>${hp.map((p) => html`<div class="req"><div class="req-main"><div class="req-line">${projLink(p)}<span class="faint small">${p.ownerId ? Api.user(p.ownerId).name : ''}</span></div></div>
      <button class="btn btn-sm" data-act="hide" data-id="${p.id}" data-v="0">${icon('Eye', 14)}숨김 해제</button></div>`)}</div>` : empty('숨김 처리된 프로젝트가 없습니다');
  } else {
    const s = Api.settings();
    body = html`<form data-form="settings" class="stack narrow">
      <label class="field"><span>동아리 이름</span><input name="clubName" value="${s.clubName}" maxlength="40"></label>
      <label class="field"><span>허용 학교 도메인</span><input name="domain" value="${s.domain}" ${admin ? '' : raw('readonly')}><span class="hint">이 도메인의 Google 계정만 가입할 수 있습니다. 서버에서도 다시 검사합니다.${admin ? '' : ' 관리자만 바꿀 수 있습니다.'}</span></label>
      <fieldset ${admin ? '' : raw('disabled')}><legend>가입 방식</legend><div class="choice-list">
        <label class="choice"><input type="radio" name="signupMode" value="approval" ${s.signupMode === 'approval' ? raw('checked') : ''}><div><b>운영진 승인</b><span>학교 계정으로 로그인하면 승인 대기 상태가 되고, 운영진이 승인합니다. 명단에 있는 이메일은 바로 가입됩니다.</span></div></label>
        <label class="choice"><input type="radio" name="signupMode" value="whitelist" ${s.signupMode === 'whitelist' ? raw('checked') : ''}><div><b>부원 명단만</b><span>아래 명단에 있는 이메일만 가입할 수 있습니다.</span></div></label>
      </div></fieldset>
      <label class="field"><span>부원 이메일 명단</span><textarea name="whitelist" rows="5" placeholder="한 줄에 하나씩">${s.whitelist.join('\n')}</textarea><span class="hint">한 줄에 이메일 하나씩 적습니다.</span></label>
      <label class="field" style="max-width:320px"><span>파일당 용량 제한 (KB)</span><input name="maxFileKB" type="number" min="1" max="10240" value="${s.maxFileKB}"><span class="hint">1~10240KB(10MB). 프로젝트 하나의 전체 크기는 10MB까지입니다.</span></label>
      <label class="field" style="max-width:320px"><span>팀·게시판 파일 업로드 제한 (MB)</span><input name="maxUploadMB" type="number" min="1" max="50" value="${s.maxUploadMB}" ${admin ? '' : raw('readonly')}><span class="hint">1~50MB. 팀 파일·게시물 첨부(Supabase Storage)에 적용됩니다. 실행 파일(${BLOCKED_EXT.join(', ')})은 올릴 수 없습니다.${admin ? '' : ' 관리자만 바꿀 수 있습니다.'}</span></label>
      <div class="form-footer" style="justify-content:flex-start"><button class="btn btn-primary">설정 저장</button></div></form>`;
  }
  return html`
  ${pageHeader('관리')}
  ${incomingTransfers(u).map(transferBox)}
  <nav class="tabs" aria-label="관리 메뉴">${T.map(([k, label, n]) => html`<a href="#/admin?tab=${k}" class="${k === tab ? 'on' : ''}" ${k === tab ? raw('aria-current="page"') : ''}>${label}${n ? html`<span class="counter ${k === 'pending' || k === 'reports' ? 'counter-accent' : ''}">${n}</span>` : ''}</a>`)}</nav>
  <section>${body}</section>`;
}
const roleCodesOf = (u) => ROLE_DEFS.map((r) => r.code).filter((c) => (u.roles || []).includes(c));
const roleChips = (u) => (roleCodesOf(u).length ? roleCodesOf(u).map((c) => html`<span class="badge">${ROLE_LABEL[c]}</span> `) : html`<span class="faint small">부원</span>`);

function adminDashboard(u, users) {
  const y = Api.currentYear();
  const active = users.filter((x) => x.status === 'active').length;
  const all = Api.listProjects({});
  const thisYear = all.filter((p) => p.year === y).length;
  const admin = isAdmin(u);
  const logs = admin ? Api.auditLogs().slice(0, 6) : [];
  const unclassified = admin ? Api.unclassifiedProjects().length : null;
  const st = ui.serverStatus;
  if (Api.canServerDetail(u)) ui.after.push(() => loadServerStatus());
  const lastPing = st?.pings?.[0];
  if (Api.canServerDetail(u)) ui.after.push(() => loadStorageUsage());
  const health = healthItems(u, users);
  return html`
  ${health.length ? html`<div class="health-list" role="status">${health.map((x) => html`<div class="callout ${x.lvl === 'warn' ? 'callout-warn' : ''}">${icon(x.lvl === 'warn' ? 'TriangleAlert' : 'Info')}<div>${x.text}</div></div>`)}</div>` : ''}
  <p class="impact">
    <span>운영 연도 <b class="num">${y}</b></span>
    <span>활동 회원 <b class="num">${active}</b></span>
    <span>올해 프로젝트 <b class="num">${thisYear}</b></span>
    <span>전체 프로젝트 <b class="num">${all.length}</b></span>
    <span>팀 프로젝트 <b class="num">${Api.counts2().teams}</b></span>
    <span>게시물 <b class="num">${Api.counts2().posts}</b></span>
    <span>팀 파일 버전 <b class="num">${Api.counts2().files}</b></span>
    ${unclassified != null ? html`<span>차시 미분류 <b class="num">${unclassified}</b></span>` : ''}
  </p>
  <div class="split">
    <div>
      <section class="section"><div class="section-head"><h2>현재 직책</h2><a class="link small" href="#/admin?tab=roles">직책 관리</a></div>
        <div class="item-list">${ROLE_DEFS.map((r) => { const hs = Api.holdersOf(r.code); return html`<div class="item"><div class="item-main"><div class="item-title">${r.label}</div>
          <div class="item-sub">${hs.length ? hs.map((h, i) => html`${i ? ', ' : ''}<a class="link" href="#/u/${h.id}">${h.name}</a>`) : html`<span class="faint">없음</span>`}</div></div></div>`; })}</div></section>
      <section class="section"><div class="section-head"><h2>서버 상태</h2><a class="link small" href="#/status">서버 상태 페이지</a></div>
        ${st ? html`<div class="item-list">
          <div class="item"><div class="item-main"><div class="item-title">최근 연결 확인</div><div class="item-sub">${lastPing ? `${fmtDate(lastPing.at)} · ${lastPing.ok ? '정상' : '실패'}` : '기록 없음'}</div></div></div>
          <div class="item"><div class="item-main"><div class="item-title">DB 크기</div><div class="item-sub">${fmtSize(st.dbSize)} (무료 요금제 500MB)</div></div></div>
          <div class="item"><div class="item-main"><div class="item-title">최근 백업</div><div class="item-sub">${st.canBackup ? (st.backup ? `${fmtDate(st.backup.at)} · ${st.backup.ok ? '성공' : '실패'}` : '기록 없음') : '권한 없음'}</div></div></div>
          <div class="item"><div class="item-main"><div class="item-title">저장 공간</div><div class="item-sub">${ui.storage ? `${fmtSize(ui.storage.totalBytes)} / ${fmtSize(ui.storage.limitBytes)} (무료 요금제 1GB) · ${ui.storage.totalCount}개${ui.storage.orphanCount ? ` · 고아 파일 ${ui.storage.orphanCount}개` : ''}` : (ui.storageErr || '불러오는 중…')}</div></div>${admin ? html`<div class="item-side"><a class="link small" href="#/admin?tab=storage">관리</a></div>` : ''}</div></div>`
          : html`<p class="faint small">${Api.canServerDetail(u) ? (ui.serverStatusErr || '불러오는 중…') : '서버 상태 페이지에서 연결을 확인할 수 있습니다.'}</p>`}</section>
    </div>
    <aside>
      <div class="aside-title">최근 감사 기록</div>
      ${admin ? (logs.length ? html`<ol class="timeline">${logs.map((l) => html`<li><span class="ticon">${icon('ShieldCheck', 12)}</span>
        <div><div class="ttext">${AUDIT_LABEL[l.action] || l.action}${l.target ? html` <span class="muted">· ${Api.user(l.target).name}</span>` : ''}</div><div class="twhen">${timeAgo(l.at)}</div></div></li>`)}</ol>
        <a class="link small" href="#/admin?tab=audit">전체 보기</a>` : emptyInline('아직 기록이 없습니다.')) : emptyInline('감사 기록은 관리자만 볼 수 있습니다.')}
    </aside>
  </div>`;
}

function adminRolesTab(u, users) {
  const admin = isAdmin(u), owner = Api.isOwner(u);
  const active = users.filter((x) => x.status === 'active');
  const transfers = Api.ownerTransfers();
  const pendingT = transfers.filter((t) => t.status === 'pending');
  const outgoing = pendingT.filter((t) => t.fromMember === u.id);
  const DESC = {
    owner: '관리자 권한 + 관리자 임명·해임, 최고 관리자 이양. 한 명입니다.',
    admin: '전체 운영(설정·연도·계정 연결·감사 기록 등). 여러 명 가능하며 최고 관리자만 임명·해임합니다.',
    president: '동아리 활동·프로젝트 운영. 한 명이며, 새로 임명하면 기존 부장은 부장 직책만 내려놓습니다.',
    vice: '부장 보조. 한 명이며, 새로 임명하면 기존 차장은 차장 직책만 내려놓습니다. 부장과 같은 사람이 맡아도 됩니다.',
    server: '서버·DB 상태 확인. 여러 명 가능. 개인정보와 관리 기능은 어떤 설정으로도 받을 수 없습니다.',
  };
  const canManage = (code) => (code === 'admin' ? owner : admin);
  const section = (code) => {
    const holders = Api.holdersOf(code);
    const single = code === 'president' || code === 'vice';
    const candidates = active.filter((x) => !(x.roles || []).includes(code));
    return html`<section class="section"><div class="section-head"><h2>${ROLE_LABEL[code]}<span class="count">${holders.length}명</span></h2></div>
      <p class="faint small" style="margin:-4px 0 8px">${DESC[code]}</p>
      ${holders.length ? html`<div class="item-list">${holders.map((h) => html`<div class="item"><div class="item-main"><div class="item-title">${userChip(h)}${roleChips(h)}</div></div>
        <div class="item-side">${code !== 'owner' && canManage(code) ? html`<button class="btn btn-sm btn-tertiary" data-act="revokeRole" data-id="${h.id}" data-role="${code}">해임</button>` : ''}</div></div>`)}</div>` : emptyInline('보유자가 없습니다.')}
      ${code !== 'owner' && canManage(code) ? html`<form class="row" data-form="appointRole" data-role="${code}" style="margin-top:12px">
        <label><span class="sr-only">${ROLE_LABEL[code]} 임명할 회원</span><select name="member" style="width:auto;min-width:200px"><option value="">회원 선택</option>${memberOptions(candidates)}</select></label>
        <button class="btn btn-sm btn-primary">${single && holders.length ? '임명(양도)' : '임명'}</button></form>`
        : code !== 'owner' ? html`<p class="faint xs" style="margin-top:8px">${code === 'admin' ? '관리자 임명·해임은 최고 관리자만 할 수 있습니다.' : '관리자만 임명할 수 있습니다.'}</p>` : ''}
    </section>`;
  };
  const history = transfers.filter((t) => t.status !== 'pending').slice(0, 5);
  return html`${['owner', 'admin', 'president', 'vice', 'server'].map(section)}
  <section class="section"><div class="section-head"><h2>최고 관리자 이양</h2></div>
    <p class="faint small" style="margin:-4px 0 8px">이양은 2단계입니다. 현 최고 관리자가 제안하고, 받는 사람이 본인 계정으로 로그인해 <b>수락</b>해야 완료됩니다. 수락 전에는 취소할 수 있고, 이전 최고 관리자는 관리자 직책을 유지합니다.</p>
    ${pendingT.map((t) => (t.toMember === u.id ? transferBox(t) : html`<div class="callout callout-warn" style="margin-bottom:8px">${icon('Info')}<div>${Api.user(t.fromMember).name} 님 → ${Api.user(t.toMember).name} 님 최고 관리자 이양 제안이 수락을 기다리고 있습니다.
      ${t.fromMember === u.id || t.toMember === u.id ? html`<div style="margin-top:8px"><button class="btn btn-sm" data-act="cancelTransfer" data-id="${t.id}">제안 취소</button></div>` : ''}</div></div>`))}
    ${owner && !outgoing.length ? html`<form class="row" data-form="proposeTransfer"><label><span class="sr-only">이양할 회원</span><select name="member" style="width:auto;min-width:200px"><option value="">회원 선택</option>${memberOptions(active.filter((x) => x.id !== u.id))}</select></label>
      <button class="btn btn-sm btn-danger">이양 제안</button></form>` : !owner ? html`<p class="faint xs">최고 관리자만 이양을 제안할 수 있습니다.</p>` : ''}
    ${history.length ? html`<div class="aside-title" style="margin-top:16px">최근 이양 기록</div><div class="item-list">${history.map((t) => html`<div class="item"><div class="item-main"><div class="item-title">${Api.user(t.fromMember).name} → ${Api.user(t.toMember).name}</div></div>
      <div class="item-side">${t.status === 'accepted' ? '수락' : '취소'} · ${fmtDate(t.decidedAt || t.createdAt).slice(0, 10)}</div></div>`)}</div>` : ''}
  </section>
  <p class="faint xs" style="margin-top:16px">관리자(최고 관리자 포함)는 항상 한 명 이상 있어야 합니다. 마지막 관리자의 해임·졸업 처리는 서버가 거부합니다. 모든 직책 변경은 감사 기록에 남습니다.</p>`;
}

function adminPermsTab() {
  const perms = Api.rolePermissions();
  const order = [];
  Object.entries(PERM_ALLOWED).forEach(([role, list]) => list.forEach((perm) => order.push([role, perm])));
  return html`<p class="faint small" style="margin-bottom:12px">직책별로 켜고 끌 수 있는 권한입니다. 목록 안에서만 고를 수 있으며, 서버 관리자에게는 회원 개인정보(이메일 등)와 관리 기능을 어떤 설정으로도 줄 수 없습니다. 관리자는 항상 모든 권한을 가집니다.</p>
  <div class="table-wrap"><table class="tbl"><thead><tr><th>직책</th><th>권한</th><th>사용</th></tr></thead><tbody>
    ${order.map(([role, perm]) => { const row = perms.find((p) => p.role === role && p.perm === perm); return html`<tr><td>${ROLE_LABEL[role]}</td><td>${PERM_NAME[perm]}</td>
      <td><label class="row" style="gap:6px"><input type="checkbox" data-change="setPerm" data-role="${role}" data-perm="${perm}" ${row?.enabled ? raw('checked') : ''}><span class="small">${row?.enabled ? '켜짐' : '꺼짐'}</span></label></td></tr>`; })}
  </tbody></table></div>`;
}

function adminAccountsTab(users) {
  const accounts = Api.listAccounts();
  const invites = Api.listInvites();
  const pending = users.filter((x) => x.status === 'pending');
  const members = users.filter((x) => x.status !== 'pending');
  const accOf = (id) => accounts.filter((a) => a.memberId === id);
  return html`
  <section class="section"><div class="section-head"><h2>새 계정 사전 등록</h2></div>
    <p class="faint small" style="margin:-4px 0 8px">새 학년에 학교 계정이 바뀐 기존 회원의 새 이메일을 미리 등록하면, 그 계정으로 첫 로그인할 때 <b>새 회원이 만들어지지 않고 기존 회원에 자동 연결</b>됩니다. 이름이 같다는 이유로 합치지는 않습니다.</p>
    <form class="row" data-form="inviteAccount"><label><span class="sr-only">기존 회원</span><select name="member" style="width:auto;min-width:200px"><option value="">기존 회원 선택</option>${memberOptions(members)}</select></label>
      <label><span class="sr-only">새 이메일</span><input name="email" type="email" placeholder="새 학교 이메일" style="min-width:240px" required></label><button class="btn btn-sm btn-primary">등록</button></form>
    ${invites.length ? html`<div class="item-list" style="margin-top:12px">${invites.map((i) => html`<div class="item"><div class="item-main"><div class="item-title">${i.email}</div><div class="item-sub">${Api.user(i.memberId).name} 님에게 연결 예정</div></div></div>`)}</div>` : ''}
  </section>
  <section class="section"><div class="section-head"><h2>승인 대기 회원을 기존 회원에 연결</h2></div>
    <p class="faint small" style="margin:-4px 0 8px">새 계정으로 먼저 로그인해 승인 대기 중인 경우, 그 계정을 기존 회원에 옮기고 빈 대기 회원은 정리합니다. 올린 기록이 있는 회원은 연결할 수 없습니다.</p>
    ${pending.length ? pending.map((x) => html`<form class="req" data-form="linkAccount" data-id="${x.id}"><div class="req-main"><div class="req-line">${userChip(x)}<span class="faint small">${x.email}</span></div></div>
      <div class="row"><label><span class="sr-only">연결할 기존 회원</span><select name="target" style="width:auto;min-width:200px"><option value="">기존 회원 선택</option>${memberOptions(members)}</select></label>
      <button class="btn btn-sm btn-primary">기존 회원에 연결</button></div></form>`) : emptyInline('승인 대기 중인 회원이 없습니다.')}
  </section>
  <section class="section"><div class="section-head"><h2>회원별 로그인 계정</h2></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>회원</th><th>로그인 계정</th></tr></thead><tbody>
      ${members.map((x) => { const list = accOf(x.id); const act = list.filter((a) => a.status === 'active').length; return html`<tr><td>${userChip(x)}<div class="faint xs mono">${x.memberNo}</div></td>
        <td>${list.length ? list.map((a) => html`<div class="row" style="margin-bottom:4px"><span>${a.email || '(이메일 없음)'}</span>
          ${a.status === 'active' ? html`<span class="badge badge-ok">연결됨</span>${act > 1 ? html`<button class="btn btn-sm btn-tertiary" data-act="unlinkAccount" data-id="${a.authId}">해제</button>` : html`<span class="faint xs">마지막 계정</span>`}`
            : html`<span class="badge badge-muted">${a.status === 'unlinked' ? '해제됨' : '계정 삭제됨'}</span>`}</div>`) : html`<span class="faint small">없음</span>`}</td></tr>`; })}
    </tbody></table></div>
    <p class="faint xs" style="margin-top:12px">회원의 마지막 로그인 계정은 해제할 수 없습니다. 관리자는 Google 계정을 2개 이상 연결해 두는 것을 권장합니다. 모든 연결·해제·병합은 감사 기록에 남습니다.</p>
  </section>`;
}

function adminYearsTab(q, users) {
  const years = Api.years();
  const cur = Api.currentYear();
  const sel = years.some((y) => y.year === Number(q.year)) ? Number(q.year) : cur;
  const rows = Api.membershipOf(sel);
  const byId = new Map(users.map((x) => [x.id, x]));
  const inList = new Set(rows.map((r) => r.memberId));
  const addable = users.filter((x) => x.status === 'active' && !inList.has(x.id));
  return html`
  <section class="section"><div class="section-head"><h2>운영 연도</h2>
    <button class="btn btn-sm" data-act="ensureYear">${icon('RefreshCw', 14)}연도 확인·생성 실행</button></div>
    <p class="faint small" style="margin:-4px 0 8px">운영 연도는 3월 1일부터 다음 해 2월 말일까지(한국 시간)입니다. 새 연도는 매일 자동으로 확인되며, 여러 번 실행해도 같은 연도·차시가 중복 생성되지 않고 기존 데이터는 지워지지 않습니다.</p>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>연도</th><th>기간</th><th>상태</th><th>회원 명단</th><th></th></tr></thead><tbody>
      ${years.map((y) => html`<tr><td><b>${y.year}</b></td><td class="muted small">${y.startsOn} ~ ${y.endsOn}</td>
        <td>${y.year === cur ? html`<span class="badge badge-ok">현재</span>` : html`<span class="badge badge-muted">보관</span>`}</td>
        <td class="num">${Api.membershipOf(y.year).length}명</td>
        <td style="text-align:right"><a class="btn btn-sm btn-tertiary" href="#/admin?tab=years&year=${y.year}">명단</a> <a class="btn btn-sm btn-tertiary" href="#/activity/${y.year}">차시</a> <a class="btn btn-sm btn-tertiary" href="#/hall/${y.year}">명예의 전당</a></td></tr>`)}
    </tbody></table></div></section>
  <section class="section"><div class="section-head"><h2>${sel}년 회원 명단<span class="count">${rows.length}명</span></h2>
    ${sel !== cur ? html`<span class="badge badge-warn">지난 연도 · 수정하면 감사 기록에 남습니다</span>` : ''}</div>
    <p class="faint small" style="margin:-4px 0 8px">연도별로 따로 저장되어, 다음 해에 학년·직책이 바뀌어도 이 해의 기록은 그대로 남습니다. 직책은 그 해 명단이 만들어질 때의 기록입니다.</p>
    ${rows.length ? html`<div class="table-wrap"><table class="tbl"><thead><tr><th>이름</th><th>기수</th><th>학년</th><th>직책(기록)</th><th>상태</th><th></th></tr></thead><tbody>
      ${rows.map((r) => { const m = byId.get(r.memberId) || { id: r.memberId, name: '(알 수 없음)', status: 'deleted' }; return html`<tr>
        <td>${userChip(m)}</td>
        <td colspan="3" style="padding:0"><form class="row" data-form="membership" data-id="${r.memberId}" data-year="${sel}" style="padding:8px 12px">
          <label><span class="sr-only">${m.name} 기수</span><input name="generation" type="number" min="1" value="${r.generation ?? ''}" style="width:72px" placeholder="기수"></label>
          <label><span class="sr-only">${m.name} 학년</span><input name="grade" type="number" min="1" max="6" value="${r.grade ?? ''}" style="width:64px" placeholder="학년"></label>
          <span class="faint small" style="min-width:120px">${(r.roles || []).length ? r.roles.map((c) => ROLE_LABEL[c] || c).join(', ') : '부원'}${r.note ? ` · 메모: ${r.note}` : ''}</span>
          <button class="btn btn-sm">저장</button></form></td>
        <td>${r.status === 'active' ? html`<span class="badge badge-ok">활동</span>` : html`<span class="badge badge-muted">${STATUS_LABEL[r.status] || r.status}</span>`}</td></tr>`; })}</tbody></table></div>` : emptyInline('이 연도의 명단이 비어 있습니다.')}
    ${addable.length ? html`<form class="row" data-form="membershipAdd" data-year="${sel}" style="margin-top:12px">
      <label><span class="sr-only">명단에 추가할 회원</span><select name="member" style="width:auto;min-width:200px"><option value="">명단에 추가할 회원</option>${memberOptions(addable)}</select></label>
      <label><span class="sr-only">기수</span><input name="generation" type="number" min="1" placeholder="기수" style="width:72px"></label>
      <label><span class="sr-only">학년</span><input name="grade" type="number" min="1" max="6" placeholder="학년" style="width:64px"></label>
      <button class="btn btn-sm btn-primary">추가</button></form>` : ''}
  </section>`;
}

/* ---------- 활동: 연도 → 차시 → 결과물 ---------- */
const readOnlyBadge = (year) => (Api.isPastYear(year) && !isAdmin(Api.me()) ? html`<span class="badge badge-muted">지난 연도 · 읽기 전용</span>` : '');
function creditsOf(p) {
  const owner = Api.user(p.ownerId);
  const others = Api.contributors(p.id).map((c) => Api.user(c.userId)).filter((x) => x.id !== owner.id);
  return { owner, others, all: [owner, ...others] };
}
function viewYears() {
  const years = Api.years();
  const cur = Api.currentYear();
  const count = (y) => Api.sessionsOf(y).reduce((n, s) => n + Api.projectsOfSession(s.id).length, 0);
  return html`
  ${pageHeader('활동', '운영 연도별로 차시(1~10)와 그 차시의 결과물을 모아 봅니다. 운영 연도는 3월 1일부터 다음 해 2월 말일까지입니다.')}
  ${years.length ? html`<div class="table-wrap"><table class="tbl"><thead><tr><th>운영 연도</th><th>기간</th><th>결과물</th><th></th></tr></thead><tbody>
    ${years.map((y) => html`<tr><td><a class="link" href="#/activity/${y.year}"><b>${y.year}년</b></a></td><td class="muted small">${y.startsOn} ~ ${y.endsOn}</td>
      <td class="num">${count(y.year)}개</td>
      <td>${y.year === cur ? html`<span class="badge badge-ok">현재 연도</span>` : html`<span class="badge badge-muted">지난 연도${isAdmin(Api.me()) ? '' : ' · 읽기 전용'}</span>`}</td></tr>`)}</tbody></table></div>`
    : empty('아직 운영 연도가 없습니다', '잠시 후 다시 확인하세요.')}`;
}
function viewYear(yearStr, q = {}) {
  const year = Number(yearStr);
  const sessions = Api.sessionsOf(year);
  const y = Api.years().find((x) => x.year === year);
  if (!y || !sessions.length) throw new Error('없는 운영 연도입니다.');
  const admin = isAdmin(Api.me());
  const unclassified = admin && !Api.isPastYear(year) ? Api.unclassifiedProjects() : [];
  const me = Api.me(); const canBulk = me.status === 'active' && (Api.isPastYear(year) ? admin : isStaff(me));
  const editAll = canBulk && q.edit === 'all';
  return html`
  <div class="eyebrow"><a href="#/activity">활동</a>${icon('ChevronRight', 13)}<span>${year}년</span></div>
  ${pageHeader(`${year}년 운영 연도`, `${y.startsOn} ~ ${y.endsOn}`, html`${readOnlyBadge(year)}<a class="btn btn-sm" href="#/hall/${year}">${icon('Award', 14)}명예의 전당</a>${canBulk && !editAll ? html`<a class="btn btn-sm" href="#/activity/${year}?edit=all">${icon('Pencil', 14)}차시 일괄 편집</a>` : ''}`)}
  ${editAll ? html`${Api.isPastYear(year) ? html`<div class="callout callout-warn" style="margin-bottom:12px">${icon('TriangleAlert')}<div>지난 연도의 차시입니다. 바뀐 차시마다 감사 기록에 남습니다.</div></div>` : ''}${bulkSessionsForm(year, sessions)}` : ''}
  <div class="table-wrap"><table class="tbl"><thead><tr><th>차시</th><th>제목</th><th>날짜</th><th>결과물</th></tr></thead><tbody>
    ${sessions.map((s) => html`<tr><td><a class="link" href="#/activity/${year}/${s.no}"><b>${s.no}차시</b></a></td><td>${s.title}</td>
      <td class="muted small">${s.heldOn || '—'}</td><td class="num">${Api.projectsOfSession(s.id).length}개</td></tr>`)}</tbody></table></div>
  ${admin && !Api.isPastYear(year) ? html`<section class="section"><div class="section-head"><h2>차시 미분류<span class="count">${unclassified.length}</span></h2></div>
    <p class="faint small" style="margin:-4px 0 8px">올해 올라왔지만 아직 어느 차시에도 연결되지 않은 프로젝트입니다. 차시는 자동으로 추정하지 않으며, 프로젝트의 [차시] 탭에서 연결합니다.</p>
    ${unclassified.length ? html`<div class="item-list">${unclassified.map((p) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/p/${p.id}">${p.title}</a>${typeBadge(p)}</div>
      <div class="item-sub">${Api.user(p.ownerId).name} · ${fmtDate(p.createdAt).slice(0, 10)}</div></div><div class="item-side"><a class="btn btn-sm btn-tertiary" href="#/p/${p.id}/sessions">차시 연결</a></div></div>`)}</div>` : emptyInline('미분류 프로젝트가 없습니다.')}</section>` : ''}`;
}
function viewSession(yearStr, noStr, q) {
  const year = Number(yearStr); const no = Number(noStr);
  const s = Api.sessionsOf(year).find((x) => x.no === no);
  if (!s) throw new Error('없는 차시입니다.');
  const me = Api.me();
  const past = Api.isPastYear(year);
  const canEdit = me.status === 'active' && (past ? isAdmin(me) : isStaff(me));
  const all = Api.projectsOfSession(s.id);
  const teamsHere = Api.teamsOfSession(s.id);
  const postsHere = Api.postsOfSession(s.id);
  const authors = new Map();
  all.forEach((p) => creditsOf(p).all.forEach((a) => authors.set(a.id, a)));
  const kw = (q.q || '').trim().toLowerCase();
  const list = all.filter((p) => !q.author || creditsOf(p).all.some((a) => a.id === q.author))
    .filter((p) => !kw || (p.title + ' ' + p.description + ' ' + creditsOf(p).all.map((a) => a.name).join(' ')).toLowerCase().includes(kw));
  const base = `#/activity/${year}/${no}`;
  const editing = canEdit && q.edit === '1';
  return html`
  <div class="eyebrow"><a href="#/activity">활동</a>${icon('ChevronRight', 13)}<a href="#/activity/${year}">${year}년</a>${icon('ChevronRight', 13)}<span>${no}차시</span></div>
  ${pageHeader(s.title, s.heldOn ? `${s.heldOn}${s.description ? ' · ' : ''}${s.description}` : s.description,
    html`${readOnlyBadge(year)}${me.status === 'active' && presenterPool(s).length ? html`<button type="button" class="btn btn-sm" data-act="pickOpen" data-id="${s.id}">${icon('Shuffle', 14)}발표자 뽑기</button>` : ''}${canEdit && !editing ? html`<a class="btn btn-sm" href="${base}?edit=1">${icon('Pencil', 14)}차시 정보 수정</a>` : ''}`, all.length)}
  ${pickerPanel(s)}
  ${past && canEdit ? html`<div class="callout callout-warn" style="margin-bottom:12px">${icon('TriangleAlert')}<div>지난 연도의 차시입니다. 수정하면 감사 기록에 남습니다.</div></div>` : ''}
  ${editing ? html`<form data-form="session" data-id="${s.id}" data-back="${base}" class="stack narrow" style="margin-bottom:24px">
    <label class="field"><span>제목</span><input name="title" value="${s.title}" maxlength="100" required></label>
    <label class="field" style="max-width:220px"><span>날짜</span><input name="heldOn" type="date" value="${s.heldOn || ''}"></label>
    <label class="field"><span>설명</span><textarea name="description" rows="3" maxlength="1000">${s.description}</textarea></label>
    <div class="row"><button class="btn btn-primary">저장</button><a class="btn btn-tertiary" href="${base}">취소</a></div></form>` : ''}
  ${starterSection(s, canEdit)}
  <form class="toolbar" data-form="sessionSearch" data-base="${base}" role="search">
    <label class="input-icon search-field"><span class="sr-only">차시 안에서 검색</span>${icon('Search', 15)}<input type="search" name="q" value="${q.q || ''}" placeholder="제목, 설명, 제작자 검색"></label>
    <label><span class="sr-only">제작자</span><select name="author" data-change="submitForm"><option value="">모든 제작자</option>
      ${[...authors.values()].sort((a, b) => a.name.localeCompare(b.name)).map((a) => html`<option value="${a.id}" ${a.id === q.author ? raw('selected') : ''}>${a.name}</option>`)}</select></label>
    <button class="btn btn-tertiary search-btn">검색</button>
    ${q.q || q.author ? html`<span class="result-count">${list.length}개 · <a class="link" href="${base}">초기화</a></span>` : ''}
  </form>
  ${list.length ? html`<div class="item-list">${list.map((p) => { const c = creditsOf(p); return html`<div class="item"><div class="item-main">
      <div class="item-title"><a href="#/p/${p.id}">${p.title}</a><span class="badge">${icon('FileCode', 12)}개인 코드 프로젝트</span>${typeBadge(p)}${p.generation != null ? html`<span class="badge">${p.generation}기</span>` : ''}</div>
      ${p.description ? html`<div class="item-sub">${p.description}</div>` : ''}
      <div class="item-sub">제작 <a class="link" href="#/u/${c.owner.id}">${c.owner.name}</a>${c.others.length ? html` · 기여 ${c.others.map((a, i) => html`${i ? ', ' : ''}<a class="link" href="#/u/${a.id}">${a.name}</a>`)}` : ''}</div>
    </div><div class="item-side">${fmtDate(p.createdAt).slice(0, 10)}</div></div>`; })}</div>`
    : all.length ? empty('조건에 맞는 결과물이 없습니다', '검색어나 제작자 필터를 바꿔 보세요.', html`<a class="btn btn-sm" href="${base}">필터 초기화</a>`)
    : teamsHere.length || postsHere.length ? ''
    : empty('이 차시에 연결된 결과물이 없습니다', '프로젝트 화면의 [차시] 탭에서 작성자나 운영진이 연결할 수 있습니다.')}
  ${teamsHere.length ? html`<section class="section"><div class="section-head"><h2>팀 프로젝트<span class="count">${teamsHere.length}</span></h2></div>
    <div class="item-list">${teamsHere.map((t) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/team/${t.id}">${t.name}</a><span class="badge">${icon('Users', 12)}팀 프로젝트</span>${teamBadge(t)}</div>
      ${t.description ? html`<div class="item-sub">${t.description}</div>` : ''}<div class="item-sub">팀장 <a class="link" href="#/member/${t.leader}">${Api.user(t.leader).name}</a> · 팀원 ${Api.teamMembersOf(t.id).filter((m) => m.status === 'active').length}명</div></div>
      <div class="item-side">${fmtDate(t.createdAt).slice(0, 10)}</div></div>`)}</div></section>` : ''}
  ${postsHere.length ? html`<section class="section"><div class="section-head"><h2>동아리 게시물<span class="count">${postsHere.length}</span></h2></div>
    <div class="post-list">${postsHere.map(postRow)}</div></section>` : ''}`;
}
/** [v2.4] 발표자 뽑기: 이 차시에 결과물을 낸 사람(시작 코드 작성자 제외) 중에서 한 명씩, 겹치지 않게 뽑는다 */
function presenterPool(s) {
  const m = new Map();
  Api.projectsOfSession(s.id).filter((p) => p.id !== s.starterProjectId).forEach((p) => {
    const o = Api.user(p.ownerId);
    if (!o || o.status !== 'active') return;
    if (!m.has(o.id)) m.set(o.id, { user: o, projects: [] });
    m.get(o.id).projects.push(p);
  });
  return [...m.values()].sort((a, b) => a.user.name.localeCompare(b.user.name));
}
const randInt = (n) => (window.crypto?.getRandomValues ? window.crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 2 ** 32)) % n;
function pickerPanel(s) {
  const pk = ui.picker && ui.picker.sessionId === s.id ? ui.picker : null;
  if (!pk) return '';
  const pool = presenterPool(s);
  const ids = new Set(pool.map((x) => x.user.id));
  pk.done = pk.done.filter((id) => ids.has(id));
  const cur = pool.find((x) => x.user.id === pk.current) || null;
  const left = pool.filter((x) => !pk.done.includes(x.user.id));
  return html`<section class="picker ${presentCls('picker')}" data-present="picker" aria-label="발표자 뽑기">
    ${ui.present === 'picker' ? presentBar() : ''}
    <div class="picker-stage" aria-live="polite">
      ${cur ? html`<div class="picker-label">${pk.done.indexOf(cur.user.id) + 1}번째 발표자</div><div class="picker-name" id="pickerName">${cur.user.name}</div>
        <div class="picker-proj">${cur.projects.map((p, i) => html`${i ? ' · ' : ''}<a class="link" href="#/p/${p.id}">${p.title}</a>`)}</div>`
      : html`<div class="picker-label">발표자 뽑기</div><div class="picker-name is-idle" id="pickerName">?</div><div class="picker-proj faint">결과물을 낸 ${pool.length}명 중에서 한 명씩 겹치지 않게 뽑습니다.</div>`}
    </div>
    <div class="picker-tools">
      <button type="button" class="btn btn-primary" data-act="pickPresenter" data-id="${s.id}" ${left.length ? '' : raw('disabled')}>${icon('Shuffle', 15)}${!left.length ? '모두 뽑았습니다' : cur ? '다음 발표자' : '뽑기'}</button>
      ${pk.done.length ? html`<button type="button" class="btn" data-act="pickReset" data-id="${s.id}">${icon('RotateCcw', 14)}처음부터</button>` : ''}
      ${presentBtn('picker')}
      <button type="button" class="btn btn-tertiary" data-act="pickClose">닫기</button>
      <span class="faint small picker-left">남은 사람 ${left.length} / ${pool.length}명</span>
    </div>
    ${pk.done.length ? html`<ol class="picker-order" aria-label="뽑힌 순서">${pk.done.map((id) => html`<li class="${id === pk.current ? 'is-current' : ''}">${Api.user(id).name}</li>`)}</ol>` : ''}
  </section>`;
}
/** [v2.3] 차시 과제 시작 코드와 제출 현황 */
function starterSection(s, canEdit) {
  const me = Api.me();
  const staff = isStaff(me);
  const past = Api.isPastYear(s.year);
  const starter = s.starterProjectId ? Api.rawProject(s.starterProjectId) : null;
  if (!starter && !canEdit) return '';
  const usable = !!starter && !starter.deleted && Api.canSee(starter);
  // 제출 = 이 차시에 연결된 프로젝트 중 시작 코드에서 이어진 수정본 (몇 단계 아래든)
  const subs = usable ? Api.projectsOfSession(s.id).filter((p) => p.id !== starter.id && Api.lineage(p).some((x) => x.id === starter.id)) : [];
  const done = new Set(subs.map((p) => p.ownerId));
  const targets = usable ? [...new Set(Api.membershipOf(s.year).filter((m) => (m.status || 'active') === 'active').map((m) => m.memberId))]
    .filter((id) => id !== starter.ownerId && Api.user(id).status !== 'deleted') : [];
  const doneN = targets.filter((id) => done.has(id)).length;
  const missing = targets.filter((id) => !done.has(id)).map((id) => Api.user(id)).sort((a, b) => a.name.localeCompare(b.name));
  const mine = subs.filter((p) => p.ownerId === me.id);
  const fc = usable ? Api.forkCheck(starter, me) : { ok: false };
  const canStart = usable && !past && me.status === 'active' && starter.ownerId !== me.id && !mine.length && fc.ok && !fc.needsApproval;
  const pct = targets.length ? Math.round((doneN / targets.length) * 100) : 0;
  const pickable = canEdit ? Api.listProjects({}).filter((p) => p.permission === 'free')
    .sort((a, b) => Number(isStaff(Api.user(b.ownerId))) - Number(isStaff(Api.user(a.ownerId))) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, 200) : [];
  // 지금 시작 코드가 목록 200개 밖이어도 선택 상태가 보이도록 맨 앞에 넣는다
  if (canEdit && usable && !pickable.some((p) => p.id === starter.id)) pickable.unshift(starter);
  return html`<section class="section starter-box">
    <div class="section-head"><h2>${icon('Flag', 16)}과제 시작 코드</h2>${usable && targets.length ? html`<span class="faint small">제출 <b>${doneN}</b> / ${targets.length}명</span>` : ''}</div>
    ${usable ? html`<div class="item"><div class="item-main">
        <div class="item-title"><a href="#/p/${starter.id}">${starter.title}</a>${typeBadge(starter)}</div>
        <div class="item-sub">${Api.user(starter.ownerId).name} · 이 프로젝트의 수정본을 만들면 이 차시에 자동으로 연결되어 제출로 집계됩니다.</div>
        ${targets.length ? html`<div class="starter-progress" role="img" aria-label="제출 ${doneN}명, 전체 ${targets.length}명"><span class="bar-track"><span style="width:${pct}%"></span></span></div>` : ''}
      </div><div class="item-side">
        ${mine.length ? html`<span class="small">내 제출물 ${mine.map((p, i) => html`${i ? ', ' : ''}<a class="link" href="#/p/${p.id}">${p.title}</a>`)}</span>`
          : canStart ? html`<a class="btn btn-primary btn-sm" href="#/p/${starter.id}/fork?session=${s.id}">${icon('GitFork', 14)}수정본으로 과제 시작</a>`
          : me.status === 'active' && starter.ownerId !== me.id && !past && !fc.ok && fc.reason ? html`<span class="faint xs">${fc.reason}</span>` : ''}
      </div></div>
      ${staff && missing.length ? html`<details class="starter-missing"><summary class="small muted">아직 제출하지 않은 부원 ${missing.length}명</summary>
        <p class="small">${missing.map((x, i) => html`${i ? ', ' : ''}<a class="link" href="#/member/${x.id}">${x.name}</a>`)}</p></details>` : ''}`
    : starter ? html`<p class="faint small">${canEdit ? '시작 코드로 지정한 프로젝트를 볼 수 없습니다(삭제 또는 숨김 처리됨). 다른 프로젝트로 바꾸거나 해제하세요.' : '이 차시의 시작 코드를 지금은 쓸 수 없습니다. 운영진에게 문의하세요.'}</p>`
    : html`<p class="faint small" style="margin:-4px 0 8px">운영진이 시작 코드를 지정하면 부원이 그 수정본으로 과제를 시작하고, 제출 현황이 여기에 모입니다.</p>`}
    ${canEdit ? html`<div class="row starter-pick">
      <label class="grow"><span class="sr-only">시작 코드로 쓸 프로젝트</span><select id="starterPick">
        <option value="">시작 코드로 쓸 프로젝트 고르기 ("수정 자유"만)</option>
        ${pickable.map((p) => html`<option value="${p.id}" ${p.id === s.starterProjectId ? raw('selected') : ''}>${p.title} · ${Api.user(p.ownerId).name}</option>`)}</select></label>
      <button class="btn btn-sm" data-act="setStarter" data-id="${s.id}">${starter ? '바꾸기' : '지정'}</button>
      ${starter ? html`<button class="btn btn-sm btn-tertiary" data-act="setStarter" data-id="${s.id}" data-v="clear">해제</button>` : ''}
    </div>` : ''}
  </section>`;
}
/** 프로젝트 화면의 [차시] 탭: 이 프로젝트가 연결된 차시와, 연결·해제 */
function tabSessions(p) {
  const u = Api.me();
  const admin = isAdmin(u);
  const cur = Api.currentYear();
  const linked = Api.sessionsOfProject(p.id);
  const linkedIds = new Set(linked.map((s) => s.id));
  const active = u.status === 'active' && !p.deleted;
  const canCur = active && (p.ownerId === u.id || isStaff(u));
  const yearBlock = (y) => {
    const can = y.year === cur ? canCur : active && admin;
    return html`<div class="table-wrap" style="margin-bottom:12px"><table class="tbl"><thead><tr><th style="width:56px"></th><th>${y.year}년 차시</th><th>날짜</th></tr></thead><tbody>
      ${Api.sessionsOf(y.year).map((s) => html`<tr><td><label><span class="sr-only">${y.year}년 ${s.no}차시에 연결</span><input type="checkbox" data-change="toggleSession" data-pid="${p.id}" data-sid="${s.id}" ${linkedIds.has(s.id) ? raw('checked') : ''} ${can ? '' : raw('disabled')}></label></td>
        <td><a class="link" href="#/activity/${y.year}/${s.no}">${s.no}차시</a> <span class="muted">${s.title === `${s.no}차시` ? '' : s.title}</span></td><td class="muted small">${s.heldOn || '—'}</td></tr>`)}</tbody></table></div>`;
  };
  const years = Api.years();
  return html`
  <div class="section-head"><h2>연결된 차시<span class="count">${linked.length}</span></h2></div>
  ${linked.length ? html`<div class="item-list">${linked.map((s) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/activity/${s.year}/${s.no}">${s.year}년 ${s.no}차시</a><span class="muted">${s.title}</span></div></div>
    <div class="item-side">${s.year !== cur ? html`<span class="badge badge-muted">지난 연도${admin ? '' : ' · 읽기 전용'}</span>` : ''}</div></div>`)}</div>` : emptyInline('아직 어느 차시에도 연결되지 않았습니다.')}
  <section class="section"><div class="section-head"><h2>${cur}년 차시에 연결</h2></div>
    ${canCur ? html`<p class="faint small" style="margin:-4px 0 8px">체크하면 연결되고, 해제하면 연결이 끊어집니다. 결과물은 한 번만 저장되고 여러 차시가 참조합니다.</p>` : html`<p class="faint small" style="margin:-4px 0 8px">작성자 또는 운영진만 연결할 수 있습니다.</p>`}
    ${years.filter((y) => y.year === cur).map(yearBlock)}
    ${admin && years.some((y) => y.year !== cur) ? html`<details class="section"><summary class="small muted" style="cursor:pointer;margin-bottom:8px">지난 연도 차시 (관리자만 · 감사 기록에 남음)</summary>
      ${years.filter((y) => y.year !== cur).map(yearBlock)}</details>` : ''}
  </section>`;
}

/* ---------- 서버 상태 ---------- */
function lastOkLocal() { try { return localStorage.getItem('pophub.lastOk'); } catch { return null; } }
function saveLastOk(iso) { try { localStorage.setItem('pophub.lastOk', iso); } catch { /* 저장소를 못 쓰면 건너뜀 */ } }
const canStatusDetail = () => { try { return !!Store.db && !!Api.me() && Api.canServerDetail(Api.me()); } catch { return false; } };
function loadServerStatus(force = false) {
  if (!canStatusDetail()) return;
  if (!force && (ui.serverStatus || ui.serverStatusTried)) return;
  if (ui.serverStatusLoading) return;
  ui.serverStatusLoading = true; ui.serverStatusTried = true;
  Promise.resolve().then(() => (Remote.enabled ? Remote.serverStatus() : Api.serverStatus()))
    .then((r) => { ui.serverStatus = r; ui.serverStatusErr = null; })
    .catch((e) => { ui.serverStatusErr = e.message; })
    .finally(() => { ui.serverStatusLoading = false; if (/^#\/(status|admin)/.test(location.hash) && !ui.bootFailed) render(); });
}
function viewStatus() {
  const p = ui.ping;
  const last = lastOkLocal();
  const detail = canStatusDetail();
  if (detail) ui.after.push(() => { loadServerStatus(); loadStorageUsage(); });
  const st = ui.serverStatus;
  return html`
  ${pageHeader('서버 상태', '서버와 DB 가 응답하는지 확인합니다.')}
  <div class="callout" style="margin-bottom:16px">${icon('Info')}<div><b>연결 확인은 서버가 응답하는지만 확인하며, 데이터를 바꾸지 않습니다.</b> 삭제·초기화와는 아무 관계가 없습니다(응답 시각 기록 한 줄만 남습니다).
    ${Remote.enabled ? '' : ' 지금은 데모 모드라 서버에 연결되어 있지 않습니다.'}</div></div>
  <section class="section"><div class="row"><button class="btn btn-primary" data-act="pingCheck">${icon('Activity', 15)}연결 확인</button>
    <span class="faint small">${last ? `이 브라우저에서 마지막으로 정상 확인한 시각: ${fmtDate(last)}` : '아직 확인한 기록이 없습니다.'}</span></div>
    <div aria-live="polite" style="margin-top:12px">
    ${p ? (p.ok ? html`<div class="callout"><span class="badge badge-ok">정상</span><div>서버가 응답했습니다. 응답 시간 <b class="num">${p.ms}ms</b>${p.lastPing ? html` · 서버에 기록된 마지막 연결 확인 ${fmtDate(p.lastPing)}` : ''}</div></div>`
      : html`<div class="callout callout-danger">${icon('CircleAlert')}<div><b>서버에 연결하지 못했습니다.</b> ${p.error ? html`<span class="muted">(${p.error})</span>` : ''}
        <ul style="margin:8px 0 0;padding-left:18px">
          <li>서버가 <b>일시 정지</b>되었을 수 있습니다. Supabase 무료 요금제는 7일 동안 요청이 없으면 프로젝트를 일시 정지합니다. 데이터는 지워지지 않습니다.</li>
          <li><b>서버 관리자에게 알려 주세요.</b> 서버 관리자는 Supabase 대시보드(supabase.com/dashboard)에서 해당 프로젝트의 <b>Restore project</b> 를 눌러 다시 켤 수 있습니다.</li>
          <li>이 화면에서는 서버를 깨울 수 없습니다. (깨우려면 비밀 관리 토큰이 필요한데, 웹페이지에 넣으면 보안 사고가 되기 때문입니다.)</li>
          <li>학교 네트워크·인터넷 연결 문제일 수도 있으니 잠시 뒤 다시 확인해 보세요.</li>
        </ul></div></div>`) : ''}</div></section>
  ${detail ? html`<section class="section"><div class="section-head"><h2>서버 상세</h2><button class="btn btn-sm btn-tertiary" data-act="loadStatus">${icon('RefreshCw', 14)}새로 불러오기</button></div>
    ${st ? html`
      <div class="table-wrap"><table class="tbl"><tbody>
        <tr><td>DB 크기</td><td class="num">${fmtSize(st.dbSize)} <span class="faint xs">(무료 요금제 500MB)</span></td></tr>
        <tr><td>현재 운영 연도</td><td class="num">${st.year}</td></tr>
        ${Object.entries(st.counts).map(([k, v]) => html`<tr><td>${{ profiles: '회원', projects: '프로젝트', versions: '버전', comments: '댓글', notifications: '알림', sessions: '차시', audit_logs: '감사 기록', team_projects: '팀 프로젝트', posts: '게시물', team_file_versions: '팀 파일 버전' }[k] || k}</td><td class="num">${v}행</td></tr>`)}
      </tbody></table></div>
      <div class="section-head" style="margin-top:20px"><h3>저장 공간</h3></div>
      ${ui.storage ? storageMeter(ui.storage) : emptyInline(ui.storageErr || '불러오는 중…')}
      <div class="section-head" style="margin-top:20px"><h3>최근 연결 확인</h3></div>
      ${st.pings.length ? html`<div class="item-list">${st.pings.map((x) => html`<div class="item"><div class="item-main">${fmtDate(x.at)}</div><div class="item-side">${x.ok ? '정상' : '실패'}</div></div>`)}</div>` : emptyInline('기록이 없습니다.')}
      <div class="section-head" style="margin-top:20px"><h3>최근 백업</h3></div>
      ${st.canBackup ? (st.backup ? html`<div class="item-list"><div class="item"><div class="item-main">${fmtDate(st.backup.at)} · ${st.backup.ok ? '성공' : '실패'}${st.backup.detail?.bytes ? html` <span class="faint xs">(${fmtSize(Number(st.backup.detail.bytes))})</span>` : ''}</div></div></div>` : emptyInline('백업 기록이 없습니다. 백업 작업(GitHub Actions)이 아직 실행되지 않았습니다.')) : emptyInline('백업 상태를 볼 권한이 없습니다.')}
      <div class="section-head" style="margin-top:20px"><h3>최근 오류</h3></div>
      ${st.canErrors ? (st.errors?.length ? html`<div class="item-list">${st.errors.map((x) => html`<div class="item"><div class="item-main">${fmtDate(x.at)} <span class="muted small">${JSON.stringify(x.detail)}</span></div></div>`)}</div>` : emptyInline('기록된 오류가 없습니다.')) : emptyInline('오류 기록을 볼 권한이 없습니다.')}`
      : html`<p class="faint small">${ui.serverStatusErr ? ui.serverStatusErr : '불러오는 중…'}</p>`}
  </section>` : ''}`;
}
/** 서버에 연결하지 못해 앱을 시작할 수 없을 때 보여 주는 화면 (상태 페이지는 그래도 열린다) */
function renderBootFailure() {
  const err = ui.bootError ? ui.bootError.message : '';
  const onStatus = /^#\/status/.test(location.hash);
  $app().innerHTML = (onStatus
    ? html`<main id="main" class="container"><div class="eyebrow"><a href="#/">처음으로</a></div>${viewStatus()}</main>`
    : html`<main class="auth-wrap"><div class="auth"><div class="auth-box">
      <h1>서버에 연결하지 못했습니다</h1>
      <p>${err}</p><p class="auth-foot">서버가 일시 정지되었을 수 있습니다. <a class="link" href="#/status">서버 상태 확인</a>에서 연결을 확인하고 안내를 따르세요. (js/config.js 의 Supabase 주소·키와 SETUP.md 의 설정도 확인하세요.)</p>
      <button class="btn" style="margin-top:16px" onclick="location.reload()">다시 시도</button></div></div></main>`).s;
}

/* ===================== 2단계: 파일 · 팀 프로젝트 · 게시판 ===================== */
const TEAM_BADGE = { planning: 'badge-muted', active: 'badge-accent', pending_submit: 'badge-warn', done: 'badge-ok', published: 'badge-ok', archived: 'badge-muted' };
const teamBadge = (t) => html`<span class="badge ${TEAM_BADGE[t.status]}">${TEAM_STATUS[t.status]}</span>`;
const KIND_LABEL = { note: '메모', progress: '진행 상황', discussion: '토론' };
const CREDIT_LABEL = { pending: '확인 대기', confirmed: '확인함', declined: '거절함' };
const CREDIT_BADGE = { pending: 'badge-warn', confirmed: 'badge-ok', declined: 'badge-danger' };
const RIGHTS_NOTICE = '제작자 표시는 기여 기록이며, 법적 저작권 귀속을 자동으로 결정하지 않습니다. 공개 범위와 권리에 대해 팀원과 합의하세요.';
const BOARD_LABEL = { club: '동아리', free: '자유', notice: '공지' };
const STEPS = ['planning', 'active', 'pending_submit', 'done', 'published'];
function boardBadge(p) {
  if (p.board === 'notice') return html`<span class="badge badge-accent">${icon('Megaphone', 12)}공지</span>`;
  if (p.board === 'free') return html`<span class="badge badge-free" title="개인 창작물 · 동아리 공식 결과물과 구분됩니다">${icon('User', 12)}자유</span>`;
  return html`<span class="badge badge-root">${icon('Newspaper', 12)}동아리</span>`;
}
const pastBadge = (year) => (year < Api.currentYear() ? html`<span class="badge badge-muted">지난 연도${isAdmin(Api.me()) ? '' : ' · 읽기 전용'}</span>` : '');

/* ---------- 파일 올리기 (브라우저 → 저장소 → 서버에 등록) ---------- */
function uploadHint() {
  return html`파일당 최대 ${fmtSize(FileStore.limitBytes())} · 실행 파일(${BLOCKED_EXT.join(', ')})은 올릴 수 없습니다.${Remote.enabled ? '' : ' 데모 모드에서는 이 브라우저에 저장되므로 1MB까지만 올릴 수 있습니다.'}`;
}
function checkUploadFile(file) {
  if (isBlockedName(file.name)) throw new Error(`「${file.name}」은(는) 실행 파일 형식이라 올릴 수 없습니다.`);
  if (!file.size) throw new Error(`「${file.name}」은(는) 빈 파일입니다.`);
  if (file.size > FileStore.limitBytes()) throw new Error(`「${file.name}」이(가) 용량 제한(${fmtSize(FileStore.limitBytes())})을 넘습니다.`);
}
/** 저장 경로에는 영문·숫자만 쓴다 (실제 파일 이름은 DB 에 따로 기록) */
function asciiName(name) {
  const m = String(name).match(/^(.*?)(\.[A-Za-z0-9]{1,10})?$/);
  const base = (m[1] || '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+|[._]+$/g, '').slice(0, 60) || 'file';
  return base + (m[2] || '');
}
const newFileId = () => (window.crypto?.randomUUID ? crypto.randomUUID() : uid('f'));
/** 파일을 저장소에 올리고 경로를 돌려준다. 같은 경로에 덮어쓰지 않는다(경로마다 새 ID).
 *  tracker(uploadTracker 결과)를 주면 진행률을 표시한다. */
async function uploadFile(prefix, file, tracker) {
  checkUploadFile(file);
  const path = `${prefix}${newFileId()}-${asciiName(file.name)}`;
  const onProgress = tracker ? tracker.begin(file) : undefined;
  await FileStore.put(path, file, onProgress);
  if (tracker) tracker.end(file);
  return path;
}
/** [v2.4] 파일 올리기 진행 표시. 폼 안(제출 버튼 줄 바로 위)에 띄우고, 그 사이 화면이 다시 그려져 폼이 사라지면 화면 아래에 띄운다.
 *  전체 진행률은 파일 크기 합 기준. 다 올린 뒤 등록 단계는 registering() 으로 알린다. 끝나면(성공·실패 모두) close(). */
function uploadTracker(form, files) {
  const list = files.filter((x) => x && x.size);
  const total = list.reduce((s, x) => s + x.size, 0) || 1;
  const frame = window.requestAnimationFrame ? (fn) => window.requestAnimationFrame(fn) : (fn) => setTimeout(fn, 16);
  let base = 0, cur = 0, idx = 0, name = '', stage = '', scheduled = false, closed = false;
  const box = document.createElement('div');
  box.className = 'upload-progress';
  box.innerHTML = '<div class="up-head"><span class="up-name"></span><span class="up-count num"></span></div>'
    + '<div class="up-track" role="progressbar" aria-label="파일 올리기 진행률" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div>'
    + '<div class="up-meta"><span class="up-stage" aria-live="polite"></span><span class="up-bytes num"></span></div>';
  const q = (s) => box.querySelector(s);
  // 제출 버튼이 들어 있는 폼의 직계 자식 바로 앞에 넣는다
  let anchor = form ? form.querySelector('button:not([type=button])') : null;
  while (anchor && anchor.parentElement !== form) anchor = anchor.parentElement;
  if (anchor) form.insertBefore(box, anchor); else if (form) form.appendChild(box);
  const paint = () => {
    scheduled = false;
    if (closed) return;
    if (!box.isConnected) { box.classList.add('is-floating'); document.body.appendChild(box); }
    const done = Math.min(total, base + cur);
    const pct = Math.min(100, Math.floor((done / total) * 100));
    q('.up-name').textContent = name;
    q('.up-count').textContent = list.length > 1 ? `${Math.max(1, idx)} / ${list.length}` : '';
    q('.up-track').setAttribute('aria-valuenow', String(pct));
    q('.up-track > span').style.transform = `scaleX(${pct / 100})`;
    q('.up-bytes').textContent = `${pct}% · ${fmtSize(done)} / ${fmtSize(total)}`;
    if (q('.up-stage').textContent !== stage) q('.up-stage').textContent = stage;
    box.classList.toggle('is-registering', stage.startsWith('등록'));
  };
  const schedule = () => { if (!scheduled) { scheduled = true; frame(paint); } };
  // 올리는 도중 페이지를 떠나려 하면 확인을 받는다
  const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
  window.addEventListener('beforeunload', warn);
  // 진행 소식이 한동안 없을 때(느린 네트워크) 화면이 다시 그려져도 바로 다시 보이게 한다
  const watch = setInterval(() => { if (!box.isConnected) schedule(); }, 300);
  stage = '준비하는 중…'; paint();
  return {
    begin(file) {
      idx++; cur = 0; name = file.name; stage = '올리는 중…'; schedule();
      return (loaded) => { cur = Math.min(Math.max(0, loaded), file.size); schedule(); };
    },
    end(file) { base += file.size; cur = 0; schedule(); },
    registering() { stage = '올린 파일을 등록하는 중…'; schedule(); },
    close() { closed = true; clearInterval(watch); window.removeEventListener('beforeunload', warn); box.remove(); },
  };
}
/** 서명 주소가 필요한 이미지를 화면에 채운다 (대표 이미지 등) */
function hydrateImages() {
  document.querySelectorAll('img[data-path]').forEach((img) => {
    const path = img.dataset.path; img.removeAttribute('data-path');
    FileStore.url(path).then((u) => { img.src = u; img.hidden = false; }).catch(() => { (img.closest('.cover') || img.closest('.prow-thumb'))?.remove(); img.closest('.prow-main')?.classList.remove('has-thumb'); });
  });
}
const fileRow = (path, name, size, extra = '') => html`<div class="item"><div class="item-main"><div class="item-title">${fileIcon(name)}${name}</div>
  <div class="item-sub">${fmtSize(size)}${extra}</div></div>
  <div class="item-side"><button class="btn btn-sm" data-act="downloadFile" data-path="${path}" data-name="${name}">${icon('Download', 14)}내려받기</button></div></div>`;

/* ---------- 팀 프로젝트 목록 ---------- */
function viewTeams(q) {
  const u = Api.me();
  const scope = q.scope === 'all' ? 'all' : 'mine';
  const list = Api.teamList({ scope, status: q.status || '', year: q.year || '' });
  const invites = Api.myInvites();
  const years = [...new Set([...Api.years().map((y) => y.year), ...Api.teamList({}).map((t) => t.year)])].sort((a, b) => b - a);
  const filtered = !!(q.status || q.year);
  return html`
  ${pageHeader('팀 프로젝트', '', u.status === 'active' ? html`<a class="btn btn-primary btn-sm" href="#/teams/new">${icon('Plus', 15)}새 팀 만들기</a>` : '', list.length)}
  ${invites.length ? html`<section class="section" style="margin-top:0;margin-bottom:24px"><div class="section-head"><h2>받은 초대<span class="count">${invites.length}</span></h2></div>
    <div class="item-list">${invites.map((t) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/team/${t.id}">${t.name}</a></div>
      <div class="item-sub">팀장 ${Api.user(t.leader).name} · ${t.year}년</div></div>
      <div class="item-side row"><button class="btn btn-sm" data-act="respondInvite" data-id="${t.id}" data-v="0">거절</button><button class="btn btn-sm btn-primary" data-act="respondInvite" data-id="${t.id}" data-v="1">수락</button></div></div>`)}</div></section>` : ''}
  <form class="toolbar" data-form="teamSearch" role="search">
    <div class="segmented" role="radiogroup" aria-label="보기 범위">
      ${[['mine', '내 팀'], ['all', '전체']].map(([v, label]) => html`<label><input type="radio" name="scope" value="${v}" data-change="submitForm" ${scope === v ? raw('checked') : ''}><span>${label}</span></label>`)}
    </div>
    <label><span class="sr-only">상태</span><select name="status" data-change="submitForm"><option value="">모든 상태</option>
      ${Object.entries(TEAM_STATUS).map(([k, v]) => html`<option value="${k}" ${q.status === k ? raw('selected') : ''}>${v}</option>`)}</select></label>
    <label><span class="sr-only">연도</span><select name="year" data-change="submitForm"><option value="">모든 연도</option>
      ${years.map((y) => html`<option value="${y}" ${String(y) === q.year ? raw('selected') : ''}>${y}년</option>`)}</select></label>
    ${filtered ? html`<span class="result-count">${list.length}개 · <a class="link" href="#/teams?scope=${scope}">초기화</a></span>` : ''}
  </form>
  ${list.length ? html`<div class="item-list">${list.map((t) => {
    const members = Api.teamMembersOf(t.id).filter((m) => m.status === 'active');
    return html`<div class="item"><div class="item-main">
      <div class="item-title"><a href="#/team/${t.id}">${t.name}</a>${teamBadge(t)}<span class="badge">${t.year}년</span>${pastBadge(t.year)}${t.deletedAt ? html`<span class="badge badge-danger">삭제됨</span>` : ''}</div>
      ${t.description ? html`<div class="item-sub">${t.description}</div>` : ''}
      <div class="item-sub">팀장 ${Api.user(t.leader).name} · 팀원 ${members.length}명</div></div>
      <div class="item-side">${timeAgo(t.updatedAt)}</div></div>`;
  })}</div>`
    : scope === 'mine' && !filtered ? empty('참여 중인 팀이 없습니다', '새 팀을 만들거나, 초대를 받으면 여기에 나타납니다.', html`<a class="btn btn-sm" href="#/teams?scope=all">전체 팀 보기</a>`)
    : empty('조건에 맞는 팀이 없습니다', '', html`<a class="btn btn-sm" href="#/teams?scope=${scope}">필터 초기화</a>`)}`;
}
function viewTeamNew() {
  if (Api.me().status !== 'active') throw new Error('활동 중인 부원만 팀을 만들 수 있습니다.');
  return html`
  <div class="eyebrow"><a href="#/teams">팀 프로젝트</a>${icon('ChevronRight', 13)}<span>새 팀</span></div>
  ${pageHeader('새 팀 만들기', '만든 사람이 팀장이 됩니다. 팀원은 만든 뒤에 초대합니다. 팀원은 초대를 수락해야 합류합니다.')}
  <form data-form="teamNew" class="stack narrow">
    <label class="field"><span>팀 이름</span><input name="name" required maxlength="60" placeholder="예: 로봇 청소기 팀"></label>
    <label class="field"><span>설명</span><textarea name="description" rows="3" maxlength="2000" placeholder="어떤 팀인가요?"></textarea></label>
    <label class="field"><span>목표</span><textarea name="goal" rows="2" maxlength="1000" placeholder="이번 연도에 만들고 싶은 결과물"></textarea></label>
    <div class="form-footer"><a class="btn btn-tertiary" href="#/teams">취소</a><button class="btn btn-primary">${icon('Users', 15)}팀 만들기</button></div>
  </form>`;
}

/* ---------- 팀 작업 공간 ---------- */
function viewTeam(id, q) {
  const t = Api.getTeam(id); const u = Api.me(); const ac = Api.teamAccess(t, u);
  const mine = Api.teamMembersOf(id).find((m) => m.memberId === u.id);
  const showFiles = ac.view || ac.published;
  const T = [['overview', '개요', 'BookOpen'], ['files', '파일', 'Paperclip']];
  if (ac.view) T.push(['notes', '메모·토론', 'MessageSquare'], ['progress', '진행 상황', 'Activity']);
  if (ac.view || ac.published) T.push(['credits', '제작자', 'Users']);
  if (ac.member || ac.staff) T.push(['settings', '설정', 'Settings2']);
  const tab = T.some(([k]) => k === q.tab) ? q.tab : 'overview';
  const body = { overview: teamOverview, files: teamFilesTab, notes: teamNotesTab, progress: teamNotesTab, credits: teamCreditsTab, settings: teamSettingsTab }[tab](t, ac, u, tab);
  const pendingCredit = Api.teamCreditsOf(id).some((c) => c.memberId === u.id && c.status === 'pending');
  const post = t.publishedAt ? Api.listPosts({}).find((p) => p.teamId === id) : null;
  return html`
  <div class="eyebrow"><a href="#/teams">팀 프로젝트</a>${icon('ChevronRight', 13)}<span>${t.name}</span></div>
  <div class="proj-head"><div class="grow">
    <h1><span class="t-text">${t.name}</span> ${teamBadge(t)}${pastBadge(t.year)}${t.deletedAt ? html`<span class="badge badge-danger">삭제됨</span>` : ''}</h1>
    ${t.description ? html`<p class="desc">${t.description}</p>` : ''}
    <div class="meta">${userChip(Api.user(t.leader))}<span>${t.year}년</span><span>${icon('Users', 13)}팀원 ${Api.teamMembersOf(id).filter((m) => m.status === 'active').length}명</span>
      ${Api.sessionsOfTeam(id).map((s) => html`<span>${icon('CalendarDays', 13)}<a class="link" href="#/activity/${s.year}/${s.no}">${s.year} ${s.no}차시</a></span>`)}
      ${post ? html`<span>${icon('Newspaper', 13)}<a class="link" href="#/post/${post.id}">게시물 보기</a></span>` : ''}</div>
  </div></div>
  ${t.deletedAt ? html`<div class="callout callout-warn" style="margin-bottom:16px">${icon('Trash2')}<div>관리자에 의해 삭제된 팀입니다. 관리자에게만 보입니다.${t.deleteReason ? ` 사유: ${t.deleteReason}` : ''}
    <div style="margin-top:8px"><button class="btn btn-sm" data-act="restoreTeam" data-id="${t.id}">${icon('RotateCcw', 14)}복구</button></div></div></div>` : ''}
  ${ac.past && !ac.admin ? html`<div class="callout callout-warn" style="margin-bottom:16px">${icon('Lock')}<div>지난 연도의 팀 프로젝트입니다. 읽기 전용이며 관리자만 고칠 수 있습니다.</div></div>` : ac.past ? html`<div class="callout callout-warn" style="margin-bottom:16px">${icon('TriangleAlert')}<div>지난 연도의 팀 프로젝트입니다. 수정하면 감사 기록에 남습니다.</div></div>` : ''}
  ${mine && mine.status === 'invited' ? html`<div class="callout callout-warn" style="margin-bottom:16px">${icon('Info')}<div>이 팀에 초대받았습니다. 수락하면 파일과 메모를 볼 수 있습니다.
    <div class="row" style="margin-top:8px"><button class="btn btn-sm btn-primary" data-act="respondInvite" data-id="${id}" data-v="1">수락</button><button class="btn btn-sm" data-act="respondInvite" data-id="${id}" data-v="0">거절</button></div></div></div>` : ''}
  ${pendingCredit && tab !== 'credits' ? html`<div class="callout callout-warn" style="margin-bottom:16px">${icon('Info')}<div>제작자 표시 확인을 요청받았습니다. <a class="inline-link" href="#/team/${id}?tab=credits">[제작자] 탭에서 확인 또는 거절</a>해 주세요.</div></div>` : ''}
  <nav class="tabs" aria-label="팀 메뉴">${T.map(([k, label, ic]) => html`<a href="#/team/${id}${k === 'overview' ? '' : '?tab=' + k}" class="${k === tab ? 'on' : ''}" ${k === tab ? raw('aria-current="page"') : ''}>${icon(ic, 15)}${label}${k === 'credits' && pendingCredit ? html` <span class="counter counter-accent">1</span>` : ''}</a>`)}</nav>
  <section>${body}</section>`;
}
function teamOverview(t, ac) {
  const members = Api.teamMembersOf(t.id).filter((m) => m.status !== 'left');
  const idx = STEPS.indexOf(t.status);
  const finals = Api.teamFinalOf(t.id);
  const files = Api.teamFilesOf(t.id);
  return html`
  <div class="split">
    <div>
      <section class="section"><div class="section-head"><h2>진행 단계</h2></div>
        ${t.status === 'archived' ? html`<span class="badge badge-muted">보관됨</span>` : html`<ol class="steps">${STEPS.map((s, i) => html`<li class="${i < idx ? 'done' : i === idx ? 'now' : ''}" ${i === idx ? raw('aria-current="step"') : ''}>${TEAM_STATUS[s]}</li>`)}</ol>`}</section>
      <section class="section"><div class="section-head"><h2>설명</h2></div>${t.description ? html`<p style="margin:0;white-space:pre-wrap">${t.description}</p>` : emptyInline('설명이 없습니다.')}</section>
      <section class="section"><div class="section-head"><h2>목표</h2></div>${t.goal ? html`<p style="margin:0;white-space:pre-wrap">${t.goal}</p>` : emptyInline('목표가 없습니다.')}</section>
      ${finals.length ? html`<section class="section"><div class="section-head"><h2>최종본<span class="count">${finals.length}</span></h2></div>
        <div class="item-list">${files.flatMap((f) => f.versions.filter((v) => finals.includes(v.id)).map((v) => fileRow(v.path, v.origName || f.file.name, v.size, html` · ${f.file.name} v${v.versionNo}`)))}</div></section>` : ''}
    </div>
    <aside>
      <div class="aside-title">팀원 ${members.filter((m) => m.status === 'active').length}명</div>
      <div class="item-list">${members.map((m) => html`<div class="item"><div class="item-main"><div class="item-title">${userChip(Api.user(m.memberId))}</div>
        <div class="item-sub">${m.memberId === t.leader ? '팀장' : m.roleLabel || '팀원'}${m.status === 'invited' ? ' · 초대 중' : ''}</div></div></div>`)}</div>
      <div class="aside-title" style="margin-top:20px">연결된 차시</div>
      ${Api.sessionsOfTeam(t.id).length ? html`<div class="item-list">${Api.sessionsOfTeam(t.id).map((s) => html`<div class="item"><div class="item-main"><a class="link" href="#/activity/${s.year}/${s.no}">${s.year}년 ${s.no}차시</a> <span class="muted">${s.title === `${s.no}차시` ? '' : s.title}</span></div></div>`)}</div>` : emptyInline('연결된 차시가 없습니다.')}
    </aside>
  </div>`;
}
function teamFilesTab(t, ac) {
  const files = Api.teamFilesOf(t.id);
  const finals = Api.teamFinalOf(t.id);
  const canUpload = ac.canWork;
  return html`
  ${!ac.view ? html`<div class="callout" style="margin-bottom:16px">${icon('Lock')}<div>팀 파일은 팀원과 운영진만 볼 수 있습니다. 게시된 최종본만 전체 부원이 볼 수 있습니다.</div></div>` : ''}
  ${canUpload ? html`<section class="section" style="margin-top:0"><div class="section-head"><h2>파일 올리기</h2></div>
    <form data-form="teamUpload" data-id="${t.id}" class="stack narrow">
      <label class="field"><span>파일</span><input type="file" name="file" required></label>
      <label class="field"><span>올릴 곳</span><select name="fileId"><option value="">새 파일 (같은 이름이 이미 있으면 새 버전으로 쌓임)</option>
        ${files.map((f) => html`<option value="${f.file.id}">「${f.file.name}」의 새 버전 (v${f.versions[0].versionNo + 1})</option>`)}</select></label>
      <label class="field"><span>버전 메모 <span class="faint">(선택)</span></span><input name="note" maxlength="500" placeholder="무엇이 바뀌었나요?"></label>
      <p class="faint xs" style="margin:0">${uploadHint()} 올린 파일은 덮어쓰지 않고 새 버전으로 쌓이며, 버전마다 올린 사람·날짜·메모가 남습니다.</p>
      <div><button class="btn btn-primary">${icon('Upload', 15)}올리기</button></div>
    </form></section>` : ''}
  <section class="section" ${canUpload ? '' : raw('style="margin-top:0"')}><div class="section-head"><h2>파일<span class="count">${files.length}</span></h2></div>
    ${files.length ? files.map((f) => html`<div class="panel" style="margin-bottom:12px"><div class="panel-head"><span class="title">${fileIcon(f.file.name)}${f.file.name}</span><span class="faint xs">${f.versions.length}개 버전</span></div>
      <div class="item-list" style="border:0">${f.versions.map((v) => {
        const isFinal = finals.includes(v.id);
        return html`<div class="item"><div class="item-main">
          <div class="item-title">v${v.versionNo}${isFinal ? html`<span class="badge badge-ok">${icon('Check', 12)}최종본</span>` : ''}<span class="muted small">${v.origName}</span></div>
          <div class="item-sub">${fmtSize(v.size)} · ${Api.user(v.uploadedBy).name} · ${fmtDate(v.uploadedAt)}${v.note ? ' · ' + v.note : ''}</div></div>
          <div class="item-side row"><button class="btn btn-sm" data-act="downloadFile" data-path="${v.path}" data-name="${v.origName || f.file.name}">${icon('Download', 14)}내려받기</button>
            ${ac.leader && !ac.locked && ['planning', 'active'].includes(t.status) ? html`<button class="btn btn-sm btn-tertiary" data-act="setFinal" data-id="${t.id}" data-ver="${v.id}" data-v="${isFinal ? '0' : '1'}">${isFinal ? '최종본 해제' : '최종본으로 지정'}</button>` : ''}</div></div>`;
      })}</div></div>`) : empty('아직 올린 파일이 없습니다', ac.view ? '위에서 첫 파일을 올려 보세요.' : '게시된 최종본이 없습니다.')}</section>`;
}
function teamNotesTab(t, ac, u, tab) {
  const kinds = tab === 'progress' ? ['progress'] : ['note', 'discussion'];
  const list = Api.teamNotesOf(t.id).filter((n) => kinds.includes(n.kind));
  return html`
  ${ac.canWork ? html`<form data-form="teamNote" data-id="${t.id}" class="stack narrow" style="margin-bottom:24px">
    ${tab === 'progress' ? html`<input type="hidden" name="kind" value="progress">` : html`<label class="field" style="max-width:200px"><span>종류</span><select name="kind"><option value="discussion">토론</option><option value="note">메모</option></select></label>`}
    <label class="field"><span>${tab === 'progress' ? '진행 상황 올리기' : '내용'}</span><textarea name="body" rows="3" maxlength="4000" required placeholder="${tab === 'progress' ? '오늘 한 일, 막힌 점 등' : '팀원에게 남길 말'}"></textarea></label>
    <div><button class="btn btn-primary">${icon('MessageSquare', 15)}등록</button></div></form>` : ''}
  ${list.length ? html`<div class="item-list">${list.map((n) => html`<div class="item ${n.pinned ? 'is-pinned' : ''}"><div class="item-main">
    <div class="item-title">${userChip(Api.user(n.author))}<span class="badge">${KIND_LABEL[n.kind]}</span>${n.pinned ? html`<span class="badge badge-accent">${icon('Pin', 12)}고정</span>` : ''}<span class="faint xs">${timeAgo(n.createdAt)}</span></div>
    <div class="note-body">${n.body}</div></div>
    <div class="item-side row">${ac.leader && !ac.locked ? html`<button class="btn btn-sm btn-tertiary" data-act="pinNote" data-id="${n.id}" data-v="${n.pinned ? '0' : '1'}">${n.pinned ? '고정 해제' : '고정'}</button>` : ''}
      ${(n.author === u.id || ac.leader) && !ac.locked ? html`<button class="btn btn-sm btn-tertiary" data-act="delNote" data-id="${n.id}">삭제</button>` : ''}</div></div>`)}</div>`
    : emptyInline(tab === 'progress' ? '아직 올라온 진행 상황이 없습니다.' : '아직 메모나 토론이 없습니다.')}`;
}
function teamCreditsTab(t, ac, u) {
  const credits = Api.teamCreditsOf(t.id);
  const mine = credits.find((c) => c.memberId === u.id);
  const preEdit = ac.leader && !ac.locked && !t.publishedAt && ['planning', 'active'].includes(t.status);
  const adminEdit = ac.admin && !!t.publishedAt;
  const editable = preEdit || adminEdit;
  const people = Api.teamMembersOf(t.id).filter((m) => m.status === 'active' || (adminEdit && credits.some((c) => c.memberId === m.memberId)));
  const hist = Api.teamCreditHistoryOf(t.id);
  const HK = { added: '추가', changed: '수정', removed: '삭제', confirmed: '확인', declined: '거절' };
  return html`
  <div class="callout" style="margin-bottom:16px">${icon('Info')}<div>${RIGHTS_NOTICE}</div></div>
  <p class="faint small" style="margin:0 0 12px">팀장이 제작자 명단(이름 표기·역할)을 작성하면 각 팀원이 본인 항목을 <b>확인 또는 거절</b>합니다. 전원이 확인해야 최종 제출할 수 있고, 게시하면 "제작자: …"로 표시됩니다.${t.publishedAt ? ' 게시된 뒤에는 관리자만 고칠 수 있고, 모든 변경은 이력과 감사 기록에 남습니다.' : ''}</p>
  ${mine && mine.status === 'pending' ? html`<div class="callout callout-warn" style="margin-bottom:16px">${icon('Info')}<div><b>내 제작자 표시:</b> ${mine.displayName}${mine.contribution ? ' · ' + mine.contribution : ''}
    <div class="row" style="margin-top:8px"><button class="btn btn-sm btn-primary" data-act="credit" data-id="${t.id}" data-v="1">${icon('Check', 14)}확인</button><button class="btn btn-sm" data-act="credit" data-id="${t.id}" data-v="0">거절</button></div></div></div>` : ''}
  ${credits.length ? html`<div class="table-wrap"><table class="tbl"><thead><tr><th>제작자 표기</th><th>회원</th><th>역할·기여</th><th>상태</th></tr></thead><tbody>
    ${credits.map((c) => html`<tr><td><b>${c.displayName}</b></td><td>${userChip(Api.user(c.memberId))}</td><td class="muted">${c.contribution || '—'}</td>
      <td><span class="badge ${CREDIT_BADGE[c.status]}">${CREDIT_LABEL[c.status]}</span></td></tr>`)}</tbody></table></div>`
    : emptyInline('아직 제작자 명단이 없습니다.')}
  ${editable ? html`<section class="section"><div class="section-head"><h2>${adminEdit ? '제작자 표시 수정 (관리자)' : '제작자 명단 작성'}</h2></div>
    <form data-form="teamCredits" data-id="${t.id}" class="stack">
      <div class="table-wrap"><table class="tbl"><thead><tr><th style="width:48px">포함</th><th>회원</th><th>제작자 표기</th><th>역할·기여</th></tr></thead><tbody>
        ${people.map((m) => { const c = credits.find((x) => x.memberId === m.memberId); const usr = Api.user(m.memberId); return html`<tr>
          <td><label><span class="sr-only">${usr.name} 포함</span><input type="checkbox" name="inc_${m.memberId}" ${c || !credits.length ? raw('checked') : ''}></label></td>
          <td>${usr.name}</td>
          <td><label><span class="sr-only">${usr.name} 제작자 표기</span><input name="nm_${m.memberId}" value="${c ? c.displayName : usr.name}" maxlength="50"></label></td>
          <td><label><span class="sr-only">${usr.name} 역할·기여</span><input name="ct_${m.memberId}" value="${c ? c.contribution : m.roleLabel === '팀장' ? '' : m.roleLabel}" maxlength="200" placeholder="예: 기획, 코드"></label></td></tr>`; })}
      </tbody></table></div>
      <p class="faint xs" style="margin:0">${adminEdit ? '수정한 항목은 바로 확정됩니다.' : '저장하면 새로 추가하거나 고친 항목은 해당 팀원의 확인을 다시 받습니다. 바뀌지 않은 항목은 확인 상태가 유지됩니다.'}</p>
      <div><button class="btn btn-primary">${icon('Check', 15)}저장</button></div></form></section>` : ''}
  ${hist.length ? html`<details class="section"><summary class="small muted" style="cursor:pointer;margin-bottom:8px">변경 이력 ${hist.length}건</summary>
    <div class="item-list">${hist.map((h) => html`<div class="item"><div class="item-main"><div class="item-title">${HK[h.change.kind] || h.change.kind} · ${h.change.display_name || ''}</div>
      <div class="item-sub">${h.actor ? Api.user(h.actor).name : '시스템'}${h.change.from_display_name ? ` · 이전: ${h.change.from_display_name}${h.change.from_contribution ? '(' + h.change.from_contribution + ')' : ''}` : ''}</div></div>
      <div class="item-side">${fmtDate(h.at)}</div></div>`)}</div></details>` : ''}`;
}
function teamStatusButtons(t, ac) {
  if (ac.locked) return '';
  const btn = (to, label, cls = '') => html`<button class="btn ${cls}" data-act="teamStatus" data-id="${t.id}" data-to="${to}">${label}</button>`;
  const out = [];
  if (ac.leader && t.status === 'planning') out.push(btn('active', '진행 시작', 'btn-primary'));
  if (ac.leader && t.status === 'active') out.push(btn('pending_submit', '최종 제출', 'btn-primary'));
  if ((ac.leader || ac.staff) && t.status === 'pending_submit') out.push(btn('active', '제출 되돌리기'));
  if (ac.staff && t.status === 'pending_submit') out.push(btn('done', '완료 처리', 'btn-primary'));
  if (ac.staff && t.status === 'done') out.push(html`<button class="btn btn-primary" data-act="teamPublish" data-id="${t.id}">${icon('Newspaper', 15)}게시판에 게시</button>`, btn('active', '완료 되돌리기'));
  if ((ac.leader || ac.staff) && t.status !== 'archived') out.push(btn('archived', '보관', 'btn-danger'));
  return out;
}
function teamSettingsTab(t, ac, u) {
  const members = Api.teamMembersOf(t.id).filter((m) => m.status !== 'left');
  const taken = new Set(members.map((m) => m.memberId));
  const candidates = Api.activeMembers().filter((x) => x.status === 'active' && !taken.has(x.id));
  const cur = Api.currentYear();
  const linked = new Set(Api.sessionsOfTeam(t.id).map((s) => s.id));
  const canLink = (ac.leader || ac.staff) && !ac.locked;
  const yearBlock = (y) => html`<div class="table-wrap" style="margin-bottom:12px"><table class="tbl"><thead><tr><th style="width:56px"></th><th>${y.year}년 차시</th><th>날짜</th></tr></thead><tbody>
    ${Api.sessionsOf(y.year).map((s) => html`<tr><td><label><span class="sr-only">${y.year}년 ${s.no}차시에 연결</span><input type="checkbox" data-change="toggleTeamSession" data-tid="${t.id}" data-sid="${s.id}" ${linked.has(s.id) ? raw('checked') : ''} ${y.year === cur ? (canLink ? '' : raw('disabled')) : (canLink && ac.admin ? '' : raw('disabled'))}></label></td>
      <td>${s.no}차시 <span class="muted">${s.title === `${s.no}차시` ? '' : s.title}</span></td><td class="muted small">${s.heldOn || '—'}</td></tr>`)}</tbody></table></div>`;
  const buttons = teamStatusButtons(t, ac);
  return html`
  ${buttons.length ? html`<section class="section" style="margin-top:0"><div class="section-head"><h2>상태 변경</h2><span class="faint small">현재: ${TEAM_STATUS[t.status]}</span></div>
    <div class="row">${buttons}</div>
    <p class="faint xs" style="margin-top:8px">최종 제출에는 <b>최종본 파일 1개 이상</b>과 <b>전원이 확인한 제작자 명단</b>이 필요합니다. 운영진이 완료 처리한 뒤 게시하면 동아리 게시판에 올라가고 제작자 명단이 자동으로 붙습니다.</p></section>` : ''}
  ${(ac.leader || ac.staff) && !ac.locked ? html`<section class="section"><div class="section-head"><h2>팀 정보</h2></div>
    <form data-form="teamEdit" data-id="${t.id}" class="stack narrow">
      <label class="field"><span>팀 이름</span><input name="name" value="${t.name}" required maxlength="60"></label>
      <label class="field"><span>설명</span><textarea name="description" rows="3" maxlength="2000">${t.description}</textarea></label>
      <label class="field"><span>목표</span><textarea name="goal" rows="2" maxlength="1000">${t.goal}</textarea></label>
      <label class="field"><span>대표 이미지 <span class="faint">(선택${t.coverPath ? ', 올리면 바뀝니다' : ''})</span></span><input type="file" name="cover" accept="image/png,image/jpeg,image/gif,image/webp"></label>
      <p class="faint xs" style="margin:0">${uploadHint()}</p>
      <div><button class="btn btn-primary">저장</button></div></form></section>` : ''}
  <section class="section"><div class="section-head"><h2>팀원<span class="count">${members.filter((m) => m.status === 'active').length}명</span></h2></div>
    <div class="item-list">${members.map((m) => { const usr = Api.user(m.memberId); return html`<div class="item"><div class="item-main"><div class="item-title">${userChip(usr)}${m.memberId === t.leader ? html`<span class="badge badge-accent">팀장</span>` : ''}${m.status === 'invited' ? html`<span class="badge badge-warn">초대 중</span>` : ''}</div>
      <div class="item-sub">${m.memberId === t.leader ? '' : m.roleLabel}</div></div>
      <div class="item-side row">${(ac.leader || ac.staff) && !ac.locked && m.status === 'active' && m.memberId !== t.leader ? html`<button class="btn btn-sm btn-tertiary" data-act="makeLeader" data-id="${t.id}" data-member="${m.memberId}">팀장으로 지정</button>` : ''}
        ${ac.leader && !ac.locked && m.memberId !== t.leader && !['published', 'archived'].includes(t.status) ? html`<button class="btn btn-sm btn-tertiary" data-act="removeMember" data-id="${t.id}" data-member="${m.memberId}">${m.status === 'invited' ? '초대 취소' : '내보내기'}</button>` : ''}</div></div>`; })}</div>
    ${ac.leader && !ac.locked && !['published', 'archived'].includes(t.status) ? html`<form class="row" data-form="teamInvite" data-id="${t.id}" style="margin-top:12px">
      <label><span class="sr-only">초대할 회원</span><select name="member" style="width:auto;min-width:200px"><option value="">초대할 회원 선택</option>${memberOptions(candidates)}</select></label>
      <label><span class="sr-only">역할</span><input name="roleLabel" maxlength="30" placeholder="역할 (선택)" style="width:160px"></label>
      <button class="btn btn-sm btn-primary">${icon('UserPlus', 14)}초대</button></form>` : ''}
    ${ac.member && !ac.leader && !ac.locked ? html`<div style="margin-top:12px"><button class="btn btn-sm btn-danger" data-act="leaveTeam" data-id="${t.id}">팀 나가기</button></div>` : ''}
    ${ac.leader ? html`<p class="faint xs" style="margin-top:8px">팀장은 팀을 떠날 수 없습니다. 다른 팀원을 [팀장으로 지정]한 뒤 나갈 수 있습니다.</p>` : ''}
  </section>
  <section class="section"><div class="section-head"><h2>연결된 차시</h2></div>
    <p class="faint small" style="margin:-4px 0 8px">${canLink ? '체크하면 차시에 연결되고, 해제하면 연결이 끊어집니다. 여러 차시에 연결할 수 있습니다.' : '팀장 또는 운영진만 연결할 수 있습니다.'}</p>
    ${Api.years().filter((y) => y.year === cur).map(yearBlock)}
    ${ac.admin && Api.years().some((y) => y.year !== cur) ? html`<details class="section"><summary class="small muted" style="cursor:pointer;margin-bottom:8px">지난 연도 차시 (관리자만 · 감사 기록에 남음)</summary>${Api.years().filter((y) => y.year !== cur).map(yearBlock)}</details>` : ''}
  </section>
  ${ac.admin && !t.deletedAt ? html`<section class="section danger-zone"><div class="section-head"><h2>위험 영역 · 팀 삭제</h2></div>
    <p class="faint small" style="margin:-4px 0 8px">관리자만 보이는 기능입니다. 삭제하면 팀·파일·메모·연결된 게시물이 관리자 외에는 어디에서도 보이지 않게 됩니다. 저장된 파일은 지워지지 않으며 [관리 &gt; 삭제된 팀]에서 복구할 수 있습니다. 팀원에게 알림이 가고 감사 기록에 남습니다.</p>
    <form data-form="teamDelete" data-id="${t.id}" class="stack narrow">
      <label class="field"><span>확인을 위해 팀 이름을 그대로 입력하세요: <b>${t.name}</b></span><input name="confirmName" autocomplete="off" required></label>
      <label class="field"><span>삭제 사유 <span class="faint">(선택, 500자)</span></span><input name="reason" maxlength="500"></label>
      <div><button class="btn btn-danger">${icon('Trash2', 15)}팀 삭제</button></div></form></section>` : ''}`;
}

/* ---------- 게시판 ---------- */
function postRow(p) {
  const a = Api.user(p.author);
  const comments = Api.postCommentsOf(p.id).filter((c) => !c.deletedAt).length;
  const likes = Api.likesOf(p.id);
  const pinned = p.pinned && p.board === 'notice';
  return html`<a class="post-row ${p.board === 'free' ? 'is-free' : ''} ${pinned ? 'is-pinned' : ''}" href="#/post/${p.id}">
    <div class="post-main">
      <div class="prow-title">${pinned ? icon('Pin', 14) : ''}<span class="t">${p.title}</span>${boardBadge(p)}${p.teamId ? html`<span class="badge">${icon('Users', 12)}팀 프로젝트</span>` : ''}
        ${p.hidden ? html`<span class="badge badge-warn">${icon('EyeOff', 12)}숨김</span>` : ''}${p.visibility === 'staff' ? html`<span class="badge badge-muted">${icon('Lock', 12)}운영진만</span>` : ''}${p.deletedAt ? html`<span class="badge badge-danger">삭제됨</span>` : ''}</div>
      <div class="meta"><span>${a.name}</span><span>${p.year}년</span><span>${timeAgo(p.createdAt)}</span>${p.tags.map((t) => html`<span class="tag">#${t}</span>`)}</div>
    </div>
    <div class="post-side faint xs"><span title="댓글">${icon('MessageSquare', 13)}${comments}</span><span title="좋아요">${icon('ThumbsUp', 13)}${likes}</span></div>
  </a>`;
}
function viewBoard(q) {
  const u = Api.me();
  const board = ['club', 'free', 'notice'].includes(q.board) ? q.board : '';
  const sort = q.sort === 'likes' ? 'likes' : 'new';
  const list = Api.listPosts({ board, q: q.q || '', year: q.year || '', session: q.session || '', sort, tag: q.tag || '' });
  const everything = Api.listPosts({});
  const years = [...new Set([...Api.years().map((y) => y.year), ...everything.map((p) => p.year)])].sort((a, b) => b - a);
  const sessions = Api.sessionsOf(q.year || Api.currentYear());
  const filtered = !!(q.q || q.year || q.session || q.tag);
  const tabs = [['', '전체'], ['club', '동아리'], ['free', '자유'], ['notice', '공지']];
  const countOf = (b) => (b ? everything.filter((p) => p.board === b).length : everything.length);
  const staff = Api.isStaff(u);
  return html`
  ${pageHeader('게시판', '', u.status === 'active' ? html`<a class="btn btn-primary btn-sm" href="#/board/new${staff ? '' : '?board=free'}">${icon('Pencil', 15)}글쓰기</a>` : '')}
  <nav class="tabs" aria-label="게시판 종류">${tabs.map(([k, label]) => html`<a href="#/board${k ? '?board=' + k : ''}" class="${k === board ? 'on' : ''}" ${k === board ? raw('aria-current="page"') : ''}>${label}<span class="counter">${countOf(k)}</span></a>`)}</nav>
  <form class="toolbar" data-form="boardSearch" data-board="${board}" role="search">
    <label class="input-icon search-field"><span class="sr-only">게시물 검색</span>${icon('Search', 15)}<input type="search" name="q" value="${q.q || ''}" placeholder="제목, 태그, 작성자, 연도, 차시 검색"></label>
    <label><span class="sr-only">연도</span><select name="year" data-change="submitForm"><option value="">모든 연도</option>${years.map((y) => html`<option value="${y}" ${String(y) === q.year ? raw('selected') : ''}>${y}년</option>`)}</select></label>
    <label><span class="sr-only">차시</span><select name="session" data-change="submitForm"><option value="">모든 차시</option>${sessions.map((s) => html`<option value="${s.id}" ${s.id === q.session ? raw('selected') : ''}>${s.year} ${s.no}차시</option>`)}</select></label>
    <div class="segmented" role="radiogroup" aria-label="정렬">${[['new', '최신'], ['likes', '반응순']].map(([v, label]) => html`<label><input type="radio" name="sort" value="${v}" data-change="submitForm" ${sort === v ? raw('checked') : ''}><span>${label}</span></label>`)}</div>
    <button class="btn btn-tertiary search-btn">검색</button>
    ${filtered ? html`<span class="result-count">${list.length}개 · <a class="link" href="#/board${board ? '?board=' + board : ''}">초기화</a></span>` : ''}
  </form>
  ${q.tag ? html`<p class="faint small" style="margin:-4px 0 12px">태그 <span class="tag">#${q.tag}</span> 게시물만 보는 중 · <a class="link" href="#/board${board ? '?board=' + board : ''}">해제</a></p>` : ''}
  ${list.length ? html`<div class="post-list">${list.map(postRow)}</div>`
    : empty(filtered ? '조건에 맞는 게시물이 없습니다' : '아직 게시물이 없습니다', filtered ? '검색어나 필터를 바꿔 보세요.' : '첫 글을 올려 보세요. 개인 창작물은 자유 게시판에 올릴 수 있습니다.')}`;
}
function viewPost(id) {
  const p = Api.getPost(id); const u = Api.me();
  const a = Api.user(p.author);
  const staff = Api.isStaff(u); const mineP = p.author === u.id; const official = ['club', 'notice'].includes(p.board); const canEditP = mineP && (!official || staff); const active = u.status === 'active';
  const files = Api.postFilesOf(id); const comments = Api.postCommentsOf(id);
  const sessions = Api.sessionsOfPost(id);
  const proj = p.projectId ? Api.rawProject(p.projectId) : null;
  const t = p.teamId ? Api.getTeam(p.teamId) : null;
  const credits = t ? Api.teamCreditsOf(t.id).filter((c) => c.status === 'confirmed') : [];
  const finals = t ? Api.teamFilesOf(t.id).flatMap((f) => f.versions.filter((v) => Api.teamFinalOf(t.id).includes(v.id)).map((v) => ({ f: f.file, v }))) : [];
  const liked = Api.postLikedByMe(id);
  return html`
  <div class="eyebrow"><a href="#/board">게시판</a>${icon('ChevronRight', 13)}<a href="#/board?board=${p.board}">${BOARD_LABEL[p.board]}</a></div>
  <div class="proj-head"><div class="grow">
    <h1><span class="t-text">${p.title}</span> ${boardBadge(p)}${p.hidden ? html`<span class="badge badge-warn">${icon('EyeOff', 12)}숨김 처리됨</span>` : ''}${p.visibility === 'staff' ? html`<span class="badge badge-muted">${icon('Lock', 12)}운영진만</span>` : ''}${p.deletedAt ? html`<span class="badge badge-danger">삭제됨 · 운영진에게만 보임</span>` : ''}</h1>
    <div class="meta">${userChip(a)}<span>${fmtDate(p.createdAt)}</span><span>${p.year}년</span>${p.updatedAt !== p.createdAt ? html`<span class="faint">수정됨</span>` : ''}
      ${sessions.map((s) => html`<span>${icon('CalendarDays', 13)}<a class="link" href="#/activity/${s.year}/${s.no}">${s.year} ${s.no}차시</a></span>`)}
      ${p.tags.map((tg) => html`<a class="tag" href="#/board?tag=${encodeURIComponent(tg)}">#${tg}</a>`)}</div>
  </div>
  <div class="proj-actions">
    ${active && !p.deletedAt ? html`<button class="btn ${liked ? 'btn-primary' : ''}" data-act="likePost" data-id="${id}" aria-pressed="${liked}">${icon('ThumbsUp', 15)}좋아요 ${Api.likesOf(id)}</button>` : html`<span class="faint small">${icon('ThumbsUp', 14)} ${Api.likesOf(id)}</span>`}
    ${canEditP && active && !p.deletedAt ? html`<a class="btn" href="#/post/${id}/edit">${icon('Pencil', 15)}수정</a>` : ''}
    <details class="dropdown more"><summary class="btn btn-icon" aria-label="더 보기">${icon('Ellipsis', 16)}</summary><div class="dropdown-menu">
      ${staff && !p.deletedAt ? html`<button data-act="hidePost" data-id="${id}" data-v="${p.hidden ? '0' : '1'}">${icon(p.hidden ? 'Eye' : 'EyeOff', 15)}${p.hidden ? '숨김 해제' : '숨김 처리'}</button>` : ''}
      ${staff && p.board === 'notice' && !p.deletedAt ? html`<button data-act="pinPost" data-id="${id}" data-v="${p.pinned ? '0' : '1'}">${icon('Pin', 15)}${p.pinned ? '고정 해제' : '상단 고정'}</button>` : ''}
      ${!mineP && active && !p.deletedAt ? html`<button data-act="reportPost" data-id="${id}">${icon('Flag', 15)}신고</button>` : ''}
      ${((mineP && !official) || staff) && active && !p.deletedAt ? html`<hr><button class="danger" data-act="delPost" data-id="${id}">${icon('Trash2', 15)}삭제</button>` : ''}
      ${!active && !staff ? html`<div class="menu-head xs faint">읽기 전용 계정입니다</div>` : ''}
    </div></details>
  </div></div>
  ${p.coverPath ? html`<div class="cover"><img data-path="${p.coverPath}" alt="" hidden></div>` : ''}
  ${t ? html`<div class="credit-box"><div class="credit-line">${icon('Users', 15)}<b>제작자:</b> ${credits.length ? html`<span>${credits.map((c, i) => html`${i ? ', ' : ''}<a class="link" href="#/member/${c.memberId}">${c.displayName}</a>${c.contribution ? html` <span class="faint">(${c.contribution})</span>` : ''}`)}</span>` : html`<span class="faint">확정된 제작자가 없습니다</span>`}</div>
    <div class="faint xs">팀 프로젝트 <a class="link" href="#/team/${t.id}">${t.name}</a> · ${RIGHTS_NOTICE}</div></div>` : ''}
  ${proj ? html`<div class="callout" style="margin-bottom:16px">${icon('GitFork')}<div>연결된 코드 프로젝트: ${projLink(proj)}</div></div>` : ''}
  <article class="md post-body">${p.body ? renderMarkdown(p.body) : html`<p class="faint">내용이 없습니다.</p>`}</article>
  ${finals.length ? html`<section class="section"><div class="section-head"><h2>최종 결과물<span class="count">${finals.length}</span></h2></div><div class="item-list">${finals.map(({ f, v }) => fileRow(v.path, v.origName || f.name, v.size, html` · ${f.name} v${v.versionNo}`))}</div></section>` : ''}
  ${files.length ? html`<section class="section"><div class="section-head"><h2>첨부<span class="count">${files.length}</span></h2></div><div class="item-list">${files.map((f) => fileRow(f.path, f.name, f.size))}</div></section>` : ''}
  <section class="section"><div class="section-head"><h2>댓글<span class="count">${comments.filter((c) => !c.deletedAt).length}</span></h2></div>
    ${comments.length ? html`<div class="item-list">${comments.map((c) => html`<div class="item"><div class="item-main">
      <div class="item-title">${userChip(Api.user(c.author))}<span class="faint xs">${timeAgo(c.createdAt)}</span>${c.deletedAt ? html`<span class="badge badge-danger">삭제됨</span>` : ''}</div>
      <div class="note-body ${c.deletedAt ? 'faint' : ''}">${c.body}</div></div>
      <div class="item-side">${(c.author === u.id || staff) && active && !c.deletedAt ? html`<button class="btn btn-sm btn-tertiary" data-act="delPostComment" data-id="${c.id}">삭제</button>` : ''}</div></div>`)}</div>` : emptyInline('아직 댓글이 없습니다.')}
    ${active && !p.deletedAt ? html`<form data-form="postComment" data-id="${id}" class="stack-sm" style="margin-top:12px">
      <label class="field"><span class="sr-only">댓글</span><textarea name="body" rows="2" maxlength="2000" required placeholder="댓글을 남겨 주세요"></textarea></label>
      <div><button class="btn btn-primary btn-sm">댓글 달기</button></div></form>` : ''}
  </section>`;
}
function viewPostEdit(id, q) {
  const u = Api.me();
  if (u.status !== 'active') throw new Error('활동 중인 부원만 글을 쓸 수 있습니다.');
  const staff = Api.isStaff(u);
  const p = id ? Api.getPost(id) : null;
  if (p && (p.author !== u.id || p.deletedAt)) throw new Error('작성자만 고칠 수 있습니다.');
  const board = p ? p.board : (['club', 'free', 'notice'].includes(q.board) && (staff || q.board === 'free') ? q.board : staff ? 'club' : 'free');
  const cur = Api.currentYear();
  const sel = new Set(p ? Api.sessionsOfPost(id).map((s) => s.id) : []);
  const myProjects = Api.listProjects({}).filter((x) => x.ownerId === u.id);
  const teams = Api.teamList({}).filter((t) => t.status === 'published' && !Api.listPosts({}).some((x) => x.teamId === t.id));
  const files = p ? Api.postFilesOf(id) : [];
  return html`
  <div class="eyebrow"><a href="#/board">게시판</a>${icon('ChevronRight', 13)}<span>${p ? '글 수정' : '글쓰기'}</span></div>
  ${pageHeader(p ? '글 수정' : '글쓰기', '내용은 마크다운으로 쓸 수 있습니다.')}
  <form data-form="post" data-id="${id || ''}" class="stack narrow" style="max-width:760px">
    ${p ? '' : html`<fieldset><legend>게시판</legend><div class="segmented" role="radiogroup">${[['free', '자유 (개인 창작물)'], ...(staff ? [['club', '동아리 (공식 결과물)'], ['notice', '공지']] : [])].map(([v, label]) => html`<label><input type="radio" name="board" value="${v}" ${board === v ? raw('checked') : ''}><span>${label}</span></label>`)}</div>
      <p class="faint xs" style="margin:6px 0 0">자유 게시판 글은 동아리 공식 결과물과 구분되어 표시됩니다.</p></fieldset>`}
    <label class="field"><span>제목</span><input name="title" value="${p ? p.title : ''}" required maxlength="100"></label>
    <label class="field"><span>내용 (마크다운)</span><textarea name="body" rows="12" maxlength="20000" class="ed-text" style="min-height:240px">${p ? p.body : ''}</textarea></label>
    <label class="field"><span>태그 <span class="faint">(쉼표로 구분, 최대 8개)</span></span><input name="tags" value="${p ? p.tags.join(', ') : ''}" placeholder="예: 게임, 파이썬"></label>
    <fieldset><legend>공개 범위</legend><div class="segmented" role="radiogroup">${[['members', '부원 전체'], ['staff', '운영진만']].map(([v, label]) => html`<label><input type="radio" name="visibility" value="${v}" ${(p ? p.visibility : 'members') === v ? raw('checked') : ''}><span>${label}</span></label>`)}</div></fieldset>
    ${!p && board === 'notice' || staff && !p ? html`<label class="row" style="gap:6px"><input type="checkbox" name="pinned"><span class="small">공지로 올릴 때 상단에 고정</span></label>` : ''}
    <fieldset><legend>연결 <span class="faint">(선택)</span></legend>
      <div class="stack-sm">
        <label class="field"><span>코드 프로젝트</span><select name="projectId"><option value="">연결 안 함</option>${myProjects.map((x) => html`<option value="${x.id}" ${p && p.projectId === x.id ? raw('selected') : ''}>${x.title}</option>`)}</select></label>
        ${staff && !p ? html`<label class="field"><span>팀 프로젝트 (동아리 글, 게시 완료된 팀만)</span><select name="teamId"><option value="">연결 안 함</option>${teams.map((x) => html`<option value="${x.id}">${x.name}</option>`)}</select></label>` : ''}
        <div class="field"><span>차시 (${cur}년)</span><div class="row">${Api.sessionsOf(cur).map((s) => html`<label class="row" style="gap:4px"><input type="checkbox" name="session" value="${s.id}" ${sel.has(s.id) ? raw('checked') : ''}><span class="small">${s.no}차시</span></label>`)}</div></div>
      </div></fieldset>
    <fieldset><legend>대표 이미지·첨부</legend>
      <label class="field"><span>대표 이미지 <span class="faint">(선택${p && p.coverPath ? ', 올리면 바뀝니다' : ''})</span></span><input type="file" name="cover" accept="image/png,image/jpeg,image/gif,image/webp"></label>
      <label class="field" style="margin-top:8px"><span>첨부 파일 <span class="faint">(최대 10개)</span></span><input type="file" name="files" multiple></label>
      <p class="faint xs" style="margin:6px 0 0">${uploadHint()}</p>
      ${files.length ? html`<div class="item-list" style="margin-top:8px">${files.map((f) => html`<div class="item"><div class="item-main"><div class="item-title">${fileIcon(f.name)}${f.name}</div><div class="item-sub">${fmtSize(f.size)}</div></div>
        <div class="item-side"><button type="button" class="btn btn-sm btn-tertiary" data-act="removePostFile" data-id="${f.id}">빼기</button></div></div>`)}</div>` : ''}
    </fieldset>
    <div class="form-footer"><a class="btn btn-tertiary" href="${p ? '#/post/' + id : '#/board'}">취소</a><button class="btn btn-primary btn-lg">${p ? '저장' : '올리기'}</button></div>
  </form>`;
}

/* ---------- 홈 상단: 고정 공지 · 이번 연도/차시 · 최근 게시물 ---------- */
function homeTop() {
  const y = Api.currentYear();
  const sessions = Api.sessionsOf(y);
  const today = new Date().toISOString().slice(0, 10);
  const next = sessions.find((s) => s.heldOn && s.heldOn >= today) || [...sessions].reverse().find((s) => s.heldOn && s.heldOn < today) || null;
  const notices = Api.listPosts({ board: 'notice' }).filter((p) => p.pinned).slice(0, 3);
  const recent = Api.listPosts({}).filter((p) => p.board !== 'notice').slice(0, 4);
  const myTeams = Api.teamList({ scope: 'mine' }).filter((t) => !['archived', 'published'].includes(t.status)).length;
  return html`<section class="home-top">
    ${notices.length ? html`<div class="home-block"><div class="section-head"><h2>${icon('Pin', 14)}공지</h2><a class="link small" href="#/board?board=notice">전체 보기</a></div>
      <div class="post-list">${notices.map(postRow)}</div></div>` : ''}
    <div class="home-grid">
      <div class="home-block"><div class="section-head"><h2>${y}년 운영</h2><a class="link small" href="#/activity/${y}">차시 보기</a></div>
        <p class="impact" style="margin:0"><span>차시 <b class="num">${sessions.length}</b></span><span>내 진행 중 팀 <b class="num">${myTeams}</b></span></p>
        <p class="faint small" style="margin:8px 0 0">${next ? html`${next.heldOn >= today ? '다음' : '최근'} 차시: <a class="link" href="#/activity/${y}/${next.no}">${next.no}차시 ${next.title === `${next.no}차시` ? '' : next.title}</a> · ${next.heldOn}` : '날짜가 정해진 차시가 아직 없습니다.'}</p></div>
      <div class="home-block"><div class="section-head"><h2>최근 게시물</h2><a class="link small" href="#/board">게시판</a></div>
        ${recent.length ? html`<div class="post-list">${recent.map(postRow)}</div>` : emptyInline('아직 게시물이 없습니다.')}</div>
    </div></section>`;
}

/* ===================== 이벤트 처리 ===================== */
// 서버 모드에서는 Api 변경 함수가 Promise를 돌려주므로 모든 처리기는 await 한다 (데모 모드에서도 그대로 동작).
let busy = 0;
function setBusy(delta) {
  busy += delta;
  document.body.classList.toggle('busy', busy > 0);
}
function safe(fn, lockEl) {
  // 처리 중에는 버튼을 잠가 두 번 누르기를 막는다
  const btns = !lockEl ? [] : lockEl.matches('button') ? [lockEl] : [...lockEl.querySelectorAll('button')];
  // 실제로 누른(또는 제출) 버튼에는 로딩 표시를 붙여 단순 비활성과 구분한다
  const main = !lockEl ? null : lockEl.matches('button') ? lockEl : lockEl.querySelector('button:not([type=button])');
  const done = () => {
    btns.forEach((b) => { b.disabled = false; });
    if (main) { main.classList.remove('is-loading'); main.removeAttribute('aria-busy'); }
    setBusy(-1);
  };
  btns.forEach((b) => { b.disabled = true; });
  if (main) { main.classList.add('is-loading'); main.setAttribute('aria-busy', 'true'); }
  setBusy(1);
  let r;
  try { r = fn(); } catch (e) { console.error(e); toast(e.message, 'error'); done(); return; }
  Promise.resolve(r).catch((e) => { console.error(e); toast(e.message, 'error'); }).finally(done);
}
const resetUi = () => { ui.editors = {}; ui.editor = null; ui.newDraft = null; ui.serverStatus = null; ui.serverStatusTried = false; ui.serverStatusErr = null; ui.ping = null; ui.storage = null; ui.storageTried = false; ui.storageErr = null; ui.roster = null;
  ui.scratch = null; ui.picker = null; ui.pyEntry = null; if (ui.present) exitPresent();
  blameCache.clear(); lineStatsCache.clear(); };
const Actions = {
  toggleMenu(el) {
    const open = document.body.classList.toggle('nav-open');
    el.setAttribute('aria-expanded', String(open));
    if (open) document.querySelector('.mobile-nav a')?.focus();
  },
  skipToMain() { document.getElementById('main')?.focus(); },
  scrollTo(el) { document.getElementById(el.dataset.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  async logout() { await Api.logout(); resetUi(); go('#/'); },
  async googleLogin() { Remote.clearLoginError(); await Remote.signIn(); },
  quickLogin(el) { Api.login(el.dataset.email); go('#/'); },
  resetDemo() { if (confirm('모든 데이터를 처음 예시 상태로 되돌릴까요?')) { Store.reset(); resetUi(); go('#/'); toast('데모 데이터를 초기화했습니다.', 'ok'); } },
  async reloadData() { await Remote.refresh(); render(); toast('새로 불러왔습니다.', 'ok'); },
  async zip(el) {
    const p = Api.getProject(el.dataset.id);
    await downloadZip(p.title, Api.headOf(p).files);
  },
  async editInfo(el) {
    const p = Api.getProject(el.dataset.id);
    const title = prompt('제목', p.title); if (title == null) return;
    const description = prompt('설명', p.description); if (description == null) return;
    const perm = prompt('수정 허용 범위: 1 = 수정 자유, 2 = 승인 필요, 3 = 보기만 가능', { free: '1', approval: '2', view: '3' }[p.permission]);
    if (perm == null) return;
    const permission = { 1: 'free', 2: 'approval', 3: 'view' }[perm.trim()];
    if (!permission) throw new Error('1, 2, 3 중 하나를 입력하세요.');
    const generation = prompt('기수 (비우면 미지정)', p.generation ?? ''); if (generation == null) return;
    await Api.updateProjectInfo(p.id, { title, description, permission, generation: generation.trim() }); render(); toast('저장했습니다.', 'ok');
  },
  async editKind(el) {
    const p = Api.getProject(el.dataset.id);
    const staff = Api.isStaff(Api.me());
    // '차시 과제'는 운영진만 고를 수 있다
    const keys = Object.keys(FORK_KIND_LABEL).filter((k) => k !== 'assignment' || staff);
    const lines = ['0 = 고르지 않음', ...keys.map((k, i) => `${i + 1} = ${FORK_KIND_LABEL[k]}`)];
    const cur = p.forkKind ? String(keys.indexOf(p.forkKind) + 1) : '0';
    const ans = prompt(`수정 종류를 번호로 고르세요\n${lines.join('\n')}`, cur); if (ans == null) return;
    const n = Number(ans.trim());
    if (!Number.isInteger(n) || n < 0 || n > keys.length) throw new Error(`0부터 ${keys.length}까지의 번호를 입력하세요.`);
    await Api.setForkKind(p.id, n ? keys[n - 1] : ''); render();
    toast(n ? `수정 종류를 "${FORK_KIND_LABEL[keys[n - 1]]}"(으)로 바꿨습니다.` : '수정 종류를 지웠습니다.', 'ok');
  },
  async editGen(el) {
    const p = Api.getProject(el.dataset.id);
    const generation = prompt('아카이브 기수 (비우면 미지정)', p.generation ?? ''); if (generation == null) return;
    await Api.updateProjectInfo(p.id, { generation: generation.trim() }); render(); toast('기수를 바꿨습니다.', 'ok');
  },
  async report(el) {
    const reason = prompt('신고 사유를 적어 주세요 (예: 표절, 부적절한 내용)'); if (reason == null) return;
    await Api.report(el.dataset.id, reason); toast('신고가 접수되었습니다. 운영진이 확인합니다.', 'ok');
  },
  async hide(el) {
    await Api.setHidden(el.dataset.id, el.dataset.v === '1'); render();
    toast(el.dataset.v === '1' ? '숨김 처리했습니다.' : '숨김을 해제했습니다.', 'ok');
  },
  async hideTree(el) {
    if (!confirm('이 프로젝트와 모든 하위 수정본을 숨길까요?')) return;
    const n = await Api.setHidden(el.dataset.id, true, true); render(); toast(`${n}개 프로젝트를 숨겼습니다.`, 'ok');
  },
  async delete(el) {
    const p = Api.getProject(el.dataset.id);
    const kids = Api.childrenOf(p.id).length;
    if (!confirm(`「${p.title}」을 삭제할까요?${kids ? `\n하위 수정본 ${kids}개는 그대로 남고 "원본 삭제됨"으로 표시됩니다.` : ''}`)) return;
    await Api.deleteProject(p.id); toast('삭제했습니다.', 'ok'); go(Api.isStaff(Api.me()) ? `#/p/${p.id}/tree` : '#/');
  },
  async delComment(el) { if (confirm('댓글을 삭제할까요?')) { await Api.deleteComment(el.dataset.id); render(); } },
  async syncAck(el) {
    if (!confirm('원본의 변경을 가져오지 않고, 지금 원본 버전까지 확인한 것으로 표시할까요?')) return;
    await Api.syncFromParent(el.dataset.id, el.dataset.v, null);
    toast('확인했습니다. 원본에 새 버전이 올라오면 다시 알려 드립니다.', 'ok'); go(`#/p/${el.dataset.id}`);
  },
  async setStarter(el) {
    const sel = document.getElementById('starterPick');
    const pid = el.dataset.v === 'clear' ? null : sel?.value || null;
    if (el.dataset.v !== 'clear' && !pid) throw new Error('시작 코드로 쓸 프로젝트를 고르세요.');
    if (el.dataset.v === 'clear' && !confirm('이 차시의 시작 코드를 해제할까요? 이미 만든 과제 수정본은 그대로 남습니다.')) return;
    await Api.setSessionStarter(el.dataset.id, pid); render();
    toast(pid ? '시작 코드를 지정했습니다. 활동 중인 부원에게 알림을 보냈습니다.' : '시작 코드를 해제했습니다.', 'ok');
  },
  async forkReq(el) {
    const ok = el.dataset.v === '1';
    if (!confirm(ok ? '요청을 승인하고 수정본을 만들어 줄까요?' : '요청을 거절할까요?')) return;
    await Api.resolveForkRequest(el.dataset.id, ok); render(); toast(ok ? '승인했습니다. 수정본이 만들어졌습니다.' : '거절했습니다.', 'ok');
  },
  async mr(el) {
    if (el.dataset.v === '1') {
      if (!confirm('승인하면 원본의 새 버전이 수정본 내용으로 교체됩니다. 계속할까요?')) return;
      await Api.resolveMergeRequest(el.dataset.id, true); render(); toast('반영했습니다. 새 버전이 만들어졌습니다.', 'ok');
    } else {
      const note = prompt('거절 사유 (선택)'); if (note == null) return;
      await Api.resolveMergeRequest(el.dataset.id, false, note); render(); toast('거절했습니다.', 'ok');
    }
  },
  async runPy(el) {
    const out = document.getElementById('pyOut');
    el.disabled = true;
    try { await runPython(runFilesOf(Api.getProject(el.dataset.id)), document.getElementById('pyEntry').value, out, document.getElementById('pyStdin').value, document.getElementById('pyGfx')); }
    catch (e) { out.textContent = '오류: ' + e.message; }
    finally { el.disabled = false; }
  },
  stopPy() { stopPython(); },
  runHtml(el) {
    const files = runFilesOf(Api.getProject(el.dataset.id));
    const entry = files.some((f) => f.path === el.dataset.entry) ? el.dataset.entry : (files.find((f) => /\.html?$/i.test(f.path)) || {}).path;
    if (!entry) throw new Error('실행할 HTML 파일이 없습니다.');
    document.getElementById('htmlOut').srcdoc = buildHtmlDoc(files, entry);
  },
  enterPresent(el) { enterPresent(el.dataset.kind); },
  async clearCover(el) {
    if (!confirm('목록 대표 이미지를 지울까요?')) return;
    await Api.setProjectCover(el.dataset.id, ''); renderKeepRun(); toast('대표 이미지를 지웠습니다.', 'ok');
  },
  async coverFromRun(el) {
    const gfx = document.getElementById('pyGfx');
    const canvas = gfx?.querySelector('canvas'); const img = gfx?.querySelector('img');
    if (!canvas && !img) throw new Error('먼저 실행해서 turtle 그림이나 matplotlib 그래프를 만드세요.');
    let blob;
    if (canvas) {
      // 배경색(CSS)까지 넣어 PNG 로 만든다
      const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = canvas.style.backgroundColor || '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(canvas, 0, 0);
      blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    } else blob = await (await fetch(img.src)).blob();
    if (!blob) throw new Error('그림을 이미지로 바꾸지 못했습니다.');
    const file = new File([blob], 'cover.png', { type: 'image/png' });
    const path = await uploadFile(`cover/project/${el.dataset.id}/`, file);
    await Api.setProjectCover(el.dataset.id, path); renderKeepRun(); toast('실행 결과 그림을 대표 이미지로 지정했습니다.', 'ok');
  },
  pickOpen(el) {
    if (!(ui.picker && ui.picker.sessionId === el.dataset.id)) ui.picker = { sessionId: el.dataset.id, done: [], current: null };
    render();
    document.querySelector('.picker [data-act=pickPresenter]')?.focus({ preventScroll: true });
    document.querySelector('.picker')?.scrollIntoView({ block: 'nearest' });
  },
  async pickPresenter(el) {
    const s = Api.sessionById(el.dataset.id); const pk = ui.picker;
    if (!s || !pk || pk.sessionId !== s.id) return;
    const left = presenterPool(s).filter((x) => !pk.done.includes(x.user.id));
    if (!left.length) return;
    const pick = left[randInt(left.length)];
    const nameEl = document.getElementById('pickerName');
    // 이름이 빠르게 돌다가 멈춘다 (움직임 줄이기 설정이면 바로 보여 준다)
    if (nameEl && left.length > 1 && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      nameEl.classList.remove('is-idle'); nameEl.classList.add('is-rolling');
      for (let i = 0; i < 16; i++) {
        nameEl.textContent = left[randInt(left.length)].user.name;
        await new Promise((r) => setTimeout(r, 35 + i * i * 1.2));
      }
    }
    pk.current = pick.user.id; pk.done.push(pick.user.id);
    render();
    document.querySelector('.picker [data-act=pickPresenter]')?.focus({ preventScroll: true });
  },
  pickReset() { if (ui.picker) { ui.picker.done = []; ui.picker.current = null; render(); } },
  pickClose() { if (ui.present === 'picker') exitPresent(); ui.picker = null; render(); },
  exitPresent() { exitPresent(); },
  presentZoom(el) { zoomPresent(Number(el.dataset.d)); },
  scratchOpen(el) {
    const p = Api.getProject(el.dataset.id);
    const files = Api.headOf(p).files.map((f) => ({ path: f.path, content: f.content }));
    const cur = files.find((f) => f.path === ui.pyEntry?.[p.id]) || files.find((f) => /(^|\/)main\.py$/i.test(f.path)) || files.find((f) => /\.(py|html?)$/i.test(f.path)) || files[0];
    const old = ui.scratch;
    if (old && old.projectId !== p.id) {
      const op = Api.rawProject(old.projectId);
      if (op && op.headVersionId === old.baseId && !sameFileSet(old.files, Api.headOf(op).files) && !confirm(`「${op.title}」에서 고치던 내용(저장 안 됨)이 있습니다. 버리고 이 프로젝트를 고칠까요?`)) return;
    }
    ui.scratch = { projectId: p.id, baseId: p.headVersionId, files, current: cur?.path };
    renderKeepRun();
    document.querySelector('.scratch-text')?.focus({ preventScroll: true });
  },
  scratchClose(el) {
    const sc = scratchOf(Api.getProject(el.dataset.id));
    if (sc && !sameFileSet(sc.files, Api.headOf(Api.getProject(el.dataset.id)).files) && !confirm('고친 내용을 버리고 원래 코드로 돌아갈까요?')) return;
    ui.scratch = null; renderKeepRun();
  },
  edSelect(el) { ui.editor.current = el.dataset.path; render(); },
  edAdd() {
    const name = prompt('새 파일 경로 (예: utils.py, src/game.js)'); if (!name) return;
    const path = normalizePath(name); if (!path) throw new Error('올바른 경로가 아닙니다.');
    if (ui.editor.files.some((f) => f.path === path)) throw new Error('같은 이름의 파일이 이미 있습니다.');
    ui.editor.files.push({ path, content: '' }); ui.editor.current = path; render();
  },
  edRename(el) {
    const f = ui.editor.files.find((x) => x.path === el.dataset.path);
    const name = prompt('새 경로', f.path); if (!name) return;
    const path = normalizePath(name); if (!path) throw new Error('올바른 경로가 아닙니다.');
    if (path !== f.path && ui.editor.files.some((x) => x.path === path)) throw new Error('같은 이름의 파일이 이미 있습니다.');
    if (ui.editor.current === f.path) ui.editor.current = path;
    f.path = path; render();
  },
  edDelete(el) {
    if (!confirm(`${el.dataset.path} 파일을 목록에서 뺄까요?`)) return;
    ui.editor.files = ui.editor.files.filter((x) => x.path !== el.dataset.path);
    if (ui.editor.current === el.dataset.path) ui.editor.current = ui.editor.files[0]?.path || null;
    render();
  },
  /** 잘못 올린 파일을 한 번에 비운다 (저장 전 편집 목록만 비우며, 서버에 이미 올라간 버전은 그대로) */
  edClearAll() {
    const n = ui.editor?.files.length || 0;
    if (!n) return;
    if (!confirm(`목록의 파일 ${n}개를 모두 뺄까요?\n아직 저장하지 않은 목록만 비우며, 이미 저장된 버전에는 영향이 없습니다.`)) return;
    ui.editor.files = []; ui.editor.current = null;
    render();
    toast(`파일 ${n}개를 목록에서 뺐습니다.`, 'ok');
  },
  edCancel() { delete ui.editors[ui.editor?.key]; ui.editor = null; go(location.hash.replace(/\/edit$/, '')); },
  async setStatus(el) {
    const grad = el.dataset.v === 'graduated';
    if (!confirm(grad ? '졸업생으로 전환할까요? 프로젝트와 출처 표기는 유지되고, 계정은 읽기 전용이 됩니다.' : '활동 부원으로 되돌릴까요?')) return;
    await Api.setUserStatus(el.dataset.id, el.dataset.v); render();
  },
  async rejectUser(el) { if (confirm('가입 요청을 거절할까요?')) { await Api.rejectUser(el.dataset.id); render(); } },
  async report2(el) { await Api.resolveReport(el.dataset.id, el.dataset.v); render(); toast('처리했습니다.', 'ok'); },
  async readAll() { await Api.markAllRead(); render(); },
  /** 연결 확인: 서버가 응답하는지만 본다 (데이터를 바꾸지 않음) */
  async pingCheck() {
    ui.ping = await (Remote.enabled ? Remote.ping() : Api.ping());
    if (ui.ping.ok) saveLastOk(new Date().toISOString());
    render();
  },
  loadStatus() { ui.serverStatusTried = false; ui.serverStatus = null; loadServerStatus(true); render(); },
  async ensureYear() { const y = await Api.ensureAcademicYear(); render(); toast(`${y}년 운영 연도를 확인했습니다. 이미 있으면 아무것도 바꾸지 않습니다.`, 'ok'); },
  async revokeRole(el) {
    const t = Api.user(el.dataset.id); const label = ROLE_LABEL[el.dataset.role];
    if (!confirm(`${t.name} 님의 ${label} 직책을 해임할까요?\n계정과 올린 기록은 그대로 남습니다.`)) return;
    await Api.revokeRole(el.dataset.id, el.dataset.role); render(); toast(`${label} 직책을 해임했습니다.`, 'ok');
  },
  async acceptTransfer(el) {
    if (!confirm('최고 관리자 이양을 수락할까요?\n수락하면 내가 최고 관리자가 되고, 이전 최고 관리자는 관리자로 남습니다.')) return;
    await Api.acceptOwnerTransfer(el.dataset.id); render(); toast('최고 관리자가 되었습니다.', 'ok');
  },
  async cancelTransfer(el) {
    if (!confirm('최고 관리자 이양 제안을 취소(거절)할까요?')) return;
    await Api.cancelOwnerTransfer(el.dataset.id); render(); toast('이양 제안을 취소했습니다.', 'ok');
  },
  async unlinkAccount(el) {
    if (!confirm('이 로그인 계정의 연결을 해제할까요?\n회원과 기록은 그대로이며, 이 계정으로는 더 이상 이 회원으로 로그인되지 않습니다.')) return;
    await Api.unlinkAccount(el.dataset.id); render(); toast('연결을 해제했습니다.', 'ok');
  },
  async openNoti(el) {
    const link = el.dataset.link;
    try { await Api.markRead(el.dataset.id); } finally { go(link); }
  },
  async copyReport(el) {
    const text = activityReport(el.dataset.id);
    try { await navigator.clipboard.writeText(text); toast('활동 보고서를 클립보드에 복사했습니다.', 'ok'); }
    catch { prompt('아래 내용을 복사하세요', text); }
  },
};
const Changes = {
  submitForm(el) { el.form?.requestSubmit(); },
  pickVersion(el) { go(`#/p/${el.dataset.id}?v=${el.value}`); },
  pyEntry(el) { (ui.pyEntry = ui.pyEntry || {})[el.dataset.id] = el.value; },
  scratchPick(el) { if (ui.scratch) { ui.scratch.current = el.value; renderKeepRun(); document.querySelector('.scratch-text')?.focus({ preventScroll: true }); } },
  edUpload(el) { const files = [...el.files]; el.value = ''; return editorAddFiles(files); },
  async setPerm(el) {
    try { await Api.setRolePermission(el.dataset.role, el.dataset.perm, el.checked); }
    catch (e) { el.checked = !el.checked; throw e; }
    render(); toast('권한을 바꿨습니다.', 'ok');
  },
  async toggleSession(el) {
    try {
      if (el.checked) await Api.linkProjectSession(el.dataset.pid, el.dataset.sid);
      else await Api.unlinkProjectSession(el.dataset.pid, el.dataset.sid);
    } catch (e) { el.checked = !el.checked; throw e; }
    render(); toast(el.checked ? '차시에 연결했습니다.' : '차시 연결을 해제했습니다.', 'ok');
  },
  async setGen(el) { await Api.setUserGeneration(el.dataset.id, el.value); toast('기수를 저장했습니다.', 'ok'); },
};
const Inputs = {
  edText(el) {
    if (el.dataset.input === 'scratchText') { Inputs.scratchText(el); return; }
    const f = ui.editor.files.find((x) => x.path === ui.editor.current); if (f) f.content = el.value;
  },
  scratchText(el) {
    const f = ui.scratch?.files.find((x) => x.path === el.dataset.path); if (!f) return;
    f.content = el.value;
    const b = document.getElementById('scratchBadge');
    const p = Api.getProject(ui.scratch.projectId);
    if (b && p) {
      const changed = !sameFileSet(ui.scratch.files, Api.headOf(p).files);
      b.classList.toggle('badge-warn', changed);
      b.lastChild.textContent = changed ? '고쳐 보는 중 · 아직 저장 안 됨' : '고쳐 보는 중 · 바뀐 내용 없음';
    }
  },
  edMessage(el) { if (ui.editor) ui.editor.message = el.value; },
  draft(el) { if (ui.newDraft) ui.newDraft[el.name] = el.value; },
};
const Forms = {
  login(f, fd) { Api.login(fd.get('email'), fd.get('name')); go('#/'); },
  search(f, fd) {
    const params = new URLSearchParams();
    ['q', 'gen'].forEach((k) => { if (fd.get(k)) params.set(k, fd.get(k)); });
    const scope = fd.get('scope');
    if (scope === 'roots') params.set('roots', '1');
    if (scope === 'mine') params.set('mine', '1');
    go('#/' + (params.toString() ? '?' + params : ''));
  },
  async comment(f, fd) {
    await Api.addComment(f.dataset.version, f.dataset.path, f.dataset.line, fd.get('text'));
    go(f.dataset.back + '&line=' + f.dataset.line); toast('댓글을 남겼습니다.', 'ok');
  },
  compare(f, fd) { go(`#/p/${f.dataset.id}/compare?a=${fd.get('a')}&b=${fd.get('b')}`); },
  async createMR(f, fd) { await Api.createMergeRequest(f.dataset.id, fd.get('message')); render(); toast('반영 요청을 보냈습니다.', 'ok'); },
  async fork(f, fd) {
    const sessionId = f.dataset.session || null;
    const p = await Api.forkProject(f.dataset.id, { title: fd.get('title'), description: fd.get('description'), kind: fd.get('kind') || null, sessionId });
    toast(sessionId ? '과제를 시작했습니다. 차시에 자동으로 연결되었습니다.' : '수정본을 만들었습니다. 이제 자유롭게 고쳐 보세요!', 'ok'); go(`#/p/${p.id}`);
  },
  async forkRequest(f, fd) {
    await Api.requestFork(f.dataset.id, { title: fd.get('title'), message: fd.get('description'), kind: fd.get('kind') || null });
    toast('수정본 요청을 보냈습니다. 원작자가 승인하면 알림이 옵니다.', 'ok'); go(`#/p/${f.dataset.id}`);
  },
  async newProject(f, fd) {
    const p = await Api.createProject({ title: fd.get('title'), description: fd.get('description'), permission: fd.get('permission'),
      generation: fd.get('generation'), files: ui.editor.files });
    delete ui.editors.new; ui.editor = null; ui.newDraft = null;
    toast('업로드했습니다!', 'ok'); go(`#/p/${p.id}`);
  },
  /** [v2.4] 실행 화면에서 고친 코드 저장: 작성자는 새 버전, 다른 사람은 수정본을 만든 뒤 고친 내용을 첫 버전으로 올린다 */
  async scratchSave(f, fd) {
    const p = Api.getProject(f.dataset.id);
    const sc = scratchOf(p);
    if (!sc) throw new Error('원본이 그사이 바뀌어 고친 내용을 저장할 수 없습니다. 원래 코드로 돌아가 다시 시도하세요.');
    if (sameFileSet(sc.files, Api.headOf(p).files)) throw new Error('바뀐 내용이 없습니다.');
    if (f.dataset.mode === 'version') {
      await Api.commitVersion(p.id, sc.files, fd.get('message'));
      ui.scratch = null; toast('새 버전으로 저장했습니다.', 'ok'); go(`#/p/${p.id}/versions`);
      return;
    }
    const np = await Api.forkProject(p.id, { title: fd.get('title'), description: '', kind: null, sessionId: null });
    try { await Api.commitVersion(np.id, sc.files, '실행 화면에서 고친 내용'); }
    catch (e) {
      // 고친 내용은 새 수정본의 실행 탭으로 옮겨 다시 저장할 수 있게 한다
      const head = Api.rawProject(np.id)?.headVersionId;
      ui.scratch = head ? { projectId: np.id, baseId: head, files: sc.files, current: sc.current } : null;
      toast('수정본은 만들었지만 고친 내용을 올리지 못했습니다. 실행 탭에서 다시 저장해 보세요: ' + e.message, 'err'); go(`#/p/${np.id}/run`); return;
    }
    ui.scratch = null; toast('고친 코드로 수정본을 만들었습니다.', 'ok'); go(`#/p/${np.id}`);
  },
  async commit(f, fd) {
    const key = ui.editor.key;
    await Api.commitVersion(f.dataset.id, ui.editor.files, fd.get('message'));
    delete ui.editors[key]; ui.editor = null; toast('새 버전을 저장했습니다.', 'ok'); go(`#/p/${f.dataset.id}/versions`);
  },
  async appointRole(f, fd) {
    const role = f.dataset.role; const id = fd.get('member');
    if (!id) throw new Error('회원을 고르세요.');
    const t = Api.user(id); const label = ROLE_LABEL[role];
    const prev = role === 'president' || role === 'vice' ? Api.holdersOf(role).filter((h) => h.id !== id) : [];
    const msg = prev.length
      ? `기존 ${label} ${prev.map((h) => h.name).join(', ')}은(는) 일반 부원이 됩니다.${prev.some((h) => (h.roles || []).length > 1) ? '\n(그 사람의 다른 직책은 그대로 유지됩니다.)' : ''}\n\n새 ${label}: ${t.name}\n계속할까요?`
      : `${t.name} 님에게 ${label} 직책을 줄까요?`;
    if (!confirm(msg)) return;
    await Api.appointRole(id, role); render(); toast(`${label} 직책을 임명했습니다.`, 'ok');
  },
  async proposeTransfer(f, fd) {
    const id = fd.get('member'); if (!id) throw new Error('이양할 회원을 고르세요.');
    const t = Api.user(id);
    if (!confirm(`${t.name} 님에게 최고 관리자 이양을 제안할까요?\n상대방이 본인 계정으로 로그인해 수락해야 완료되며, 그 전에는 취소할 수 있습니다. 완료되면 나는 관리자로 남습니다.`)) return;
    await Api.proposeOwnerTransfer(id); render(); toast('이양을 제안했습니다. 상대방의 수락을 기다립니다.', 'ok');
  },
  async inviteAccount(f, fd) {
    if (!fd.get('member')) throw new Error('기존 회원을 고르세요.');
    await Api.inviteAccount(fd.get('member'), fd.get('email')); render(); toast('사전 등록했습니다. 그 이메일로 첫 로그인하면 기존 회원에 연결됩니다.', 'ok');
  },
  async linkAccount(f, fd) {
    const target = fd.get('target'); if (!target) throw new Error('연결할 기존 회원을 고르세요.');
    const t = Api.user(target); const pe = Api.user(f.dataset.id);
    if (!confirm(`${pe.name}(${pe.email}) 계정을 기존 회원 ${t.name}에 연결할까요?\n빈 대기 회원은 정리되며, 이후 이 계정으로 로그인하면 ${t.name} 회원으로 들어갑니다.`)) return;
    await Api.linkAccount(f.dataset.id, target); render(); toast('계정을 기존 회원에 연결했습니다.', 'ok');
  },
  async syncParent(f, fd) {
    const p = Api.getProject(f.dataset.id);
    const theirs = new Map(Api.getVersion(f.dataset.ver).files.map((x) => [x.path, x.content]));
    const files = Api.headOf(p).files.map((x) => ({ path: x.path, content: x.content }));
    let taken = 0;
    fd.getAll('path').forEach((path, i) => {
      if (fd.get('c' + i) !== 'take') return;
      taken++;
      const idx = files.findIndex((x) => x.path === path);
      if (!theirs.has(path)) { if (idx >= 0) files.splice(idx, 1); return; }
      if (idx >= 0) files[idx] = { path, content: theirs.get(path) }; else files.push({ path, content: theirs.get(path) });
    });
    const vid = await Api.syncFromParent(p.id, f.dataset.ver, taken ? files : null, fd.get('message'));
    toast(vid ? `원본의 변경 ${taken}개 파일을 가져와 새 버전을 만들었습니다.` : '가져올 파일 없이 확인만 했습니다.', 'ok'); go(`#/p/${p.id}`);
  },
  async session(f, fd) {
    await Api.updateSession(f.dataset.id, { title: fd.get('title'), heldOn: fd.get('heldOn'), description: fd.get('description') });
    go(f.dataset.back); toast('차시 정보를 저장했습니다.', 'ok');
  },
  sessionSearch(f, fd) {
    const params = new URLSearchParams();
    ['q', 'author'].forEach((k) => { if (fd.get(k)) params.set(k, fd.get(k)); });
    go(f.dataset.base + (params.toString() ? '?' + params : ''));
  },
  async membership(f, fd) {
    await Api.upsertMembership(f.dataset.id, f.dataset.year, fd.get('generation'), fd.get('grade')); render(); toast('명단을 저장했습니다.', 'ok');
  },
  async membershipAdd(f, fd) {
    if (!fd.get('member')) throw new Error('추가할 회원을 고르세요.');
    await Api.upsertMembership(fd.get('member'), f.dataset.year, fd.get('generation'), fd.get('grade')); render(); toast('명단에 추가했습니다.', 'ok');
  },
  async approveUser(f, fd) { await Api.approveUser(f.dataset.id, fd.get('generation')); render(); toast('승인했습니다.', 'ok'); },
  async settings(f, fd) {
    await Api.updateSettings({ clubName: fd.get('clubName'), domain: fd.get('domain'), signupMode: fd.get('signupMode'),
      maxFileKB: fd.get('maxFileKB'), maxUploadMB: fd.get('maxUploadMB'), whitelist: String(fd.get('whitelist')).split(/\s+/) });
    render(); toast('설정을 저장했습니다.', 'ok');
  },
};

/* ---------- 2단계 이벤트 처리 (위의 Actions·Forms·Changes 에 더한다) ---------- */
const pastConfirm = (t) => (t.year < Api.currentYear() ? '\n(지난 연도 팀이라 수정 내용이 감사 기록에 남습니다.)' : '');
Object.assign(Actions, {
  async respondInvite(el) {
    const ok = el.dataset.v === '1';
    await Api.respondTeamInvite(el.dataset.id, ok); render(); toast(ok ? '팀에 합류했습니다.' : '초대를 거절했습니다.', 'ok');
  },
  async teamStatus(el) {
    const t = Api.getTeam(el.dataset.id); const to = el.dataset.to;
    const msg = {
      pending_submit: '최종 제출할까요?\n제출하면 최종본과 제작자 명단을 바꿀 수 없고, 운영진이 확인합니다.',
      archived: `「${t.name}」을(를) 보관할까요?\n보관한 팀은 더 이상 고칠 수 없고 되돌릴 수 없습니다.`,
      done: '완료 처리할까요? 이후 [게시판에 게시]로 올릴 수 있습니다.',
      active: t.status === 'planning' ? '' : '제출(완료)을 되돌려 진행 중으로 바꿀까요?',
    }[to];
    if (msg && !confirm(msg + pastConfirm(t))) return;
    await Api.setTeamStatus(t.id, to); render(); toast(`상태를 「${TEAM_STATUS[to]}」(으)로 바꿨습니다.`, 'ok');
  },
  async teamPublish(el) {
    const t = Api.getTeam(el.dataset.id);
    if (!confirm(`「${t.name}」을(를) 동아리 게시판에 게시할까요?\n확정된 제작자 명단이 자동으로 붙고, 최종본은 전체 부원이 볼 수 있게 됩니다.`)) return;
    const p = await Api.publishTeam(t.id); toast('게시판에 게시했습니다.', 'ok'); go(`#/post/${p.id}`);
  },
  async leaveTeam(el) {
    if (!confirm('이 팀에서 나갈까요?\n내 제작자 표시 항목이 있으면 함께 지워집니다.')) return;
    await Api.leaveTeam(el.dataset.id); toast('팀에서 나왔습니다.', 'ok'); go('#/teams');
  },
  async removeMember(el) {
    const m = Api.user(el.dataset.member);
    if (!confirm(`${m.name} 님을 이 팀에서 ${Api.teamMembersOf(el.dataset.id).find((x) => x.memberId === m.id)?.status === 'invited' ? '초대 취소' : '내보낼'}까요?`)) return;
    await Api.removeTeamMember(el.dataset.id, m.id); render(); toast('처리했습니다.', 'ok');
  },
  async makeLeader(el) {
    const m = Api.user(el.dataset.member); const t = Api.getTeam(el.dataset.id);
    if (!confirm(`${m.name} 님을 「${t.name}」의 새 팀장으로 지정할까요?${pastConfirm(t)}`)) return;
    await Api.transferTeamLeader(t.id, m.id); render(); toast('팀장을 바꿨습니다.', 'ok');
  },
  async delNote(el) { if (!confirm('이 글을 삭제할까요?')) return; await Api.deleteTeamNote(el.dataset.id); render(); },
  async pinNote(el) { await Api.pinTeamNote(el.dataset.id, el.dataset.v === '1'); render(); },
  async setFinal(el) {
    await Api.setTeamFinal(el.dataset.id, el.dataset.ver, el.dataset.v === '1'); render();
    toast(el.dataset.v === '1' ? '최종본으로 지정했습니다. 같은 파일의 다른 버전은 해제됩니다.' : '최종본을 해제했습니다.', 'ok');
  },
  async credit(el) {
    const ok = el.dataset.v === '1';
    if (!confirm(ok ? '내 제작자 표시를 확인할까요?' : '내 제작자 표시를 거절할까요?\n팀장이 고친 뒤 다시 확인을 요청합니다.')) return;
    await Api.respondTeamCredit(el.dataset.id, ok); render(); toast(ok ? '확인했습니다.' : '거절했습니다.', 'ok');
  },
  /** 파일 내려받기: 서버 모드에서는 60초 동안만 유효한 서명 주소를 새로 받아 연다 */
  async downloadFile(el) {
    const url = await FileStore.url(el.dataset.path, el.dataset.name);
    const a = document.createElement('a');
    a.href = url; a.download = el.dataset.name || ''; a.target = '_blank'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
  },
  async likePost(el) { await Api.togglePostReaction(el.dataset.id); render(); },
  async hidePost(el) { const on = el.dataset.v === '1'; await Api.setPostHidden(el.dataset.id, on); render(); toast(on ? '숨김 처리했습니다.' : '숨김을 해제했습니다.', 'ok'); },
  async pinPost(el) { const on = el.dataset.v === '1'; await Api.setPostPinned(el.dataset.id, on); render(); toast(on ? '상단에 고정했습니다.' : '고정을 해제했습니다.', 'ok'); },
  async delPost(el) {
    const p = Api.getPost(el.dataset.id);
    if (!confirm(`「${p.title}」을(를) 삭제할까요?${p.author !== Api.me().id ? '\n(운영진의 삭제는 감사 기록에 남습니다.)' : ''}`)) return;
    await Api.deletePost(p.id); toast('삭제했습니다.', 'ok'); go('#/board');
  },
  async reportPost(el) {
    const reason = prompt('신고 사유를 적어 주세요 (예: 부적절한 내용, 저작권 문제)'); if (reason == null) return;
    await Api.reportPost(el.dataset.id, reason); toast('신고가 접수되었습니다. 운영진이 확인합니다.', 'ok');
  },
  async delPostComment(el) { if (confirm('댓글을 삭제할까요?')) { await Api.deletePostComment(el.dataset.id); render(); } },
  async removePostFile(el) {
    if (!confirm('이 첨부를 목록에서 뺄까요?\n(저장소의 파일 자체는 관리자만 지울 수 있습니다.)')) return;
    await Api.removePostFile(el.dataset.id); el.closest('.item')?.remove();
  },
});
Object.assign(Changes, {
  async toggleTeamSession(el) {
    try {
      if (el.checked) await Api.linkTeamSession(el.dataset.tid, el.dataset.sid);
      else await Api.unlinkTeamSession(el.dataset.tid, el.dataset.sid);
    } catch (e) { el.checked = !el.checked; throw e; }
    render(); toast(el.checked ? '차시에 연결했습니다.' : '차시 연결을 해제했습니다.', 'ok');
  },
});
Object.assign(Forms, {
  teamSearch(f, fd) {
    const params = new URLSearchParams();
    ['scope', 'status', 'year'].forEach((k) => { if (fd.get(k)) params.set(k, fd.get(k)); });
    go('#/teams' + (params.toString() ? '?' + params : ''));
  },
  async teamNew(f, fd) {
    const t = await Api.createTeam({ name: fd.get('name'), description: fd.get('description'), goal: fd.get('goal') });
    toast('팀을 만들었습니다. 이제 팀원을 초대해 보세요.', 'ok'); go(`#/team/${t.id}?tab=settings`);
  },
  async projectCover(f, fd) {
    const file = fd.get('cover');
    if (!file || !file.size) throw new Error('이미지 파일을 고르세요.');
    if (!/\.(png|jpe?g|gif|webp)$/i.test(file.name)) throw new Error('png, jpg, gif, webp 이미지만 쓸 수 있습니다.');
    const tr = uploadTracker(f, [file]);
    try {
      const path = await uploadFile(`cover/project/${f.dataset.id}/`, file, tr); tr.registering();
      await Api.setProjectCover(f.dataset.id, path);
    } finally { tr.close(); }
    renderKeepRun(); toast('대표 이미지를 바꿨습니다.', 'ok');
  },
  async teamEdit(f, fd) {
    const id = f.dataset.id; const cover = fd.get('cover');
    let coverPath;
    const tr = cover && cover.size ? uploadTracker(f, [cover]) : null;
    try {
      if (tr) { coverPath = await uploadFile(`cover/team/${id}/`, cover, tr); tr.registering(); }
      await Api.updateTeam(id, { name: fd.get('name'), description: fd.get('description'), goal: fd.get('goal'), coverPath });
    } finally { if (tr) tr.close(); }
    render(); toast('저장했습니다.', 'ok');
  },
  async teamInvite(f, fd) {
    if (!fd.get('member')) throw new Error('초대할 회원을 고르세요.');
    await Api.inviteTeamMember(f.dataset.id, fd.get('member'), fd.get('roleLabel')); render(); toast('초대했습니다. 상대방이 수락하면 팀원이 됩니다.', 'ok');
  },
  async teamUpload(f, fd) {
    const file = fd.get('file');
    if (!file || !file.size) throw new Error('올릴 파일을 고르세요.');
    checkUploadFile(file);
    const id = f.dataset.id;
    const tr = uploadTracker(f, [file]);
    let v;
    try {
      const path = await uploadFile(`team/${id}/`, file, tr);
      tr.registering();
      v = await Api.registerTeamFile(id, { path, name: file.name, note: fd.get('note'), fileId: fd.get('fileId') || null });
    } finally { tr.close(); }
    render(); toast(`올렸습니다.${v && v.versionNo ? ` (v${v.versionNo})` : ''}`, 'ok');
  },
  async teamNote(f, fd) { await Api.addTeamNote(f.dataset.id, fd.get('kind'), fd.get('body')); render(); toast('등록했습니다.', 'ok'); },
  async teamCredits(f, fd) {
    const list = [];
    f.querySelectorAll('input[type=checkbox][name^="inc_"]').forEach((cb) => {
      const mid = cb.name.slice(4);
      if (cb.checked) list.push({ memberId: mid, displayName: fd.get('nm_' + mid), contribution: fd.get('ct_' + mid) });
    });
    const t = Api.getTeam(f.dataset.id);
    if (t.publishedAt && !confirm('게시된 팀의 제작자 표시를 고칠까요?\n변경 이력과 감사 기록에 남습니다.')) return;
    await Api.setTeamCredits(f.dataset.id, list); render(); toast(t.publishedAt ? '수정했습니다.' : '저장했습니다. 팀원에게 확인을 요청했습니다.', 'ok');
  },
  boardSearch(f, fd) {
    const params = new URLSearchParams();
    if (f.dataset.board) params.set('board', f.dataset.board);
    ['q', 'year', 'session'].forEach((k) => { if (fd.get(k)) params.set(k, fd.get(k)); });
    if (fd.get('sort') && fd.get('sort') !== 'new') params.set('sort', fd.get('sort'));
    go('#/board' + (params.toString() ? '?' + params : ''));
  },
  async postComment(f, fd) { await Api.addPostComment(f.dataset.id, fd.get('body')); render(); toast('댓글을 남겼습니다.', 'ok'); },
  async post(f, fd) {
    const id = f.dataset.id || null;
    const board = id ? Api.rawPost(id).board : fd.get('board');
    const cur = Api.currentYear();
    // 예전 연도 차시 연결은 화면에 보이지 않으므로 그대로 이어 둔다
    const keep = id ? Api.sessionsOfPost(id).filter((s) => s.year !== cur).map((s) => s.id) : [];
    const data = { board, title: fd.get('title'), body: fd.get('body'), tags: String(fd.get('tags') || '').split(','), visibility: fd.get('visibility'),
      projectId: fd.get('projectId') || null, teamId: fd.get('teamId') || null, sessionIds: [...fd.getAll('session'), ...keep], pinned: board === 'notice' && !!fd.get('pinned') };
    const cover = fd.get('cover'); const attach = fd.getAll('files').filter((x) => x && x.size);
    [cover && cover.size ? cover : null, ...attach].filter(Boolean).forEach(checkUploadFile);   // 글을 저장하기 전에 파일부터 확인한다
    let post;
    const ups = [cover && cover.size ? cover : null, ...attach].filter(Boolean);
    const tr = ups.length ? uploadTracker(f, ups) : null;
    try {
      if (id) { await Api.updatePost(id, data); post = Api.rawPost(id); } else post = await Api.createPost(data);
    } catch (e) { if (tr) tr.close(); throw e; }
    try {
      // 파일마다 올리고 바로 등록한다 (중간에 실패해도 앞의 파일은 글에 남는다)
      if (cover && cover.size) { const path = await uploadFile(`post/${post.id}/`, cover, tr); tr.registering(); await Api.registerPostFile(post.id, { path, name: cover.name, cover: true }); }
      for (const file of attach) { const path = await uploadFile(`post/${post.id}/`, file, tr); tr.registering(); await Api.registerPostFile(post.id, { path, name: file.name }); }
    } catch (e) {
      toast(`글은 저장되었지만 파일을 올리지 못했습니다: ${e.message}`, 'error'); go(`#/post/${post.id}/edit`); return;
    } finally { if (tr) tr.close(); }
    toast(id ? '저장했습니다.' : '올렸습니다.', 'ok'); go(`#/post/${post.id}`);
  },
});


/* ===================== 3단계: 명예의 전당 · 검색 · 통계 · 명단 가져오기 · 저장 공간 · 내 데이터 ===================== */
const FEATURE_KIND = { team: '팀 프로젝트', post: '게시물', project: '코드 프로젝트' };
const pct = (n, max) => (max > 0 ? Math.max(2, Math.round((n / max) * 100)) : 0);
const bar = (n, max) => html`<span class="bar-track" aria-hidden="true"><span style="width:${n ? pct(n, max) : 0}%"></span></span>`;

/* ---------- 명예의 전당 ---------- */
function viewHall(yearStr) {
  const years = Api.years(); const cur = Api.currentYear();
  const year = yearStr ? Number(yearStr) : cur;
  if (!years.some((y) => y.year === year)) throw new Error('없는 운영 연도입니다.');
  const h = Api.hall(year); const u = Api.me();
  const canFeature = u.status === 'active' && (h.current ? isStaff(u) : isAdmin(u));
  const taken = new Set(h.featured.map((x) => `${x.f.kind}:${x.f.itemId}`));
  const cand = canFeature ? [
    ...h.teams.map((t) => [`team:${t.id}`, `팀 · ${t.name}`]),
    ...Api.listPosts({}).filter((p) => p.year === year && p.board !== 'notice' && p.visibility === 'members' && !p.hidden).map((p) => [`post:${p.id}`, `게시물 · ${p.title}`]),
    ...Api.listProjects({}).filter((p) => p.year === year).map((p) => [`project:${p.id}`, `코드 · ${p.title}`]),
  ].filter(([k]) => !taken.has(k)) : [];
  return html`
  <div class="eyebrow"><a href="#/archive">기수 아카이브</a>${icon('ChevronRight', 13)}<span>명예의 전당</span></div>
  ${pageHeader(`${year}년 명예의 전당`, '그 해 임원·회원·결과물의 기록입니다. 졸업생도 그대로 남습니다.', pastBadge(year))}
  <form class="toolbar" data-form="hallYear" role="search">
    <label><span class="sr-only">연도</span><select name="year" data-change="submitForm">${years.map((y) => html`<option value="${y.year}" ${y.year === year ? raw('selected') : ''}>${y.year}년${y.year === cur ? ' (현재)' : ''}</option>`)}</select></label>
    <a class="btn btn-tertiary btn-sm" href="#/activity/${year}">${icon('CalendarDays', 14)}차시 보기</a>
    <a class="btn btn-tertiary btn-sm" href="#/stats?year=${year}">${icon('ChartColumn', 14)}통계</a>
  </form>
  <p class="impact"><span>회원 <b class="num">${h.members}</b></span><span>게시된 팀 프로젝트 <b class="num">${h.teams.length}</b></span><span>코드 프로젝트 <b class="num">${h.projects}</b></span><span>우수 작업물 <b class="num">${h.featured.length}</b></span></p>
  <section class="section" style="margin-top:0"><div class="section-head"><h2>우수 작업물<span class="count">${h.featured.length}</span></h2></div>
    ${h.featured.length ? html`<div class="item-list">${h.featured.map((x) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="${x.link}">${x.title}</a><span class="badge">${x.label}</span></div>
      <div class="item-sub">${x.sub}${x.f.note ? ' · ' + x.f.note : ''}</div></div>
      <div class="item-side">${canFeature ? html`<button class="btn btn-sm btn-tertiary" data-act="unfeature" data-kind="${x.f.kind}" data-id="${x.f.itemId}">해제</button>` : ''}</div></div>`)}</div>` : emptyInline('아직 지정된 우수 작업물이 없습니다.')}
    ${canFeature ? html`<form class="row" data-form="feature" style="margin-top:12px">
      <label><span class="sr-only">우수 작업물로 지정할 항목</span><select name="item" style="width:auto;min-width:220px;max-width:100%"><option value="">지정할 항목 선택</option>${cand.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>
      <label><span class="sr-only">메모</span><input name="note" maxlength="200" placeholder="메모 (선택)" style="min-width:180px"></label>
      <button class="btn btn-sm btn-primary">${icon('Star', 14)}우수 작업물로 지정</button></form>
      ${!h.current ? html`<p class="faint xs" style="margin-top:6px">지난 연도의 지정·해제는 관리자만 할 수 있고 감사 기록에 남습니다.</p>` : ''}` : ''}
  </section>
  <section class="section"><div class="section-head"><h2>임원</h2></div>
    ${h.officers.length ? html`<div class="item-list">${h.officers.map((o) => html`<div class="item"><div class="item-main"><div class="item-title">${o.label}</div>
      <div class="item-sub">${o.members.map((m, i) => html`${i ? ', ' : ''}<a class="link" href="#/member/${m.id}">${m.name}</a>`)}</div></div></div>`)}</div>` : emptyInline('이 해의 직책 기록이 없습니다.')}
    <p class="faint xs" style="margin-top:6px">그 해 명단에 기록된 직책입니다. 연도가 지나면 그 해 마지막 직책으로 굳습니다.</p></section>
  <section class="section"><div class="section-head"><h2>회원<span class="count">${h.members}명</span></h2></div>
    ${h.generations.length ? h.generations.map((g) => html`<div class="gen-block"><div class="aside-title">${g.generation == null ? '기수 미지정' : `${g.generation}기`} · ${g.members.length}명</div>
      <div class="chip-row">${g.members.map((m) => html`<a class="user-chip hall-chip" href="#/member/${m.user.id}">${avatar(m.user)}<span class="user-name">${m.user.name}</span>
        ${m.grade ? html`<span class="faint xs">${m.grade}학년</span>` : ''}${m.user.status === 'graduated' || m.status === 'graduated' ? html`<span class="badge badge-muted">졸업</span>` : ''}</a>`)}</div></div>`)
      : emptyInline('이 해의 회원 명단이 비어 있습니다.')}</section>
  <section class="section"><div class="section-head"><h2>게시된 팀 프로젝트<span class="count">${h.teams.length}</span></h2></div>
    ${h.teams.length ? html`<div class="item-list">${h.teams.map((t) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/team/${t.id}">${t.name}</a></div>
      <div class="item-sub">팀장 ${Api.user(t.leader).name}${t.description ? ' · ' + t.description : ''}</div></div><div class="item-side">${fmtDate(t.publishedAt).slice(0, 10)}</div></div>`)}</div>` : emptyInline('게시된 팀 프로젝트가 없습니다.')}</section>
  <section class="section"><div class="section-head"><h2>차시별 기록</h2></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>차시</th><th>제목</th><th>코드</th><th>팀</th><th>게시물</th></tr></thead><tbody>
      ${h.sessions.map((r) => html`<tr><td><a class="link" href="#/activity/${year}/${r.session.no}"><b>${r.session.no}차시</b></a></td><td>${r.session.title}</td><td class="num">${r.projects}</td><td class="num">${r.teams}</td><td class="num">${r.posts}</td></tr>`)}</tbody></table></div></section>`;
}

/* ---------- 통합 검색 ---------- */
const SEARCH_TYPES = [['', '전체'], ['project', '코드 프로젝트'], ['team', '팀 프로젝트'], ['post', '게시물'], ['member', '회원'], ['session', '차시']];
function runSearch({ kw, type, year, session, author }) {
  const hit = (...parts) => !kw || parts.join(' ').toLowerCase().includes(kw);
  const want = (t) => !type || type === t;
  const yearOk = (y) => !year || String(y) === String(year);
  const out = { project: [], team: [], post: [], member: [], session: [] };
  if (want('project')) {
    out.project = Api.listProjects({}).filter((p) => yearOk(p.year)
      && (!session || Api.sessionsOfProject(p.id).some((s) => s.id === session))
      && (!author || p.ownerId === author || Api.contributors(p.id).some((c) => c.userId === author))
      && hit(p.title, p.description, Api.user(p.ownerId).name));
  }
  if (want('team')) {
    out.team = Api.teamList({}).filter((t) => yearOk(t.year)
      && (!session || Api.sessionsOfTeam(t.id).some((s) => s.id === session))
      && (!author || t.leader === author || Api.teamMembersOf(t.id).some((m) => m.memberId === author && m.status === 'active'))
      && hit(t.name, t.description, t.goal, Api.user(t.leader).name));
  }
  if (want('post')) {
    out.post = Api.listPosts({}).filter((p) => yearOk(p.year)
      && (!session || Api.sessionsOfPost(p.id).some((s) => s.id === session))
      && (!author || p.author === author)
      && hit(p.title, p.tags.join(' '), p.body, Api.user(p.author).name));
  }
  if (want('member') && !session) {
    const mem = Store.db.users.filter((x) => x.status === 'active' || x.status === 'graduated');
    out.member = mem.filter((x) => (!author || x.id === author)
      && (!year || Store.db.membership.some((m) => m.memberId === x.id && String(m.year) === String(year)))
      && hit(x.name, x.memberNo, x.generation ? `${x.generation}기` : '')).sort((a, b) => a.name.localeCompare(b.name));
  }
  if (want('session') && !author) {
    out.session = Api.years().flatMap((y) => Api.sessionsOf(y.year)).filter((s) => yearOk(s.year) && (!session || s.id === session)
      && hit(`${s.year}년 ${s.no}차시`, s.title, s.description));
  }
  return out;
}
function viewSearch(q) {
  const kw = (q.q || '').trim().toLowerCase();
  const type = SEARCH_TYPES.some(([k]) => k === q.type) ? q.type || '' : '';
  const year = q.year || ''; const session = q.session || ''; const author = q.author || '';
  const years = Api.years();
  const sessions = year ? Api.sessionsOf(year) : Api.sessionsOf(Api.currentYear());
  const members = Store.db.users.filter((x) => x.status === 'active' || x.status === 'graduated').sort((a, b) => a.name.localeCompare(b.name));
  const searched = !!(kw || year || session || author || type);
  const res = searched ? runSearch({ kw, type, year, session, author }) : null;
  const total = res ? Object.values(res).reduce((n, l) => n + l.length, 0) : 0;
  const LIMIT = 30;
  const sec = (key, label, list, row) => (list.length ? html`<section class="section"><div class="section-head"><h2>${label}<span class="count">${list.length}</span></h2></div>
    <div class="item-list">${list.slice(0, LIMIT).map(row)}</div>${list.length > LIMIT ? html`<p class="faint xs" style="margin-top:6px">처음 ${LIMIT}개만 보입니다. 조건을 좁혀 보세요.</p>` : ''}</section>` : '');
  return html`
  ${pageHeader('검색', '코드 프로젝트·팀 프로젝트·게시물·회원·차시를 한꺼번에 찾습니다. 내가 볼 수 있는 것만 나옵니다.')}
  <form class="toolbar" data-form="searchAll" role="search" style="flex-wrap:wrap">
    <label class="input-icon search-field"><span class="sr-only">검색어</span>${icon('Search', 15)}<input type="search" name="q" value="${q.q || ''}" placeholder="제목, 이름, 회원번호, 태그…" aria-keyshortcuts="/"></label>
    <label><span class="sr-only">종류</span><select name="type" data-change="submitForm">${SEARCH_TYPES.map(([k, l]) => html`<option value="${k}" ${k === type ? raw('selected') : ''}>${k ? l : '모든 종류'}</option>`)}</select></label>
    <label><span class="sr-only">연도</span><select name="year" data-change="submitForm"><option value="">모든 연도</option>${years.map((y) => html`<option value="${y.year}" ${String(y.year) === year ? raw('selected') : ''}>${y.year}년</option>`)}</select></label>
    <label><span class="sr-only">차시</span><select name="session" data-change="submitForm"><option value="">모든 차시</option>${sessions.map((s) => html`<option value="${s.id}" ${s.id === session ? raw('selected') : ''}>${s.year} ${s.no}차시</option>`)}</select></label>
    <label><span class="sr-only">작성자</span><select name="author" data-change="submitForm"><option value="">모든 작성자</option>${members.map((m) => html`<option value="${m.id}" ${m.id === author ? raw('selected') : ''}>${m.name}</option>`)}</select></label>
    <button class="btn btn-tertiary search-btn">검색</button>
    ${searched ? html`<span class="result-count" aria-live="polite">${total}건 · <a class="link" href="#/search">초기화</a></span>` : ''}
  </form>
  ${!searched ? empty('검색어나 조건을 입력하세요', '종류·연도·차시·작성자로 좁힐 수 있습니다. 어느 화면에서든 / 키로 검색창에 갈 수 있습니다.')
    : total === 0 ? empty('결과가 없습니다', '검색어나 조건을 바꿔 보세요.', html`<a class="btn btn-sm" href="#/search">초기화</a>`)
    : html`
    ${sec('project', '코드 프로젝트', res.project, (p) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/p/${p.id}">${p.title}</a>${typeBadge(p)}</div>
      <div class="item-sub">${Api.user(p.ownerId).name} · ${p.year ?? ''}년${p.description ? ' · ' + p.description : ''}</div></div></div>`)}
    ${sec('team', '팀 프로젝트', res.team, (t) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/team/${t.id}">${t.name}</a>${teamBadge(t)}${t.deletedAt ? html`<span class="badge badge-danger">삭제됨</span>` : ''}</div>
      <div class="item-sub">팀장 ${Api.user(t.leader).name} · ${t.year}년${t.description ? ' · ' + t.description : ''}</div></div></div>`)}
    ${sec('post', '게시물', res.post, (p) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/post/${p.id}">${p.title}</a>${boardBadge(p)}</div>
      <div class="item-sub">${Api.user(p.author).name} · ${p.year}년${p.tags.length ? ' · ' + p.tags.map((t) => '#' + t).join(' ') : ''}</div></div></div>`)}
    ${sec('member', '회원', res.member, (m) => html`<div class="item"><div class="item-main"><div class="item-title">${userChip(m)}${m.generation ? html`<span class="badge">${m.generation}기</span>` : ''}</div>
      <div class="item-sub mono">${m.memberNo}</div></div></div>`)}
    ${sec('session', '차시', res.session, (s) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/activity/${s.year}/${s.no}">${s.year}년 ${s.no}차시</a></div>
      <div class="item-sub">${s.title}${s.description ? ' · ' + s.description : ''}</div></div></div>`)}`}`;
}

/* ---------- 통계: 숫자만 보여 주고 순위는 매기지 않는다 ---------- */
function viewStats(q) {
  const years = Api.years(); const cur = Api.currentYear();
  const year = years.some((y) => String(y.year) === q.year) ? Number(q.year) : cur;
  const codes = Api.listProjects({}); const teams = Api.teamList({}).filter((t) => !t.deletedAt); const posts = Api.listPosts({});
  const mem = (y) => Store.db.membership.filter((m) => m.year === y);
  const perYear = years.map((y) => ({ y: y.year, code: codes.filter((p) => p.year === y.year).length, team: teams.filter((t) => t.year === y.year).length,
    post: posts.filter((p) => p.year === y.year).length, active: mem(y.year).filter((m) => m.status === 'active').length }));
  const maxYear = Math.max(1, ...perYear.map((r) => r.code + r.team + r.post));
  const yTeams = teams.filter((t) => t.year === year); const yPosts = posts.filter((p) => p.year === year);
  const byGen = new Map(); mem(year).forEach((m) => { const g = m.generation ?? null; byGen.set(g, (byGen.get(g) || 0) + 1); });
  const gens = [...byGen.entries()].sort(([a], [b]) => (a == null) - (b == null) || b - a);
  const maxGen = Math.max(1, ...gens.map(([, n]) => n));
  const sessRows = Api.sessionsOf(year).map((s) => ({ s, code: Api.projectsOfSession(s.id).length, team: Api.teamsOfSession(s.id).filter((t) => !t.deletedAt).length, post: Api.postsOfSession(s.id).length }));
  const maxSess = Math.max(1, ...sessRows.map((r) => r.code + r.team + r.post));
  const statusRows = Object.entries(TEAM_STATUS).map(([k, l]) => [l, yTeams.filter((t) => t.status === k).length]);
  const boardRows = Object.entries(BOARD_LABEL).map(([k, l]) => [l, yPosts.filter((p) => p.board === k).length]);
  const maxStat = Math.max(1, ...statusRows.map(([, n]) => n), ...boardRows.map(([, n]) => n));
  const small = (rows) => html`<div class="table-wrap"><table class="tbl"><tbody>${rows.map(([l, n]) => html`<tr><td style="width:96px">${l}</td><td class="num" style="width:48px">${n}</td><td>${bar(n, maxStat)}</td></tr>`)}</tbody></table></div>`;
  return html`
  ${pageHeader('통계', '연도별 활동량입니다. 사람 순위가 아니라 동아리 전체의 숫자만 보여 줍니다.')}
  <section class="section" style="margin-top:0"><div class="section-head"><h2>연도별</h2></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>연도</th><th>코드</th><th>팀</th><th>게시물</th><th>활동 회원</th><th>활동량</th></tr></thead><tbody>
      ${perYear.map((r) => html`<tr><td><a class="link" href="#/stats?year=${r.y}"><b>${r.y}년</b></a></td><td class="num">${r.code}</td><td class="num">${r.team}</td><td class="num">${r.post}</td><td class="num">${r.active}</td><td style="min-width:120px">${bar(r.code + r.team + r.post, maxYear)}</td></tr>`)}</tbody></table></div></section>
  <form class="toolbar" data-form="statsYear"><label><span class="sr-only">연도</span><select name="year" data-change="submitForm">${years.map((y) => html`<option value="${y.year}" ${y.year === year ? raw('selected') : ''}>${y.year}년 자세히</option>`)}</select></label>
    <a class="btn btn-tertiary btn-sm" href="#/hall/${year}">${icon('Award', 14)}명예의 전당</a></form>
  <div class="split">
    <div>
      <section class="section" style="margin-top:0"><div class="section-head"><h2>${year}년 차시별 결과물</h2></div>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>차시</th><th>코드</th><th>팀</th><th>게시물</th><th></th></tr></thead><tbody>
          ${sessRows.map((r) => html`<tr><td><a class="link" href="#/activity/${year}/${r.s.no}">${r.s.no}차시</a></td><td class="num">${r.code}</td><td class="num">${r.team}</td><td class="num">${r.post}</td><td style="min-width:90px">${bar(r.code + r.team + r.post, maxSess)}</td></tr>`)}</tbody></table></div></section>
      <section class="section"><div class="section-head"><h2>${year}년 기수별 회원</h2></div>
        ${gens.length ? html`<div class="table-wrap"><table class="tbl"><tbody>${gens.map(([g, n]) => html`<tr><td style="width:96px">${g == null ? '기수 미지정' : `${g}기`}</td><td class="num" style="width:48px">${n}</td><td>${bar(n, maxGen)}</td></tr>`)}</tbody></table></div>` : emptyInline('명단이 없습니다.')}</section>
    </div>
    <aside>
      <div class="aside-title">${year}년 팀 프로젝트 상태</div>${small(statusRows)}
      <div class="aside-title" style="margin-top:20px">${year}년 게시물</div>${small(boardRows)}
    </aside>
  </div>`;
}

/* ---------- 차시 일괄 편집 (활동 > 연도 화면에서 연다) ---------- */
function bulkSessionsForm(year, sessions) {
  return html`<form data-form="sessionsBulk" data-year="${year}" class="stack" style="margin-bottom:24px">
    <div class="table-wrap"><table class="tbl"><thead><tr><th style="width:56px">차시</th><th>제목</th><th style="width:150px">날짜</th><th>설명</th></tr></thead><tbody>
      ${sessions.map((s) => html`<tr><td><b>${s.no}</b><input type="hidden" name="id_${s.no}" value="${s.id}"></td>
        <td><label><span class="sr-only">${s.no}차시 제목</span><input name="title_${s.no}" value="${s.title}" maxlength="100" required></label></td>
        <td><label><span class="sr-only">${s.no}차시 날짜</span><input type="date" name="date_${s.no}" value="${s.heldOn || ''}"></label></td>
        <td><label><span class="sr-only">${s.no}차시 설명</span><input name="desc_${s.no}" value="${s.description}" maxlength="1000"></label></td></tr>`)}</tbody></table></div>
    <div class="row"><button class="btn btn-primary">${icon('Check', 15)}10개 차시 저장</button><a class="btn btn-tertiary" href="#/activity/${year}">취소</a></div></form>`;
}

/* ---------- 관리: 명단 가져오기 · 삭제된 팀 · 저장 공간 ---------- */
const ROSTER_STATUS = { existing: ['기존 회원', 'badge-ok'], new: ['신규', 'badge-accent'], dup: ['파일 내 중복', 'badge-warn'], conflict: ['충돌', 'badge-danger'], error: ['오류', 'badge-danger'] };
function adminRosterTab() {
  const years = Api.years(); const cur = Api.currentYear(); const st = ui.roster || {};
  const year = st.year || cur; const res = st.result; const done = st.done;
  const ok = res ? res.rows.filter((r) => ['new', 'existing'].includes(r.status)).length : 0;
  return html`
  <section class="section" style="margin-top:0"><div class="section-head"><h2>명단 가져오기 (CSV)</h2></div>
    <p class="faint small" style="margin:-4px 0 8px">첫 줄은 머리줄이며 열은 <code>이름,기수,학년,이메일,회원번호,직책</code>입니다(이름 필수). 회원은 <b>회원번호</b>, 없으면 <b>이메일</b>로만 찾고 이름으로는 합치지 않습니다.
      새 회원은 만들어 두고 그 이메일로 첫 로그인하면 자동 연결됩니다. <b>직책 칸은 메모로만 저장</b>되며 직책은 [직책] 탭에서만 줍니다.</p>
    <pre class="code-sample">이름,기수,학년,이메일,회원번호,직책
홍길동,5,1,gildong@${Api.settings().domain},,
김서연,4,2,,POP-0007,차장</pre>
    <form data-form="rosterPreview" class="stack narrow">
      <label class="field" style="max-width:200px"><span>반영할 연도</span><select name="year">${years.map((y) => html`<option value="${y.year}" ${y.year === year ? raw('selected') : ''}>${y.year}년${y.year === cur ? ' (현재)' : ''}</option>`)}</select></label>
      <label class="field"><span>CSV 파일</span><input type="file" name="file" accept=".csv,text/csv,text/plain"></label>
      <label class="field"><span>또는 붙여 넣기</span><textarea name="text" rows="6" placeholder="이름,기수,학년,이메일,회원번호,직책">${st.text || ''}</textarea></label>
      <div class="row"><button class="btn btn-primary">${icon('Search', 15)}미리보기</button>${res ? html`<button type="button" class="btn btn-tertiary" data-act="rosterClear">초기화</button>` : ''}</div></form>
    ${year !== cur ? html`<p class="faint xs" style="margin-top:6px">지난 연도 명단에 반영하면 감사 기록에 남습니다.</p>` : ''}
  </section>
  ${done ? html`<div class="callout" style="margin-bottom:16px">${icon('Check')}<div><b>${done.year}년 명단을 가져왔습니다.</b> 새 회원 ${done.created}명 · 기존 회원 갱신 ${done.updated}명 · 이메일 사전 등록 ${done.invites}건${done.activated ? ` · 승인 대기 → 활동 ${done.activated}명` : ''} · 제외 ${done.skipped}행. 같은 파일을 다시 가져와도 중복으로 만들어지지 않습니다.</div></div>` : ''}
  ${res ? html`<section class="section"><div class="section-head"><h2>미리보기<span class="count">${res.rows.length}행</span></h2>
      <span class="row">${Object.entries(res.counts).map(([k, n]) => html`<span class="badge ${ROSTER_STATUS[k][1]}">${ROSTER_STATUS[k][0]} ${n}</span>`)}</span></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>행</th><th>이름</th><th>기수</th><th>학년</th><th>이메일</th><th>회원번호</th><th>직책(메모)</th><th>분류</th><th>설명</th></tr></thead><tbody>
      ${res.rows.map((r) => html`<tr><td class="muted">${r.idx}</td><td>${r.name}</td><td>${r.generation ?? ''}</td><td>${r.grade ?? ''}</td><td class="small">${r.email}</td><td class="mono small">${r.member_no}</td><td class="small">${r.note}</td>
        <td><span class="badge ${ROSTER_STATUS[r.status][1]}">${ROSTER_STATUS[r.status][0]}</span></td>
        <td class="small muted">${r.reason || [r.member_name ? `기존: ${r.member_name}` : '', r.invite ? '이메일 사전 등록' : '', r.activate ? '승인 대기 → 활동' : ''].filter(Boolean).join(' · ')}</td></tr>`)}</tbody></table></div>
    <div class="row" style="margin-top:12px"><button class="btn btn-primary" data-act="rosterImport" ${ok ? '' : raw('disabled')}>${icon('Upload', 15)}올바른 ${ok}행 가져오기</button>
      <span class="faint small">오류·충돌·중복 행은 제외됩니다. 가져오기는 감사 기록에 남습니다.</span></div></section>` : ''}`;
}
function adminDeletedTeamsTab() {
  const list = Api.deletedTeams();
  return html`<p class="faint small" style="margin-bottom:12px">관리자가 삭제한 팀입니다. 관리자 외에는 어디에서도 보이지 않으며, 파일과 기록은 지워지지 않고 보관됩니다. 복구하면 연결된 게시물도 함께 돌아옵니다.</p>
  ${list.length ? html`<div class="item-list">${list.map((t) => html`<div class="item"><div class="item-main"><div class="item-title"><a href="#/team/${t.id}">${t.name}</a><span class="badge">${t.year}년</span>${teamBadge(t)}</div>
    <div class="item-sub">팀장 ${Api.user(t.leader).name} · ${fmtDate(t.deletedAt)} 삭제${t.deletedBy ? ' · ' + Api.user(t.deletedBy).name : ''}${t.deleteReason ? ' · 사유: ' + t.deleteReason : ''}</div></div>
    <div class="item-side"><button class="btn btn-sm" data-act="restoreTeam" data-id="${t.id}">${icon('RotateCcw', 14)}복구</button></div></div>`)}</div>` : empty('삭제된 팀이 없습니다')}`;
}
function loadStorageUsage(force = false) {
  if (!Api.me() || !Api.canServerDetail(Api.me())) return;
  if (!force && (ui.storage || ui.storageTried)) return;
  if (ui.storageLoading) return;
  ui.storageLoading = true; ui.storageTried = true;
  Promise.resolve().then(() => Api.storageUsage()).then((r) => { ui.storage = r; ui.storageErr = null; })
    .catch((e) => { ui.storageErr = e.message; })
    .finally(() => { ui.storageLoading = false; if (/^#\/(status|admin)/.test(location.hash) && !ui.bootFailed && !isEditing()) render(); });
}
function storageMeter(s) {
  const p = Math.min(100, (s.totalBytes / s.limitBytes) * 100);
  return html`<div class="ed-usage ${p >= 90 ? 'over' : ''}"><div class="small">저장 파일 ${fmtSize(s.totalBytes)} / ${fmtSize(s.limitBytes)} (무료 요금제 1GB) · ${s.totalCount}개</div><div class="bar"><span style="width:${Math.max(p, s.totalBytes ? 1 : 0)}%"></span></div></div>`;
}
function adminStorageTab() {
  loadStorageUsage();
  const s = ui.storage;
  if (!s) return html`<p class="faint small">${ui.storageErr || '불러오는 중…'}</p>`;
  const PREFIX = { team: '팀 파일', post: '게시물 파일', cover: '대표 이미지' };
  return html`
  <section class="section" style="margin-top:0"><div class="section-head"><h2>저장 공간</h2><button class="btn btn-sm btn-tertiary" data-act="reloadStorage">${icon('RefreshCw', 14)}새로 불러오기</button></div>
    ${storageMeter(s)}
    ${s.byPrefix ? html`<div class="table-wrap" style="margin-top:12px"><table class="tbl"><thead><tr><th>구분</th><th>개수</th><th>용량</th></tr></thead><tbody>
      ${s.byPrefix.map((x) => html`<tr><td>${PREFIX[x.prefix] || x.prefix}</td><td class="num">${x.count}</td><td class="num">${fmtSize(x.bytes)}</td></tr>`)}</tbody></table></div>` : ''}</section>
  ${s.largest ? html`<section class="section"><div class="section-head"><h2>가장 큰 파일 ${s.largest.length}개</h2></div>
    ${s.largest.length ? html`<div class="table-wrap"><table class="tbl"><thead><tr><th>용량</th><th>연결된 곳</th><th>경로</th></tr></thead><tbody>
      ${s.largest.map((x) => html`<tr><td class="num" style="white-space:nowrap">${fmtSize(x.size)}</td><td class="small">${x.linked || html`<span class="badge badge-warn">연결 없음</span>`}</td><td class="mono xs" style="word-break:break-all">${x.path}</td></tr>`)}</tbody></table></div>` : emptyInline('파일이 없습니다.')}</section>
  <section class="section"><div class="section-head"><h2>고아 파일<span class="count">${s.orphanCount ?? 0}</span></h2><span class="faint small">${fmtSize(s.orphanBytes || 0)}</span></div>
    <p class="faint small" style="margin:-4px 0 8px">팀 파일·게시물 첨부·대표 이미지 어디에도 연결되지 않은 파일입니다(업로드만 되고 등록이 실패한 경우 등). <b>올린 지 24시간이 지난 것만</b> 지울 수 있으며, 삭제는 되돌릴 수 없습니다. 연결된 파일은 서버가 삭제를 막습니다.</p>
    ${s.orphans.length ? html`<form id="orphForm" data-form="orphans"><div class="table-wrap"><table class="tbl"><thead><tr><th style="width:44px"></th><th>용량</th><th>올린 때</th><th>경로</th></tr></thead><tbody>
      ${s.orphans.map((x) => html`<tr><td><label><span class="sr-only">선택</span><input type="checkbox" name="orph" value="${x.path}" ${x.deletable ? '' : raw('disabled')}></label></td><td class="num">${fmtSize(x.size)}</td>
        <td class="small muted">${x.createdAt ? fmtDate(x.createdAt) : '—'}${x.deletable ? '' : ' (24시간 전)'}</td><td class="mono xs" style="word-break:break-all">${x.path}</td></tr>`)}</tbody></table></div>
      <div class="row" style="margin-top:12px"><button class="btn btn-danger">${icon('Trash2', 15)}선택한 파일 삭제</button></div></form>` : emptyInline('고아 파일이 없습니다.')}</section>` : html`<p class="faint small">서버 관리자는 합계만 볼 수 있습니다.</p>`}`;
}
/** 관리자 대시보드의 점검 목록: 오래 연결이 없음, 백업 없음, 승인 대기, 확인 대기 */
function healthItems(u, users) {
  const items = []; const st = ui.serverStatus; const DAY = 86400000;
  const age = (iso) => (Date.now() - new Date(iso).getTime()) / DAY;
  if (isAdmin(u) && st) {
    const ok = (st.pings || []).find((x) => x.ok);
    if (!ok || age(ok.at) > 5) items.push({ lvl: 'warn', text: html`마지막으로 성공한 연결 확인이 ${ok ? `${Math.floor(age(ok.at))}일 전` : '기록에 없습니다'}. <b>서버가 곧 일시 정지될 수 있습니다.</b> (7일간 요청이 없으면 무료 요금제는 정지됩니다) <a class="link" href="#/status">연결 확인</a>` });
    if (st.canBackup) {
      if (!st.backup || age(st.backup.at) > 8 || !st.backup.ok) items.push({ lvl: 'warn', text: html`${st.backup ? `마지막 백업이 ${Math.floor(age(st.backup.at))}일 전이거나 실패했습니다.` : '백업 기록이 없습니다.'} 정기 백업 설정은 <a class="link" href="SETUP.md" target="_blank" rel="noopener">SETUP.md 의 4-2 예약 작업과 정기 점검</a>을 보세요.` });
    }
  }
  const pending = users.filter((x) => x.status === 'pending').length;
  if (pending) items.push({ lvl: 'info', text: html`가입 승인을 기다리는 사람이 <b>${pending}명</b> 있습니다. <a class="link" href="#/admin?tab=pending">승인하기</a>` });
  const credits = (Store.db.teamCredits || []).filter((c) => c.status === 'pending' && Api.teamList({}).some((t) => t.id === c.teamId && !t.deletedAt)).length;
  const subs = Api.teamList({}).filter((t) => t.status === 'pending_submit' && !t.deletedAt).length;
  if (subs) items.push({ lvl: 'info', text: html`제출되어 확인을 기다리는 팀 프로젝트가 <b>${subs}개</b> 있습니다. <a class="link" href="#/teams?scope=all&status=pending_submit">보기</a>` });
  if (credits) items.push({ lvl: 'info', text: html`팀원의 확인을 기다리는 제작자 표시가 <b>${credits}건</b> 있습니다. <a class="link" href="#/teams?scope=all">팀 프로젝트</a>` });
  return items;
}

/* ---------- 내 데이터 내보내기 (본인 것만, ZIP) ---------- */
const safeName = (s) => String(s || 'untitled').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 80) || 'untitled';
async function exportMyData() {
  if (!window.JSZip) throw new Error('ZIP 라이브러리를 불러오지 못했습니다(인터넷 연결 확인).');
  const me = Api.me(); const zip = new JSZip(); const notes = [];
  const mine = Api.listProjects({}).filter((p) => p.ownerId === me.id);
  const used = new Set(); const uniq = (base) => { let n = base, i = 2; while (used.has(n)) n = `${base}_${i++}`; used.add(n); return n; };
  mine.forEach((p) => { const head = Api.headOf(p); if (!head) return; const dir = `코드프로젝트/${uniq(safeName(p.title))}/`; head.files.forEach((f) => zip.file(dir + f.path, f.content)); });
  const p2 = Api.profile(me.id);
  p2.posts.forEach((p) => zip.file(`게시물/${uniq(safeName(p.title))}.md`, `---\n제목: ${p.title}\n게시판: ${BOARD_LABEL[p.board]}\n연도: ${p.year}\n태그: ${p.tags.join(', ')}\n작성: ${p.createdAt}\n---\n\n${p.body}\n`));
  // 엑셀에서 열 때 =, +, -, @ 로 시작하는 칸이 수식으로 실행되지 않게 앞에 작은따옴표를 붙인다 (다른 사람이 정한 팀 이름·표기가 들어간다)
  const csvCell = (v) => { let t = String(v ?? ''); if (t && ('=+@-' + String.fromCharCode(9, 13)).includes(t[0])) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
  zip.file('제작자기록.csv', '﻿' + ['팀,연도,제작자 표기,역할·기여', ...p2.credits.map(({ credit, team }) => [team.name, team.year, credit.displayName, credit.contribution].map(csvCell).join(','))].join('\r\n'));
  zip.file('제작자기록.md', `# 확정된 제작자 기록\n\n${p2.credits.length ? p2.credits.map(({ credit, team }) => `- ${team.year}년 ${team.name}: ${credit.displayName}${credit.contribution ? ' (' + credit.contribution + ')' : ''}`).join('\n') : '(기록 없음)'}\n`);
  // 내가 올린 팀 파일: 서명 주소로 내려받는다. 너무 크면 건너뛰고 안내한다.
  const MAX_ONE = 25 * 1048576, MAX_ALL = 150 * 1048576; let total = 0;
  for (const t of Api.teamList({ scope: 'mine' })) {
    for (const f of Api.teamFilesOf(t.id)) for (const v of f.versions) {
      if (v.uploadedBy !== me.id) continue;
      const label = `${t.name}/${f.file.name} v${v.versionNo}`;
      if (v.size > MAX_ONE || total + v.size > MAX_ALL) { notes.push(`- 건너뜀(용량이 커서): ${label} (${fmtSize(v.size)}) — 팀 화면에서 직접 내려받으세요.`); continue; }
      try {
        const res = await fetch(await FileStore.url(v.path, v.origName)); if (!res.ok) throw new Error('받지 못했습니다');
        zip.file(`팀파일/${safeName(t.name)}/v${v.versionNo}_${safeName(v.origName || f.file.name)}`, await res.blob()); total += v.size;
      } catch (e) { notes.push(`- 건너뜀(내려받지 못함): ${label}`); }
    }
  }
  zip.file('README.txt', `${Api.settings().clubName} 내 데이터 내보내기\n이름: ${me.name} (${me.memberNo})\n만든 날: ${fmtDate(new Date().toISOString())}\n\n` +
    `- 코드프로젝트: 내가 올린 프로젝트 ${mine.length}개의 최신 버전 파일\n- 게시물: 내가 쓴 게시물 ${p2.posts.length}개 (마크다운)\n- 제작자기록: 확정된 제작자 기록 ${p2.credits.length}건\n- 팀파일: 내가 올린 팀 파일 (용량이 큰 것은 제외)\n` +
    (notes.length ? `\n제외된 항목\n${notes.join('\n')}\n` : ''));
  const blob = await zip.generateAsync({ type: 'blob' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${safeName(me.name)}_내데이터.zip`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return notes.length;
}

/* ---------- 3단계 이벤트 ---------- */
Object.assign(Actions, {
  async unfeature(el) {
    if (!confirm('우수 작업물 지정을 해제할까요?')) return;
    await Api.unfeatureItem(el.dataset.kind, el.dataset.id); render(); toast('해제했습니다.', 'ok');
  },
  async restoreTeam(el) {
    const t = Api.getTeam(el.dataset.id);
    if (!confirm(`「${t.name}」을(를) 복구할까요?\n연결된 게시물도 함께 돌아오고 팀원에게 알림이 갑니다.`)) return;
    await Api.restoreTeam(t.id); render(); toast('팀을 복구했습니다.', 'ok');
  },
  async rosterImport() {
    const st = ui.roster; if (!st?.result) throw new Error('먼저 미리보기를 하세요.');
    const n = st.result.rows.filter((r) => ['new', 'existing'].includes(r.status)).length;
    if (!confirm(`${st.year}년 명단에 ${n}행을 가져올까요?\n오류·충돌·중복 행은 제외되고, 직책은 부여되지 않습니다.${st.year !== Api.currentYear() ? '\n(지난 연도라 감사 기록에 남습니다.)' : ''}`)) return;
    const done = await Api.importRoster(st.year, st.rows);
    ui.roster = { year: st.year, done }; render(); toast('명단을 가져왔습니다.', 'ok');
  },
  rosterClear() { ui.roster = null; render(); },
  reloadStorage() { ui.storage = null; ui.storageTried = false; ui.storageErr = null; loadStorageUsage(true); render(); },
  async exportMine() {
    if (!confirm('내 코드 프로젝트·게시물·제작자 기록·내가 올린 팀 파일을 ZIP 으로 내려받을까요?\n파일이 많으면 시간이 걸릴 수 있습니다.')) return;
    const skipped = await exportMyData(); toast(skipped ? `내려받았습니다. 용량이 커서 제외된 파일 ${skipped}개는 README.txt 를 보세요.` : '내려받았습니다.', 'ok');
  },
});
Object.assign(Forms, {
  hallYear(f, fd) { go(`#/hall/${fd.get('year')}`); },
  statsYear(f, fd) { go(`#/stats?year=${fd.get('year')}`); },
  async feature(f, fd) {
    const v = String(fd.get('item') || ''); if (!v) throw new Error('지정할 항목을 고르세요.');
    const i = v.indexOf(':'); await Api.featureItem(v.slice(0, i), v.slice(i + 1), fd.get('note')); render(); toast('우수 작업물로 지정했습니다.', 'ok');
  },
  searchAll(f, fd) {
    const params = new URLSearchParams();
    ['q', 'type', 'year', 'session', 'author'].forEach((k) => { if (fd.get(k)) params.set(k, fd.get(k)); });
    go('#/search' + (params.toString() ? '?' + params : ''));
  },
  globalSearch(f, fd) { const q = String(fd.get('gq') || '').trim(); go('#/search' + (q ? '?q=' + encodeURIComponent(q) : '')); },
  async sessionsBulk(f, fd) {
    const year = Number(f.dataset.year);
    const items = Api.sessionsOf(year).map((s) => ({ id: fd.get(`id_${s.no}`), title: fd.get(`title_${s.no}`), heldOn: fd.get(`date_${s.no}`), description: fd.get(`desc_${s.no}`) }));
    if (year !== Api.currentYear() && !confirm('지난 연도의 차시를 고칩니다. 바뀐 차시마다 감사 기록에 남습니다. 계속할까요?')) return;
    const n = await Api.updateSessionsBulk(year, items); go(`#/activity/${year}`); toast(n ? `차시 ${n}개를 저장했습니다.` : '바뀐 내용이 없습니다.', 'ok');
  },
  async rosterPreview(f, fd) {
    const file = fd.get('file'); let text = String(fd.get('text') || '');
    if (file && file.size) {
      // 엑셀의 'CSV(쉼표로 분리)'는 UTF-8 이 아니라 CP949 로 저장되므로, UTF-8 로 읽히지 않으면 euc-kr(CP949)로 다시 읽는다
      const buf = await file.arrayBuffer();
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('euc-kr').decode(buf); }
    }
    const rows = parseRosterCsv(text);
    if (!rows.length) throw new Error('가져올 행이 없습니다. 머리줄 아래에 명단을 적으세요.');
    const year = Number(fd.get('year'));
    const result = await Api.previewRoster(year, rows);
    ui.roster = { year, text, rows, result }; render();
  },
  async orphans(f, fd) {
    const paths = fd.getAll('orph'); if (!paths.length) throw new Error('지울 파일을 고르세요.');
    if (!confirm(`고아 파일 ${paths.length}개를 삭제할까요?\n삭제하면 되돌릴 수 없습니다.`)) return;
    const removed = await Api.cleanupOrphans(paths);
    ui.storage = null; ui.storageTried = false; loadStorageUsage(true); render();
    toast(removed < paths.length ? `${removed}개를 삭제했습니다. 나머지 ${paths.length - removed}개는 서버가 삭제를 허용하지 않았습니다.` : `${removed}개를 삭제했습니다.`, removed ? 'ok' : 'error');
  },
  async teamDelete(f, fd) {
    const t = Api.getTeam(f.dataset.id);
    if (String(fd.get('confirmName') || '').trim() !== t.name) throw new Error('팀 이름을 정확히 입력해야 삭제할 수 있습니다.');
    await Api.deleteTeam(t.id, fd.get('reason')); toast('팀을 삭제했습니다. [관리 > 삭제된 팀]에서 복구할 수 있습니다.', 'ok'); go('#/admin?tab=deletedTeams');
  },
});

document.addEventListener('click', (e) => {
  // 바깥을 누르면 열린 드롭다운을 닫는다
  document.querySelectorAll('details.dropdown[open]').forEach((d) => { if (!d.contains(e.target)) d.removeAttribute('open'); });
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled || el.closest('.md')) return; // README 등 사용자 콘텐츠 안의 요소는 앱 동작을 실행하지 않음
  const fn = Actions[el.dataset.act]; if (!fn) return;
  e.preventDefault();
  el.closest('details')?.removeAttribute('open');
  safe(() => fn(el, e), el.dataset.act === 'stopPy' ? null : el);
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]'); if (!f) return;
  e.preventDefault();
  safe(() => Forms[f.dataset.form](f, new FormData(f)), f); // 처리 중에는 버튼을 잠가 두 번 제출을 막는다
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]'); if (!el) return;
  safe(() => Changes[el.dataset.change](el));
});
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-input]'); if (!el) return;
  Inputs[el.dataset.input]?.(el);
});
let edTabEscape = false; // 편집기에서 Esc 를 누르면 다음 Tab 은 포커스 이동에 쓴다 (키보드 함정 방지)
document.addEventListener('keydown', (e) => {
  // "/" 로 어디서든 프로젝트 검색으로 이동 (입력 중일 때는 제외)
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !e.target.isContentEditable && Api.me()) {
    e.preventDefault();
    // 이 화면에 검색창(프로젝트·게시판·차시 검색)이 있으면 그것을, 없으면 위쪽 전체 검색창을 쓴다. 좁은 화면에서는 검색 화면으로 간다.
    const box = document.querySelector('#main input[name=q]');
    const top = document.querySelector('input[name=gq]');
    if (box) box.focus();
    else if (top && top.offsetParent !== null) top.focus();
    else { go('#/search'); setTimeout(() => document.querySelector('#main input[name=q]')?.focus(), 60); }
    return;
  }
  if (e.key === 'Escape') {
    if (ui.present) { exitPresent(); return; }
    if (e.target.classList?.contains('ed-text')) { edTabEscape = true; return; }
    document.querySelectorAll('details.dropdown[open]').forEach((d) => { d.removeAttribute('open'); d.querySelector('summary')?.focus(); });
    if (document.body.classList.contains('nav-open')) {
      document.body.classList.remove('nav-open');
      const t = document.querySelector('.menu-toggle'); t?.setAttribute('aria-expanded', 'false'); t?.focus();
    }
    return;
  }
  if (e.key === 'Tab' && e.target.classList?.contains('ed-text')) {
    if (edTabEscape) { edTabEscape = false; return; }
    e.preventDefault();
    const t = e.target; const s = t.selectionStart;
    t.setRangeText('    ', s, t.selectionEnd, 'end');
    Inputs.edText(t);
  }
});
document.addEventListener('dragover', (e) => { if (e.target.closest?.('.editor')) { e.preventDefault(); e.target.closest('.editor').classList.add('drag'); } });
document.addEventListener('dragleave', (e) => { e.target.closest?.('.editor')?.classList.remove('drag'); });
document.addEventListener('drop', (e) => {
  const ed = e.target.closest?.('.editor'); if (!ed) return;
  e.preventDefault(); ed.classList.remove('drag');
  safe(() => editorAddFiles([...e.dataTransfer.files]));
});
// 화면이 바뀌면: 다시 그리고, 문서 제목을 맞추고, 스크린리더 사용자를 위해 본문으로 포커스를 옮긴다
window.addEventListener('hashchange', () => {
  render();
  document.getElementById('main')?.focus({ preventScroll: true });
});
// 모바일 메뉴의 링크를 누르면(같은 주소여도) 메뉴를 닫는다
document.addEventListener('click', (e) => {
  if (e.target.closest('.mobile-nav a')) {
    document.body.classList.remove('nav-open');
    document.querySelector('.menu-toggle')?.setAttribute('aria-expanded', 'false');
  }
});

/** 편집 중인 화면은 다시 그리지 않는다 (입력 위치·스크롤 보존) */
const isEditing = () => /^#\/(new|p\/[^/?]+\/edit|board\/new|post\/[^/?]+\/edit|teams\/new)/.test(location.hash) || !!document.querySelector('.cmt-form, .scratch, .present-target')
  || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') && !!document.activeElement.closest('#app');

if (Remote.enabled) {
  // 다른 부원이 바꾼 내용을 반영: 창으로 돌아올 때와 1분마다 다시 읽는다
  let lastRefresh = Date.now();
  const autoRefresh = () => {
    if (document.hidden || busy || Date.now() - lastRefresh < 15000) return;
    lastRefresh = Date.now();
    // 실패하면 Remote.failed 가 켜져 화면 위쪽에 비차단 안내가 뜬다
    Remote.refresh().then(() => { if (!isEditing()) render(); }).catch((e) => { console.error(e); if (!isEditing()) render(); });
  };
  document.addEventListener('visibilitychange', autoRefresh);
  setInterval(autoRefresh, 60000);
} else {
  // 데모 모드: 다른 탭에서 데이터가 바뀌면 다시 읽어 와 덮어쓰기를 막는다
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE_KEY) return;
    const before = Api.me()?.id;
    Store.load();
    if (Api.me()?.id !== before) ui.editors = {};
    render();
  });
}

(async function boot() {
  if (!Remote.enabled) { Store.load(); render(); return; }
  $app().innerHTML = '<div class="boot" role="status"><span class="spinner" aria-hidden="true"></span>서버에 연결하는 중…</div>';
  try {
    await Remote.init();
    render();
  } catch (e) {
    console.error(e);
    ui.bootFailed = true; ui.bootError = e;
    renderBootFailure();   // 서버 상태 페이지(#/status)는 이 상태에서도 열린다
  }
})();
