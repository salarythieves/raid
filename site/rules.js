// 화면과 서버가 함께 쓰는 규칙입니다. 레이드나 역할 기준을 바꿀 때는 이 파일만 고치면 됩니다.

export const RAIDS = {
  barrow: { name: '지하 심굴', size: 10, slots: { tank: 2, dps: 6, heal: 2 } },
  hyjal: { name: '하이잘 정상', size: 20, slots: { tank: 2, dps: 14, heal: 4 } },
};

export const ROLES = { tank: '탱커', dps: '딜러', heal: '힐러' };

export const MAX_REPEAT = 12;

// 블리자드 API의 직업 번호와 특성 이름. 값은 그 특성을 골랐을 때 기본으로 잡히는 역할입니다.
export const CLASSES = {
  1: { name: '전사', color: '#C69B6D', icon: 'warrior', specs: { 무기: 'dps', 분노: 'dps', 방어: 'tank' } },
  2: { name: '성기사', color: '#F48CBA', icon: 'paladin', specs: { 신성: 'heal', 보호: 'tank', 징벌: 'dps' } },
  3: { name: '사냥꾼', color: '#AAD372', icon: 'hunter', specs: { 야수: 'dps', 사격: 'dps', 생존: 'dps' } },
  4: { name: '도적', color: '#FFF468', icon: 'rogue', specs: { 암살: 'dps', 전투: 'dps', 잠행: 'dps' } },
  5: { name: '사제', color: '#FFFFFF', icon: 'priest', specs: { 수양: 'heal', 신성: 'heal', 암흑: 'dps' } },
  7: { name: '주술사', color: '#2F8FFF', icon: 'shaman', specs: { 정기: 'dps', 고양: 'dps', 복원: 'heal' } },
  8: { name: '마법사', color: '#3FC7EB', icon: 'mage', specs: { 비전: 'dps', 화염: 'dps', 냉기: 'dps' } },
  9: { name: '흑마법사', color: '#8788EE', icon: 'warlock', specs: { 고통: 'dps', 악마: 'dps', 파괴: 'dps' } },
  11: { name: '드루이드', color: '#FF7C0A', icon: 'druid', specs: { 조화: 'dps', 야성: 'dps', 회복: 'heal' } },
};

// "11:회복"처럼 직업 번호와 특성을 묶은 값. '신성'이 성기사와 사제에 모두 있어서 특성 이름만으로는 구분되지 않습니다.
export const SPEC_KEYS = Object.entries(CLASSES).flatMap(([id, c]) => Object.keys(c.specs).map((s) => `${id}:${s}`));

export class RuleError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export const slugOf = (name) => text(name, 40).normalize('NFC').toLowerCase().replace(/ /g, '-');

// "930", "2130", "21:30", "24:00" 을 "09:30", "21:30", "21:30", "00:00" 으로 바꿉니다. 틀리면 null.
export function parseTime(v) {
  const s = String(v ?? '').trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(s) || /^(\d{1,2})(\d{2})$/.exec(s) || /^(\d{1,2})()$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (h === 24 && min === 0) h = 0;
  if (h > 23 || min > 59) return null;
  return String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0');
}

