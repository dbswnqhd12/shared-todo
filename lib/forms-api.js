// 표준화양식 (현장에 붙이는 표지) — /api/prepack?kind=forms 로 들어와요 (Vercel 무료 요금제의 서버 파일 수 한도 때문에 같이 써요)
//   GET                     → { docs }            보기는 로그인한 누구나
//   GET    &img=사진ID       → { d }               사진 (data:image/jpeg;base64,…)
//   POST   {…양식}           → { docs }            관리자 · '표준화양식' 권한. 여러 장: { many: [{…}, …] }
//   POST   &img=1 { d }     → { img }             사진 올리기 (화면에서 줄여서 보내요)
//   PATCH  &id=ID {…양식, at} → { doc }            at = 내가 열었을 때의 수정 시각. 그 사이 다른 사람이 고쳤으면 덮어쓰지 않아요
//   DELETE &id=ID           → { ok }
// 양식 = { id, o(순서), h(제목 칸), b(아래 칸), ar(화살표 l|r), img(사진ID), nf(테두리 없음), dup(좌우 같은 내용 2장), by, at }
// 칸   = { bg(바탕색), t(줄 목록), al('l' = 왼쪽 맞춤) }   줄 = [{ x(글자), s(크기 pt), c(색, 비우면 바탕에 맞춰 자동), l(1 = 얇게) }]
import { randomBytes } from 'node:crypto';
import { redis, pipeline, parseHash, body, guard, fail, newId, UserError } from './store.js';

const HKEY = 'forms:docs', IMG = id => `forms:img:${id}`, IMGS = 'forms:imgs';
const MAX_DOCS = 500, MAX_IMGS = 100, MAX_IMG = 700_000;   // Upstash 무료는 한 번에 1MB까지라 사진은 그 안쪽으로
const IID = /^[a-f0-9]{16}$/;
const HEX = /^[0-9A-F]{6}$/;
const color = (v, d) => (HEX.test(String(v || '').toUpperCase()) ? String(v).toUpperCase() : d);

function cell(v, bg) {
  const c = { bg: color(v?.bg, bg), t: [] };
  if (v?.al === 'l') c.al = 'l';
  for (const line of (Array.isArray(v?.t) ? v.t : []).slice(0, 15)) {
    c.t.push((Array.isArray(line) ? line : []).slice(0, 40).map(r => {
      const o = { x: String(r?.x ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 200), s: Math.round(Math.min(500, Math.max(10, Number(r?.s) || 80))) };
      const k = color(r?.c, '');
      if (k) o.c = k;
      if (r?.l) o.l = 1;
      return o;
    }).filter(r => r.x));
  }
  return c;
}
function clean(b, base) {
  const o = { ...base, h: cell(b.h, '000000'), b: cell(b.b, 'FFFFFF') };
  for (const k of ['ar', 'img', 'nf', 'dup']) delete o[k];
  if (b.ar === 'l' || b.ar === 'r') o.ar = b.ar;
  if (IID.test(b.img || '')) o.img = b.img;
  if (b.nf) o.nf = 1;
  if (b.dup) o.dup = 1;
  if (!o.img && ![...o.h.t, ...o.b.t].some(l => l.some(r => r.x.trim()))) throw new UserError('빈 양식이에요. 글자를 적어 주세요.');
  return o;
}
const all = async () => parseHash(await redis('HGETALL', HKEY));
// 다른 양식이 같이 쓰지 않는 사진만 지워요 (복사한 양식은 사진을 같이 써요)
async function dropImg(img) {
  if (img && !(await all()).some(d => d.img === img)) await pipeline([['DEL', IMG(img)], ['SREM', IMGS, img]]);
}

export default async function formsHandler(req, res) {
  if (!(await guard(req, res, { perm: 'forms' }))) return;
  try {
    const id = String(req.query?.id || ''), img = String(req.query?.img || ''), b = body(req);
    const now = new Date().toISOString(), by = req.user.name;

    if (req.method === 'GET') {
      if (!img) return res.status(200).json({ docs: await all() });
      const d = IID.test(img) ? await redis('GET', IMG(img)) : null;
      if (!d) return res.status(404).json({ error: '사진을 찾지 못했어요.' });
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');   // 사진은 바뀌지 않아요 (새로 올리면 ID가 달라져요)
      return res.status(200).json({ d });
    }

    if (req.method === 'POST' && img) {
      const d = String(b.d || '');
      if (!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(d)) throw new UserError('사진을 읽지 못했어요.');
      if (d.length > MAX_IMG) throw new UserError('사진이 너무 커요.');
      if (await redis('SCARD', IMGS) >= MAX_IMGS) throw new UserError(`사진은 ${MAX_IMGS}장까지 넣을 수 있어요. 안 쓰는 사진 양식을 지워 주세요.`);
      const n = randomBytes(8).toString('hex');
      await pipeline([['SET', IMG(n), d], ['SADD', IMGS, n]]);
      return res.status(201).json({ img: n });
    }

    if (req.method === 'POST') {
      const list = Array.isArray(b.many) ? b.many : [b];
      if (!list.length) throw new UserError('저장할 양식이 없어요.');
      const have = await all();
      if (have.length + list.length > MAX_DOCS) throw new UserError(`양식은 ${MAX_DOCS}개까지 저장할 수 있어요.`);
      const top = have.reduce((n, d) => Math.max(n, d.o || 0), 0);
      const docs = list.map((x, i) => clean(x || {}, { id: newId() + i, o: top + 1 + i, by, at: now }));
      await redis('HSET', HKEY, ...docs.flatMap(d => [d.id, JSON.stringify(d)]));
      return res.status(201).json({ docs });
    }

    const raw = id && await redis('HGET', HKEY, id);
    if (!raw) throw new UserError('이미 삭제된 양식이에요.');
    const cur = JSON.parse(raw);
    if (req.method === 'PATCH') {
      if (b.at !== cur.at) throw new UserError(`그 사이 ${cur.by} 님이 이 양식을 고쳤어요. '새 양식으로 저장'을 누르거나, 새로고침한 뒤 다시 고쳐 주세요.`);
      const d = clean(b, { id: cur.id, o: cur.o, by, at: now });
      await redis('HSET', HKEY, id, JSON.stringify(d));
      if (cur.img !== d.img) await dropImg(cur.img);
      return res.status(200).json({ doc: d });
    }
    if (req.method === 'DELETE') {
      await redis('HDEL', HKEY, id);
      await dropImg(cur.img);
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return res.status(405).json({ error: '지원하지 않는 요청이에요.' });
  } catch (e) { return fail(res, e); }
}
