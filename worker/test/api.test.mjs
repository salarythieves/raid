// 로컬 서버(npm run dev)를 켠 뒤 API=http://127.0.0.1:8787 npm test 로 실행합니다. 운영진 암호는 "test" 기준입니다.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { ICONS, buffsOf } from '../../site/buffs.js';
import { cleanRaid, endAt, headcount, lineup, markAway, parseTime, startAt, wantedOf, weekly, weekOf, weekText } from '../../site/rules.js';

const API = process.env.API || 'http://127.0.0.1:8787';
// 신청은 주소마다 1분에 30번까지라서 시험마다 다른 주소로 요청합니다.
let client = 0;
beforeEach(() => { client++; });
const call = async (method, path, body, headers = {}) => {
  const r = await fetch(API + path, { method, headers: { 'CF-Connecting-IP': `10.0.${process.pid % 250}.${client}`, ...headers }, body: body && JSON.stringify(body) });
  return [r.status, await r.json()];
};
const admin = { 'X-Admin-Password': 'test' };
const raid = { raid: 'barrow', date: '2099-01-02', start: '2130', end: '00:30', leader: '새벽 방패', slots: { tank: 1, dps: 6, heal: 3 }, wanted: ['1:방어', '5:신성', '99:없음'] };
const tank = (name) => ({ name, classId: 1, spec: '방어', role: 'tank' });

test('시간 규칙', () => {
  assert.equal(parseTime('930'), '09:30');
  assert.equal(parseTime('24:00'), '00:00');
  assert.equal(parseTime('25:00'), null);
  assert.equal(parseTime('21:60'), null);
  const r = { date: '2099-01-02', start: '21:30', end: '00:30' };
  assert.equal(endAt(r) - startAt(r), 3 * 36e5);
});

test('일정과 신청', async () => {
  assert.equal((await call('POST', '/api/raids', raid))[0], 403);
  assert.equal((await call('POST', '/api/raids', { ...raid, slots: { tank: 9, dps: 9, heal: 9 } }, admin))[0], 400);
  assert.equal((await call('POST', '/api/raids', { ...raid, date: '2099-02-31' }, admin))[0], 400);
  const [, { id }] = await call('POST', '/api/raids', raid, admin);
  const base = `/api/raids/${id}/signups`;
  const get = async () => (await call('GET', '/api/raids'))[1].find((r) => r.id === id);

  const wants = async () => wantedOf(await get()).map((w) => [w.key, w.filled]);
  assert.deepEqual(await wants(), [['1:방어', false], ['5:신성', false]]);
  const [, a] = await call('POST', base, tank('가 나'));
  assert.deepEqual(await wants(), [['1:방어', true], ['5:신성', false]]);
  assert.equal((await call('POST', base, tank('가  나')))[0], 409);
  const both = await Promise.all([call('POST', base, tank('다 라')), call('POST', base, tank('다 라'))]);
  assert.deepEqual(both.map((x) => x[0]).sort(), [200, 409]);
  const b = both.find((x) => x[0] === 200)[1];

  let l = lineup(await get());
  assert.deepEqual([l.tank.in[0].name, l.tank.wait[0].name], ['가 나', '다 라']);
  assert.ok(!JSON.stringify(await get()).includes('token'));

  assert.equal((await call('DELETE', `${base}/${a.id}`))[0], 403);
  assert.equal((await call('DELETE', `${base}/${a.id}`, null, { 'X-Edit-Token': b.token }))[0], 403);
  // 역할을 바꿨다가 돌아오면 맨 뒤로 간다
  const own = { 'X-Edit-Token': a.token };
  assert.equal((await call('PUT', `${base}/${a.id}`, { ...tank('가 나'), role: 'dps' }, own))[0], 200);
  assert.equal((await call('PUT', `${base}/${a.id}`, tank('가 나'), own))[0], 200);
  l = lineup(await get());
  assert.equal(l.tank.in[0].name, '다 라');
  assert.equal((await call('DELETE', `${base}/${b.id}`, null, admin))[0], 200);
  assert.equal(lineup(await get()).tank.in[0].name, '가 나');

  assert.equal((await call('PUT', `/api/raids/${id}`, { ...raid, date: '2020-01-01' }, admin))[0], 200);
  assert.equal((await call('POST', base, tank('마 바')))[0], 400);
  assert.equal((await call('DELETE', `/api/raids/${id}`, null, admin))[0], 200);
  assert.equal((await call('POST', base, tank('마 바')))[0], 404);
});

