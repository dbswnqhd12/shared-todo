// SOP · 가이드 — 글은 /api/prepack?kind=sop, 첨부 파일은 /api/files?kind=sop 로 들어와요
// (Vercel 무료 요금제의 서버 파일 수 한도 때문에 같이 써요)
//   GET    /api/prepack?kind=sop            → { docs }            보기는 로그인한 누구나
//   POST   /api/prepack?kind=sop   {…글}    → { doc }             관리자 · 'SOP · 가이드' 권한
//   PATCH  /api/prepack?kind=sop&id=ID {…글, at, revise?, revNote?} → { doc }
//          revise = SOP 개정으로 남기기 (개정 번호 +1, 바뀐 점 기록)
//          at = 내가 고치기 시작할 때의 수정 시각. 그 사이 다른 사람이 고쳤으면 덮어쓰지 않고 알려 줘요
//   DELETE /api/prepack?kind=sop&id=ID      → { ok }
//   POST   /api/files?kind=sop&id=ID&f=파일ID&i=조각번호&n=조각수&name=이름   본문 = 조각(4MB까지) → { doc } (마지막 조각) | { ok }
//   GET    /api/files?kind=sop&id=ID&f=파일ID   → 파일
//   DELETE /api/files?kind=sop&id=ID&f=파일ID   → { doc }
// 글 = { id, kind: sop|guide, cat, title, blocks: [{ t: step|text|head|warn, x, img? }], files, v, hist, pin, by, made, at }
// 파일 = { f, n(이름), t(종류), s(크기), ps: [{ p, u }] }   큰 파일은 4MB씩 나눠 저장하고 받을 때 이어 붙여요
import { put, get, del } from '@vercel/blob';
import { redis, pipeline, parseHash, body, guard, fail, newId, kstToday, UserError } from './store.js';

const HKEY = 'sop:docs';
const MAX_DOCS = 300, MAX_BLOCKS = 80, MAX_FILES = 20;
const MB = 1024 * 1024, PART = 4 * MB, MAX_PARTS = 5;
// Vercel Blob 무료 한도(저장 1GB · 올리기 월 2,000번 · 읽기 월 10,000번)를 넘으면 사이트의 모든 첨부가 30일 막혀요.
// 과매입 PDF · 달력 사진 몫을 남기려고 여기서는 더 낮은 선에서 멈춰요
const CAP = { bytes: 500 * MB, up: 1000, rd: 7000 };
const month = () => kstToday().slice(0, 7);
const upKey = () => `sop:up:${month()}`, rdKey = () => `sop:rd:${month()}`;

const line = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const text = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
const FID = /^[a-z0-9]{6,16}$/;

function clean(b, base) {
  const o = { ...base };
  if ('kind' in b) o.kind = b.kind === 'guide' ? 'guide' : 'sop';
  if ('cat' in b) o.cat = line(b.cat, 20) || '기타';
  if ('title' in b) o.title = line(b.title, 100);
  if ('pin' in b) o.pin = Boolean(b.pin);
  if ('blocks' in b) {
    if (!Array.isArray(b.blocks)) throw new UserError('저장할 내용이 올바르지 않아요.');
    if (b.blocks.length > MAX_BLOCKS) throw new UserError(`한 글에 ${MAX_BLOCKS}칸까지 쓸 수 있어요. 글을 나눠 주세요.`);
    o.blocks = b.blocks.map(x => {
      const r = { t: ['step', 'text', 'head', 'warn'].includes(x?.t) ? x.t : 'text', x: text(x?.x, 2000) };
      if (FID.test(x?.img || '')) r.img = x.img;
      return r;
    }).filter(r => r.x || r.img);
  }
  if (!o.title) throw new UserError('제목을 적어 주세요.');
  return o;
}

async function load(id) {
  const raw = await redis('HGET', HKEY, id);
  if (!raw) throw new UserError('이미 삭제된 글이에요.');
  return JSON.parse(raw);
}
const save = d => redis('HSET', HKEY, d.id, JSON.stringify(d));
// 저장소 주소(ps)는 화면에 보내지 않아요
const view = d => ({ ...d, files: (d.files || []).map(({ ps, ...f }) => f) });

