// 자산 관리 (PDA · 노트북) — /api/prepack?kind=assets 로 들어와요 (Vercel 무료 요금제의 서버 파일 수 한도 때문에 같이 써요)
//   GET                       → { items, log, rev }   기기 목록 + 최근 기록 300건
//   POST   {…기기}             → 등록 (관리자)          여러 대: { many: [{…}, …] }
//   PATCH  ?id=ID {…기기}      → 수정 (관리자)
//   DELETE ?id=ID              → 삭제 (관리자)
// 주봉 님 엑셀 양식 그대로:
//   PDA   = 넘버링(no) · S/N(serial) · 바코드(barcode) · 분류(state) · 비고(note)
//   노트북 = S/N(serial) · 이용상태(state) · 비고(note)        (노트북은 S/N이 곧 번호예요)
//   state: use(사용중) · broken(고장) · damaged(파손) · repair(수리중)
// 기록 한 줄 = { at, act, id, no, type, by, note }   act: add · edit · del · state
import { redis, pipeline, parseHash, body, guard, fail, newId, UserError } from './store.js';

const HKEY = 'assets', LKEY = 'asset-log', LOG_MAX = 3000, MAX_ITEMS = 1000;
const TYPES = ['PDA', '노트북'];
const STATES = ['use', 'broken', 'damaged', 'repair'];
const STATE_NAME = { use: '사용중', broken: '고장', damaged: '파손', repair: '수리중' };

const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
const keyOf = it => `${it.type}|${it.no.toLowerCase()}`;
const low = v => String(v || '').trim().toLowerCase();

// 넘버링(종류별) · S/N · 바코드가 이미 다른 기기에 있으면 막아요 (스캔했을 때 엉뚱한 기기가 열리지 않게)
function dupOf(it, others) {
  for (const x of others) {
    if (x.id === it.id) continue;
    const name = `${x.type} ${x.no}`;
    if (keyOf(x) === keyOf(it)) return it.type === '노트북' ? `S/N ${it.serial}는 이미 ${name}에 있어요.` : `넘버링 ${it.no}는 이미 있어요.`;
    if (it.serial && low(x.serial) === low(it.serial)) return `S/N ${it.serial}는 이미 ${name}에 등록돼 있어요.`;
    if (it.barcode && low(x.barcode) === low(it.barcode)) return `바코드 ${it.barcode}는 이미 ${name}에 등록돼 있어요.`;
  }
  return '';
}

function clean(input, base) {
  const o = { ...base };
  if ('type' in input) o.type = TYPES.includes(input.type) ? input.type : 'PDA';
  if ('no' in input) o.no = txt(input.no, 40);
  if ('serial' in input) o.serial = txt(input.serial, 60);
  if ('barcode' in input) o.barcode = txt(input.barcode, 60);
  if ('note' in input) o.note = txt(input.note, 300);
  if ('state' in input) o.state = STATES.includes(input.state) ? input.state : 'use';
  if (o.type === '노트북') { o.no = o.serial; o.barcode = ''; }
  if (!o.no) throw new UserError(o.type === '노트북' ? 'S/N을 적어 주세요.' : '넘버링을 적어 주세요.');
  return o;
}

const logCmd = e => [['LPUSH', LKEY, JSON.stringify({ at: new Date().toISOString(), ...e })], ['LTRIM', LKEY, 0, LOG_MAX - 1]];

export default async function assetsHandler(req, res) {
  if (!(await guard(req, res, { perm: 'assets' }))) return;   // 보기는 누구나, 바꾸기는 관리자 · '자산 관리' 권한
  try {
    const id = req.query?.id ? String(req.query.id) : '';
    const b = body(req);

    if (req.method === 'GET') {
      const [flat, log, rev] = await pipeline([['HGETALL', HKEY], ['LRANGE', LKEY, 0, 299], ['GET', 'rev']]);
      const lg = (log || []).map(s => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean);
      return res.status(200).json({ items: parseHash(flat), log: lg, rev: Number(rev) || 0 });
    }

    const by = req.user.name;
    if (req.method === 'POST') {
      const list = Array.isArray(b.many) ? b.many.slice(0, 300) : [b];
      const have = parseHash(await redis('HGETALL', HKEY));
      if (have.length + list.length > MAX_ITEMS) throw new UserError(`기기는 최대 ${MAX_ITEMS}대까지 등록할 수 있어요.`);
      const seen = [...have];
      const cmds = [], added = [];
      for (const raw of list) {
        const it = clean({ type: 'PDA', state: 'use', serial: '', barcode: '', note: '', ...raw }, { id: newId(), at: new Date().toISOString(), by });
        const dup = dupOf(it, seen);
        if (dup) throw new UserError(list.length > 1 ? `${dup} (아무것도 등록하지 않았어요)` : dup);
        seen.push(it);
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
      if (keyOf(it) !== keyOf(cur) || low(it.serial) !== low(cur.serial) || low(it.barcode) !== low(cur.barcode)) {
        const dup = dupOf(it, parseHash(await redis('HGETALL', HKEY)));
        if (dup) throw new UserError(dup);
      }
      it.at = new Date().toISOString(); it.by = by;
      const changed = it.state !== cur.state;
      await pipeline([['HSET', HKEY, id, JSON.stringify(it)],
        ...logCmd({ act: changed ? 'state' : 'edit', id, no: it.no, type: it.type, by, note: changed ? `${STATE_NAME[cur.state] || cur.state} → ${STATE_NAME[it.state]}` : '' }), ['INCR', 'rev']]);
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
