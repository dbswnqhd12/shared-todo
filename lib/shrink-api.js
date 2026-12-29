// 쉬링크 입고 수량 — /api/prepack?kind=shrink 로 들어와요 (Vercel 무료 요금제의 서버 파일 수 한도 때문에 같이 써요)
//   GET    [&ver=N]   → { ver, list, direct, xd }   ver가 그대로면 { ver, same:true }만 보내요
//   GET    &xlsx=1    → 화면과 같은 표를 엑셀로
//   PUT    { direct } 또는 { xd }    그쪽 입고 자료만 바꿔요
//   PUT    { list }                  쉬링크 목록 등록 (목록이 비어 있을 때 한 번만. 그 뒤로는 고정)
//   POST   { sku, name, cat? }       목록에 상품 하나 추가
//   DELETE &no=N                     목록에서 한 줄 빼기
// 목록 한 줄 = { no, cat, sku(외부 SKU ID), name, c(엑셀 줄 색 RRGGBB, 없으면 '') }
// 입고 자료 = { file, at, by, from, to, rows:[[외부 SKU ID, 수량 합계, 상품명 또는 업체명], …] }   direct 직납 · xd 이관
// 상품 목록은 회사 자료라서 코드(공개 저장소)에 넣지 않고, 처음 한 번 엑셀로 등록하면 저장소에만 담겨요
import { redis, pipeline, body, guard, fail, UserError } from './store.js';
import { makeXlsx } from './xlsx.js';

const KEY = { list: 'shrink-list', direct: 'shrink-direct', xd: 'shrink-xd' }, VER = 'shrink-ver';
const MAX_LIST = 2000, MAX_ROWS = 8000;

const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u00a0]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const when = v => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(v || '')) ? String(v) : '');
const parse = (raw, d) => { try { return raw ? JSON.parse(raw) : d; } catch { return d; } };
function skuOf(v) {
  const s = String(v ?? '').trim();
  if (!/^\d{1,20}$/.test(s)) throw new UserError('외부 SKU ID는 숫자로 적어 주세요.');
  return s;
}

function cleanList(a) {
  if (!Array.isArray(a) || !a.length) throw new UserError('쉬링크 목록이 비어 있어요.');
  if (a.length > MAX_LIST) throw new UserError(`목록은 ${MAX_LIST}개까지 담을 수 있어요.`);
  const used = new Set();
  let max = Math.max(0, ...a.map(x => Number(x?.no)).filter(Number.isSafeInteger));
  return a.map(x => {
    let no = Number(x?.no);
    if (!Number.isSafeInteger(no) || no < 1 || used.has(no)) no = ++max;
    used.add(no);
    return { no, cat: txt(x?.cat, 40), sku: skuOf(x?.sku), name: txt(x?.name, 200), c: /^[0-9A-F]{6}$/.test(x?.c || '') ? x.c : '' };
  });
}
function cleanSrc(s, by) {
  if (!s || !Array.isArray(s.rows) || !s.rows.length) throw new UserError('입고 자료가 비어 있어요.');
  if (s.rows.length > MAX_ROWS) throw new UserError(`한 번에 상품 ${MAX_ROWS}개까지 올릴 수 있어요.`);
  const sum = new Map();
  for (const r of s.rows) {
    const sku = skuOf(r?.[0]), q = Number(r?.[1]);
    if (!Number.isFinite(q)) throw new UserError('입고 수량을 읽지 못했어요.');
    const cur = sum.get(sku);
    if (cur) cur[1] += q; else sum.set(sku, [sku, q, txt(r[2], 200)]);
  }
  return { file: txt(s.file, 200), at: Date.now(), by, from: when(s.from), to: when(s.to), rows: [...sum.values()] };
}