test('여러 특성 신청과 확정', async () => {
  const [, { id }] = await call('POST', '/api/raids', { ...raid, slots: { tank: 1, dps: 1, heal: 8 } }, admin);
  const base = `/api/raids/${id}/signups`;
  const get = async () => (await call('GET', '/api/raids'))[1].find((r) => r.id === id);
  const shaman = (name, specs, role) => ({ name, classId: 7, specs, role });
  const count = async () => { const h = headcount(await get()); return [h.total, h.open.length, h.over.length, h.full]; };

  assert.equal((await call('POST', base, shaman('가 나', [])))[0], 400);
  assert.equal((await call('POST', base, shaman('가 나', ['고양'])))[0], 400);
  const [, a] = await call('POST', base, shaman('가 나', ['복원', '고양', '없음'], 'heal'));
  let s = (await get()).signups[0];
  assert.deepEqual([s.spec, s.role, s.specs], [null, null, ['고양', '복원']]);
  assert.deepEqual(await count(), [1, 1, 0, false]);
  assert.equal(lineup(await get()).heal.in.length, 0);
  const [, b] = await call('POST', base, shaman('다 라', ['고양'], 'dps'));

  const pick = `${base}/${a.id}/pick`;
  const own = { 'X-Edit-Token': a.token };
  assert.equal((await call('PUT', pick, { spec: '고양', role: 'dps' }, own))[0], 403);
  assert.equal((await call('PUT', pick, { spec: '정기', role: 'dps' }, admin))[0], 400);
  assert.equal((await call('PUT', `${base}/${b.id}/pick`, { spec: '고양', role: 'dps' }, admin))[0], 400);
  // 자리가 찬 역할로 확정하면 먼저 신청했어도 대기가 된다
  assert.equal((await call('PUT', pick, { spec: '고양', role: 'dps' }, admin))[0], 200);
  let l = lineup(await get());
  assert.deepEqual([l.dps.in[0].name, l.dps.wait[0].name], ['다 라', '가 나']);
  assert.equal((await call('PUT', pick, { spec: '복원', role: 'heal' }, admin))[0], 200);
  // 메모만 고치면 확정이 남고, 특성을 바꾸면 풀린다
  await call('PUT', `${base}/${a.id}`, { ...shaman('가 나', ['고양', '복원']), note: '늦참' }, own);
  s = lineup(await get()).heal.in[0];
  assert.deepEqual([s.spec, s.note], ['복원', '늦참']);
  await call('PUT', `${base}/${a.id}`, shaman('가 나', ['고양', '복원', '정기']), own);
  assert.deepEqual(await count(), [2, 1, 0, false]);
  await call('PUT', pick, { spec: '복원', role: 'heal' }, admin);
  assert.equal((await call('PUT', pick, { spec: null }, admin))[0], 200);
  assert.deepEqual(await count(), [2, 1, 0, false]);

  assert.equal((await call('DELETE', `/api/raids/${id}`, null, admin))[0], 200);
});

test('전체 인원은 정원까지만 센다', () => {
  const list = (n, role) => Array.from({ length: n }, () => ({ role }));
  const h = (...signups) => {
    const { total, full, open, over } = headcount({ raid: 'barrow', slots: { tank: 1, dps: 6, heal: 3 }, signups: signups.flat() });
    return [total, full, open.length, over.length];
  };
  assert.deepEqual(h(list(6, 'dps'), list(2, null)), [8, false, 2, 0]);
  assert.deepEqual(h(list(8, 'dps'), list(3, null)), [9, false, 3, 0]);
  assert.deepEqual(h(list(6, 'dps'), list(3, 'heal'), list(3, null)), [10, true, 1, 2]);
});

test('구하는 특성의 남은 인원', () => {
  const r = cleanRaid({ ...raid, wanted: ['11:회복', '1:방어', '11:회복', '99:없음'] });
  assert.deepEqual(r.wanted, ['1:방어', '11:회복', '11:회복']);
  const druid = { classId: 11, spec: '회복', role: 'heal' };
  const left = (...signups) => wantedOf({ ...r, signups }).map((w) => [w.key, w.left, w.filled]);
  assert.deepEqual(left(druid), [['1:방어', 1, false], ['11:회복', 1, false]]);
  assert.deepEqual(left(druid, druid, druid), [['1:방어', 1, false], ['11:회복', 0, true]]);
});