const validDate = (s) => {
  const d = new Date(s + 'T00:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

// 모든 시간은 한국 시간입니다. 종료가 시작보다 이르면 다음 날 끝나는 것으로 봅니다.
export const startAt = (r) => Date.parse(`${r.date}T${r.start}:00+09:00`);
export const endAt = (r) => Date.parse(`${r.date}T${r.end}:00+09:00`) + (r.end <= r.start ? 864e5 : 0);
export const todayKst = (now = Date.now()) => new Date(now + 9 * 36e5).toISOString().slice(0, 10);

// 공대장은 레이드마다 목요일부터 다음 주 수요일까지 일정 하나를 확정합니다. 그 주의 목요일 날짜를 돌려줍니다.
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const weekOf = (date) => addDays(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 3) % 7));
export const weekText = (date) => [weekOf(date), addDays(weekOf(date), 6)]
  .map((d, i) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일 (${'목수'[i]})`).join(' ~ ');
// 같은 주, 같은 레이드의 다른 일정. siblings는 그중 같은 공대장이 만든 것입니다.
const sameWeek = (raids, raid) => raids.filter((r) => r.id !== raid.id && r.raid === raid.raid && weekOf(r.date) === weekOf(raid.date));
export const siblings = (raids, raid) => sameWeek(raids, raid).filter((r) => slugOf(r.leader) === slugOf(raid.leader));

// 만들거나 고친 일정을 넣어도 되는지 봅니다. 공대장이 확정한 주에는 그 공대장의 같은 레이드를 더 넣을 수 없습니다.
export function placeRaid(raids, raid, old) {
  if (old?.confirmed) {
    if (!siblings([old], { ...raid, id: null }).length) throw new RuleError('확정된 일정은 레이드, 공대장, 주(목~수)를 바꿀 수 없습니다. 확정을 먼저 취소하세요.', 409);
    return { ...raid, confirmed: true };
  }
  if (siblings(raids, raid).some((r) => r.confirmed)) throw new RuleError(`${raid.leader} 공대장은 ${weekText(raid.date)}에 이미 확정한 ${RAIDS[raid.raid].name} 일정이 있습니다.`, 409);
  return raid;
}

// 일정을 확정할 때 함께 지울 일정의 id. 운영진이 화면에서 본 목록(removes)과 다르면 지우지 않고 다시 확인하게 합니다.
export function confirmRaid(raids, raid, input) {
  if (!input?.confirmed) return [];
  if (endAt(raid) < Date.now()) throw new RuleError('이미 끝난 일정입니다.');
  if (!raid.leader) throw new RuleError('공대장이 비어 있습니다. 일정 수정에서 먼저 넣어 주세요.');
  const gone = siblings(raids, raid).map((r) => r.id);
  const seen = Array.isArray(input.removes) ? input.removes : [];
  if (String([...gone].sort()) !== String([...seen].sort())) throw new RuleError('그 사이 일정이 바뀌었습니다. 제거될 일정을 다시 확인하세요.', 409);
  return gone;
}

export function cleanRaid(input) {
  const def = Object.hasOwn(RAIDS, input?.raid) ? RAIDS[input.raid] : null;
  if (!def) throw new RuleError('레이드를 선택하세요.');
  if (!validDate(String(input.date))) throw new RuleError('날짜를 확인하세요.');
  const start = parseTime(input.start);
  const end = parseTime(input.end);
  if (!start || !end) throw new RuleError('시간은 21:30처럼 24시간 방식으로 입력하세요.');
  if (start === end) throw new RuleError('시작과 종료 시간이 같습니다.');
  const leader = text(input.leader, 40);
  if (!leader) throw new RuleError('공대장 캐릭터 이름을 입력하세요.');
  const slots = {};
  for (const role of Object.keys(ROLES)) {
    const n = Number(input.slots?.[role]);
    if (!Number.isInteger(n) || n < 0) throw new RuleError(`${ROLES[role]} 인원을 확인하세요.`);
    slots[role] = n;
  }
  const total = slots.tank + slots.dps + slots.heal;
  if (total !== def.size) throw new RuleError(`역할 인원 합계가 ${total}명입니다. ${def.size}명으로 맞춰 주세요.`);
  // 같은 특성이 여러 번 들어 있으면 그 수만큼 구한다는 뜻입니다.
  const list = Array.isArray(input.wanted) ? input.wanted : [];
  const wanted = SPEC_KEYS.flatMap((k) => list.filter((x) => x === k).slice(0, 9));
  return { raid: input.raid, date: input.date, start, end, leader, slots, wanted, note: text(input.note, 200) };
}

// 매주 반복. 첫 날짜부터 7일 간격으로 count개의 날짜를 만듭니다.
export function weekly(date, count = 1) {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > MAX_REPEAT) throw new RuleError(`매주 반복은 ${MAX_REPEAT}주까지 됩니다.`);
  return Array.from({ length: n }, (_, i) => addDays(date, i * 7));
}

export function cleanSignup(input) {
  const name = text(input?.name, 40).normalize('NFC');
  if (!name) throw new RuleError('캐릭터 이름을 입력하세요.');
  const cls = Object.hasOwn(CLASSES, input.classId) ? CLASSES[input.classId] : null;
  if (!cls) throw new RuleError('직업을 선택하세요.');
  const chosen = Array.isArray(input.specs) ? input.specs : [input.spec];
  const specs = Object.keys(cls.specs).filter((n) => chosen.includes(n));
  if (!specs.length) throw new RuleError('특성을 선택하세요.');
  // 특성을 여러 개 고르면 운영진이 하나를 확정할 때까지 특성과 역할이 비어 있습니다.
  const open = specs.length > 1;
  if (!open && !Object.hasOwn(ROLES, input.role)) throw new RuleError('역할을 선택하세요.');
  const level = Number(input.level);
  return {
    name,
    slug: slugOf(name),
    classId: Number(input.classId),
    spec: open ? null : specs[0],
    role: open ? null : input.role,
    ...(open && { specs }),
    level: Number.isInteger(level) && level > 0 && level <= 60 ? level : null,
    note: text(input.note, 60),
  };
}

// 신청자가 메모만 고쳤을 때처럼 캐릭터와 고른 특성이 그대로면 운영진의 확정을 지킵니다.
export function keepPick(s, old) {
  const same = s.specs && old.role && old.slug === s.slug && old.classId === s.classId && String(old.specs) === String(s.specs);
  return same ? { ...s, spec: old.spec, role: old.role } : s;
}

// 역할이 바뀌거나 새로 확정되면 그 역할의 맨 뒤로 갑니다. 이미 자리를 얻은 사람을 밀어내지 않습니다.
export const goesLast = (old, s) => old.role !== s.role;

// 운영진이 신청자가 고른 특성 중 하나를 확정합니다. spec이 비어 있으면 확정을 풉니다.
export function pickSpec(s, input) {
  if (!s.specs) throw new RuleError('특성을 여러 개 고른 신청만 확정할 수 있습니다.');
  if (!input?.spec) return { ...s, spec: null, role: null };
  if (!s.specs.includes(input.spec)) throw new RuleError('신청자가 고른 특성 중에서 선택하세요.');
  if (!Object.hasOwn(ROLES, input.role)) throw new RuleError('역할을 선택하세요.');
  return { ...s, spec: input.spec, role: input.role };
}

// 먼저 신청한 순서대로 자리를 채우고, 자리가 없으면 대기로 둡니다. 취소가 생기면 대기 1번이 자동으로 올라옵니다.
export function lineup(raid) {
  const out = {};
  for (const role of Object.keys(ROLES)) {
    const all = raid.signups.filter((s) => s.role === role && !s.away);
    out[role] = { slots: raid.slots[role], in: all.slice(0, raid.slots[role]), wait: all.slice(raid.slots[role]) };
  }
  return out;
}

// 전체 인원. 자리를 얻은 사람에 특성 미확정 신청을 더합니다. 정원을 넘는 미확정 신청(over)과 역할 대기자는 세지 않습니다.
export function headcount(raid) {
  const { size } = RAIDS[raid.raid];
  const seated = Object.values(lineup(raid)).reduce((n, l) => n + l.in.length, 0);
  const open = raid.signups.filter((s) => !s.role && !s.away);
  const room = Math.max(0, size - seated);
  const total = seated + Math.min(open.length, room);
  return { size, total, full: total >= size, open: open.slice(0, room), over: open.slice(room) };
}

// 캐릭터 하나는 한 주에 레이드마다 확정된 일정 하나에만 들어갑니다. 모집 중인 일정에는 여러 개 신청할 수 있습니다.
// 이 캐릭터가 이미 자리를 얻은 다른 확정 일정을 돌려줍니다. 확정 일정의 대기자는 아직 정해지지 않은 것으로 봅니다.
const seated = (raid) => [...Object.values(lineup(raid)).flatMap((l) => l.in), ...headcount(raid).open];
export const lockedBy = (raids, raid, slug) =>
  sameWeek(raids, raid).find((r) => r.confirmed && seated(r).some((s) => s.slug === slug));
export function checkLock(raids, raid, slug) {
  const r = lockedBy(raids, raid, slug);
  if (r) throw new RuleError(`이미 확정된 ${RAIDS[r.raid].size}인 일정(${Number(r.date.slice(5, 7))}월 ${Number(r.date.slice(8))}일)이 있어 신청할 수 없습니다.`, 409);
}

// 모집 중인 일정에서, 다른 일정에 이미 확정된 신청에 away를 붙입니다. away는 자리를 차지하지 않고 인원으로 세지 않습니다.
export const markAway = (raids) => raids.map((r) => (r.confirmed ? r
  : { ...r, signups: r.signups.map((s) => (lockedBy(raids, r, s.slug) ? { ...s, away: true } : s)) }));

// 확정 일정의 대기자 중, 다른 확정 일정에 자리를 얻어 더 기다릴 필요가 없는 신청
export const staleWaits = (raids) => raids.filter((r) => r.confirmed).flatMap((r) => {
  const ids = new Set(seated(r).map((s) => s.id));
  return r.signups.filter((s) => !ids.has(s.id) && lockedBy(raids, r, s.slug));
});

// 구하는 특성마다, 자리를 얻은 신청자를 빼고 몇 명이 남았는지 셉니다. 대기자와 미확정 신청은 세지 않습니다.
export function wantedOf(raid) {
  const got = Object.values(lineup(raid)).flatMap((l) => l.in).map((s) => `${s.classId}:${s.spec}`);
  const wanted = raid.wanted || [];
  return SPEC_KEYS.filter((k) => wanted.includes(k)).map((key) => {
    const [classId, spec] = key.split(':');
    const need = wanted.filter((k) => k === key).length;
    const left = Math.max(0, need - got.filter((k) => k === key).length);
    return { key, classId: Number(classId), spec, need, left, filled: !left };
  });
}

// 전투정보실 응답(프로필, 특성)을 신청서에 넣을 값으로 줄입니다.
export function fromArmory(profile, specs) {
  const groups = specs?.specialization_groups || [];
  const trees = (groups.find((g) => g.is_active) || groups[0])?.specializations || [];
  let top = null;
  for (const t of trees) {
    const points = (t.talents || []).reduce((n, x) => n + (x.talent_rank || 0), 0);
    if (points && (!top || points > top.points)) top = { name: t.specialization?.name, points };
  }
  const classId = profile.character_class?.id;
  return {
    name: [profile.name, profile.surname].filter(Boolean).join(' '),
    level: profile.level ?? null,
    classId,
    race: profile.race?.name ?? '',
    guild: profile.guild?.name ?? '',
    spec: top && CLASSES[classId] && Object.hasOwn(CLASSES[classId].specs, top.name) ? top.name : null,
  };
}
