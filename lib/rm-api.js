// RM 진열 (하차한 순서대로 진열하는지 관리) — /api/prepack?kind=rm 로 들어와요 (Vercel 무료 요금제의 서버 파일 수 한도 때문에 같이 써요)
//   GET    &week=YYYY-MM-DD        → { items, today, centers }   그 날짜가 든 주(일~토)에 입차한 차량. 이번 주면 지난주까지 입차해 아직 진열중이거나 이번 주에 끝낸 차량도 함께
//   POST   { car, center?, arrive } → { item }           관리자 · 'RM 진열' 권한
//   PATCH  &id=ID { car?, center?, arrive?, state? } → { item }
//   DELETE &id=ID                  → { ok }
// 차량 = { id, car(차량번호), center(센터, 비워도 됨), arrive('YYYY-MM-DDTHH:MM' 한국 시간), state(ing 진열중 | done 진열완료), doneAt, doneBy, by }
// 보낼 때만 붙는 값: no = 그날 입차 순번, early = 먼저 입차한 차량보다 먼저 진열완료됨
// 저장은 입차한 달마다 해시 하나(rm:YYYY-MM). id 앞 7글자가 저장된 달이라, 입차 달을 고치면 id도 바뀌어요
import { redis, pipeline, parseHash, body, guard, fail, newId, isDate, kstToday, UserError } from './store.js';

const KEY = month => `rm:${month}`;
const MAX_MONTH = 3000;
const ID = /^(\d{4}-(?:0[1-9]|1[0-2]))_[\w-]{1,40}$/;
const kstNow = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16);

function prevMonth(m) {
  const [y, n] = m.split('-').map(Number);
  return n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}`;
}
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
const weekStart = d => addDays(d, -new Date(d + 'T00:00Z').getUTCDay());   // 한 주 = 일요일 ~ 토요일
function carOf(v) {
  const s = String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (!s) throw new UserError('차량번호를 적어 주세요.');
  return s;
}
const centerOf = v => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 20);
function arriveOf(v) {
  const s = String(v ?? '');
  const d = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(s) ? new Date(s + ':00Z') : null;
  if (!d || isNaN(d) || d.toISOString().slice(0, 16) !== s) throw new UserError('입차 날짜와 시간을 확인해 주세요.');
  return s;
}
const same = (a, b) => a.arrive === b.arrive && a.car.replace(/\s/g, '') === b.car.replace(/\s/g, '');
const dupCheck = (it, list) => {
  if (list.some(x => x.id !== it.id && same(x, it))) throw new UserError('같은 차량이 같은 입차 시간으로 이미 있어요.');
};
const order = (a, b) => a.arrive.localeCompare(b.arrive) || a.id.localeCompare(b.id);

// 순번(그날 입차 순)과, 먼저 입차한 차량이 아직 진열중이거나 더 늦게 끝났는지 표시해요 (입차 시간이 같으면 따지지 않아요)
function mark(list) {
  const out = [...list].sort(order);
  const nth = {};
  let before = '', group = '', at = '';     // before = 더 먼저 입차한 차량들 가운데 가장 늦은 완료 시각 ('~' = 아직 안 끝남)
  for (const it of out) {
    const day = it.arrive.slice(0, 10);
    it.no = nth[day] = (nth[day] || 0) + 1;
    if (it.arrive !== at) { if (group > before) before = group; group = ''; at = it.arrive; }
    const end = it.state === 'done' ? it.doneAt : '~';
    it.early = it.state === 'done' && before > end;
    if (end > group) group = end;
  }
  return out;
}

export default async function rmHandler(req, res) {
  if (!(await guard(req, res, { perm: 'rm' }))) return;   // 보기는 누구나, 바꾸기는 관리자 · 'RM 진열' 권한
  try {
    const b = body(req), today = kstToday();

    if (req.method === 'GET') {
      const at = String(req.query?.week || '');
      const first = weekStart(isDate(at) && !isNaN(Date.parse(at)) ? at : today), last = addDays(first, 6), current = today >= first && today <= last;
      const months = [...new Set([prevMonth(first.slice(0, 7)), first.slice(0, 7), last.slice(0, 7)])];
      const flats = await pipeline(months.map(m => ['HGETALL', KEY(m)]));
      const all = flats.flatMap(parseHash);
      const centers = [...new Set(all.map(it => it.center).filter(Boolean))].sort();   // 적을 때 골라 쓰게 최근에 쓴 센터
      const items = mark(all).filter(it => {
        const d = it.arrive.slice(0, 10);
        if (d >= first && d <= last) return true;
        return current && d < first && (it.state === 'ing' || it.doneAt.slice(0, 10) >= first);
      });
      return res.status(200).json({ items, today, centers });
    }

    const by = req.user.name;
    if (req.method === 'POST') {
      const it = { id: '', car: carOf(b.car), center: centerOf(b.center), arrive: arriveOf(b.arrive), state: 'ing', doneAt: '', doneBy: '', by };
      const month = it.arrive.slice(0, 7);
      it.id = `${month}_${newId()}`;
      const have = parseHash(await redis('HGETALL', KEY(month)));
      if (have.length >= MAX_MONTH) throw new UserError(`한 달에 ${MAX_MONTH}대까지 등록할 수 있어요.`);
      dupCheck(it, have);
      await redis('HSET', KEY(month), it.id, JSON.stringify(it));
      return res.status(201).json({ item: it });
    }

    const id = String(req.query?.id || ''), month = ID.exec(id)?.[1];
    if (['PATCH', 'DELETE'].includes(req.method) && !month) throw new UserError('어떤 차량인지 알 수 없어요.');

    if (req.method === 'PATCH') {
      const raw = await redis('HGET', KEY(month), id);
      if (!raw) return res.status(404).json({ error: '이미 삭제됐거나 바뀐 차량이에요.' });
      const cur = JSON.parse(raw), it = { ...cur };
      if ('car' in b) it.car = carOf(b.car);
      if ('center' in b) it.center = centerOf(b.center);
      if ('arrive' in b) it.arrive = arriveOf(b.arrive);
      if ('state' in b) {
        if (!['ing', 'done'].includes(b.state)) throw new UserError('상태를 다시 골라 주세요.');
        // 이미 완료된 걸 또 누르면 처음 완료 시각을 지켜요
        if (b.state !== cur.state) Object.assign(it, b.state === 'done' ? { state: 'done', doneAt: kstNow(), doneBy: by } : { state: 'ing', doneAt: '', doneBy: '' });
      }
      const to = it.arrive.slice(0, 7);
      if (!same(it, cur)) dupCheck(it, parseHash(await redis('HGETALL', KEY(to))));
      if (to === month) await redis('HSET', KEY(month), id, JSON.stringify(it));
      else {
        it.id = `${to}_${newId()}`;
        await pipeline([['HSET', KEY(to), it.id, JSON.stringify(it)], ['HDEL', KEY(month), id]]);
      }
      return res.status(200).json({ item: it });
    }

    if (req.method === 'DELETE') {
      await redis('HDEL', KEY(month), id);
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return res.status(405).json({ error: '지원하지 않는 요청이에요.' });
  } catch (e) { return fail(res, e); }
}
