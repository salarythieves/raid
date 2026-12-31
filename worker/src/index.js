import { DurableObject } from 'cloudflare:workers';
import { checkLock, cleanRaid, cleanSignup, confirmRaid, endAt, fromArmory, goesLast, keepPick, lockedBy, pickSpec, placeRaid, RuleError, slugOf, staleWaits, weekly } from '../../site/rules.js';

const KEEP_DAYS = 60; // 끝난 지 이만큼 지난 일정은 목록에 보내지 않습니다.
const MAX_SIGNUPS = 80;

const sha256 = async (s) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

/** 일정과 신청을 모두 담는 저장소. 요청이 한 곳을 거치므로 동시에 신청해도 순서가 꼬이지 않습니다. */
export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS raids (id TEXT PRIMARY KEY, date TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS signups (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, raid_id TEXT NOT NULL,
        slug TEXT NOT NULL, body TEXT NOT NULL, token_hash TEXT NOT NULL, UNIQUE (raid_id, slug));
    `);
    this.hits = new Map();
    this.token = null;
  }

  // 같은 주소에서 1분 안에 너무 많이 요청하면 막습니다.
  limit(key, max, ms = 60_000) {
    const now = Date.now();
    if (this.hits.size > 5000) this.hits.clear();
    const list = (this.hits.get(key) || []).filter((t) => now - t < ms);
    if (list.length >= max) throw new RuleError('요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.', 429);
    list.push(now);
    this.hits.set(key, list);
  }

  async isAdmin(req, ip) {
    const given = req.headers.get('X-Admin-Password');
    if (!given || !this.env.ADMIN_PASSWORD) return false;
    let sent = given;
    try { sent = decodeURIComponent(given); } catch { /* 인코딩되지 않은 값은 그대로 비교합니다. */ }
    if ((await sha256(sent)) === (await sha256(this.env.ADMIN_PASSWORD))) return true;
    this.limit('admin:' + ip, 10, 10 * 60_000);
    return false;
  }

  async requireAdmin(req, ip) {
    if (!this.env.ADMIN_PASSWORD) throw new RuleError('서버에 운영진 암호가 설정되지 않았습니다.', 503);
    if (!(await this.isAdmin(req, ip))) throw new RuleError('운영진 암호가 맞지 않습니다.', 403);
  }

  list() {
    const since = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
    const raids = this.sql.exec('SELECT id, body FROM raids WHERE date >= ? ORDER BY date', since).toArray()
      .map((r) => ({ id: r.id, ...JSON.parse(r.body), signups: [] }));
    const byId = new Map(raids.map((r) => [r.id, r]));
    const rows = this.sql.exec(
      'SELECT s.id, s.raid_id, s.body FROM signups s JOIN raids r ON r.id = s.raid_id WHERE r.date >= ? ORDER BY s.seq', since);
    for (const s of rows) byId.get(s.raid_id).signups.push({ id: s.id, ...JSON.parse(s.body) });
    return raids;
  }

  raid(id) {
    const row = this.sql.exec('SELECT body FROM raids WHERE id = ?', id).toArray()[0];
    if (!row) throw new RuleError('일정을 찾을 수 없습니다. 삭제되었을 수 있습니다.', 404);
    return JSON.parse(row.body);
  }

  raids() {
    return this.sql.exec('SELECT id, body FROM raids').toArray().map((r) => ({ id: r.id, ...JSON.parse(r.body) }));
  }

  // 일정과 그 신청을 함께 지웁니다. transactionSync 안에서 부릅니다.
  remove(id) {
    this.sql.exec('DELETE FROM signups WHERE raid_id = ?', id);
    this.sql.exec('DELETE FROM raids WHERE id = ?', id);
  }

  // 이 캐릭터가 같은 주, 같은 레이드의 다른 일정에 확정되어 있으면 신청을 막습니다.
  checkLock(id, slug) {
    checkLock(this.list(), { id, ...this.raid(id) }, slug);
  }

  // 무엇이 바뀌면 대기자가 자리를 얻을 수 있으므로, 바꾼 뒤마다 다른 확정 일정의 대기에서 뺍니다.
  settle() {
    for (const s of staleWaits(this.list())) this.sql.exec('DELETE FROM signups WHERE id = ?', s.id);
  }

  checkDuplicate(raidId, slug, exceptId = '') {
    if (this.sql.exec('SELECT 1 FROM signups WHERE raid_id = ? AND slug = ? AND id <> ?', raidId, slug, exceptId).toArray().length)
      throw new RuleError('이미 이 일정에 신청한 캐릭터입니다.', 409);
  }

  async blizzard(path) {
    const { BLIZZARD_CLIENT_ID: id, BLIZZARD_CLIENT_SECRET: secret } = this.env;
    const oauth = this.env.OAUTH_BASE || 'https://oauth.battle.net';
    const api = this.env.API_BASE || 'https://kr.api.blizzard.com';
    if (!id || !secret) throw new RuleError('서버에 블리자드 API 키가 설정되지 않았습니다.', 503);
    if (!this.token || this.token.until < Date.now()) {
      const res = await fetch(oauth + '/token', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + btoa(`${id}:${secret}`), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials',
      });
      if (!res.ok) throw new RuleError('블리자드 인증에 실패했습니다. API 키를 확인하세요.', 502);
      const t = await res.json();
      this.token = { value: t.access_token, until: Date.now() + (t.expires_in - 300) * 1000 };
    }
    const res = await fetch(`${api}/profile/wow/character/${path}?namespace=profile-forever-kr&locale=ko_KR`, {
      headers: { Authorization: `Bearer ${this.token.value}` },
    });
    if (res.status === 404) return null;
    if (res.status === 401) this.token = null;
    if (!res.ok) throw new RuleError('전투정보실이 응답하지 않습니다. 직접 입력해 주세요.', 502);
    return res.json();
  }

  async character(name) {
    try {
      return await this.lookup(name);
    } catch (e) {
      if (e instanceof RuleError) throw e;
      console.error(e);
      throw new RuleError('전투정보실에 연결하지 못했습니다. 직접 입력해 주세요.', 502);
    }
  }

  async lookup(name) {
    const slug = slugOf(name);
    if (!slug) throw new RuleError('캐릭터 이름을 입력하세요.');
    const path = encodeURIComponent(slug);
    const profile = await this.blizzard(path);
    if (!profile) throw new RuleError('캐릭터를 찾지 못했습니다. 이름과 성을 모두 입력했는지 확인하세요.', 404);
    return fromArmory(profile, await this.blizzard(path + '/specializations').catch(() => null));
  }

  async route(req) {
    const url = new URL(req.url);
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    const [, api, kind, id, sub, sid, action] = url.pathname.split('/');
    const body = async () => {
      const raw = await req.text();
      if (raw.length > 4000) throw new RuleError('내용이 너무 깁니다.', 413);
      try { return JSON.parse(raw) ?? {}; } catch { throw new RuleError('요청 형식이 올바르지 않습니다.'); }
    };
    const m = req.method;
    if (api !== 'api') throw new RuleError('없는 주소입니다.', 404);

    if (kind === 'character' && m === 'GET') {
      this.limit('char:' + ip, 30);
      return this.character(url.searchParams.get('name'));
    }
    if (kind === 'admin' && m === 'POST') {
      await this.requireAdmin(req, ip);
      return { ok: true };
    }
    if (kind !== 'raids') throw new RuleError('없는 주소입니다.', 404);

    if (!sub) {
      if (m === 'GET' && !id) return this.list();
      await this.requireAdmin(req, ip);
      if (m === 'POST' && !id) {
        const input = await body();
        const raid = cleanRaid(input);
        const made = weekly(raid.date, input.repeat).map((date) => ({ ...raid, date, id: crypto.randomUUID() }));
        const all = this.raids();
        for (const r of made) placeRaid(all, r);
        this.ctx.storage.transactionSync(() => {
          for (const { id: newId, ...r } of made)
            this.sql.exec('INSERT INTO raids (id, date, body) VALUES (?, ?, ?)', newId, r.date, JSON.stringify(r));
        });
        return { id: made[0].id, count: made.length };
      }
      if (m === 'PUT' && id) {
        const input = cleanRaid(await body());
        const raid = placeRaid(this.raids(), input, this.raid(id));
        this.sql.exec('UPDATE raids SET date = ?, body = ? WHERE id = ?', raid.date, JSON.stringify(raid), id);
        return { id };
      }
      if (m === 'DELETE' && id) {
        this.raid(id);
        this.ctx.storage.transactionSync(() => this.remove(id));
        return { ok: true };
      }
    }

    // 일정 확정과 확정 취소. 확정하면 같은 공대장이 같은 주에 만든 같은 레이드의 다른 일정을 한 번에 지웁니다.
    if (sub === 'confirm' && !sid && m === 'PUT') {
      await this.requireAdmin(req, ip);
      const input = await body();
      const { confirmed, ...raid } = this.raid(id);
      const all = this.list();
      const gone = confirmRaid(all, { ...raid, id }, input);
      // 다른 일정에 이미 확정된 캐릭터는 이 일정에서 빠집니다.
      const away = input.confirmed ? all.find((r) => r.id === id).signups.filter((s) => lockedBy(all, { ...raid, id }, s.slug)) : [];
      this.ctx.storage.transactionSync(() => {
        for (const other of gone) this.remove(other);
        for (const s of away) this.sql.exec('DELETE FROM signups WHERE id = ?', s.id);
        this.sql.exec('UPDATE raids SET body = ? WHERE id = ?', JSON.stringify(input.confirmed ? { ...raid, confirmed: true } : raid), id);
      });
      return { id, removed: gone.length, away: away.length };
    }

    if (sub === 'signups') {
      this.limit('sign:' + ip, 30);
      if (m === 'POST' && !sid) {
        const s = cleanSignup(await body());
        const token = crypto.randomUUID();
        const hash = await sha256(token);
        // 여기부터는 기다림(await)이 없어서 다른 신청이 끼어들지 못합니다.
        if (endAt(this.raid(id)) < Date.now()) throw new RuleError('이미 끝난 일정입니다.');
        this.checkDuplicate(id, s.slug);
        this.checkLock(id, s.slug);
        const { n } = this.sql.exec('SELECT COUNT(*) AS n FROM signups WHERE raid_id = ?', id).one();
        if (n >= MAX_SIGNUPS) throw new RuleError('신청이 가득 찼습니다.', 409);
        const newId = crypto.randomUUID();
        this.sql.exec('INSERT INTO signups (id, raid_id, slug, body, token_hash) VALUES (?, ?, ?, ?, ?)',
          newId, id, s.slug, JSON.stringify(s), hash);
        return { id: newId, token };
      }
      const find = () => {
        const row = this.sql.exec('SELECT body, token_hash FROM signups WHERE id = ? AND raid_id = ?', sid, id).toArray()[0];
        if (!row) throw new RuleError('신청을 찾을 수 없습니다.', 404);
        return row;
      };
      const save = (old, s) => {
        if (goesLast(old, s))
          this.sql.exec('UPDATE signups SET seq = (SELECT MAX(seq) + 1 FROM signups) WHERE id = ?', sid);
        this.sql.exec('UPDATE signups SET slug = ?, body = ? WHERE id = ?', s.slug, JSON.stringify(s), sid);
        return { id: sid };
      };
      if (sid && action === 'pick' && m === 'PUT') {
        await this.requireAdmin(req, ip);
        const input = await body();
        if (endAt(this.raid(id)) < Date.now()) throw new RuleError('이미 끝난 일정입니다.');
        const old = JSON.parse(find().body);
        return save(old, pickSpec(old, input));
      }
      if (sid && !action && (m === 'PUT' || m === 'DELETE')) {
        const row = find();
        const mine = (await sha256(req.headers.get('X-Edit-Token') || '')) === row.token_hash;
        if (!mine && !(await this.isAdmin(req, ip)))
          throw new RuleError('신청한 브라우저나 운영진만 바꿀 수 있습니다.', 403);
        if (m === 'DELETE') {
          this.sql.exec('DELETE FROM signups WHERE id = ?', sid);
          return { ok: true };
        }
        const s = cleanSignup(await body());
        if (endAt(this.raid(id)) < Date.now()) throw new RuleError('이미 끝난 일정입니다.');
        this.checkDuplicate(id, s.slug, sid);
        // 기다리는 사이 운영진이 확정했을 수 있어 다시 읽습니다.
        const old = JSON.parse(find().body);
        if (old.slug !== s.slug) this.checkLock(id, s.slug);
        return save(old, keepPick(s, old));
      }
    }
    throw new RuleError('없는 주소입니다.', 404);
  }

  async fetch(req) {
    try {
      const out = await this.route(req);
      if (req.method !== 'GET') this.settle();
      return Response.json(out);
    } catch (e) {
      if (!(e instanceof RuleError)) console.error(e);
      return Response.json(
        { error: e instanceof RuleError ? e.message : '서버 오류가 났습니다. 잠시 뒤 다시 시도하세요.' },
        { status: e instanceof RuleError ? e.status : 500 });
    }
  }
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim());
    const cors = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0],
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
      'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Password, X-Edit-Token',
      'Access-Control-Max-Age': '86400',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const res = await env.BOARD.get(env.BOARD.idFromName('main')).fetch(req);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  },
};
