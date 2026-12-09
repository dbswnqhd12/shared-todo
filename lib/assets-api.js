// 자산 관리 (PDA · 노트북) — /api/prepack?kind=assets 로 들어와요 (Vercel 무료 요금제의 서버 파일 수 한도 때문에 같이 써요)
//   GET                       → { items, log, rev }   기기 목록 + 최근 기록 300건
//   POST   {…기기}             → 등록 (관리자)          여러 대: { many: [{…}, …] }
//   PATCH  ?id=ID {…기기}      → 수정 (관리자)
//   DELETE ?id=ID              → 삭제 (관리자)
//   POST   ?id=ID&act=out {who, note, name?} → 대여 (로그인한 누구나)
//   POST   ?id=ID&act=in  {note, name?}      → 반납 (로그인한 누구나)
// 기기 한 대 = { id, type, no, model, serial, place, note, state, who, since, by, at }
//   state: ok(보관) · out(사용 중) · fix(수리 중) · lost(분실) · gone(폐기)
// 기록 한 줄 = { at, act, id, no, type, who, by, note }   act: add · edit · del · out · in · state
import { redis, pipeline, parseHash, body, guard, fail, newId, UserError } from './store.js';
import { TEAM } from './auth.js';

const HKEY = 'assets', LKEY = 'asset-log', LOG_MAX = 3000, MAX_ITEMS = 1000;
const TYPES = ['PDA', '노트북', '기타'];
const STATES = ['ok', 'out', 'fix', 'lost', 'gone'];
const STATE_NAME = { ok: '보관', out: '사용 중', fix: '수리 중', lost: '분실', gone: '폐기' };

const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);

function clean(input, base) {
  const o = { ...base };
  if ('type' in input) o.type = TYPES.includes(input.type) ? input.type : '기타';
  if ('no' in input) o.no = txt(input.no, 40);
  if ('model' in input) o.model = txt(input.model, 60);
  if ('serial' in input) o.serial = txt(input.serial, 60);
  if ('place' in input) o.place = txt(input.place, 60);
  if ('note' in input) o.note = txt(input.note, 300);
  if ('state' in input && input.state !== 'out') o.state = STATES.includes(input.state) ? input.state : 'ok';
  if (!o.no) throw new UserError('관리번호를 적어 주세요.');
  return o;
}

// 공용 비밀번호로 들어온 사람은 모두 같은 계정이라 화면에서 적은 이름을 써요
function actor(req, b) {
  if (req.user.id !== TEAM) return req.user.name;
  const n = txt(b.name, 20);
  if (!n) throw new UserError('공용 계정이라 이름을 적어 주세요.');
  return n + ' (공용)';
}

const logCmd = e => [['LPUSH', LKEY, JSON.stringify({ at: new Date().toISOString(), ...e })], ['LTRIM', LKEY, 0, LOG_MAX - 1]];