test('버프 현황', () => {
  const board = (...signups) => buffsOf({ raid: 'barrow', slots: { tank: 2, dps: 5, heal: 3 }, signups });
  const on = (groups, i) => groups[i].list.filter((b) => b.on).map((b) => b.name);
  const who = (classId, spec, role = 'dps') => ({ classId, spec, role });
  const pala = who(2, '징벌');

  // 한 명이면 묶음에서 앞에 있는 것만, 둘 이상이면 모두 켠다
  assert.deepEqual(on(board(pala), 0), ['왕의 축복']);
  assert.deepEqual(on(board(pala, pala), 0), ['왕의 축복', '힘의 축복', '지혜의 축복']);
  assert.deepEqual(board(pala).map((g) => [g.filled, g.list.length]), [[1, 14], [1, 5], [1, 9]]);
  assert.deepEqual(board(pala, pala).map((g) => g.filled), [3, 1, 2]);
  assert.deepEqual(on(board(who(7, '고양')), 0), ['질풍의 토템', '대지력 토템']);
  assert.deepEqual(on(board(who(7, '복원', 'heal')), 1), ['마나샘 토템']);
  assert.deepEqual(on(board(who(7, '고양'), who(7, '복원', 'heal')), 0), ['질풍의 토템', '은총의 토템', '대지력 토템']);
  assert.deepEqual(on(board(who(7, '고양'), who(7, '복원', 'heal')), 1), ['마나샘 토템', '마나 해일 토템']);
  // 마나 해일은 복원 주술사가 없으면 둘이어도 켜지지 않는다
  assert.deepEqual(on(board(who(7, '고양'), who(7, '고양')), 1), ['마나샘 토템']);
  assert.deepEqual(on(board(who(9, '고통')), 2), ['원소의 저주']);
  assert.deepEqual(on(board(who(3, '사격')), 0), ['정조준 오라']);

  // 사기의 외침은 전사가 없으면 드루이드의 위협의 포효로 바뀐다
  assert.deepEqual(on(board(who(11, '회복', 'heal')), 2), ['요정의 불꽃', '위협의 포효']);
  assert.deepEqual(on(board(who(11, '회복', 'heal'), who(1, '방어', 'tank')), 2), ['방어구 가르기', '요정의 불꽃', '사기의 외침', '천둥벼락']);

  // 미확정 신청은 고른 특성이 모두 조건에 맞아야 특성 버프로 센다
  assert.deepEqual(on(board({ classId: 11, spec: null, role: null, specs: ['조화', '야성'] }), 0), ['야생의 징표']);
  // 모든 기술의 그림이 한 장에 겹치지 않게 들어 있다
  assert.equal(ICONS.length, 29);
  assert.equal(new Set(ICONS).size, 29);
  assert.ok(existsSync(new URL('../../site/assets/buffs.webp', import.meta.url)));
});

test('매주 반복과 공대장', async () => {
  assert.deepEqual(weekly('2098-12-25', 3), ['2098-12-25', '2099-01-01', '2099-01-08']);
  assert.equal((await call('POST', '/api/raids', { ...raid, repeat: 13 }, admin))[0], 400);
  const note = 'repeat ' + Math.random();
  const [, first] = await call('POST', '/api/raids', { ...raid, note, repeat: 3 }, admin);
  assert.equal(first.count, 3);
  const mine = async () => (await call('GET', '/api/raids'))[1].filter((r) => r.note === note);
  assert.deepEqual((await mine()).map((r) => [r.date, 'repeat' in r]), [['2099-01-02', false], ['2099-01-09', false], ['2099-01-16', false]]);

  assert.deepEqual([...new Set((await mine()).map((r) => r.leader))], ['새벽 방패']);
  assert.equal((await call('POST', '/api/raids', { ...raid, leader: ' ' }, admin))[0], 400);
  // 예전 화면이 보내던 참석 여부는 저장하지 않는다
  await call('POST', `/api/raids/${first.id}/signups`, { ...tank('가 나'), status: 'late' });
  assert.equal('status' in (await mine()).find((r) => r.id === first.id).signups[0], false);
  for (const r of await mine()) assert.equal((await call('DELETE', `/api/raids/${r.id}`, null, admin))[0], 200);
});

test('한 주는 목요일부터 다음 주 수요일까지', () => {
  assert.deepEqual(['2027-01-06', '2027-01-07', '2027-01-10', '2027-01-13', '2027-01-14'].map(weekOf),
    ['2026-12-31', '2027-01-07', '2027-01-07', '2027-01-07', '2027-01-14']);
  assert.equal(weekText('2027-01-05'), '12월 31일 (목) ~ 1월 6일 (수)');
});

