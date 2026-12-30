// 로컬 서버(npm run dev)를 켠 뒤 API=http://127.0.0.1:8787 npm test 로 실행합니다. 운영진 암호는 "test" 기준입니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { endAt, lineup, parseTime, startAt, wantedOf } from '../../site/rules.js';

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
