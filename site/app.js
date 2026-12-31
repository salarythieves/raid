import config from './config.js';
import { ICONS, buffsOf, giverText } from './buffs.js';
import { MAX_REPEAT, RAIDS, ROLES, CLASSES, endAt, startAt, headcount, lineup, lockedBy, markAway, wantedOf, parseTime, siblings, slugOf, todayKst, weekly, weekOf, weekText } from './rules.js';
import { store, session, local, isDemo, isMine, guildMembers } from './store.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pad = (n) => String(n).padStart(2, '0');
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const dow = (date) => WEEK[new Date(date + 'T00:00:00Z').getUTCDay()];
const dayText = (date) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일 (${dow(date)})`;
const span = (r) => `${r.start} ~ ${r.end <= r.start ? '다음 날 ' : ''}${r.end}`;
const icon = (classId) => `<img src="assets/classes/${CLASSES[classId].icon}.webp" alt="">`;

const S = { raids: [], loaded: false, error: '', filter: 'all', day: todayKst(), month: todayKst().slice(0, 7), admin: false };
let guild = [];

// 내 캐릭터 { name, classId, level, specs, role }. 이 브라우저에만 저장합니다.
const saved = local.get('me', null);
let me = Array.isArray(saved) ? saved[0] : saved; // 예전에는 최근 캐릭터 목록이었습니다.
if (!Object.hasOwn(CLASSES, me?.classId)) me = null;
const setMe = (c) => { me = c; local.set('me', me); draw(); };
const isMe = (name) => me && slugOf(me.name) === slugOf(name);

// ---------- 그리기 ----------
const shown = () => S.raids.filter((r) => S.filter === 'all' || r.raid === S.filter);

function totalHtml(r, label = '') {
  const { total, size, full } = headcount(r);
  return `<span class="total num ${full ? 'full' : ''}">${label}${total}/${size}</span>`;
}

function rolesHtml(r) {
  const l = lineup(r);
  return `<div class="roles">${Object.entries(ROLES).map(([k, name]) => {
    const { slots, in: got, wait } = l[k];
    return `<div><div class="bar">${Array.from({ length: slots }, (_, i) => got[i] ? `<i style="background:${CLASSES[got[i].classId].color}"></i>` : '<i></i>').join('')}</div>
      <span>${name} <b class="num">${got.length}/${slots}</b>${wait.length ? ` 대기 ${wait.length}` : ''}</span></div>`;
  }).join('')}</div>`;
}

// 구하는 특성. 누르면 그 특성이 골라진 채로 신청 창이 열립니다.
function wantedHtml(r) {
  const list = wantedOf(r);
  if (!list.length) return '';
  const live = endAt(r) > Date.now();
  return `<div class="want"><h4>구하는 특성</h4><div>${list.map((w) => {
    const c = CLASSES[w.classId];
    return `<button type="button" class="${w.filled ? 'filled' : ''}" style="--c:${c.color}" data-act="join" data-id="${r.id}" data-want="${w.key}" ${live ? '' : 'disabled'}>${icon(w.classId)}${w.spec} ${c.name}<small>${w.filled ? '모집 완료' : `${w.left}명 남음`}</small></button>`;
  }).join('')}</div></div>`;
}

// 버프와 디버프 현황. 평소에는 한 줄로 접혀 있고, 화면을 다시 그려도 펼친 상태를 지킵니다.
// 펼치면 아이콘만 보이고, 누르거나 마우스를 올린 것의 이름과 줄 수 있는 직업이 제목 옆에 나옵니다.
const buffOpen = new Set();
function buffsHtml(r) {
  const groups = buffsOf(r);
  const count = (g) => `<b class="num">${g.filled}/${g.list.length}</b>`;
  const cell = (b) => {
    const tip = `${b.name} · ${giverText(b.by)}`;
    return `<button type="button" class="${b.on ? '' : 'off'}" style="--i:${ICONS.indexOf(b.icon)}" data-tip="${tip}" aria-label="${tip}${b.on ? '' : ' · 없음'}"></button>`;
  };
  return `<details class="buffs" data-id="${r.id}" ${buffOpen.has(r.id) ? 'open' : ''}><summary><strong>버프·디버프</strong>${groups.map((g) => `<span>${g.title} ${count(g)}</span>`).join('')}<em></em></summary>
    ${groups.map((g) => `<div><h5>${g.title}${count(g)}</h5><p>${g.list.map(cell).join('')}</p></div>`).join('')}</details>`;
}
for (const type of ['click', 'pointerover', 'focusin']) document.addEventListener(type, (e) => {
  const b = e.target.closest?.('.buffs [data-tip]');
  if (b) b.closest('.buffs').querySelector('em').textContent = b.dataset.tip;
});

// 내 캐릭터가 이 일정에 이미 신청했으면 그 신청을 바꾸는 버튼이 됩니다.
function joinHtml(r, cls = '') {
  const live = endAt(r) > Date.now();
  const done = r.signups.some((s) => isMe(s.name) && !s.away);
  return `<button class="pill ${done ? '' : 'gold'} ${cls}" type="button" data-act="join" data-id="${r.id}" ${live ? '' : 'disabled'}>${!live ? '끝난 일정' : done ? '내 신청 변경' : '신청하기'}</button>`;
}
const fixedTag = (r) => (r.confirmed ? '<span class="tag">확정</span>' : '');

// 대기 순서. 자리를 얻었으면 0입니다.
const waitOf = (r, s) => (s.role ? lineup(r)[s.role].wait : headcount(r).over).findIndex((x) => x.id === s.id) + 1;

// 내 캐릭터의 상태. 확정된 일정에 자리를 얻으면 확정됨, 모집 중인 일정에 신청했으면 신청중.
function mineHtml(r) {
  const s = r.signups.find((x) => isMe(x.name));
  if (!s || s.away) return '';
  const n = waitOf(r, s);
  return (r.confirmed && n ? '' : `<span class="tag ok">${r.confirmed ? '확정됨' : '신청중'}</span>`) + (n ? `<span class="tag">대기 ${n}번</span>` : '');
}

function drawMe() {
  $('my').innerHTML = me
    ? `<button class="name" type="button" data-act="me" aria-label="내 캐릭터 ${esc(me.name)}, 바꾸기">${icon(me.classId)}<b style="color:${CLASSES[me.classId].color}">${esc(me.name)}</b></button><button class="out" type="button" data-act="logout">로그아웃</button>`
    : '<button class="pill" type="button" data-act="me">내 캐릭터 검색</button>';
}

// 이번 주(목~수) 일정 전체를 확정된 레이드와 모집중인 레이드로 나눠 보여 줍니다.
function drawNext() {
  const now = Date.now();
  const list = S.raids.filter((r) => weekOf(r.date) === weekOf(todayKst()) || (startAt(r) <= now && endAt(r) > now))
    .sort((a, b) => (endAt(a) <= now) - (endAt(b) <= now) || startAt(a) - startAt(b)); // 끝난 일정은 뒤에
  const row = (r) => {
    const l = lineup(r);
    return `<div class="line ${r.raid} ${endAt(r) > now ? '' : 'past'}"><button class="info" type="button" data-act="show" data-id="${r.id}">
      <span class="when"><b>${dayText(r.date)}</b> <span class="num">${span(r)}</span>${mineHtml(r)}</span>
      <span class="what"><b>${RAIDS[r.raid].name} ${RAIDS[r.raid].size}인</b>${r.leader ? ` <span>공대장 ${esc(r.leader)}</span>` : ''}</span>
      <span class="count">${totalHtml(r, '전체 ')} <span class="num">${Object.entries(ROLES).map(([k, name]) => `${name} ${l[k].in.length}/${l[k].slots}`).join(' ')}</span></span></button>${joinHtml(r)}</div>`;
  };
  const part = (title, raids) => `<section class="next"><h2>${title}</h2><div>${raids.map(row).join('')
    || `<p>${esc(S.error) || (S.loaded ? `이번 주에 ${title}가 없습니다.` : '일정을 불러오는 중입니다.')}</p>`}</div></section>`;
  $('next').innerHTML = `<p class="wk">이번 주 레이드 <span>${weekText(todayKst())}</span></p>`
    + part('확정된 레이드', list.filter((r) => r.confirmed)) + part('모집중인 레이드', list.filter((r) => !r.confirmed));
}

function drawCalendar() {
  const [y, m] = S.month.split('-').map(Number);
  $('month').textContent = `${y}년 ${m}월`;
  $('filter').innerHTML = [['all', '전체'], ...Object.entries(RAIDS).map(([k, r]) => [k, `${r.name} ${r.size}인`])]
    .map(([k, t]) => `<button type="button" data-act="filter" data-id="${k}" aria-pressed="${S.filter === k}">${t}</button>`).join('');
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const count = Math.ceil((lead + new Date(Date.UTC(y, m, 0)).getUTCDate()) / 7) * 7;
  const today = todayKst();
  let h = `<div class="week">${WEEK.map((w) => `<span>${w}</span>`).join('')}</div><div class="days">`;
  for (let i = 0; i < count; i++) {
    const date = new Date(Date.UTC(y, m - 1, 1 - lead + i)).toISOString().slice(0, 10);
    const list = shown().filter((r) => r.date === date).sort((a, b) => startAt(a) - startAt(b));
    const cls = [date.slice(0, 7) !== S.month && 'out', date === today && 'now', date < today && 'past'].filter(Boolean).join(' ');
    h += `<button type="button" class="day ${cls}" data-act="day" data-id="${date}" aria-pressed="${date === S.day}" aria-label="${dayText(date)}, 일정 ${list.length}개">
      <span class="num">${Number(date.slice(8))}</span>${list.map((r) => `<span class="ev ${r.raid}"><b>${RAIDS[r.raid].name}</b><span class="num">${r.start}</span> ${totalHtml(r)}${r.confirmed ? ' <em>확정</em>' : ''}</span>`).join('')}</button>`;
  }
  $('cal').innerHTML = h + '</div>';
}

function whoHtml(r, s, wait, live) {
  const c = CLASSES[s.classId];
  const own = me && isMine(s.id);
  const pick = S.admin && s.specs && !s.away;
  return `<div class="who ${wait ? 'wait' : ''} ${s.role && !s.away ? '' : 'unset'}">${icon(s.classId)}<div><b style="color:${c.color}">${esc(s.name)}</b>
    <small>${esc(s.spec || s.specs.join('/'))} ${c.name}${s.level ? ` · ${s.level}레벨` : ''}${s.note ? ` · ${esc(s.note)}` : ''}</small></div>
    ${wait ? `<em>대기 ${wait}</em>` : ''}${live && pick ? `<button type="button" class="${s.role ? '' : 'pick'}" data-act="pick" data-id="${r.id}" data-sid="${s.id}">${s.role ? '확정 변경' : '특성 확정'}</button>` : ''}${live && (own || (S.admin && !pick)) ? `<button type="button" data-act="edit" data-id="${r.id}" data-sid="${s.id}">${own ? '내 신청 변경' : '변경'}</button>` : ''}</div>`;
}

function raidHtml(r) {
  const live = endAt(r) > Date.now();
  const hours = (endAt(r) - startAt(r)) / 36e5;
  const l = lineup(r);
  const { open, over } = headcount(r);
  const away = r.signups.filter((s) => s.away);
  return `<article class="raid ${r.raid}"><div class="title"><h3>${RAIDS[r.raid].name} <small>${RAIDS[r.raid].size}인</small>${fixedTag(r)}</h3>${totalHtml(r, '전체 ')}</div>
    <div class="when num">${span(r)} <small>${Math.floor(hours) ? Math.floor(hours) + '시간' : ''} ${hours % 1 ? Math.round((hours % 1) * 60) + '분' : ''}</small></div>
    ${r.leader ? `<p class="memo">공대장 <b>${esc(r.leader)}</b></p>` : ''}${r.note ? `<p class="memo">${esc(r.note)}</p>` : ''}${rolesHtml(r)}${wantedHtml(r)}${buffsHtml(r)}
    ${joinHtml(r, 'go')}${S.admin && live ? `<button class="pill go" type="button" data-act="${r.confirmed ? 'release' : 'confirm'}" data-id="${r.id}">${r.confirmed ? '확정 취소' : '이 일정으로 확정'}</button>` : ''}
    ${Object.entries(ROLES).map(([k, name]) => {
      const { slots, in: got, wait } = l[k];
      return `<section class="role"><h4>${name}<span class="num">${got.length}/${slots}</span></h4>
        ${got.map((s) => whoHtml(r, s, 0, live)).join('')}${slots > got.length ? `<div class="open">${slots - got.length}자리 남음</div>` : ''}
        ${wait.map((s, i) => whoHtml(r, s, i + 1, live)).join('')}</section>`;
    }).join('')}
    ${open.length + over.length ? `<section class="role"><h4>특성 미확정<span class="num">${open.length + over.length}명</span></h4>
      ${open.map((s) => whoHtml(r, s, 0, live)).join('')}${over.map((s, i) => whoHtml(r, s, i + 1, live)).join('')}
      <p class="hint">운영진이 특성을 하나 확정하면 역할 자리를 얻습니다.</p></section>` : ''}
    ${away.length ? `<section class="role"><h4>다른 일정에 확정<span class="num">${away.length}명</span></h4>${away.map((s) => whoHtml(r, s, 0, live)).join('')}</section>` : ''}
    <div class="tools"><button class="pill" type="button" data-act="share" data-id="${r.id}">일정 공유하기</button><button class="pill" type="button" data-act="link" data-id="${r.id}">링크 복사</button>${S.admin ? `<button class="pill" type="button" data-act="raid" data-id="${r.id}">일정 수정</button><button class="pill" type="button" data-act="copy" data-id="${r.id}">일정 복사</button>` : ''}</div></article>`;
}

function drawPanel() {
  const list = shown().filter((r) => r.date === S.day).sort((a, b) => startAt(a) - startAt(b));
  $('panel').innerHTML = `<p class="date">${dayText(S.day)}</p>` + (list.length ? list.map(raidHtml).join('')
    : `<div class="empty">${esc(S.error) || (S.loaded ? '이 날은 일정이 없습니다.' : '일정을 불러오는 중입니다.')}${S.loaded && S.day >= todayKst() ? '<br><button class="pill" type="button" data-act="raid">이 날짜에 일정 만들기</button>' : ''}</div>`);
}

// 디스코드나 카톡에 붙여 넣을 일정과 명단
function rosterText(r) {
  const l = lineup(r);
  const { total, size, open, over } = headcount(r);
  const line = (s) => `- ${s.name} (${s.spec || s.specs.join('/')} ${CLASSES[s.classId].name})${s.note ? ` ${s.note}` : ''}`;
  const part = (title, list) => (list.length ? ['', title, ...list.map(line)] : []);
  const wanted = wantedOf(r).filter((w) => w.left);
  return [
    `[${RAIDS[r.raid].name} ${size}인${r.confirmed ? ' 일정 확정' : ''}] ${dayText(r.date)} ${span(r)}`,
    ...(r.leader ? [`공대장: ${r.leader}`] : []),
    `전체 ${total}/${size}`,
    ...(r.note ? [r.note] : []),
    ...Object.entries(ROLES).flatMap(([k, name]) => ['', `${name} ${l[k].in.length}/${l[k].slots}`, ...l[k].in.map(line)]),
    ...part('특성 미확정', open),
    ...part('대기', [...Object.values(l).flatMap((x) => x.wait), ...over]),
    ...(wanted.length ? ['', `구하는 특성: ${wanted.map((w) => `${w.spec} ${CLASSES[w.classId].name} ${w.left}명`).join(', ')}`] : []),
    '', `신청: ${raidUrl(r.id)}`,
  ].join('\n');
}
const raidUrl = (id) => location.href.split('#')[0] + '#raid-' + id;

let drawn = '';
function draw() {
  $('new').textContent = S.admin ? '일정 만들기' : '일정 관리';
  drawMe(); drawNext(); drawCalendar(); drawPanel();
  drawn = JSON.stringify(S.raids);
}

async function load() {
  try {
    S.raids = markAway((await store.list()).filter((r) => Object.hasOwn(RAIDS, r.raid)));
    S.error = '';
    S.loaded = true;
  } catch (e) {
    S.error = e.message;
  }
  if (S.error || JSON.stringify(S.raids) !== drawn) draw();
}

function show(id) {
  const r = S.raids.find((x) => x.id === id);
  if (!r) return;
  S.filter = 'all'; S.day = r.date; S.month = r.date.slice(0, 7);
  draw();
  $(matchMedia('(max-width:1100px)').matches ? 'panel' : 'schedule').scrollIntoView();
}

let toastTimer;
function toast(t) {
  $('toast').textContent = t;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3500);
}

// ---------- 창 ----------
const dlg = $('dlg');
function openDialog(html, onSubmit) {
  dlg.innerHTML = `<form novalidate>${html}</form>`;
  const form = dlg.firstChild;
  const msg = form.querySelector('.end').previousElementSibling;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    msg.className = 'msg';
    msg.textContent = '';
    try { await onSubmit(); } catch (err) {
      msg.className = 'msg bad';
      msg.textContent = err.message;
    }
    btn.disabled = false;
  };
  form.querySelector('[data-close]').onclick = () => dlg.close();
  if (dlg.open) dlg.close();
  dlg.showModal();
  return form;
}
const ending = (submit, remove) => `<p class="msg" role="alert"></p><div class="end">${remove ? `<button class="pill bad" type="button" data-del style="margin-right:auto">${remove}</button>` : ''}
  <button class="pill" type="button" data-close>닫기</button><button class="pill gold" type="submit">${submit}</button></div>`;

// 지우기는 두 번 눌러야 실행됩니다.
function armDelete(form, run) {
  const btn = form.querySelector('[data-del]');
  if (!btn) return;
  btn.onclick = async () => {
    if (!btn.dataset.armed) {
      btn.dataset.armed = 1;
      btn.textContent = '한 번 더 누르면 실행';
      return;
    }
    try { await run(); dlg.close(); await load(); } catch (e) { toast(e.message); }
  };
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 권한이 없으면 예전 방식으로 복사합니다. */ }
  const box = document.createElement('textarea');
  box.value = text;
  (dlg.open ? dlg : document.body).append(box);
  box.select();
  const ok = document.execCommand('copy');
  box.remove();
  return ok;
}
const pasteText = `일정을 복사했습니다. 디스코드나 카톡에 ${matchMedia('(pointer:coarse)').matches ? '길게 눌러 ' : 'Ctrl+V로 '}붙여 넣으세요.`;

// 복사가 막힌 브라우저에서는 직접 골라 복사하게 보여 줍니다.
function textDialog(text) {
  const form = openDialog(`<h2 id="dlgt">일정 공유하기</h2><p class="sub">아래 내용을 복사해 붙여 넣으세요.</p><textarea rows="14" readonly>${esc(text)}</textarea><p class="msg"></p><div class="end"><button class="pill" type="button" data-close>닫기</button></div>`, () => {});
  form.querySelector('textarea').select();
}

// 한 번 확인하면 새로고침할 때까지 일정 만들기, 수정, 복사, 특성 확정 버튼이 보입니다.
function loginDialog(then) {
  const form = openDialog(`<h2 id="dlgt">일정 관리</h2><p class="sub">운영진 암호를 넣으면 일정을 만들고 고치거나 확정할 수 있습니다.</p>
    <label class="f"><span>운영진 암호</span><input id="pw" type="password" autocomplete="current-password" required></label>${ending('확인')}`, async () => {
    session.password = form.querySelector('#pw').value;
    try { await store.login(); } catch (e) { session.password = ''; throw e; }
    S.admin = true;
    dlg.close();
    draw();
    then();
  });
}

// from이 있으면 그 일정의 내용을 다음 같은 요일로 채운 새 일정을 엽니다. 신청은 복사하지 않습니다.
function raidDialog(id, from) {
  if (!S.admin) return loginDialog(() => raidDialog(id, from));
  const old = S.raids.find((r) => r.id === id);
  const source = S.raids.find((r) => r.id === from);
  const v = source ? { ...structuredClone(source), date: weekly(source.date, MAX_REPEAT).slice(1).find((d) => d >= todayKst()) || todayKst() } : old ? structuredClone(old) : { raid: 'barrow', date: S.day < todayKst() ? todayKst() : S.day, start: '21:00', end: '00:00', slots: { ...RAIDS.barrow.slots }, wanted: [], note: '' };
  if (!old) v.leader = me?.name || v.leader;
  const wanted = new Map();
  for (const k of v.wanted || []) wanted.set(k, (wanted.get(k) || 0) + 1);
  const form = openDialog(`<h2 id="dlgt">${old ? '일정 수정' : source ? '일정 복사' : '일정 만들기'}</h2><p class="sub">종료가 시작보다 이르면 다음 날 끝나는 것으로 저장합니다.${source ? ' 신청 명단은 복사하지 않습니다.' : ''}</p>
    <fieldset><legend>레이드</legend><div class="opts two" id="fraid">${Object.entries(RAIDS).map(([k, r]) => `<button type="button" data-v="${k}">${r.name} ${r.size}인</button>`).join('')}</div></fieldset>
    <div class="row" style="margin-bottom:20px"><label class="f"><span>날짜</span><input id="fdate" type="date" value="${v.date}"></label>
      <label class="f"><span>시작 (24시간)</span><input id="fstart" class="num" inputmode="numeric" maxlength="5" placeholder="21:00" value="${v.start}"></label>
      <label class="f"><span>종료 (24시간)</span><input id="fend" class="num" inputmode="numeric" maxlength="5" placeholder="00:00" value="${v.end}"></label></div>
    <div class="f"><label for="flead">${old ? '공대장 캐릭터 이름' : '공대장 (내 캐릭터 이름)'}</label><input id="flead" maxlength="40" autocomplete="off" placeholder="예: 새벽 방패" value="${esc(v.leader)}"><div class="sug" id="fsug"></div><p class="msg bad" id="finfo" role="alert" hidden></p></div>${old ? '' : manualHtml}
    ${old ? '' : `<label class="f"><span>매주 반복</span><select id="frepeat">${Array.from({ length: MAX_REPEAT }, (_, i) => `<option value="${i + 1}">${i ? `매주 같은 요일, 모두 ${i + 1}번` : '반복 안 함'}</option>`).join('')}</select></label><p class="msg under" id="funtil"></p>`}
    <fieldset><legend>역할별 인원</legend><div class="row">${Object.entries(ROLES).map(([k, n]) => `<label class="f"><span>${n}</span><input id="f${k}" class="num" type="number" min="0" max="20" inputmode="numeric" value="${v.slots[k]}"></label>`).join('')}</div><p class="msg" id="fsum"></p></fieldset>
    <fieldset><legend>구하는 특성 (선택)</legend><div class="specs" id="fwant">${Object.entries(CLASSES).map(([k, c]) => `<div style="--c:${c.color}"><span>${icon(k)}${c.name}</span>${Object.keys(c.specs).map((n) => `<button type="button" data-v="${k}:${n}" aria-label="${n} ${c.name}" aria-pressed="${wanted.has(`${k}:${n}`)}">${n}</button>`).join('')}</div>`).join('')}</div><div class="need" id="fneed"></div></fieldset>
    <label class="f"><span>안내 (선택)</span><input id="fnote" maxlength="200" placeholder="모이는 곳, 준비물 등" value="${esc(v.note)}"></label>${ending(old ? '저장' : '일정 만들기', old && '일정 삭제')}`, async () => {
    if (!old) await findLead();
    const { id: saved } = await store.saveRaid({ raid: v.raid, date: q('fdate').value, start: q('fstart').value, end: q('fend').value, leader: old ? q('flead').value : lead.name, slots: counts(), wanted: [...wanted].flatMap(([k, n]) => Array(n).fill(k)), note: q('fnote').value, ...(!old && { repeat: Number(q('frepeat').value) }) }, old?.id);
    const times = old ? 1 : Number(q('frepeat').value);
    dlg.close();
    await load();
    show(saved);
    if (old) return toast('일정을 저장했습니다.');
    // 만든 사람은 넣은 이름으로 로그인되고, 그 일정의 참가 신청으로 바로 이어집니다.
    if (!isMe(lead.name)) setMe(asMe(lead));
    const done = times > 1 ? `매주 일정 ${times}개를 만들었습니다.` : '일정을 만들었습니다.';
    const made = S.raids.find((r) => r.id === saved);
    if (!made || endAt(made) < Date.now()) return toast(done);
    signDialog(saved, null, null, null, `${done} 이어서 ${times > 1 ? '첫 일정에 ' : ''}참가 신청을 하세요.`);
  });
  // 공대장으로 넣은 이름을 전투정보실에서 찾습니다. 찾지 못하면 직업을 직접 고르게 합니다.
  let lead = me;
  const leadInfo = (text) => { q('finfo').hidden = !text; q('finfo').textContent = text; q('smanual').hidden = !text; };
  async function findLead() {
    const name = q('flead').value;
    if (!slugOf(name)) throw new Error('공대장 캐릭터 이름을 입력하세요.');
    if (lead && slugOf(lead.name) === slugOf(name)) return;
    try { lead = await findChar(name); } catch (e) {
      leadInfo(e.message);
      q('flead').scrollIntoView({ block: 'center' });
      throw new Error('공대장 캐릭터를 확인하세요.');
    }
  }
  if (!old) {
    form.querySelector('#flead').addEventListener('input', () => leadInfo(''));
    form.querySelector('#scls').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      lead = byHand(q('flead').value, b);
      q('finfo').hidden = true;
    };
  }
  const q = (x) => form.querySelector('#' + x);
  const counts = () => Object.fromEntries(Object.keys(ROLES).map((k) => [k, q('f' + k).value === '' ? NaN : Number(q('f' + k).value)]));
  const sum = () => {
    for (const b of q('fraid').children) b.setAttribute('aria-pressed', b.dataset.v === v.raid);
    const n = Object.values(counts()).reduce((a, b) => a + (b || 0), 0);
    const { size } = RAIDS[v.raid];
    q('fsum').className = 'msg ' + (n === size ? 'ok' : 'bad');
    q('fsum').textContent = `합계 ${n}/${size}명${n < size ? `, ${size - n}명 더 필요합니다.` : n > size ? `, ${n - size}명 많습니다.` : ''}`;
  };
  q('fraid').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || b.dataset.v === v.raid) return;
    v.raid = b.dataset.v;
    for (const k of Object.keys(ROLES)) q('f' + k).value = RAIDS[v.raid].slots[k];
    sum();
  };
  q('fwant').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (!wanted.delete(b.dataset.v)) wanted.set(b.dataset.v, 1);
    needs();
  };
  // 고른 특성마다 몇 명을 구하는지 정합니다.
  const needs = () => {
    for (const b of q('fwant').querySelectorAll('button')) b.setAttribute('aria-pressed', wanted.has(b.dataset.v));
    q('fneed').innerHTML = [...wanted].map(([k, n]) => {
      const [classId, spec] = k.split(':');
      const name = `${spec} ${CLASSES[classId].name}`;
      return `<div style="--c:${CLASSES[classId].color}">${icon(classId)}<span>${name}</span><button type="button" data-k="${k}" data-n="-1" aria-label="${name} 한 명 줄이기">−</button><b class="num">${n}명</b><button type="button" data-k="${k}" data-n="1" aria-label="${name} 한 명 늘리기" ${n >= 9 ? 'disabled' : ''}>+</button></div>`;
    }).join('');
  };
  q('fneed').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const { k, n } = b.dataset;
    const next = wanted.get(k) + Number(n);
    if (next) wanted.set(k, next); else wanted.delete(k);
    needs();
    q('fneed').querySelector(`[data-k="${k}"][data-n="${n}"]:not(:disabled)`)?.focus();
  };
  needs();
  const until = () => {
    if (old) return;
    const last = q('fdate').value && weekly(q('fdate').value, q('frepeat').value).at(-1);
    q('funtil').textContent = last && q('frepeat').value > 1 ? `${dayText(last)}까지 만듭니다. 만든 뒤에는 일정마다 따로 고치고 지웁니다.` : '';
  };
  suggest(q('flead'), q('fsug'), (c) => { q('flead').value = c.name; q('fsug').innerHTML = ''; if (!old) leadInfo(''); });
  form.addEventListener('input', until);
  form.addEventListener('input', sum);
  for (const x of ['fstart', 'fend']) q(x).onblur = () => { q(x).value = parseTime(q(x).value) || q(x).value; };
  armDelete(form, () => store.deleteRaid(old.id));
  sum();
}

// 여러 특성으로 신청한 사람의 특성 하나를 운영진이 확정합니다.
function pickDialog(raidId, sid) {
  const raid = S.raids.find((r) => r.id === raidId);
  const s = raid?.signups.find((x) => x.id === sid);
  if (!s?.specs) return;
  const c = CLASSES[s.classId];
  const v = { spec: s.spec, role: s.role };
  const form = openDialog(`<h2 id="dlgt">특성 확정</h2><p class="sub"><b style="color:${c.color}">${esc(s.name)}</b> ${c.name}${s.note ? `, ${esc(s.note)}` : ''}</p>
    <fieldset><legend>신청한 특성</legend><div class="opts" id="pspec">${s.specs.map((n) => `<button type="button" data-v="${n}" style="--c:${c.color}">${n}</button>`).join('')}${s.role ? '<button type="button" data-v="">미확정</button>' : ''}</div></fieldset>
    <fieldset id="proles"><legend>맡을 역할</legend><div class="opts" id="prole">${Object.entries(ROLES).map(([k, n]) => `<button type="button" data-v="${k}">${n}</button>`).join('')}</div><p class="msg" id="pslot"></p></fieldset>${ending(s.role ? '저장' : '확정', '신청 취소')}`, async () => {
    if (!v.spec && !s.role) throw new Error('확정할 특성을 고르세요.');
    await store.pickSignup(raidId, sid, v);
    dlg.close();
    await load();
    toast(v.spec ? `${s.name}: ${v.spec} ${ROLES[v.role]}로 확정했습니다.` : '확정을 풀었습니다.');
  });
  const q = (x) => form.querySelector('#' + x);
  const paint = () => {
    for (const b of q('pspec').children) b.setAttribute('aria-pressed', b.dataset.v === (v.spec ?? (s.role ? '' : null)));
    for (const b of q('prole').children) b.setAttribute('aria-pressed', b.dataset.v === v.role);
    q('proles').hidden = !v.spec;
    const l = v.role && v.role !== s.role && lineup(raid)[v.role];
    q('pslot').textContent = !l ? '' : l.in.length < l.slots ? `${ROLES[v.role]} ${l.slots - l.in.length}자리 남음` : `${ROLES[v.role]} 자리가 찼습니다. 확정하면 대기로 들어갑니다.`;
  };
  const choose = (box, fn) => { q(box).onclick = (e) => { const b = e.target.closest('button'); if (b) { fn(b.dataset.v); paint(); } }; };
  choose('pspec', (n) => { v.spec = n || null; v.role = n ? c.specs[n] : null; });
  choose('prole', (k) => { v.role = k; });
  armDelete(form, async () => { await store.deleteSignup(raidId, sid); toast('신청을 취소했습니다.'); });
  paint();
}

// 이름을 치는 동안 길드원 중에서 비슷한 이름을 보여 줍니다.
function suggest(input, box, onPick) {
  input.addEventListener('input', () => {
    const s = slugOf(input.value);
    const list = s ? guild.filter((c) => slugOf(c.name).includes(s)).slice(0, 6) : [];
    box.innerHTML = list.map((c, i) => `<button type="button" style="--c:${CLASSES[c.classId].color}" data-i="${i}">${esc(c.name)}</button>`).join('');
    box.onclick = (e) => { const b = e.target.closest('button'); if (b) onPick(list[b.dataset.i]); };
  });
}

const charHtml = (c, more = '') => `<div class="who">${icon(c.classId)}<div><b style="color:${CLASSES[c.classId].color}">${esc(c.name)}</b>
  <small>${[CLASSES[c.classId].name, c.level && `${c.level}레벨`, c.guild && `&lt;${esc(c.guild)}&gt;`].filter(Boolean).join(' · ')}</small></div>${more}</div>`;

// 전투정보실에서 캐릭터를 찾습니다. 응답이 없어도 길드원이면 길드 현황판의 정보를 씁니다.
async function findChar(name) {
  try {
    const c = await store.character(name);
    if (!Object.hasOwn(CLASSES, c.classId)) throw new Error('직업을 읽지 못했습니다.');
    return c;
  } catch (e) {
    const known = guild.find((c) => slugOf(c.name) === slugOf(name));
    if (known) return known;
    throw e;
  }
}
const manualHtml = `<fieldset id="smanual" hidden><legend>검색되지 않으면 직업을 직접 고르세요.</legend><div class="opts" id="scls">${Object.entries(CLASSES).map(([k, x]) => `<button type="button" data-v="${k}" style="--c:${x.color}">${icon(k)}${x.name}</button>`).join('')}</div></fieldset>`;
const byHand = (name, btn) => {
  for (const b of btn.parentNode.children) b.setAttribute('aria-pressed', b === btn);
  return { name: name.replace(/\s+/g, ' ').trim(), classId: Number(btn.dataset.v) };
};
const asMe = ({ name, classId, level, spec }) =>
  ({ name, classId, level: level ?? null, specs: spec ? [spec] : [], role: spec ? CLASSES[classId].specs[spec] : null });

// 내 캐릭터 검색 창. 찾은 캐릭터는 내 캐릭터로 저장하고 then에 넘깁니다.
// 운영진이 다른 사람의 신청을 고칠 때(other)는 내 캐릭터로 저장하지 않습니다.
function charDialog(submit, then, other) {
  let c = null;
  let asked = 0;
  const form = openDialog(`<h2 id="dlgt">${other ? '캐릭터 변경' : '내 캐릭터 검색'}</h2><p class="sub">전투정보실에서 찾습니다. 이름과 성을 모두 입력하세요.</p>
    <div class="f"><label for="sname">캐릭터 이름</label>
      <div class="look"><input id="sname" maxlength="40" autocomplete="off" placeholder="예: 새벽 방패"><button class="pill" type="button" id="slook">검색</button></div>
      <div class="sug" id="ssug"></div><p class="msg" id="sinfo" role="status"></p></div>
    <div class="char" id="schar" hidden></div>
    ${manualHtml}${ending(submit)}`, () => {
    const found = asMe(c);
    dlg.close();
    if (!other) setMe(found);
    then(found);
  });
  const q = (x) => form.querySelector('#' + x);
  const paint = (found, text = '', bad = false) => {
    c = found;
    q('schar').hidden = !c;
    q('schar').innerHTML = c ? charHtml(c) : '';
    q('sinfo').className = 'msg ' + (bad ? 'bad' : '');
    q('sinfo').textContent = text;
    form.querySelector('[type=submit]').disabled = !c;
  };
  async function look() {
    const name = q('sname').value;
    if (!slugOf(name)) return paint(null, '캐릭터 이름을 입력하세요.', true);
    const n = ++asked;
    q('ssug').innerHTML = '';
    q('smanual').hidden = true;
    paint(null, '전투정보실에서 찾는 중입니다.');
    try {
      const got = await findChar(name);
      if (n !== asked) return;
      q('sname').value = got.name;
      paint(got);
    } catch (e) {
      if (n !== asked) return;
      paint(null, e.message, true);
      q('smanual').hidden = false;
    }
  }
  q('slook').onclick = look;
  q('sname').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); look(); } };
  suggest(q('sname'), q('ssug'), (m) => { q('sname').value = m.name; look(); });
  q('sname').addEventListener('input', () => { asked++; q('smanual').hidden = true; paint(null); });
  q('scls').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) paint(byHand(q('sname').value, b));
  };
  paint(null);
}

// 신청 창. char가 있으면 그 캐릭터로 바꿔서 열고, intro는 제목 아래에 보여 줍니다.
function signDialog(raidId, sid, want, char, intro) {
  const raid = S.raids.find((r) => r.id === raidId);
  const old = raid?.signups.find((s) => s.id === sid);
  if (!raid || (sid && !old)) return;
  const who = char || old || me;
  if (!who) return charDialog('이 캐릭터로 신청하기', (c) => signDialog(raidId, sid, want, c));
  const lock = (!old || char) && lockedBy(S.raids, raid, slugOf(who.name));
  if (lock) return lockDialog(lock, who, intro);
  const other = old && !isMine(sid);
  const c = CLASSES[who.classId];
  const v = { name: who.name, classId: who.classId, level: who.level, specs: who.specs || (who.spec ? [who.spec] : []), role: who.role };
  const [wantClass, wantSpec] = (want || '').split(':');
  if (Number(wantClass) === who.classId) Object.assign(v, { specs: [wantSpec], role: c.specs[wantSpec] });
  const form = openDialog(`<h2 id="dlgt">${old ? '신청 변경' : '참가 신청'}</h2><p class="sub">${RAIDS[raid.raid].name}, ${dayText(raid.date)} ${span(raid)}</p>${intro ? `<p class="msg ok under">${intro}</p>` : ''}
    <div class="char">${charHtml(who, '<button type="button" id="schange">캐릭터 변경</button>')}</div>${wantClass && Number(wantClass) !== who.classId ? `<p class="msg under">${wantSpec} ${CLASSES[wantClass].name}로 신청하려면 캐릭터를 변경하세요.</p>` : ''}
    <fieldset><legend>특성 (여러 개 고를 수 있습니다)</legend><div class="opts" id="sspec">${Object.keys(c.specs).map((n) => `<button type="button" data-v="${n}">${n}</button>`).join('')}</div><p class="msg" id="sopen"></p></fieldset>
    <fieldset id="sroles"><legend>맡을 역할</legend><div class="opts" id="srole">${Object.entries(ROLES).map(([k, n]) => `<button type="button" data-v="${k}">${n}</button>`).join('')}</div><p class="msg" id="sslot"></p></fieldset>
    <label class="f"><span>메모 (선택)</span><input id="snote" maxlength="60" placeholder="21:30 도착, 다른 역할 가능 등" value="${esc(old?.note)}"></label>${ending(old ? '저장' : '신청하기', old && '신청 취소')}`, async () => {
    const { id } = await store.saveSignup(raidId, { ...v, note: q('snote').value }, sid);
    if (isMe(v.name)) setMe({ ...me, specs: v.specs, role: v.role });
    dlg.close();
    await load();
    const r = S.raids.find((x) => x.id === raidId);
    const role = r?.signups.find((x) => x.id === id)?.role;
    const waiting = role && lineup(r)[role].wait.findIndex((x) => x.id === id) + 1;
    toast(r && !role ? '신청했습니다. 운영진이 특성을 확정하면 자리를 얻습니다.' : waiting ? `${ROLES[role]} 대기 ${waiting}번입니다. 자리가 나면 자동으로 올라갑니다.` : old ? '신청을 바꿨습니다.' : '참가 신청을 마쳤습니다.');
  });
  const q = (x) => form.querySelector('#' + x);
  const mark = (box, ...vals) => { for (const b of q(box).children) b.setAttribute('aria-pressed', vals.includes(b.dataset.v)); };
  function paint() {
    mark('sspec', ...v.specs);
    mark('srole', v.role);
    const many = v.specs.length > 1;
    const kept = many && old?.role && slugOf(old.name) === slugOf(v.name) && old.specs?.length === v.specs.length && old.specs.every((n) => v.specs.includes(n));
    q('sroles').hidden = many;
    q('sopen').textContent = kept ? `운영진이 ${old.spec} ${ROLES[old.role]}로 확정했습니다. 캐릭터나 특성을 바꾸면 다시 확정받아야 합니다.`
      : many ? '운영진이 하나를 확정할 때까지 전체 인원에만 들어갑니다.' : '';
    const l = v.role && lineup({ ...raid, signups: raid.signups.filter((s) => s.id !== sid) })[v.role];
    const keeps = old?.role === v.role && !lineup(raid)[v.role]?.wait.some((s) => s.id === sid);
    q('sslot').textContent = !l || keeps ? '' : l.in.length < l.slots ? `${ROLES[v.role]} ${l.slots - l.in.length}자리 남음` : `${ROLES[v.role]} 자리가 찼습니다. 대기로 신청됩니다.`;
  }
  const choose = (box, fn) => { q(box).onclick = (e) => { const b = e.target.closest('button'); if (b) { fn(b.dataset.v); paint(); } }; };
  choose('sspec', (n) => { v.specs = v.specs.includes(n) ? v.specs.filter((x) => x !== n) : [...v.specs, n]; v.role = v.specs.length === 1 ? c.specs[v.specs[0]] : null; });
  choose('srole', (k) => { v.role = k; });
  q('schange').onclick = () => charDialog('이 캐릭터로 변경', (x) => signDialog(raidId, sid, want, x), other);
  armDelete(form, async () => { await store.deleteSignup(raidId, sid); toast('신청을 취소했습니다.'); });
  paint();
}

// 같은 주, 같은 레이드에 이미 확정된 캐릭터에게 그 일정을 알려 줍니다.
function lockDialog(r, who, intro) {
  const size = RAIDS[r.raid].size;
  openDialog(`<h2 id="dlgt">이미 확정된 ${size}인 일정이 있습니다</h2>${intro ? `<p class="msg ok">${intro.split('. ')[0]}.</p>` : ''}
    <p class="sub">${esc(who.name)} 캐릭터는 같은 주에 아래 ${size}인 일정이 확정되어 있어, 다른 ${size}인 일정에 신청할 수 없습니다.</p>
    <p class="keep"><b class="num">${dayText(r.date)} ${span(r)}</b><small>${RAIDS[r.raid].name} ${size}인 · 공대장 ${esc(r.leader)}</small></p>${ending('확정된 일정 보기')}`, () => { dlg.close(); show(r.id); });
}

// ---------- 일정 확정 ----------
const goneHtml = (list) => `<ul class="gone">${list.map((r) => `<li><b class="num">${dayText(r.date)} ${span(r)}</b><small>신청 ${r.signups.length}명</small></li>`).join('')}</ul>`;

// 하나를 확정하면 같은 공대장이 그 주(목~수)에 만든 같은 레이드의 다른 일정은 제거됩니다.
function confirmDialog(id, warning = '') {
  const r = S.raids.find((x) => x.id === id);
  if (!r) return toast('일정을 찾을 수 없습니다.');
  if (!r.leader) return toast('공대장이 비어 있습니다. 일정 수정에서 먼저 넣어 주세요.');
  const rest = siblings(S.raids, r).sort((a, b) => startAt(a) - startAt(b));
  const name = `${RAIDS[r.raid].name} ${RAIDS[r.raid].size}인`;
  const away = r.signups.filter((s) => s.away);
  const form = openDialog(`<h2 id="dlgt">일정 확정</h2><p class="sub">${name}, ${weekText(r.date)}</p>
    <p class="keep"><b class="num">${dayText(r.date)} ${span(r)}</b><small>공대장 ${esc(r.leader)}</small></p>
    ${rest.length ? `<h3 class="warn">확정하면 ${esc(r.leader)} 공대장의 다른 일정 ${rest.length}개는 제거됩니다</h3>${goneHtml(rest)}<p class="hint">신청 명단도 함께 지워지고 되돌릴 수 없습니다.</p>` : '<p class="hint">제거될 다른 일정은 없습니다.</p>'}
    ${away.length ? `<h3>다른 일정에 이미 확정되어 빠지는 신청자 ${away.length}명</h3><p class="hint">${away.map((s) => esc(s.name)).join(', ')}</p>` : ''}${ending(rest.length ? '확정하고 나머지 제거' : '확정')}`, async () => {
    try { await store.confirmRaid(id, { confirmed: true, removes: rest.map((x) => x.id) }); } catch (e) {
      if (e.status !== 409) throw e;
      await load();
      return confirmDialog(id, e.message);
    }
    await load();
    show(id);
    confirmedDialog(id, rest);
  });
  if (warning) { const m = form.querySelector('.end').previousElementSibling; m.className = 'msg bad'; m.textContent = warning; }
}

function confirmedDialog(id, gone) {
  const r = S.raids.find((x) => x.id === id);
  if (!r) return dlg.close();
  const form = openDialog(`<h2 id="dlgt">일정이 확정되었습니다</h2><p class="sub">${RAIDS[r.raid].name} ${RAIDS[r.raid].size}인, ${dayText(r.date)} ${span(r)}</p>
    ${gone.length ? `<h3>제거된 일정 ${gone.length}개</h3>${goneHtml(gone)}` : ''}${ending('일정 공유하기')}`, async () => {
    const text = rosterText(r);
    if (!(await copy(text))) return textDialog(text);
    const m = form.querySelector('.end').previousElementSibling;
    m.className = 'msg ok';
    m.textContent = pasteText;
  });
}

// ---------- 누르기 ----------
const acts = {
  show: (d) => show(d.id),
  filter: (d) => { S.filter = d.id; draw(); },
  day: (d) => {
    S.day = d.id; S.month = d.id.slice(0, 7);
    draw();
    document.querySelector(`.day[data-id="${d.id}"]`)?.focus({ preventScroll: true });
    if (matchMedia('(max-width:1100px)').matches && shown().some((r) => r.date === d.id)) $('panel').scrollIntoView();
  },
  // 내 캐릭터가 이미 신청한 일정이면 그 신청을 엽니다. 다른 일정에 확정되었으면 신청 창 대신 그 일정을 알려 줍니다.
  join(d) {
    const s = S.raids.find((r) => r.id === d.id)?.signups.find((x) => isMe(x.name) && !x.away);
    if (s && !isMine(s.id) && !S.admin) return toast('이미 신청한 캐릭터입니다. 신청한 기기나 운영진만 바꿀 수 있습니다.');
    signDialog(d.id, s?.id, d.want);
  },
  me: () => charDialog('내 캐릭터로 설정', () => toast(`${me.name}, 내 캐릭터로 설정했습니다.`)),
  logout() { setMe(null); toast('로그아웃했습니다. 신청한 일정은 그대로 남습니다.'); },
  confirm: (d) => confirmDialog(d.id),
  async release(d) {
    try { await store.confirmRaid(d.id, { confirmed: false }); await load(); toast('확정을 취소했습니다.'); } catch (e) { toast(e.message); }
  },
  edit: (d) => signDialog(d.id, d.sid),
  pick: (d) => pickDialog(d.id, d.sid),
  copy: (d) => raidDialog(undefined, d.id),
  async share(d) {
    const text = rosterText(S.raids.find((r) => r.id === d.id));
    if (await copy(text)) toast(pasteText); else textDialog(text);
  },
  raid: (d) => raidDialog(d.id),
  link: async (d) => {
    const url = raidUrl(d.id);
    toast((await copy(url)) ? '이 일정의 링크를 복사했습니다.' : url);
  },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b) acts[b.dataset.act](b.dataset);
});
document.addEventListener('toggle', (e) => {
  if (e.target.matches?.('.buffs')) buffOpen[e.target.open ? 'add' : 'delete'](e.target.dataset.id);
}, true);
const move = (n) => {
  const [y, m] = S.month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  S.month = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  draw();
};
$('prev').onclick = () => move(-1);
$('fwd').onclick = () => move(1);
$('today').onclick = () => acts.day({ id: todayKst() });
$('new').onclick = () => (S.admin ? raidDialog() : loginDialog(() => toast('이제 일정을 만들고 고칠 수 있습니다.')));

$('guild').textContent = config.guild;
$('demo').hidden = !isDemo;
draw();
const fromHash = () => { if (location.hash.startsWith('#raid-')) show(location.hash.slice(6)); };
load().then(() => {
  if (location.hash.startsWith('#raid-')) return fromHash();
  // 처음 열면 가장 가까운 일정을 바로 보여 줍니다.
  const next = S.raids.filter((r) => endAt(r) > Date.now()).sort((a, b) => startAt(a) - startAt(b))[0];
  if (next) { S.day = next.date; S.month = next.date.slice(0, 7); draw(); }
});
addEventListener('hashchange', fromHash);
guildMembers().then((list) => { guild = list; });
setInterval(() => { if (!document.hidden) load(); }, 30_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
