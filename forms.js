// 표준화양식 화면 (서버: lib/forms-api.js, PPT 읽기: forms-pptx.js)
(() => {
  // ?demo=1 = 연습 모드: 로그인 없이 써 보고, 아무것도 저장하지 않아요 (팀 데이터도 읽지 않아요)
  const DEMO = new URLSearchParams(location.search).has('demo');
  const $ = id => document.getElementById(id);
  const ls = { get(k){ try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set(k,v){ try { localStorage.setItem(k, v); } catch {} }, del(k){ try { localStorage.removeItem(k); } catch {} } };
  const API = '/api/prepack?kind=forms', AUTH = '/api/state?auth=1';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const toast = m => { const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = m; document.body.append(t); setTimeout(() => t.remove(), 2600); };
  const COLORS = [['000000', '검정'], ['FFFFFF', '흰색'], ['FF0000', '빨강'], ['473AF0', '파랑'], ['110979', '남색'], ['00843D', '초록'], ['FFD400', '노랑']];
  const PAPER = { a4: ['A4 가로 1장', 'A4 landscape', 281, 1], a3: ['A3 가로 1장', 'A3 landscape', 400, 1], a4x2: ['A4에 2개', 'A4 portrait', 194, 2], a4x4: ['A4에 4개', 'A4 landscape', 136, 4] };
  const line = (x, s, c) => [{ x, s, ...(c ? { c } : {}) }];
  const BLANK = () => ({ h: { bg: '000000', t: [line('GWJ3 IB', 88)] }, b: { bg: 'FFFFFF', t: [line('여기에 글자', 110)] } });
  let me = DEMO ? { name: '연습', role: 'admin' } : null, docs = [], loaded = false, cat = '', q = '', sel = new Set();
  const canEdit = () => me?.role === 'admin' || (me?.role === 'member' && (me.perms || []).includes('forms'));
  const hdr = j => Object.assign({ 'x-auth': ls.get('auth-token') }, j ? { 'Content-Type': 'application/json' } : {});

  // ---- 서버 ----
  async function call(qs, method = 'GET', data){
    const r = await fetch(API + qs, { method, headers: hdr(!!data), ...(data ? { body: JSON.stringify(data) } : {}) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401){ ls.del('auth-token'); ls.del('auth-me'); lock(d.error); }
    if (!r.ok) throw new Error(d.error || '서버와 연결하지 못했어요. 잠시 후 다시 해 주세요.');
    return d;
  }
  const pics = new Map();   // 사진ID → Promise<dataURL>
  const picUrl = id => {
    if (!pics.has(id)) pics.set(id, call('&img=' + id).then(d => d.d).catch(e => { pics.delete(id); throw e; }));
    return pics.get(id);
  };
  let demoN = 0;
  const net = DEMO ? {
    list: async () => docs, add: async list => list.map(f => ({ ...f, id: 'demo' + ++demoN, at: '-' })), save: async (id, f) => ({ ...f, id, at: '-' }), del: async () => {},
    pic: async d => { const id = 'demo' + ++demoN; pics.set(id, Promise.resolve(d)); return id; },
  } : {
    list: async () => (await call('')).docs || [],
    add: async list => (await call('', 'POST', { many: list })).docs,
    save: async (id, f) => (await call('&id=' + encodeURIComponent(id), 'PATCH', f)).doc,
    del: id => call('&id=' + encodeURIComponent(id), 'DELETE'),
    pic: async d => { const { img } = await call('&img=1', 'POST', { d }); pics.set(img, Promise.resolve(d)); return img; },
  };
  const order = () => docs.sort((a, b) => (a.o || 0) - (b.o || 0));

  // ---- 표지 그리기 ----
  const lum = h => { const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255); return .299 * r + .587 * g + .114 * b; };
  // 색을 따로 정하지 않은 글자: 제목 칸은 흰 글자, 아래 칸은 검정 글자가 기본이고 바탕이 밝거나 어두우면 바꿔요
  const autoInk = (part, bg) => (part === 'h' ? (lum(bg) > .6 ? '000000' : 'FFFFFF') : (lum(bg) < .25 ? 'FFFFFF' : '000000'));
  const runs = l => l.map(r => `<span style="--s:${Number(r.s)}${r.c ? `;color:#${esc(r.c)}` : ''}${r.l ? ';font-weight:400' : ''}">${esc(r.x)}</span>`).join('') || '<br>';
  const tx = (f, p) => `<div class="tx${f[p].al === 'l' ? ' l' : ''}" data-p="${p}" style="--s:${f[p].t.flat()[0]?.s || (p === 'h' ? 88 : 110)}">${f[p].t.map(l => `<div>${runs(l)}</div>`).join('') || '<div><br></div>'}</div>`;
  const ARROW = d => `<svg class="arw" viewBox="0 0 650 157" preserveAspectRatio="none" aria-hidden="true"><path d="${d === 'r' ? 'M0 32H560V0L650 78 560 157V125H0z' : 'M650 32H90V0L0 78 90 157V125H650z'}"/></svg>`;
  const hasText = p => p.t.some(l => l.some(r => r.x.trim()));
  function face(f, edit){
    const cell = p => `background:#${esc(f[p].bg)};color:#${autoInk(p, f[p].bg)}`;
    const text = edit || hasText(f.b) || !(f.img || f.ar);
    return `<div class="fr"><div class="hc" style="${cell('h')}">${tx(f, 'h')}</div><div class="bc" style="${cell('b')}">${f.ar ? ARROW(f.ar) : ''}${f.img ? `<img class="pic" data-img="${esc(f.img)}" alt="">` : ''}${text ? `<div class="tw">${tx(f, 'b')}</div>` : ''}</div></div>`;
  }
  const sign = (f, edit) => `<div class="sg${f.nf ? ' nf' : ''}${edit && f.dup ? ' p1' : ''}">${face(f, edit)}${f.dup ? face(f) : ''}</div>`;
  // 글자가 칸을 넘치면 들어갈 때까지 줄여요 (저장된 크기는 그대로예요)
  function fit(root){
    const list = [...root.querySelectorAll('.tx')].map(t => ({ t, box: t.parentElement, lo: .1, hi: 1, k: 1 }));
    list.forEach(o => o.t.style.setProperty('--k', 1));
    let work = list;
    for (let i = 0; i < 7 && work.length; i++){
      // 크기 읽기를 한꺼번에 하고 바꾸기를 한꺼번에 해서, 양식이 많아도 느려지지 않아요
      const ok = work.map(o => o.t.offsetHeight <= o.box.clientHeight + 1 && o.t.scrollWidth <= o.t.clientWidth + 1);
      if (!i) work = work.filter((o, j) => !ok[j]);
      else work.forEach((o, j) => { if (ok[j]) o.lo = o.k; else o.hi = o.k; });
      work.forEach(o => { o.k = (o.lo + o.hi) / 2; o.t.style.setProperty('--k', o.k); });
    }
    work.forEach(o => o.t.style.setProperty('--k', o.lo));
  }
  const load = root => Promise.all([...root.querySelectorAll('img[data-img]')].map(async im => {
    try { im.src = await picUrl(im.dataset.img); await im.decode(); } catch { im.alt = '사진을 불러오지 못했어요'; }
  }));
  const draw = root => { fit(root); return load(root); };

  // ---- 목록 ----
  const str = p => p.t.map(l => l.map(r => r.x).join('')).join(' ').replace(/\s+/g, ' ').trim();
  const name = f => str(f.b) || str(f.h) || '사진';
  function renderList(){
    const heads = new Map();
    for (const f of docs) heads.set(str(f.h), (heads.get(str(f.h)) || 0) + 1);
    const top = [...heads].filter(([h, n]) => h && n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (cat && cat !== '*' && !top.some(([h]) => h === cat)) cat = '';
    const rest = docs.filter(f => !top.some(([h]) => h === str(f.h))).length;
    const pill = (k, t, n) => `<button type="button" class="pill" data-c="${esc(k)}" aria-pressed="${cat === k}">${esc(t)}<b>${n}</b></button>`;
    $('cats').innerHTML = pill('', '전체', docs.length) + (top.length ? top.map(([h, n]) => pill(h, h, n)).join('') + (rest ? pill('*', '그 밖', rest) : '') : '');
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = docs.filter(f => (!cat || (cat === '*' ? !top.some(([h]) => h === str(f.h)) : str(f.h) === cat)) && words.every(w => (str(f.h) + ' ' + str(f.b)).toLowerCase().includes(w)));
    $('list').innerHTML = !loaded ? '<div class="empty">불러오는 중이에요</div>'
      : list.length ? `<div class="grid">${list.map(f => `<div class="fm${sel.has(f.id) ? ' on' : ''}"><a href="#${esc(f.id)}" aria-label="${esc(name(f))} 고치기">${sign(f)}</a><label><input type="checkbox" data-id="${esc(f.id)}"${sel.has(f.id) ? ' checked' : ''}><span>${esc(name(f))}</span></label></div>`).join('')}</div>`
      : docs.length ? '<div class="empty"><b>찾는 양식이 없어요</b>다른 글자로 찾아 보세요.</div>'
      : `<div class="empty"><b>아직 양식이 없어요</b>${canEdit() ? '위의 PPT 불러오기로 표준화양식 파일을 고르면 한꺼번에 들어와요.' : '관리자가 양식을 등록하면 여기에 보여요.'}</div>`;
    draw($('list')); bar();
  }
  function bar(){ $('pbar').hidden = !sel.size; $('pCnt').textContent = `${sel.size}개 선택`; }
  $('cats').onclick = e => { const b = e.target.closest('[data-c]'); if (b){ cat = b.dataset.c; renderList(); } };
  $('q').oninput = e => { q = e.target.value; renderList(); };
  $('list').addEventListener('change', e => { const id = e.target.dataset.id; if (!id) return; if (e.target.checked) sel.add(id); else sel.delete(id); e.target.closest('.fm').classList.toggle('on', e.target.checked); bar(); });
  $('pNone').onclick = () => { sel.clear(); renderList(); };
  $('pGo').onclick = () => print(docs.filter(f => sel.has(f.id)));

  // ---- 인쇄 ----
  document.querySelectorAll('.paper').forEach(s => {
    s.innerHTML = Object.entries(PAPER).map(([k, p]) => `<option value="${k}">${p[0]}</option>`).join('');
    s.onchange = () => document.querySelectorAll('.paper').forEach(o => { o.value = s.value; });
  });
  async function print(list){
    const [, size, w, n] = PAPER[document.querySelector('.paper').value], sheet = $('sheet');
    // 한 개만 고르고 여러 개 들어가는 종이면 같은 양식으로 채워요
    const items = list.length === 1 ? Array(n).fill(list[0]) : list, pages = [];
    for (let i = 0; i < items.length; i += n) pages.push(items.slice(i, i + n));
    sheet.innerHTML = pages.map(p => `<div class="pg">${p.map(f => sign(f)).join('')}</div>`).join('');
    $('pageStyle').textContent = `@page{size:${size};margin:8mm}@media print{#sheet .sg{width:${w}mm;height:${Math.floor(w * 193 / 281 * 10) / 10}mm;aspect-ratio:auto}}`;
    await document.fonts.ready; await draw(sheet);
    window.print();
  }

  // ---- 고치기 ----
  let ed = null, dirty = false, part = 'b';   // ed = 고치는 중인 양식(사본), part = 마지막으로 누른 칸
  const stageTx = p => $('stage').querySelector(`.fr:first-child .tx[data-p="${p}"]`);
  // 화면의 글자를 저장 모양으로: 글자마다 실제로 보이는 크기 · 색 · 굵기를 읽어요
  function read(p){
    const root = stageTx(p), ink = autoInk(p, ed[p].bg), out = [[]];
    const put = node => {
      const cs = getComputedStyle(node.parentElement), hex = cs.color.match(/\d+/g).slice(0, 3).map(n => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();
      const r = { x: node.data.replace(/\u00a0/g, ' ').replace(/[\n\u200b]/g, ''), s: Math.round(Number(cs.getPropertyValue('--s'))) };
      if (!r.x) return;
      if (hex !== ink) r.c = hex;
      if (Number(cs.fontWeight) < 600) r.l = 1;
      const last = out.at(-1).at(-1);
      if (last && last.s === r.s && last.c === r.c && last.l === r.l) last.x += r.x; else out.at(-1).push(r);
    };
    const walk = (n, first) => {
      for (const c of n.childNodes){
        if (c.nodeType === 3) put(c);
        else if (c.nodeName === 'BR'){ if (c.nextSibling) out.push([]); }
        else if (c.nodeName === 'DIV' || c.nodeName === 'P'){ if (!first) out.push([]); walk(c, true); }
        else walk(c, true);
        first = false;
      }
    };
    walk(root, true);
    return out.some(l => l.length) ? out : [];
  }
  const sync = () => { ed.h.t = read('h'); ed.b.t = read('b'); };
  const touch = () => { dirty = true; };
  function renderEd(){
    $('stage').innerHTML = sign(ed, true);
    for (const p of ['h', 'b']){ const t = stageTx(p); t.contentEditable = 'true'; t.spellcheck = false; t.setAttribute('role', 'textbox'); t.setAttribute('aria-multiline', 'true'); t.setAttribute('aria-label', p === 'h' ? '제목 칸 글자' : '아래 칸 글자'); }
    draw($('stage')); panel();
  }
  function panel(){
    const press = (el, on) => el.setAttribute('aria-pressed', !!on);
    for (const [id, p] of [['hCol', 'h'], ['bCol', 'b']]) $(id).querySelectorAll('.sw').forEach(b => press(b, b.dataset.c === ed[p].bg));
    $('arw').querySelectorAll('button').forEach(b => press(b, b.dataset.ar === (ed.ar || '')));
    press($('nf'), !ed.nf); press($('dup'), ed.dup); press($('left'), ed.b.al === 'l');
    $('picBtn').textContent = ed.img ? '사진 빼기' : '사진 넣기';
    $('save').hidden = !canEdit(); $('saveAs').hidden = !canEdit() || !ed.id; $('del').hidden = !canEdit() || !ed.id;
  }
  // 틀을 바꾸는 단추: 글자를 먼저 읽어 두고 다시 그려요
  const change = fn => { sync(); fn(); touch(); renderEd(); };
  for (const id of ['tCol', 'hCol', 'bCol']) $(id).innerHTML = COLORS.map(([c, n]) => `<button class="sw" type="button" data-c="${c}" style="background:#${c}" title="${n}" aria-label="${n}"></button>`).join('');
  $('hCol').onclick = $('bCol').onclick = e => { const c = e.target.dataset.c, p = e.currentTarget.id[0]; if (c) change(() => { ed[p].bg = c; }); };
  $('arw').onclick = e => { const a = e.target.dataset.ar; if (a !== undefined) change(() => { if (a) ed.ar = a; else delete ed.ar; }); };
  $('nf').onclick = () => change(() => { if (ed.nf) delete ed.nf; else ed.nf = 1; });
  $('dup').onclick = () => change(() => { if (ed.dup) delete ed.dup; else ed.dup = 1; });
  $('left').onclick = () => change(() => { if (ed.b.al) delete ed.b.al; else ed.b.al = 'l'; });
  $('stage').addEventListener('focusin', e => { const t = e.target.closest('.tx'); if (t) part = t.dataset.p; });
  $('stage').addEventListener('input', () => { touch(); fit($('stage')); mirror(); });
  $('stage').addEventListener('mousedown', e => {   // 칸의 빈 곳을 눌러도 글자 칸에 커서가 가요
    const box = e.target.closest('.hc,.tw'), t = box?.querySelector('.tx[contenteditable]');
    if (t && !t.contains(e.target)){ e.preventDefault(); t.focus(); const s = getSelection(); s.selectAllChildren(t); s.collapseToEnd(); }
  });
  $('stage').addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').slice(0, 500)); });
  $('stage').addEventListener('drop', e => e.preventDefault());
  function mirror(){ if (ed.dup){ sync(); $('stage').querySelector('.fr:nth-child(2)').outerHTML = face(ed); draw($('stage')); } }
  // 글자 모양: 선택한 글자에, 선택이 없으면 마지막에 누른 칸 전체에
  function style(fn){
    const s = getSelection(), root = stageTx(part);
    if (!(s.rangeCount && !s.isCollapsed && root.contains(s.anchorNode) && root.contains(s.focusNode))){ root.focus({ preventScroll: true }); s.selectAllChildren(root); }
    fn(root); touch(); fit($('stage')); mirror();
  }
  document.querySelector('.side').addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });   // 글자 선택이 풀리지 않게
  $('tCol').onclick = e => { const c = e.target.dataset.c; if (c) style(() => { document.execCommand('styleWithCSS', false, true); document.execCommand('foreColor', false, '#' + c); }); };
  $('bold').onclick = () => style(() => { document.execCommand('styleWithCSS', false, true); document.execCommand('bold'); });
  document.querySelectorAll('[data-sz]').forEach(b => { b.onclick = () => style(root => {
    // 선택한 글자를 <font size=7>로 감싼 뒤, 원래 크기에 비율을 곱한 값으로 바꿔요
    document.execCommand('styleWithCSS', false, false); document.execCommand('fontSize', false, 7);
    const S = n => Number(getComputedStyle(n).getPropertyValue('--s')), clamp = n => Math.min(500, Math.max(10, Math.round(n * b.dataset.sz)));
    const hit = new Set();
    for (const f of root.querySelectorAll('font[size="7"]')){ hit.add(f); f.querySelectorAll('[style*="--s"]').forEach(x => hit.add(x)); }
    const next = [...hit].map(n => [n, clamp(S(n))]);
    for (const [n, v] of next){ n.style.setProperty('--s', v); n.removeAttribute('size'); }
  }); });
  // 사진은 긴 쪽 1400px JPEG로 줄여서 올려요 (서버 한도 안에 들어올 때까지 화질을 낮춰요)
  async function shrink(blob){
    // <img>로 읽어요: createImageBitmap은 끝이 살짝 잘린 PNG(PPT 안 사진에 있어요)를 못 열어요
    const bm = new Image(); bm.src = URL.createObjectURL(blob);
    await bm.decode().catch(() => { throw new Error('사진을 읽지 못했어요. JPG나 PNG로 올려 주세요.'); });
    for (const [side, ql] of [[1400, .85], [1400, .7], [1100, .7], [800, .6]]){
      const k = Math.min(1, side / Math.max(bm.width, bm.height)), c = document.createElement('canvas');
      c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bm, 0, 0, c.width, c.height);
      const d = c.toDataURL('image/jpeg', ql);
      if (d.length < 690000){ URL.revokeObjectURL(bm.src); return d; }
    }
    throw new Error('사진이 너무 커요.');
  }
  $('picBtn').onclick = () => { if (ed.img) change(() => { delete ed.img; }); else $('pic').click(); };
  // 고른 사진은 저장할 때 올려요 (그 전에는 이 화면에만 있어요)
  $('pic').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { const d = await shrink(f), id = 'new' + Date.now(); pics.set(id, Promise.resolve(d)); change(() => { ed.img = id; }); } catch (ex) { $('eErr').textContent = ex.message; }
  };
  async function ready(){
    sync();
    const f = structuredClone(ed);
    if (f.img?.startsWith('new')) ed.img = f.img = await net.pic(await pics.get(f.img));
    return f;
  }
  async function store(asNew){
    $('eErr').textContent = ''; const btns = [$('save'), $('saveAs'), $('del')]; btns.forEach(b => { b.disabled = true; });
    try {
      const f = await ready();
      if (!hasText(f.h) && !hasText(f.b) && !f.img) throw new Error('빈 양식이에요. 글자를 적어 주세요.');
      if (asNew || !ed.id) docs.push(...await net.add([f]));
      else { const d = await net.save(ed.id, f); docs[docs.findIndex(x => x.id === d.id)] = d; }
      dirty = false; location.hash = ''; toast('저장했어요.');
    } catch (ex) { $('eErr').textContent = ex.message; }
    btns.forEach(b => { b.disabled = false; });
  }
  $('save').onclick = () => store(false);
  $('saveAs').onclick = () => store(true);
  $('print').onclick = () => { sync(); print([structuredClone(ed)]); };
  $('del').onclick = async () => {
    if (!confirm('이 양식을 지울까요? 되돌릴 수 없어요.')) return;
    try { await net.del(ed.id); docs = docs.filter(d => d.id !== ed.id); sel.delete(ed.id); dirty = false; location.hash = ''; toast('지웠어요.'); } catch (ex) { $('eErr').textContent = ex.message; }
  };
  $('back').onclick = () => { location.hash = ''; };
  $('addBtn').onclick = () => { location.hash = 'new'; };
  addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

  // ---- PPT 불러오기 ----
  let imp = null;   // { all, few }
  $('impBtn').onclick = () => $('ppt').click();
  $('ppt').onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      toast('PPT를 읽는 중이에요.');
      const { forms } = await readFormsPptx(file), key = f => JSON.stringify([f.h, f.b, f.ar, f.nf, f.dup, f.photo?.size]), seen = new Set();
      const all = forms.filter(f => !seen.has(key(f)) && seen.add(key(f)));
      if (!all.length) throw new Error('이 PPT에서 양식을 찾지 못했어요.');
      imp = { all, few: mergeForms(all) };
      $('iErr').textContent = '';
      $('iMsg').textContent = `양식 ${forms.length}개를 찾았어요. 글자만 바꾸면 되는 것끼리 합치면 ${imp.few.length}개예요.${docs.length ? ` 지금 있는 ${docs.length}개는 그대로 두고 뒤에 더해요.` : ''}`;
      $('iGo').textContent = `합쳐서 ${imp.few.length}개 등록`; $('iAll').textContent = `${all.length}개 모두 등록`; $('iAll').hidden = all.length === imp.few.length;
      $('dImp').showModal();
    } catch (ex) { toast(ex.message); }
  };
  async function register(list){
    const btns = $('dImp').querySelectorAll('button'); btns.forEach(b => { b.disabled = true; });
    try {
      const out = [];
      for (const { photo, ...f } of list) out.push(photo ? { ...f, img: await net.pic(await shrink(photo)) } : f);
      docs.push(...await net.add(out)); $('dImp').close(); renderList(); toast(`양식 ${out.length}개를 등록했어요.`);
    } catch (ex) { $('iErr').textContent = ex.message; }
    btns.forEach(b => { b.disabled = false; });
  }
  $('iGo').onclick = () => register(imp.few);
  $('iAll').onclick = () => register(imp.all);
  $('iNo').onclick = () => $('dImp').close();

  // ---- 화면 이동: #양식ID · #new · 빈 주소 = 목록 ----
  let here = '';
  function route(){
    const id = decodeURIComponent(location.hash.slice(1));
    if (dirty && id !== here){
      if (!confirm('저장하지 않은 내용이 있어요. 나갈까요?')){ history.replaceState(null, '', '#' + here); return; }
      dirty = false;
    }
    here = id;
    const f = id === 'new' ? BLANK() : docs.find(d => d.id === id), show = !!f;
    $('listWrap').hidden = show; $('edWrap').hidden = !show; $('addBtn').hidden = show; $('impBtn').hidden = show || !canEdit(); $('ro').hidden = canEdit() || !me;
    if (show){ ed = structuredClone(f); part = 'b'; $('eErr').textContent = ''; renderEd(); scrollTo(0, 0); } else { ed = null; renderList(); }
  }
  addEventListener('hashchange', route);
  document.fonts.ready.then(() => { if (loaded) fit(document.querySelector(ed ? '#stage' : '#list')); });

  // ---- 로그인 (사이트와 같은 계정) ----
  function open(){
    $('gate').hidden = true; $('app').hidden = false;
    $('who').textContent = DEMO ? '연습 모드 · 저장되지 않아요' : me ? me.name + (me.role === 'admin' ? ' · 관리자' : '') : '';
    route();
    net.list().then(d => { docs = d; order(); loaded = true; if (!dirty) route(); }).catch(e => { if (!$('app').hidden) $('list').innerHTML = `<div class="empty"><b>불러오지 못했어요</b>${esc(e.message)}</div>`; });
  }
  function lock(msg){ if ($('dImp').open) $('dImp').close(); $('app').hidden = true; $('gate').hidden = false; $('gateErr').textContent = msg || ''; $('gateId').focus(); }
  async function check(){
    if (DEMO) return open();
    if (!ls.get('auth-token')) return lock('');
    try { me = JSON.parse(ls.get('auth-me') || 'null'); } catch {}
    try {
      const r = await fetch(AUTH, { headers: hdr(), cache: 'no-store' }), d = await r.json().catch(() => ({}));
      if (r.status === 401){ ls.del('auth-token'); ls.del('auth-me'); return lock(d.error || ''); }
      if (r.ok && d.me){ ls.set('auth-me', JSON.stringify(d.me)); me = d.me; }
    } catch {}
    if (me?.role === 'labels') return location.replace('/labels.html');
    open();
  }
  $('gateForm').addEventListener('submit', async e => {
    e.preventDefault(); $('gateErr').textContent = '';
    try {
      const r = await fetch(AUTH + '&login=1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: $('gateId').value.trim(), pw: $('gatePw').value }) }), d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '로그인하지 못했어요.');
      ls.set('auth-token', d.token); ls.set('auth-me', JSON.stringify(d.me)); me = d.me; $('gatePw').value = '';
      if (me?.role === 'labels') return location.replace('/labels.html');
      open();
    } catch (err) { $('gateErr').textContent = err.message; }
  });
  check();
})();