test('일정 확정', async () => {
  // 2099-01-01이 목요일이다
  const note = 'confirm ' + Math.random();
  const make = async (over) => (await call('POST', '/api/raids', { ...raid, note, ...over }, admin))[1].id;
  const mine = async () => (await call('GET', '/api/raids'))[1].filter((r) => r.note === note);
  const thu = await make({ date: '2099-01-01' });
  const sat = await make({ date: '2099-01-03' });
  const wed = await make({ date: '2099-01-07' });
  const nextThu = await make({ date: '2099-01-08' });
  const hyjal = await make({ raid: 'hyjal', date: '2099-01-03', slots: { tank: 2, dps: 13, heal: 5 } });
  const other = await make({ date: '2099-01-04', leader: 'cute cat' });
  await call('POST', `/api/raids/${thu}/signups`, tank('가 나'));
  await call('POST', `/api/raids/${sat}/signups`, tank('가 나'));
  const confirm = (id, body, h = admin) => call('PUT', `/api/raids/${id}/confirm`, body, h);

  assert.equal((await confirm(sat, { confirmed: true, removes: [thu, wed] }, {}))[0], 403);
  // 화면에서 본 목록과 다르면 아무것도 지우지 않는다
  assert.equal((await confirm(sat, { confirmed: true, removes: [thu] }))[0], 409);
  assert.equal((await confirm(sat, { confirmed: true, removes: [thu, wed, nextThu] }))[0], 409);
  assert.equal((await confirm(sat, { confirmed: true, removes: [thu, wed, other] }))[0], 409);
  assert.equal((await mine()).length, 6);
  assert.deepEqual(await confirm(sat, { confirmed: true, removes: [wed, thu] }), [200, { id: sat, removed: 2, away: 0 }]);
  // 다른 공대장의 일정, 다음 주 일정, 다른 레이드, 확정한 일정의 신청은 남는다
  assert.deepEqual((await mine()).map((r) => [r.id, !!r.confirmed, r.signups.length]).sort(),
    [[sat, true, 1], [nextThu, false, 0], [hyjal, false, 0], [other, false, 0]].sort());

  // 공대장마다 하나씩 확정할 수 있고, 서로 지우지 않는다
  assert.deepEqual(await confirm(other, { confirmed: true, removes: [] }), [200, { id: other, removed: 0, away: 0 }]);
  assert.equal((await mine()).filter((r) => r.confirmed).length, 2);

  // 확정한 주에는 그 공대장의 같은 레이드를 더 넣을 수 없다
  assert.equal((await call('POST', '/api/raids', { ...raid, note, date: '2099-01-05', leader: '새벽  방패 ' }, admin))[0], 409);
  assert.equal((await call('POST', '/api/raids', { ...raid, note, date: '2098-12-29', repeat: 2 }, admin))[0], 409);
  assert.equal((await call('PUT', `/api/raids/${nextThu}`, { ...raid, note, date: '2099-01-07' }, admin))[0], 409);
  assert.equal((await mine()).length, 4);
  await make({ date: '2099-01-05', leader: '다른 공대장' });
  assert.equal((await mine()).length, 5);
  // 확정된 일정은 같은 주 안에서만 옮기고 공대장도 바꿀 수 없다. 다른 것은 고쳐도 확정이 남는다
  assert.equal((await call('PUT', `/api/raids/${sat}`, { ...raid, note, leader: 'cute cat' }, admin))[0], 409);
  assert.equal((await call('PUT', `/api/raids/${sat}`, { ...raid, note, date: '2099-01-08' }, admin))[0], 409);
  assert.equal((await call('PUT', `/api/raids/${sat}`, { ...raid, note, date: '2099-01-04' }, admin))[0], 200);
  const after = (await mine()).find((r) => r.id === sat);
  assert.deepEqual([after.date, after.confirmed], ['2099-01-04', true]);
  // 확정을 취소하면 다시 넣을 수 있다
  assert.equal((await confirm(sat, { confirmed: false }))[0], 200);
  assert.equal((await confirm(other, { confirmed: false }))[0], 200);
  assert.equal((await mine()).some((r) => 'confirmed' in r), false);
  await make({ date: '2099-01-05' });
  for (const r of await mine()) assert.equal((await call('DELETE', `/api/raids/${r.id}`, null, admin))[0], 200);
});

