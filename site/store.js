import config from './config.js';
import { checkLock, cleanRaid, cleanSignup, CLASSES, confirmRaid, endAt, goesLast, keepPick, lockedBy, pickSpec, placeRaid, RuleError, slugOf, staleWaits, todayKst, weekly, weekOf } from './rules.js';

export const local = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem('raid.' + key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('raid.' + key, JSON.stringify(value)); } catch { /* 저장이 막힌 브라우저 */ }
  },
};

export const session = { password: '' };
const tokens = local.get('tokens', {});
const remember = (id, token) => { tokens[id] = token; local.set('tokens', tokens); };
export const isMine = (id) => Object.hasOwn(tokens, id);

const server = {
  async call(method, path, body, extra = {}) {
    let res;
    try {
      res = await fetch(config.api.replace(/\/$/, '') + '/api/' + path, {
        method,
        headers: {
          ...(body && { 'Content-Type': 'application/json' }),
          ...(session.password && { 'X-Admin-Password': encodeURIComponent(session.password) }),
          ...extra,
        },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw new RuleError('서버에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.');
    }
    const data = await res.json().catch(() => ({ error: '서버 응답을 읽지 못했습니다.' }));
    if (!res.ok) throw new RuleError(data.error, res.status);
    return data;
  },
  list: () => server.call('GET', 'raids'),
  character: (name) => server.call('GET', 'character?name=' + encodeURIComponent(name)),
  login: () => server.call('POST', 'admin'),
  saveRaid: (raid, id) => server.call(id ? 'PUT' : 'POST', id ? 'raids/' + id : 'raids', raid),
  confirmRaid: (id, input) => server.call('PUT', `raids/${id}/confirm`, input),
  deleteRaid: (id) => server.call('DELETE', 'raids/' + id),
  async saveSignup(raidId, s, id) {
    const path = `raids/${raidId}/signups`;
    if (id) return server.call('PUT', `${path}/${id}`, s, { 'X-Edit-Token': tokens[id] || '' });
    const made = await server.call('POST', path, s);
    remember(made.id, made.token);
    return made;
  },
  pickSignup: (raidId, id, pick) => server.call('PUT', `raids/${raidId}/signups/${id}/pick`, pick),
  deleteSignup: (raidId, id) =>
    server.call('DELETE', `raids/${raidId}/signups/${id}`, null, { 'X-Edit-Token': tokens[id] || '' }),
};

// ---------- 체험 모드: 서버 없이 이 브라우저에만 저장 ----------
const sampleNames = ['새벽 방패', '은빛 서리', '고요한 숲', '붉은 망치', '달빛 화살', '검은 촛불', '푸른 천둥', '느린 단검', '하얀 기도',
  '노을 발톱', '이른 바람', '깊은 우물', '늦은 저녁', '맑은 종소리', '겨울 난로'];
const sampleSpecs = [[1, '방어'], [8, '냉기'], [11, '회복'], [2, '징벌'], [3, '사격'], [9, '고통'], [7, '고양'], [4, '전투'], [5, '신성'],
  [11, '야성'], [8, '화염'], [2, '보호'], [1, '무기'], [5, '수양'], [9, '파괴']];
const sampleChars = sampleNames.map((name, i) => {
  const [classId, spec] = sampleSpecs[i];
  return { name, classId, spec, level: 60, role: CLASSES[classId].specs[spec] };
});

function sampleRaids() {
  // 모두 이번 주(목~수) 일정입니다. 지난 날짜가 되면 오늘로 옮깁니다.
  const thursday = Date.parse(weekOf(todayKst()) + 'T00:00:00+09:00');
  const day = (n) => [todayKst(thursday + n * 864e5), todayKst()].sort()[1];
  const make = (raid, n, start, end, leader, slots, list, wanted, note = '') => ({
    id: 'sample' + n, raid, date: day(n), start, end, leader: sampleNames[leader], slots, wanted, note,
    signups: list.map((i) => ({ id: `s${n}-${i}`, note: '', slug: slugOf(sampleNames[i]), ...sampleChars[i] })),
  });
  const raids = [
    make('barrow', 1, '21:00', '23:30', 0, { tank: 2, dps: 5, heal: 3 }, [0, 1, 2, 3, 4, 5, 8, 11, 7], ['5:수양', '7:복원', '11:회복'], '20:50까지 입구에 모입니다.'),
    make('hyjal', 2, '20:30', '00:30', 0, { tank: 2, dps: 13, heal: 5 }, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], ['2:신성', '4:암살', '7:복원', '8:비전']),
    { ...make('barrow', 3, '22:00', '00:30', 11, { tank: 1, dps: 6, heal: 3 }, [11, 1, 12, 13, 14], ['5:신성', '9:파괴']), confirmed: true },
    make('barrow', 5, '22:00', '00:30', 0, { tank: 2, dps: 5, heal: 3 }, [0, 4], []),
  ];
  raids[0].signups.push({ id: 's1-6', note: '', slug: slugOf(sampleNames[6]), ...sampleChars[6], spec: null, role: null, specs: ['고양', '복원'] });
  return raids;
}

let demoRaids = null;
const demo = {
  load() { return (demoRaids ??= local.get('demo5', null) || sampleRaids()); },
  save() {
    for (const s of staleWaits(demoRaids)) for (const r of demoRaids) r.signups = r.signups.filter((x) => x !== s);
    local.set('demo5', demoRaids);
  },
  find(id) {
    const r = demo.load().find((x) => x.id === id);
    if (!r) throw new RuleError('일정을 찾을 수 없습니다.');
    return r;
  },
  async list() { return structuredClone(demo.load()); },
  async login() { return { ok: true }; },
  async character(name) {
    const c = (await guildMembers()).find((x) => slugOf(x.name) === slugOf(name));
    if (!c) throw new RuleError('체험 모드에서는 예시 캐릭터만 조회됩니다. "새벽 방패"로 해 보세요.', 404);
    return { ...c, race: '', guild: '' };
  },
  async saveRaid(input, id) {
    const raid = cleanRaid(input);
    if (id) Object.assign(demo.find(id), placeRaid(demo.load(), raid, demo.find(id)));
    else {
      const made = weekly(raid.date, input.repeat).map((date) => ({ id: crypto.randomUUID(), ...raid, date, signups: [] }));
      for (const r of made) placeRaid(demo.load(), r);
      demo.load().push(...made);
      id = made[0].id;
    }
    demo.save();
    return { id };
  },
  async confirmRaid(id, input) {
    const raid = demo.find(id);
    const gone = confirmRaid(demo.load(), raid, input);
    if (input.confirmed) raid.signups = raid.signups.filter((s) => !lockedBy(demoRaids, raid, s.slug));
    demoRaids = demoRaids.filter((r) => !gone.includes(r.id));
    raid.confirmed = !!input.confirmed;
    demo.save();
    return { id, removed: gone.length };
  },
  async deleteRaid(id) {
    demo.load().splice(demo.load().indexOf(demo.find(id)), 1);
    demo.save();
  },
  async saveSignup(raidId, input, id) {
    const raid = demo.find(raidId);
    let s = cleanSignup(input);
    if (endAt(raid) < Date.now()) throw new RuleError('이미 끝난 일정입니다.');
    if (raid.signups.some((x) => x.slug === s.slug && x.id !== id)) throw new RuleError('이미 이 일정에 신청한 캐릭터입니다.');
    const i = raid.signups.findIndex((x) => x.id === id);
    if (raid.signups[i]?.slug !== s.slug) checkLock(demo.load(), raid, s.slug);
    if (i >= 0) s = keepPick(s, raid.signups[i]);
    if (i >= 0 && !goesLast(raid.signups[i], s)) raid.signups[i] = { id, ...s };
    else {
      if (i >= 0) raid.signups.splice(i, 1);
      else remember((id = crypto.randomUUID()), 'demo');
      raid.signups.push({ id, ...s });
    }
    demo.save();
    return { id };
  },
  async pickSignup(raidId, id, pick) {
    const raid = demo.find(raidId);
    const old = raid.signups.find((x) => x.id === id);
    if (!old) throw new RuleError('신청을 찾을 수 없습니다.');
    const s = pickSpec(old, pick);
    if (!goesLast(old, s)) Object.assign(old, s);
    else raid.signups = [...raid.signups.filter((x) => x !== old), s];
    demo.save();
    return { id };
  },
  async deleteSignup(raidId, id) {
    const raid = demo.find(raidId);
    raid.signups = raid.signups.filter((x) => x.id !== id);
    demo.save();
  },
};

export const isDemo = !config.api;
export const store = isDemo ? demo : server;

// 길드 현황판의 공개 목록에서 추천 후보를 읽습니다. 실패해도 조회와 직접 입력은 그대로 됩니다.
export async function guildMembers() {
  const sample = isDemo ? sampleChars : [];
  if (!config.guildData) return sample;
  try {
    const { members } = await (await fetch(config.guildData)).json();
    return [...sample, ...members.filter((m) => Object.hasOwn(CLASSES, m.classId)).map((m) => ({
      name: [m.name, m.surname].filter(Boolean).join(' '),
      classId: m.classId,
      level: m.level,
      spec: Object.hasOwn(CLASSES[m.classId].specs, m.talents?.name) ? m.talents.name : null,
    }))];
  } catch { return sample; }
}