export default async function assetsHandler(req, res) {
  const act = String(req.query?.act || '');
  const anyone = req.method === 'POST' && (act === 'out' || act === 'in');
  if (!(await guard(req, res, { anyone }))) return;
  try {
    const id = req.query?.id ? String(req.query.id) : '';
    const b = body(req);

    if (req.method === 'GET') {
      const [flat, log, rev] = await pipeline([['HGETALL', HKEY], ['LRANGE', LKEY, 0, 299], ['GET', 'rev']]);
      const items = parseHash(flat);
      const lg = (log || []).map(s => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean);
      return res.status(200).json({ items, log: lg, rev: Number(rev) || 0 });
    }

    if (anyone) {
      if (!id) throw new UserError('어떤 기기인지 알 수 없어요.');
      const raw = await redis('HGET', HKEY, id);
      if (!raw) return res.status(404).json({ error: '삭제된 기기예요.' });
      const it = JSON.parse(raw), by = actor(req, b), note = txt(b.note, 200);
      if (act === 'out') {
        if (it.state === 'out') throw new UserError(`이미 ${it.who || '다른 사람'} 님이 쓰고 있어요. 먼저 반납하세요.`);
        if (it.state !== 'ok') throw new UserError(`${STATE_NAME[it.state] || ''} 상태라 대여할 수 없어요.`);
        const who = txt(b.who, 30) || by.replace(/ \(공용\)$/, '');
        Object.assign(it, { state: 'out', who, since: new Date().toISOString() });
        await pipeline([['HSET', HKEY, id, JSON.stringify(it)], ...logCmd({ act: 'out', id, no: it.no, type: it.type, who, by, note }), ['INCR', 'rev']]);
      } else {
        if (it.state !== 'out') throw new UserError('대여 중인 기기가 아니에요.');
        const who = it.who;
        Object.assign(it, { state: 'ok', who: '', since: '' });
        await pipeline([['HSET', HKEY, id, JSON.stringify(it)], ...logCmd({ act: 'in', id, no: it.no, type: it.type, who, by, note }), ['INCR', 'rev']]);
      }
      return res.status(200).json({ item: it });
    }

    const by = req.user.name;
    if (req.method === 'POST') {
      const list = Array.isArray(b.many) ? b.many.slice(0, 300) : [b];
      const have = parseHash(await redis('HGETALL', HKEY));
      if (have.length + list.length > MAX_ITEMS) throw new UserError(`기기는 최대 ${MAX_ITEMS}대까지 등록할 수 있어요.`);
      const nos = new Set(have.map(x => x.no.toLowerCase()));
      const cmds = [], added = [];
      for (const raw of list) {
        const it = clean({ type: 'PDA', state: 'ok', ...raw }, { id: newId(), who: '', since: '', at: new Date().toISOString(), by });
        if (nos.has(it.no.toLowerCase())) throw new UserError(`관리번호 ${it.no}는 이미 있어요.`);
        nos.add(it.no.toLowerCase());
        cmds.push(['HSET', HKEY, it.id, JSON.stringify(it)], ...logCmd({ act: 'add', id: it.id, no: it.no, type: it.type, by }));
        added.push(it);
      }
      await pipeline([...cmds, ['INCR', 'rev']]);
      return res.status(201).json({ items: added });
    }

    if (!id) throw new UserError('어떤 기기인지 알 수 없어요.');
    const raw = await redis('HGET', HKEY, id);
    if (!raw) return res.status(404).json({ error: '이미 삭제된 기기예요.' });
    const cur = JSON.parse(raw);

    if (req.method === 'PATCH') {
      const it = clean(b, cur);
      if (it.no.toLowerCase() !== cur.no.toLowerCase()) {
        const dup = parseHash(await redis('HGETALL', HKEY)).some(x => x.id !== id && x.no.toLowerCase() === it.no.toLowerCase());
        if (dup) throw new UserError(`관리번호 ${it.no}는 이미 있어요.`);
      }
      // 사용 중인 기기를 수리/분실 등으로 바꾸면 대여는 끝나요
      if (cur.state === 'out' && 'state' in b && b.state !== 'out') { it.who = ''; it.since = ''; }
      else if (cur.state === 'out') it.state = 'out';
      it.at = new Date().toISOString(); it.by = by;
      const changed = it.state !== cur.state;
      await pipeline([['HSET', HKEY, id, JSON.stringify(it)],
        ...logCmd({ act: changed ? 'state' : 'edit', id, no: it.no, type: it.type, by, note: changed ? `${STATE_NAME[cur.state]} → ${STATE_NAME[it.state]}` : '' }), ['INCR', 'rev']]);
      return res.status(200).json({ item: it });
    }

    if (req.method === 'DELETE') {
      await pipeline([['HDEL', HKEY, id], ...logCmd({ act: 'del', id, no: cur.no, type: cur.type, by }), ['INCR', 'rev']]);
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return res.status(405).json({ error: '지원하지 않는 요청이에요.' });
  } catch (e) { return fail(res, e); }
}