async function drop(files) {
  if (!files.length) return;
  const ps = files.flatMap(f => f.ps || []);
  try { if (ps.length) await del(ps.map(p => p.u)); } catch { /* 저장소에서 이미 없어도 목록에서는 빼요 */ }
  await redis('INCRBY', 'sop:bytes', -files.reduce((n, f) => n + (f.s || 0), 0));
}

export default async function sopHandler(req, res) {
  if (!(await guard(req, res, { perm: 'sop' }))) return;
  try {
    const id = String(req.query?.id || ''), b = body(req), now = new Date().toISOString(), by = req.user.name;
    if (req.method === 'GET') {
      return res.status(200).json({ docs: parseHash(await redis('HGETALL', HKEY)).map(view) });
    }
    if (req.method === 'POST') {
      if (await redis('HLEN', HKEY) >= MAX_DOCS) throw new UserError(`글은 ${MAX_DOCS}개까지 등록할 수 있어요. 안 쓰는 글을 지워 주세요.`);
      const d = clean({ kind: 'sop', cat: '', title: '', blocks: [], pin: false, ...b }, { id: newId(), files: [], v: 1, hist: [], by, made: now, at: now });
      await save(d);
      return res.status(201).json({ doc: view(d) });
    }
    if (!id) throw new UserError('어떤 글인지 알 수 없어요.');
    const cur = await load(id);
    if (req.method === 'PATCH') {
      if (b.at && b.at !== cur.at) throw new UserError(`그 사이 ${cur.by} 님이 이 글을 고쳤어요. 쓴 내용을 복사해 두고, 새로고침한 뒤 다시 고쳐 주세요.`);
      const d = clean(b, cur);
      d.at = now; d.by = by;
      if (b.revise && d.kind === 'sop') {
        d.v = (cur.v || 1) + 1;
        d.hist = [{ v: d.v, at: now, by, note: line(b.revNote, 200) }, ...(cur.hist || [])].slice(0, 30);
      }
      await save(d);
      return res.status(200).json({ doc: view(d) });
    }
    if (req.method === 'DELETE') {
      await redis('HDEL', HKEY, id);
      await drop(cur.files || []);
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return res.status(405).json({ error: '지원하지 않는 요청이에요.' });
  } catch (e) { return fail(res, e); }
}

// ---- 첨부 파일 ----
const OFFICE = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', ...OFFICE };
// 종류는 파일 앞부분(매직 넘버)으로 확인해요. 오피스 파일은 zip이라 확장자도 같이 봐요
function typeOf(buf, name) {
  const hex = buf.subarray(0, 8).toString('hex'), s = buf.subarray(0, 12).toString('latin1');
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (hex === '89504e470d0a1a0a') return 'png';
  if (s.startsWith('RIFF') && s.slice(8) === 'WEBP') return 'webp';
  if (s.startsWith('%PDF-')) return 'pdf';
  const ext = (/\.(\w+)$/.exec(name) || [])[1]?.toLowerCase();
  return hex.startsWith('504b0304') && Object.hasOwn(OFFICE, ext || '') ? ext : '';
}

async function readPart(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > PART) throw new UserError('파일 조각이 너무 커요.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

export async function sopFiles(req, res) {
  if (!(await guard(req, res, { perm: 'sop' }))) return;
  try {
    const q = req.query || {}, id = String(q.id || ''), fid = String(q.f || '');
    if (!id || !FID.test(fid)) throw new UserError('어떤 파일인지 알 수 없어요.');

    if (req.method === 'POST') {
      const i = Number(q.i) || 0, n = Number(q.n) || 1;
      if (!Number.isInteger(i) || !Number.isInteger(n) || n < 1 || n > MAX_PARTS || i < 0 || i >= n) throw new UserError('파일은 20MB까지 올릴 수 있어요.');
      const doc = await load(id);
      if ((doc.files || []).length >= MAX_FILES) throw new UserError(`한 글에 파일은 ${MAX_FILES}개까지 붙일 수 있어요.`);
      if ((doc.files || []).some(f => f.f === fid)) throw new UserError('이미 올린 파일이에요.');
      const name = line(q.name, 100).replace(/[\\/:*?"<>|]/g, '_') || '파일';
      const buf = await readPart(req);
      if (!buf.length) throw new UserError('빈 파일이에요.');
      if (buf.length > PART) throw new UserError('파일 조각이 너무 커요.');
      const tmp = `sop:part:${id}:${fid}`;
      let st = { t: '', s: 0, ps: [] };
      if (i === 0) {
        st.t = typeOf(buf, name);
        if (!st.t) throw new UserError('사진, PDF, PPT · 엑셀 · 워드(pptx · xlsx · docx)만 올릴 수 있어요.');
      } else {
        const raw = await redis('GET', tmp);
        if (raw) st = JSON.parse(raw);
        if (st.ps.length !== i) throw new UserError('올리다가 끊겼어요. 파일을 다시 올려 주세요.');
      }
      const [used, ups] = await pipeline([['GET', 'sop:bytes'], ['GET', upKey()]]);
      if ((Number(used) || 0) + st.s + buf.length > CAP.bytes) throw new UserError('SOP · 가이드 파일 공간(500MB)이 가득 찼어요. 안 쓰는 글이나 파일을 지워 주세요.');
      if ((Number(ups) || 0) >= CAP.up) throw new UserError('이번 달에 올릴 수 있는 횟수를 다 썼어요. 다음 달에 다시 올려 주세요.');
      const blob = await put(`sop/${id}/${fid}.${st.t}`, buf, { access: 'private', addRandomSuffix: true, contentType: n > 1 ? 'application/octet-stream' : TYPE[st.t] });
      st.ps.push({ p: blob.pathname, u: blob.url }); st.s += buf.length;
      await pipeline([['INCR', upKey()], ['EXPIRE', upKey(), 3456000], ['INCRBY', 'sop:bytes', buf.length]]);
      if (i < n - 1) {
        await redis('SET', tmp, JSON.stringify(st), 'EX', 3600);
        return res.status(200).json({ ok: true });
      }
      let fresh;
      try { fresh = await load(id); } catch (e) { await drop([st]); throw e; }   // 올리는 사이에 글이 지워졌으면 파일도 치워요
      fresh.files = [...(fresh.files || []), { f: fid, n: name, ...st }];
      await save(fresh);
      if (n > 1) await redis('DEL', tmp);
      return res.status(201).json({ doc: view(fresh) });
    }

    const doc = await load(id);
    const f = (doc.files || []).find(x => x.f === fid);
    if (req.method === 'GET') {
      if (!f) return res.status(404).json({ error: '파일을 찾지 못했어요.' });
      const [rd] = await pipeline([['INCRBY', rdKey(), f.ps.length], ['EXPIRE', rdKey(), 3456000]]);
      if (rd > CAP.rd) throw new UserError('이번 달 파일 열기 무료 한도를 다 썼어요. 글은 그대로 볼 수 있고, 파일은 다음 달에 다시 열려요.');
      const open = async p => { const r = await get(p.p, { access: 'private' }); return r && r.statusCode === 200 ? r.stream : null; };
      const first = await open(f.ps[0]);
      if (!first) return res.status(404).json({ error: '파일을 찾지 못했어요.' });
      res.setHeader('Content-Type', TYPE[f.t] || 'application/octet-stream');
      res.setHeader('Content-Disposition', `${Object.hasOwn(OFFICE, f.t) ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.n)}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // 파일은 바뀌지 않아요(새로 올리면 파일ID가 달라져요) → 브라우저가 보관해서 읽기 횟수를 아껴요
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      try {
        for (let k = 0; k < f.ps.length; k++) {
          const s = k ? await open(f.ps[k]) : first;
          if (!s) throw new Error('파일 조각이 없어요');
          for await (const c of s) if (!res.write(c)) await new Promise(ok => { res.once('drain', ok); res.once('close', ok); });
        }
        res.end();
      } catch (e) { res.destroy(e); }   // 일부만 보낸 파일이 온전한 것처럼 보이지 않게 끊어요
      return;
    }
    if (req.method === 'DELETE') {
      if (f) {
        doc.files = doc.files.filter(x => x.f !== fid);
        await save(doc);
        await drop([f]);
      }
      return res.status(200).json({ doc: view(doc) });
    }
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: '지원하지 않는 요청이에요.' });
  } catch (e) { return fail(res, e); }
}