function sheet(list, direct, xd) {
  const m = s => new Map((s?.rows || []).map(r => [r[0], r[1]])), d = m(direct), x = m(xd), seen = new Set(), t = [0, 0];
  const rows = list.map(it => {
    const a = d.get(it.sku) || 0, b = x.get(it.sku) || 0;
    if (!seen.has(it.sku)) { seen.add(it.sku); t[0] += a; t[1] += b; }   // 같은 SKU가 두 줄이면 합계에는 한 번만
    const s = { border: 1, ...(it.c ? { fill: it.c } : {}) }, n = v => ({ v, s: { ...s, num: 1, align: 'right' } });
    return [it.no, it.cat, Number(it.sku) < Number.MAX_SAFE_INTEGER ? Number(it.sku) : it.sku, it.name].map(v => ({ v, s })).concat(n(a), n(b), { v: a + b, s: { ...s, num: 1, align: 'right', b: 1 } });
  });
  const T = v => ({ v, s: { b: 1, num: 1, align: 'right', border: 1 } });
  return makeXlsx([{ name: '쉬링크 입고', head: 1, widths: [7, 20, 13, 78, 14, 14, 14],
    rows: [['', '', '', { v: '총 수량 (중복 SKU는 한 번만 계산)', s: { b: 1, align: 'right', border: 1 } }, T(t[0]), T(t[1]), T(t[0] + t[1])],
      ['no.', '분류', '외부 SKU ID', '상품명', '직납 입고 수량', '이관(XD) 수량', '입고 합계'], ...rows] }]);
}

export default async function shrinkHandler(req, res) {
  if (!(await guard(req, res, { perm: 'shrink' }))) return;   // 보기는 누구나, 바꾸기는 관리자 · '쉬링크 입고' 권한
  try {
    const b = body(req), q = req.query || {};

    if (req.method === 'GET') {
      if (q.ver && !q.xlsx) {
        const v = Number(await redis('GET', VER)) || 0;
        if (v === Number(q.ver)) return res.status(200).json({ ver: v, same: true });
      }
      const [v, l, d, x] = await pipeline([['GET', VER], ['GET', KEY.list], ['GET', KEY.direct], ['GET', KEY.xd]]);
      const list = parse(l, []), direct = parse(d, null), xd = parse(x, null);
      if (q.xlsx) {
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="shrink.xlsx"');
        return res.status(200).send(Buffer.from(sheet(list, direct, xd)));
      }
      return res.status(200).json({ ver: Number(v) || 0, list, direct, xd });
    }

    if (req.method === 'PUT') {
      const cmds = [], by = req.user.name;
      if (b.list && parse(await redis('GET', KEY.list), []).length) throw new UserError('쉬링크 목록은 이미 등록돼 있어요. 바꿀 상품은 목록 고치기에서 넣거나 빼 주세요.');
      if (b.list) cmds.push(['SET', KEY.list, JSON.stringify(cleanList(b.list))]);
      for (const k of ['direct', 'xd']) if (b[k]) cmds.push(['SET', KEY[k], JSON.stringify(cleanSrc(b[k], by))]);
      if (!cmds.length) throw new UserError('저장할 내용이 없어요.');
      await pipeline([...cmds, ['INCR', VER]]);
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'POST' || req.method === 'DELETE') {
      let list = parse(await redis('GET', KEY.list), []);
      if (req.method === 'POST') {
        const it = { no: Math.max(0, ...list.map(x => x.no)) + 1, cat: txt(b.cat, 40), sku: skuOf(b.sku), name: txt(b.name, 200), c: '' };
        if (!it.name) throw new UserError('상품명을 적어 주세요.');
        const has = list.find(x => x.sku === it.sku);
        if (has) throw new UserError(`이미 목록 ${has.no}번에 있는 상품이에요.`);
        if (list.length >= MAX_LIST) throw new UserError(`목록은 ${MAX_LIST}개까지 담을 수 있어요.`);
        list.push(it);
      } else {
        const n = list.length;
        list = list.filter(x => x.no !== Number(q.no));
        if (list.length === n) return res.status(404).json({ error: '이미 목록에서 빠진 상품이에요.' });
      }
      await pipeline([['SET', KEY.list, JSON.stringify(list)], ['INCR', VER]]);
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, PUT, POST, DELETE');
    return res.status(405).json({ error: '지원하지 않는 요청이에요.' });
  } catch (e) { return fail(res, e); }
}
