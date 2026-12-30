import config from './config.js';
import { RAIDS, ROLES, CLASSES, endAt, startAt, headcount, lineup, wantedOf, parseTime, slugOf, todayKst } from './rules.js';
import { store, session, local, isDemo, isMine, guildMembers } from './store.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pad = (n) => String(n).padStart(2, '0');
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const dow = (date) => WEEK[new Date(date + 'T00:00:00Z').getUTCDay()];
const dayText = (date) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일 (${dow(date)})`;
const span = (r) => `${r.start} ~ ${r.end <= r.start ? '다음 날 ' : ''}${r.end}`;
const icon = (classId) => `<img src="assets/classes/${CLASSES[classId].icon}.webp" alt="">`;

const S = { raids: [], loaded: false, error: '', filter: 'all', day: todayKst(), month: todayKst().slice(0, 7), admin: isDemo };
let guild = [];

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
    return `<button type="button" class="${w.filled ? 'filled' : ''}" style="--c:${c.color}" data-act="join" data-id="${r.id}" data-want="${w.key}" ${live ? '' : 'disabled'}>${icon(w.classId)}${w.spec} ${c.name}${w.filled ? '<small>신청됨</small>' : ''}</button>`;
  }).join('')}</div></div>`;
}

function drawNext() {
  const r = S.raids.filter((x) => endAt(x) > Date.now()).sort((a, b) => startAt(a) - startAt(b))[0];
  $('next').className = 'next ' + (r ? r.raid : 'none');
  $('next').innerHTML = r
    ? `<div class="l"><span>${startAt(r) <= Date.now() ? '진행 중' : '다음 레이드'}</span><b>${dayText(r.date)}</b></div>
       <div class="r"><div class="what"><b style="color:var(--c)">${RAIDS[r.raid].name}</b><span class="num">${span(r)}</span>${totalHtml(r, '전체 ')}</div>${rolesHtml(r)}
       <button class="pill" type="button" data-act="show" data-id="${r.id}">자세히 보기</button></div>`
    : `<div class="l"><span>다음 레이드</span><b>${S.loaded ? '없음' : '확인 중'}</b></div><div class="r">${esc(S.error) || (S.loaded ? '예정된 일정이 없습니다.' : '일정을 불러오는 중입니다.')}</div>`;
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
      <span class="num">${Number(date.slice(8))}</span>${list.map((r) => `<span class="ev ${r.raid}"><b>${RAIDS[r.raid].name}</b><span class="num">${r.start}</span> ${totalHtml(r)}</span>`).join('')}</button>`;
  }
  $('cal').innerHTML = h + '</div>';
}

function whoHtml(r, s, wait, live) {
  const c = CLASSES[s.classId];
  const own = isMine(s.id);
  const pick = S.admin && s.specs;
  return `<div class="who ${wait ? 'wait' : ''} ${s.role ? '' : 'unset'}">${icon(s.classId)}<div><b style="color:${c.color}">${esc(s.name)}</b>
    <small>${esc(s.spec || s.specs.join('/'))} ${c.name}${s.level ? ` · ${s.level}레벨` : ''}${s.note ? ` · ${esc(s.note)}` : ''}</small></div>
    ${wait ? `<em>대기 ${wait}</em>` : ''}${live && pick ? `<button type="button" class="${s.role ? '' : 'pick'}" data-act="pick" data-id="${r.id}" data-sid="${s.id}">${s.role ? '확정 변경' : '특성 확정'}</button>` : ''}${live && (own || (S.admin && !pick)) ? `<button type="button" data-act="edit" data-id="${r.id}" data-sid="${s.id}">${own ? '내 신청 변경' : '변경'}</button>` : ''}</div>`;
}

function raidHtml(r) {
  const live = endAt(r) > Date.now();
  const hours = (endAt(r) - startAt(r)) / 36e5;
  const l = lineup(r);
  const { open, over } = headcount(r);
  return `<article class="raid ${r.raid}"><div class="title"><h3>${RAIDS[r.raid].name} <small>${RAIDS[r.raid].size}인</small></h3>${totalHtml(r, '전체 ')}</div>
    <div class="when num">${span(r)} <small>${Math.floor(hours) ? Math.floor(hours) + '시간' : ''} ${hours % 1 ? Math.round((hours % 1) * 60) + '분' : ''}</small></div>
    ${r.note ? `<p class="memo">${esc(r.note)}</p>` : ''}${rolesHtml(r)}${wantedHtml(r)}
    <button class="pill gold go" type="button" data-act="join" data-id="${r.id}" ${live ? '' : 'disabled'}>${live ? '참석 신청' : '끝난 일정'}</button>
    ${Object.entries(ROLES).map(([k, name]) => {
      const { slots, in: got, wait } = l[k];
      return `<section class="role"><h4>${name}<span class="num">${got.length}/${slots}</span></h4>
        ${got.map((s) => whoHtml(r, s, 0, live)).join('')}${slots > got.length ? `<div class="open">${slots - got.length}자리 남음</div>` : ''}
        ${wait.map((s, i) => whoHtml(r, s, i + 1, live)).join('')}</section>`;
    }).join('')}
    ${open.length + over.length ? `<section class="role"><h4>특성 미확정<span class="num">${open.length + over.length}명</span></h4>
      ${open.map((s) => whoHtml(r, s, 0, live)).join('')}${over.map((s, i) => whoHtml(r, s, i + 1, live)).join('')}
      <p class="hint">운영진이 특성을 하나 확정하면 역할 자리를 얻습니다.</p></section>` : ''}
    <div class="tools"><button class="pill" type="button" data-act="link" data-id="${r.id}">링크 복사</button>${S.admin ? `<button class="pill" type="button" data-act="raid" data-id="${r.id}">일정 수정</button>` : ''}</div></article>`;
}

function drawPanel() {
  const list = shown().filter((r) => r.date === S.day).sort((a, b) => startAt(a) - startAt(b));
  $('panel').innerHTML = `<p class="date">${dayText(S.day)}</p>` + (list.length ? list.map(raidHtml).join('')
    : `<div class="empty">${esc(S.error) || (S.loaded ? '이 날은 일정이 없습니다.' : '일정을 불러오는 중입니다.')}${S.loaded && S.day >= todayKst() ? '<br><button class="pill" type="button" data-act="raid">이 날짜에 일정 만들기</button>' : ''}</div>`);
}

let drawn = '';
function draw() {
  $('admin').textContent = S.admin ? '운영진 해제' : '운영진';
  $('admin').hidden = isDemo;
  drawNext(); drawCalendar(); drawPanel();
  drawn = JSON.stringify(S.raids);
}

async function load() {
  try {
    S.raids = (await store.list()).filter((r) => Object.hasOwn(RAIDS, r.raid));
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
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 2600);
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

function loginDialog(then) {
  const form = openDialog(`<h2 id="dlgt">운영진 확인</h2><p class="sub">일정을 만들거나 고치려면 운영진 암호가 필요합니다.</p>
    <label class="f"><span>운영진 암호</span><input id="pw" type="password" autocomplete="current-password" required></label>${ending('확인')}`, async () => {
    session.password = form.querySelector('#pw').value;
    try { await store.login(); } catch (e) { session.password = ''; throw e; }
    S.admin = true;
    dlg.close();
    draw();
    then?.();
  });
}

function raidDialog(id) {
  if (!S.admin) return loginDialog(() => raidDialog(id));
  const old = S.raids.find((r) => r.id === id);
  const v = old ? structuredClone(old) : { raid: 'barrow', date: S.day < todayKst() ? todayKst() : S.day, start: '21:00', end: '23:30', slots: { ...RAIDS.barrow.slots }, wanted: [], note: '' };
  const wanted = new Set(v.wanted);
  const form = openDialog(`<h2 id="dlgt">${old ? '일정 수정' : '일정 만들기'}</h2><p class="sub">종료가 시작보다 이르면 다음 날 끝나는 것으로 저장합니다.</p>
    <fieldset><legend>레이드</legend><div class="opts two" id="fraid">${Object.entries(RAIDS).map(([k, r]) => `<button type="button" data-v="${k}">${r.name} ${r.size}인</button>`).join('')}</div></fieldset>
    <div class="row" style="margin-bottom:20px"><label class="f"><span>날짜</span><input id="fdate" type="date" value="${v.date}"></label>
      <label class="f"><span>시작 (24시간)</span><input id="fstart" class="num" inputmode="numeric" maxlength="5" placeholder="21:00" value="${v.start}"></label>
      <label class="f"><span>종료 (24시간)</span><input id="fend" class="num" inputmode="numeric" maxlength="5" placeholder="23:30" value="${v.end}"></label></div>
    <fieldset><legend>역할별 인원</legend><div class="row">${Object.entries(ROLES).map(([k, n]) => `<label class="f"><span>${n}</span><input id="f${k}" class="num" type="number" min="0" max="20" inputmode="numeric" value="${v.slots[k]}"></label>`).join('')}</div><p class="msg" id="fsum"></p></fieldset>
    <fieldset><legend>구하는 특성 (선택)</legend><div class="specs" id="fwant">${Object.entries(CLASSES).map(([k, c]) => `<div style="--c:${c.color}"><span>${icon(k)}${c.name}</span>${Object.keys(c.specs).map((n) => `<button type="button" data-v="${k}:${n}" aria-label="${n} ${c.name}" aria-pressed="${wanted.has(`${k}:${n}`)}">${n}</button>`).join('')}</div>`).join('')}</div></fieldset>
    <label class="f"><span>안내 (선택)</span><input id="fnote" maxlength="200" placeholder="모이는 곳, 준비물 등" value="${esc(v.note)}"></label>${ending(old ? '저장' : '일정 만들기', old && '일정 삭제')}`, async () => {
    const { id: saved } = await store.saveRaid({ raid: v.raid, date: q('fdate').value, start: q('fstart').value, end: q('fend').value, slots: counts(), wanted: [...wanted], note: q('fnote').value }, old?.id);
    dlg.close();
    await load();
    show(saved);
    toast(old ? '일정을 저장했습니다.' : '일정을 만들었습니다.');
  });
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
    if (!wanted.delete(b.dataset.v)) wanted.add(b.dataset.v);
    b.setAttribute('aria-pressed', wanted.has(b.dataset.v));
  };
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

function signDialog(raidId, sid, want) {
  const raid = S.raids.find((r) => r.id === raidId);
  const old = raid?.signups.find((s) => s.id === sid);
  if (!raid || (sid && !old)) return;
  const v = old ? { ...old, specs: old.specs || [old.spec] } : { name: '', classId: null, specs: [], role: null, level: null, note: '' };
  if (want) {
    const [k, spec] = want.split(':');
    Object.assign(v, { classId: Number(k), specs: [spec], role: CLASSES[k].specs[spec] });
  }
  let verified = old ? slugOf(old.name) : '';
  const recent = local.get('me', []).filter((c) => Object.hasOwn(CLASSES, c.classId));
  const form = openDialog(`<h2 id="dlgt">${old ? '신청 변경' : '참석 신청'}</h2><p class="sub">${RAIDS[raid.raid].name}, ${dayText(raid.date)} ${span(raid)}</p>
    <div class="f"><label for="sname" style="display:block;margin-bottom:7px;font-size:14px;color:var(--soft)">캐릭터 이름 (이름과 성)</label>
      <div class="look"><input id="sname" maxlength="40" autocomplete="off" placeholder="예: 새벽 방패" value="${esc(v.name)}"><button class="pill" type="button" id="slook">조회</button></div>
      <div class="sug" id="ssug"></div><p class="msg" id="sinfo" role="status"></p></div>
    <fieldset><legend>직업</legend><div class="opts" id="scls">${Object.entries(CLASSES).map(([k, c]) => `<button type="button" data-v="${k}" style="--c:${c.color}">${icon(k)}${c.name}</button>`).join('')}</div></fieldset>
    <fieldset id="sspecs"><legend>특성 (여러 개 고를 수 있습니다)</legend><div class="opts" id="sspec"></div><p class="msg" id="sopen"></p></fieldset>
    <fieldset id="sroles"><legend>맡을 역할</legend><div class="opts" id="srole">${Object.entries(ROLES).map(([k, n]) => `<button type="button" data-v="${k}">${n}</button>`).join('')}</div><p class="msg" id="sslot"></p></fieldset>
    <label class="f"><span>메모 (선택)</span><input id="snote" maxlength="60" placeholder="늦참, 다른 역할 가능 등" value="${esc(v.note)}"></label>${ending(old ? '저장' : '신청하기', old && '신청 취소')}`, async () => {
    const s = { ...v, name: q('sname').value, note: q('snote').value };
    const { id } = await store.saveSignup(raidId, s, sid);
    if (!old || isMine(sid)) {
      const me = { name: s.name, classId: s.classId, specs: s.specs, role: s.role, level: s.level };
      local.set('me', [me, ...recent.filter((c) => slugOf(c.name) !== slugOf(me.name))].slice(0, 5));
    }
    dlg.close();
    await load();
    const r = S.raids.find((x) => x.id === raidId);
    const role = r?.signups.find((x) => x.id === id)?.role;
    const waiting = role && lineup(r)[role].wait.findIndex((x) => x.id === id) + 1;
    toast(r && !role ? '신청했습니다. 운영진이 특성을 확정하면 자리를 얻습니다.' : waiting ? `${ROLES[role]} 대기 ${waiting}번입니다. 자리가 나면 자동으로 올라갑니다.` : old ? '신청을 바꿨습니다.' : '참석 신청을 마쳤습니다.');
  });
  const q = (x) => form.querySelector('#' + x);
  const mark = (box, ...vals) => { for (const b of q(box).children) b.setAttribute('aria-pressed', vals.map(String).includes(b.dataset.v)); };
  const info = (t, cls = '') => { q('sinfo').className = 'msg ' + cls; q('sinfo').textContent = t; };

  function paint() {
    mark('scls', v.classId);
    q('sspecs').hidden = !v.classId;
    if (v.classId) q('sspec').innerHTML = Object.keys(CLASSES[v.classId].specs).map((n) => `<button type="button" data-v="${n}">${n}</button>`).join('');
    mark('sspec', ...v.specs);
    mark('srole', v.role);
    const many = v.specs.length > 1;
    const kept = many && old?.role && old.classId === v.classId && old.specs?.length === v.specs.length && old.specs.every((n) => v.specs.includes(n));
    q('sroles').hidden = many;
    q('sopen').textContent = kept ? `운영진이 ${old.spec} ${ROLES[old.role]}로 확정했습니다. 캐릭터나 특성을 바꾸면 다시 확정받아야 합니다.`
      : many ? '운영진이 하나를 확정할 때까지 전체 인원에만 들어갑니다.' : '';
    const l = v.role && lineup({ ...raid, signups: raid.signups.filter((s) => s.id !== sid) })[v.role];
    const keeps = old && old.role === v.role && !lineup(raid)[v.role].wait.some((s) => s.id === sid);
    q('sslot').textContent = !l || keeps ? '' : l.in.length < l.slots ? `${ROLES[v.role]} ${l.slots - l.in.length}자리 남음` : `${ROLES[v.role]} 자리가 찼습니다. 대기로 신청됩니다.`;
  }
  const defaultRole = () => (v.specs.length === 1 ? CLASSES[v.classId].specs[v.specs[0]] : null);
  function pick(c) {
    q('sname').value = c.name;
    Object.assign(v, { classId: c.classId, specs: c.specs || (c.spec ? [c.spec] : []), level: c.level ?? null });
    v.role = c.role || defaultRole();
    verified = slugOf(c.name);
    paint();
  }
  function suggest() {
    const s = slugOf(q('sname').value);
    const pool = new Map([...guild, ...recent].map((c) => [slugOf(c.name), c]));
    const list = s ? [...pool].filter(([k]) => k.includes(s) && k !== verified).map((x) => x[1]).slice(0, 6) : recent;
    q('ssug').innerHTML = list.map((c) => `<button type="button" style="--c:${CLASSES[c.classId].color}" data-v="${esc(slugOf(c.name))}">${esc(c.name)}</button>`).join('');
    q('ssug').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      pick(pool.get(b.dataset.v));
      look();
    };
  }
  let asked = 0;
  async function look() {
    const name = q('sname').value;
    if (!slugOf(name)) return info('캐릭터 이름을 입력하세요.', 'bad');
    const n = ++asked;
    q('slook').disabled = true;
    info('전투정보실에서 찾는 중입니다.');
    try {
      const c = await store.character(name);
      if (n !== asked) return;
      if (!Object.hasOwn(CLASSES, c.classId)) throw new Error('직업을 읽지 못했습니다. 직접 골라 주세요.');
      // 이미 여러 특성을 골라 두었으면 조회 결과로 덮지 않습니다.
      pick({ ...c, specs: c.classId === v.classId && v.specs.length > 1 ? v.specs : undefined });
      info([`${c.level}레벨`, c.race, CLASSES[c.classId].name, c.guild && `<${c.guild}>`].filter(Boolean).join(' ') + (c.spec ? '' : ', 특성은 직접 골라 주세요.'), 'ok');
      suggest();
    } catch (e) {
      if (n === asked) info(e.message, 'bad');
    } finally {
      if (n === asked) q('slook').disabled = false;
    }
  }
  q('slook').onclick = look;
  q('sname').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); look(); } };
  q('sname').oninput = () => {
    asked++;
    q('slook').disabled = false;
    if (slugOf(q('sname').value) !== verified) { verified = ''; v.level = null; info(''); }
    suggest();
  };
  const choose = (box, fn) => { q(box).onclick = (e) => { const b = e.target.closest('button'); if (b) { fn(b.dataset.v); paint(); } }; };
  choose('scls', (k) => { if (Number(k) !== v.classId) Object.assign(v, { classId: Number(k), specs: [], role: null }); });
  choose('sspec', (n) => { v.specs = v.specs.includes(n) ? v.specs.filter((x) => x !== n) : [...v.specs, n]; v.role = defaultRole(); });
  choose('srole', (k) => { v.role = k; });
  armDelete(form, async () => { await store.deleteSignup(raidId, sid); toast('신청을 취소했습니다.'); });
  paint();
  suggest();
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
  join: (d) => signDialog(d.id, null, d.want),
  edit: (d) => signDialog(d.id, d.sid),
  pick: (d) => pickDialog(d.id, d.sid),
  raid: (d) => raidDialog(d.id),
  link: async (d) => {
    const url = location.href.split('#')[0] + '#raid-' + d.id;
    try { await navigator.clipboard.writeText(url); toast('이 일정의 링크를 복사했습니다.'); } catch { toast(url); }
  },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b) acts[b.dataset.act](b.dataset);
});
const move = (n) => {
  const [y, m] = S.month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  S.month = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  draw();
};
$('prev').onclick = () => move(-1);
$('fwd').onclick = () => move(1);
$('today').onclick = () => acts.day({ id: todayKst() });
$('new').onclick = () => raidDialog();
$('admin').onclick = () => {
  if (!S.admin) return loginDialog();
  S.admin = false; session.password = '';
  draw();
};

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
