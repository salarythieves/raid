// 로컬 서버(npm run dev)를 켠 뒤 API=http://127.0.0.1:8787 npm test 로 실행합니다. 운영진 암호는 "test" 기준입니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { buffsOf } from '../../site/buffs.js';
import { cleanRaid, endAt, goesLast, headcount, lineup, parseTime, startAt, wantedOf, weekly } from '../../site/rules.js';

const API = process.env.API || 'http://127.0.0.1:8787';
const call = async (method, path, body, headers = {}) => {
  const r = await fetch(API + path, { method, headers, body: body && JSON.stringify(body) });
  return [r.status, await r.json()];
};
const admin = { 'X-Admin-Password': 'test' };
const raid = { raid: 'barrow', date: '2099-01-02', start: '2130', end: '00:30', slots: { tank: 1, dps: 6, heal: 3 }, wanted: ['1:방어', '5:신성', '99:없음'] };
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
  assert.deepEqual(left({ ...druid, status: 'absent' })[1], ['11:회복', 2, false]);
});

test('버프 현황', () => {
  const state = (signups) => {
    const all = buffsOf({ raid: 'barrow', slots: { tank: 2, dps: 5, heal: 3 }, signups }).flatMap((g) => g.list);
    return (name) => all.find((b) => b.name === name).state;
  };
  const sham = (spec, role = 'dps') => ({ classId: 7, spec, role });
  let s = state([sham('고양')]);
  assert.deepEqual(['질풍의 토템', '바람의 은총 토템', '힘의 토템', '마나샘 토템', '마나 해일 토템', '전투의 외침'].map(s), ['pick', 'pick', 'ok', 'ok', 'none', 'none']);
  s = state([sham('고양'), sham('복원', 'heal')]);
  assert.deepEqual(['질풍의 토템', '바람의 은총 토템', '마나 해일 토템'].map(s), ['ok', 'ok', 'ok']);
  // 미확정 신청은 고른 특성이 모두 조건에 맞아야 특성 버프로 센다
  s = state([{ classId: 11, spec: null, role: null, specs: ['조화', '야성'] }]);
  assert.deepEqual(['야생의 징표', '무리의 우두머리', '달빛야수 오라'].map(s), ['ok', 'none', 'none']);
  s = state([{ classId: 1, spec: '방어', role: 'tank', status: 'absent' }]);
  assert.equal(s('전투의 외침'), 'none');

  // 성기사 한 명은 축복 셋 중 하나만 채운다
  const filled = (...ids) => buffsOf({ raid: 'barrow', slots: { tank: 2, dps: 5, heal: 3 }, signups: ids.map((classId) => ({ classId, spec: '기타', role: 'dps' })) }).map((g) => g.filled);
  assert.deepEqual(filled(2), [1, 1, 1]);
  assert.deepEqual(filled(2, 2, 2, 7), [5, 2, 2]);
  assert.ok(buffsOf({ raid: 'barrow', slots: { tank: 2, dps: 5, heal: 3 }, signups: [] }).flatMap((g) => g.list).every((b) => existsSync(new URL(`../../site/assets/buffs/${b.icon}.webp`, import.meta.url))));
});

test('매주 반복과 참석 응답', async () => {
  assert.deepEqual(weekly('2098-12-25', 3), ['2098-12-25', '2099-01-01', '2099-01-08']);
  assert.equal((await call('POST', '/api/raids', { ...raid, repeat: 13 }, admin))[0], 400);
  const note = 'repeat ' + Math.random();
  const [, first] = await call('POST', '/api/raids', { ...raid, note, repeat: 3 }, admin);
  assert.equal(first.count, 3);
  const mine = async () => (await call('GET', '/api/raids'))[1].filter((r) => r.note === note);
  assert.deepEqual((await mine()).map((r) => [r.date, 'repeat' in r]), [['2099-01-02', false], ['2099-01-09', false], ['2099-01-16', false]]);

  const base = `/api/raids/${first.id}/signups`;
  const get = async () => (await mine()).find((r) => r.id === first.id);
  const [, a] = await call('POST', base, { ...tank('가 나'), status: 'late' });
  const [, b] = await call('POST', base, { ...tank('다 라'), status: '이상한 값' });
  assert.deepEqual((await get()).signups.map((s) => s.status), ['late', undefined]);
  const own = { 'X-Edit-Token': a.token };
  await call('PUT', `${base}/${a.id}`, { ...tank('가 나'), status: 'absent' }, own);
  let l = lineup(await get());
  assert.deepEqual([l.tank.in.map((s) => s.name), l.tank.wait.length, headcount(await get()).total], [['다 라'], 0, 1]);
  // 불참에서 돌아오면 맨 뒤로 간다
  await call('PUT', `${base}/${a.id}`, tank('가 나'), own);
  l = lineup(await get());
  assert.deepEqual([l.tank.in[0].name, l.tank.wait[0].name], ['다 라', '가 나']);
  assert.equal(goesLast({ role: 'dps', status: 'late' }, { role: 'dps' }), false);
  for (const r of await mine()) assert.equal((await call('DELETE', `/api/raids/${r.id}`, null, admin))[0], 200);
});