test('캐릭터는 한 주에 레이드마다 확정 일정 하나', async () => {
  const note = 'lock ' + Math.random();
  const make = async (over) => (await call('POST', '/api/raids', { ...raid, note, ...over }, admin))[1].id;
  const mine = async () => markAway((await call('GET', '/api/raids'))[1].filter((r) => r.note === note));
  const get = async (id) => (await mine()).find((r) => r.id === id);
  const join = async (id, who) => call('POST', `/api/raids/${id}/signups`, who);
  const confirm = (id, body) => call('PUT', `/api/raids/${id}/confirm`, body, admin);
  const names = (list) => list.map((s) => s.name);
  const a = await make({ date: '2099-01-02', leader: '공대장 하나' });
  const b = await make({ date: '2099-01-04', leader: '공대장 둘' });
  const c = await make({ date: '2099-01-05', leader: '공대장 셋' });
  const next = await make({ date: '2099-01-09', leader: '공대장 하나' });
  const hyjal = await make({ raid: 'hyjal', date: '2099-01-03', slots: { tank: 2, dps: 13, heal: 5 } });

  // 모집 중에는 여러 일정에 신청할 수 있다. 탱커 자리는 하나씩이다
  const [, first] = await join(a, tank('가 나'));
  await join(a, tank('다 라'));
  const [, inB] = await join(b, tank('가 나'));
  await join(b, tank('다 라'));
  assert.deepEqual(await confirm(a, { confirmed: true }), [200, { id: a, removed: 0, away: 0 }]);

  // 확정된 캐릭터는 다른 모집에서 자리를 차지하지 않고, 대기자는 그대로 남는다
  assert.deepEqual(names(lineup(await get(b)).tank.in), ['다 라']);
  assert.deepEqual((await get(b)).signups.map((s) => !!s.away), [true, false]);
  // 같은 주의 같은 레이드에는 더 신청할 수 없고, 다음 주와 다른 레이드에는 된다
  const [status, { error }] = await join(c, tank('가 나'));
  assert.deepEqual([status, error], [409, '이미 확정된 10인 일정(1월 2일)이 있어 신청할 수 없습니다.']);
  assert.equal((await join(next, tank('가 나')))[0], 200);
  assert.equal((await join(hyjal, tank('가 나')))[0], 200);
  assert.equal((await join(c, tank('다 라')))[0], 200);
  // 남의 신청 이름을 바꿔 돌아가는 것도 막고, 이미 한 신청의 메모는 고칠 수 있다
  const [, other] = await join(c, tank('마 바'));
  assert.equal((await call('PUT', `/api/raids/${c}/signups/${other.id}`, tank('가 나'), { 'X-Edit-Token': other.token }))[0], 409);
  assert.equal((await call('PUT', `/api/raids/${b}/signups/${inB.id}`, { ...tank('가 나'), note: '늦음' }, { 'X-Edit-Token': inB.token }))[0], 200);

  // 확정을 취소하면 원래 순서로 돌아온다
  await confirm(a, { confirmed: false });
  assert.deepEqual(names(lineup(await get(b)).tank.in), ['가 나']);
  await confirm(a, { confirmed: true });

  // 다른 공대장이 확정하면 이미 확정된 캐릭터는 빠지고, 새로 자리를 얻은 대기자는 앞 일정의 대기에서 빠진다
  assert.deepEqual(await confirm(b, { confirmed: true }), [200, { id: b, removed: 0, away: 1 }]);
  assert.deepEqual([names((await get(a)).signups), names((await get(b)).signups)], [['가 나'], ['다 라']]);

  // 두 확정 일정에서 기다리다가 한 곳에 자리가 나면 다른 대기는 지워진다
  await join(a, tank('사 아'));
  await join(b, tank('사 아'));
  assert.deepEqual([names(lineup(await get(a)).tank.wait), names(lineup(await get(b)).tank.wait)], [['사 아'], ['사 아']]);
  await call('DELETE', `/api/raids/${a}/signups/${first.id}`, null, { 'X-Edit-Token': first.token });
  assert.deepEqual([names(lineup(await get(a)).tank.in), names((await get(b)).signups)], [['사 아'], ['다 라']]);
  // 확정 일정에서 빠진 캐릭터는 다시 신청할 수 있다
  assert.equal((await join(c, tank('가 나')))[0], 200);
  for (const r of await mine()) assert.equal((await call('DELETE', `/api/raids/${r.id}`, null, admin))[0], 200);
});
