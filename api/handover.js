// 시프트 교대 인수인계
//   GET /api/handover → { rev, day }
//   PUT /api/handover  { field, value }  (value 가 null 이나 '' 면 삭제)
//   PUT /api/handover  { fields: { field: value, ... } }  (여러 칸을 한 번에 — 엑셀로 Backlog 채울 때)
// 한 장짜리 인수인계 표를 모두가 이어서 고쳐 써요 (날짜도 칸 하나)
// 칸: 날짜, 챔버별 이관 현황 (PLT 칸, 냉동 챔버 차량번호, 비고), 프리팩, Backlog(NYS·NYR, RC 차량 목록, 불러온 파일 정보), 마지막 수정(edited)
import { K, redis, pipeline, body, guard, fail, isDate, kstToday, UserError } from '../lib/store.js';

const SHEET = 'ho:sheet';
const dayKey = d => `ho:${d}`;         // 예전 날짜별 기록 (처음 한 번 옮겨 오기용)
const MAX_FIELDS = 600;
const SLA_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;   // Backlog SLA 'YYYY-MM-DD HH:MM'
// SLA 시간대별 NYS unit (XD·RC): 'YYYY-MM-DD HH:00=수량|…'
const SLAQ_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}=\d+(\.\d+)?(\|\d{4}-\d{2}-\d{2} \d{2}:\d{2}=\d+(\.\d+)?)*$/;

const COLS = 'pre|c1g|c1m|c2g|c2m|c3g|c3m|c5|c6|c7';
const ROWS = 'ilban|rocket|wm|iwit|direct';
const DAY_FIELD = new RegExp(`^(cell:(${ROWS}):(${COLS})|note:(pre|c1|c2|c3|c5|c6|c7)|car:(c5|c6|c7)|ppq:(sr|egg|bread|perilla)|ny:(xd|rc|rm):(nys|nyr)|sla:(xd|rc)|slaq:(xd|rc)|rcCars|nySrc|date)$`);

// 마지막으로 고친 사람 · 시각 (화면에서 직접 저장할 수는 없고, 저장할 때마다 서버가 적어요)
const editedBy = req => ({ n: req.user.name, at: new Date().toISOString() });

function cleanValue(v, max = 2000) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number') {
    const s = String(v);
    if (s.length > max) throw new UserError(`내용이 너무 길어요. ${max}자 이하로 적어 주세요.`);
    return s;
  }
  if (typeof v === 'object' && !Array.isArray(v)) {
    const keys = Object.keys(v);
    if (keys.length > 10) throw new UserError('저장할 수 없는 값이에요.');
    const out = {};
    for (const k of keys) {
      const x = v[k];
      if (!/^\w{1,20}$/.test(k) || (x !== null && typeof x !== 'string' && typeof x !== 'number')) throw new UserError('저장할 수 없는 값이에요.');
      const s = x === null ? '' : String(x);
      if (s.length > 1000) throw new UserError('내용이 너무 길어요. 1000자 이하로 적어 주세요.');
      out[k] = s;
    }
    return out;
  }
  throw new UserError('저장할 수 없는 값이에요.');
}

function parseHash(flat) {
  const o = {};
  for (let i = 0; i < (flat || []).length; i += 2) {
    try { o[flat[i]] = JSON.parse(flat[i + 1]); } catch { /* 건너뜀 */ }
  }
  return o;
}

export default async function handler(req, res) {
  if (!(await guard(req, res, { perm: 'ho' }))) return;
  try {
    if (req.method === 'GET') {
      let [rev, d] = await pipeline([['GET', K.rev], ['HGETALL', SHEET]]);
      if (!d || !d.length) {
        // 처음 한 번: 오늘 날짜로 적어 둔 예전 기록이 있으면 한 장짜리 표로 옮겨요
        const today = kstToday();
        const old = await redis('HGETALL', dayKey(today));
        if (old && old.length) {
          await redis('HSET', SHEET, ...old, 'date', JSON.stringify(today));
          d = [...old, 'date', JSON.stringify(today)];
        }
      }
      return res.status(200).json({ rev: Number(rev) || 0, day: parseHash(d) });
    }

    if (req.method === 'PUT' && body(req).fields) {
      const f = body(req).fields;
      if (typeof f !== 'object' || Array.isArray(f)) throw new UserError('저장할 수 없는 값이에요.');
      const entries = Object.entries(f);
      if (!entries.length || entries.length > 20) throw new UserError('한 번에 저장할 수 있는 칸 수를 넘었어요.');
      const cmds = [];
      for (const [field, value] of entries) {
        if (!DAY_FIELD.test(field)) throw new UserError('저장할 수 없는 칸이에요.');
        // SLA 시간대별 수량은 밀린 시간이 길면 길어져요 (한 시간에 25자 정도 · 2주치까지)
        const v = cleanValue(value, field.startsWith('slaq:') ? 10000 : 2000);
        if (field === 'date' && v && !isDate(v)) throw new UserError('날짜가 올바르지 않아요.');
        if (field.startsWith('sla:') && v && !SLA_RE.test(v)) throw new UserError('SLA 시간이 올바르지 않아요.');
        if (field.startsWith('slaq:') && v && !SLAQ_RE.test(v)) throw new UserError('SLA 시간대별 수량이 올바르지 않아요.');
        cmds.push(v === null || v === '' ? ['HDEL', SHEET, field] : ['HSET', SHEET, field, JSON.stringify(v)]);
      }
      const edited = editedBy(req);
      cmds.push(['HSET', SHEET, 'edited', JSON.stringify(edited)], ['INCR', K.rev]);
      const out = await pipeline(cmds);
      return res.status(200).json({ ok: true, edited, rev: out[out.length - 1] });
    }

    if (req.method === 'PUT') {
      const b = body(req);
      const field = String(b.field || '');
      if (!DAY_FIELD.test(field)) throw new UserError('저장할 수 없는 칸이에요.');
      const v = cleanValue(b.value);
      const remove = v === null || v === '';
      if (field === 'date' && !remove && !isDate(v)) throw new UserError('날짜가 올바르지 않아요.');
      if (field.startsWith('sla:') && !remove && !SLA_RE.test(v)) throw new UserError('SLA 시간이 올바르지 않아요.');
      if (field.startsWith('slaq:') && !remove && !SLAQ_RE.test(v)) throw new UserError('SLA 시간대별 수량이 올바르지 않아요.');
      if (!remove && (await redis('HLEN', SHEET)) >= MAX_FIELDS && !(await redis('HEXISTS', SHEET, field))) {
        throw new UserError('더 이상 추가할 수 없어요.');
      }
      const edited = editedBy(req);
      const out = await pipeline([
        remove ? ['HDEL', SHEET, field] : ['HSET', SHEET, field, JSON.stringify(v)],
        ['HSET', SHEET, 'edited', JSON.stringify(edited)],
        ['INCR', K.rev],
      ]);
      return res.status(200).json({ ok: true, edited, rev: out[out.length - 1] });
    }

    res.setHeader('Allow', 'GET, PUT');
    return res.status(405).json({ error: '지원하지 않는 요청이에요.' });
  } catch (e) {
    return fail(res, e);
  }
}
