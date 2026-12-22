// SOP · 가이드 화면 (서버: lib/sop-api.js)
(() => {
  // 메인 화면 사이드바 안에 띄운 모습 (?in=1): 제목 · 메인으로 버튼을 빼요
  if (new URLSearchParams(location.search).has('in')) document.documentElement.classList.add('in');
  const $ = id => document.getElementById(id);
  const ls = { get(k){ try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set(k,v){ try { localStorage.setItem(k, v); } catch {} }, del(k){ try { localStorage.removeItem(k); } catch {} } };
  const API = '/api/prepack?kind=sop', FILES = '/api/files?kind=sop', AUTH = '/api/state?auth=1';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  // 글 속 https 주소는 눌러서 열 수 있게 (사내 문서 링크를 적어 두는 용도)
  const rich = t => String(t ?? '').split(/(https?:\/\/[^\s<>"']+)/).map((x, i) => i % 2 ? `<a href="${esc(x)}" target="_blank" rel="noopener noreferrer">${esc(x)}</a>` : esc(x)).join('');
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const I = {
    doc: svg('<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>'), go: svg('<path d="M9 6l6 6-6 6"/>'), back: svg('<path d="M15 18l-6-6 6-6"/>'),
    warn: svg('<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.01"/>'), up: svg('<path d="M6 15l6-6 6 6"/>'), x: svg('<path d="M6 6l12 12M18 6L6 18"/>'), cam: svg('<rect x="3" y="6" width="18" height="14" rx="2"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l1.5-2h5L16 6"/>'),
  };
  const CATS = ['입고', '진열', '이관', '프리팩', '반출 · 회송', '장비', '안전'];
  const PART = 4 * 1024 * 1024, MAX = 5 * PART, NEW_DAYS = 7;
  const BT = { step: '순서', text: '글', warn: '주의', head: '소제목' };
  const isImg = f => ['jpg', 'png', 'webp'].includes(f.t);
  let me = null, docs = [], loaded = false, kind = 'sop', cat = '', q = '', deckJob = 0;
  const isAdmin = () => me?.role === 'admin';
  const canEdit = () => isAdmin() || (me?.role === 'member' && (me.perms || []).includes('sop'));
  const hdr = j => Object.assign({ 'x-auth': ls.get('auth-token') }, j ? { 'Content-Type': 'application/json' } : {});
  const toast = m => { const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = m; document.body.append(t); setTimeout(() => t.remove(), 2600); };
  const ymd = iso => { const d = new Date(iso); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`; };
  const size = n => n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB';
  const isNew = d => Date.now() - new Date(d.hist?.[0]?.at || d.made) < NEW_DAYS * 864e5;
  const newFid = () => [...crypto.getRandomValues(new Uint8Array(10))].map(b => (b % 36).toString(36)).join('');

  // ---- 서버 ----
  async function json(r){
    const d = await r.json().catch(() => ({}));
    if (r.status === 401){ ls.del('auth-token'); ls.del('auth-me'); lock(d.error); }
    if (!r.ok) throw new Error(d.error || '서버와 연결하지 못했어요. 잠시 후 다시 해 주세요.');
    return d;
  }
  const net = {
    list: async () => (await json(await fetch(API, { headers: hdr(), cache: 'no-store' }))).docs || [],
    save: async (id, data) => (await json(await fetch(API + (id ? '&id=' + encodeURIComponent(id) : ''), { method: id ? 'PATCH' : 'POST', headers: hdr(true), body: JSON.stringify(data) }))).doc,
    del: async id => json(await fetch(`${API}&id=${encodeURIComponent(id)}`, { method: 'DELETE', headers: hdr() })),
    delFile: async (id, f) => (await json(await fetch(`${FILES}&id=${encodeURIComponent(id)}&f=${f}`, { method: 'DELETE', headers: hdr() }))).doc,
    // 서버가 한 번에 4.5MB까지만 받아서 4MB씩 나눠 보내요
    put: async (id, f, blob, name) => {
      const n = Math.max(1, Math.ceil(blob.size / PART)); let d;
      for (let i = 0; i < n; i++) d = await json(await fetch(`${FILES}&id=${encodeURIComponent(id)}&f=${f}&i=${i}&n=${n}&name=${encodeURIComponent(name)}`,
        { method: 'POST', headers: { ...hdr(), 'Content-Type': 'application/octet-stream' }, body: blob.slice(i * PART, (i + 1) * PART) }));
      return d.doc;
    },
    get: async (id, f) => {
      const r = await fetch(`${FILES}&id=${encodeURIComponent(id)}&f=${f}`, { headers: hdr() });
      if (!r.ok) await json(r);
      return r.blob();
    },
  };
  const urls = new Map();   // 파일ID → Promise<objectURL>
  const fileUrl = (id, f) => {
    if (!urls.has(f)) urls.set(f, net.get(id, f).then(b => URL.createObjectURL(b)).catch(e => { urls.delete(f); throw e; }));
    return urls.get(f);
  };
  async function refresh(){ docs = await net.list(); loaded = true; }

  // ---- 목록 ----
  const plain = d => [d.title, d.cat, ...(d.blocks || []).map(b => b.x), ...(d.files || []).map(f => f.n)].join(' ').toLowerCase();
  const catRank = c => { const i = CATS.indexOf(c); return i < 0 ? 99 : i; };
  function what(d){
    const s = [], n = (d.blocks || []).filter(b => b.t === 'step').length, im = d.files.filter(isImg).length;
    if (d.files.some(f => f.t === 'pdf')) s.push('슬라이드');
    if (n) s.push(`순서 ${n}단계`);
    if (im) s.push(`사진 ${im}장`);
    const o = d.files.filter(f => !isImg(f) && f.t !== 'pdf').length;
    if (o) s.push(`첨부 ${o}개`);
    return s.join(' · ');
  }
  const row = d => `<a class="it" href="#${esc(d.id)}"><span class="ic">${I.doc}</span><span class="m"><b>${esc(d.title)}${d.pin ? '<span class="tag pin">고정</span>' : ''}${isNew(d) ? `<span class="tag new">${d.v > 1 ? '개정' : '새 글'}</span>` : ''}</b>
    <small>${[d.kind === 'guide' ? esc(d.cat) : `개정 ${d.v || 1}`, ymd(d.kind === 'guide' ? d.made : d.at), esc(d.by), what(d)].filter(Boolean).join(' · ')}</small></span>${I.go}</a>`;
  function renderList(){
    document.querySelectorAll('#kinds button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === kind));
    $('cSop').textContent = docs.filter(d => d.kind === 'sop').length;
    $('cGuide').textContent = docs.filter(d => d.kind === 'guide').length;
    $('addTxt').textContent = (kind === 'sop' ? 'SOP' : '가이드') + ' 등록';
    const pool = docs.filter(d => d.kind === kind);
    const cats = [...new Set(pool.map(d => d.cat))].sort((a, b) => catRank(a) - catRank(b) || a.localeCompare(b, 'ko'));
    if (cat && !cats.includes(cat)) cat = '';
    $('cats').innerHTML = pool.length ? ['', ...cats].map(c => `<button type="button" class="pill" data-c="${esc(c)}" aria-pressed="${c === cat}">${esc(c) || '전체'}<b>${c ? pool.filter(d => d.cat === c).length : pool.length}</b></button>`).join('') : '';
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    // 검색할 때는 SOP와 가이드를 같이 찾아요
    const hit = (words.length ? docs : pool).filter(d => (words.length || !cat || d.cat === cat) && words.every(w => plain(d).includes(w)));
    const byPin = (a, b) => (b.pin ? 1 : 0) - (a.pin ? 1 : 0);
    const newest = (a, b) => byPin(a, b) || b.made.localeCompare(a.made);
    const byName = (a, b) => byPin(a, b) || a.title.localeCompare(b.title, 'ko', { numeric: true });
    const sec = (t, l) => l.length ? `<h3 class="sec">${esc(t)}</h3>${l.map(row).join('')}` : '';
    let h = '';
    if (words.length) h = sec('SOP', hit.filter(d => d.kind === 'sop').sort(byName)) + sec('가이드', hit.filter(d => d.kind === 'guide').sort(newest));
    else if (kind === 'sop') h = cats.map(c => sec(c, hit.filter(d => d.cat === c).sort(byName))).join('');
    else h = hit.sort(newest).map(row).join('');
    $('list').innerHTML = h || (!loaded ? '<div class="empty">불러오는 중…</div>' : words.length ? '<div class="empty"><b>찾는 글이 없어요</b>다른 말로 검색해 보세요.</div>'
      : `<div class="empty"><b>아직 등록된 ${kind === 'sop' ? 'SOP' : '가이드'}가 없어요</b>${canEdit() ? "오른쪽 위 '등록'으로 올려 주세요." : '등록되면 여기에 보여요.'}</div>`);
  }

  // ---- 글 보기 ----
  function renderDoc(d){
    let n = 0; const used = new Set();
    const pic = id => { const f = d.files.find(x => x.f === id && isImg(x)); if (!f) return ''; used.add(id); return `<button type="button" class="ph" data-img="${f.f}" aria-label="사진 크게 보기"></button>`; };
    const body = (d.blocks || []).map(b => {
      const p = b.x ? `<p>${rich(b.x)}</p>` : '';
      if (b.t === 'head'){ n = 0; return `<h3>${esc(b.x)}</h3>${pic(b.img)}`; }
      if (b.t === 'step') return `<div class="stp"><span class="n">${++n}</span><div>${p}${pic(b.img)}</div></div>`;
      if (b.t === 'warn') return `<div class="warn">${I.warn}<div>${p}${pic(b.img)}</div></div>`;
      return `<div>${p}${pic(b.img)}</div>`;
    }).join('');
    const rest = d.files.filter(f => isImg(f) && !used.has(f.f)).map(f => pic(f.f)).join('');
    const pdfs = d.files.filter(f => f.t === 'pdf'), etc = d.files.filter(f => !isImg(f) && f.t !== 'pdf');
    const last = d.hist?.[0];
    $('docWrap').innerHTML = `<div class="bar"><a class="link" href="#">${I.back}목록</a><i class="sp"></i>
        <button class="btn ghost" type="button" data-act="link">링크 복사</button>${canEdit() ? '<button class="btn ghost" type="button" data-act="edit">고치기</button>' : ''}</div>
      <article class="card doc"><span class="tag" style="margin:0">${d.kind === 'sop' ? 'SOP' : '가이드'} · ${esc(d.cat)}</span>
        <h2>${esc(d.title)}</h2><p class="meta">${d.kind === 'sop' ? `개정 ${d.v || 1} · ` : ''}${ymd(d.at)} · ${esc(d.by)}</p>
        ${last && isNew(d) ? `<p class="chg"><b>이번에 바뀐 점</b> ${esc(last.note) || '내용이 개정됐어요.'}</p>` : ''}
        ${body || rest ? `<div class="blocks">${body}${rest}</div>` : ''}
        ${pdfs.map(f => `<div class="deck" data-pdf="${f.f}"><div class="dh"><span>${esc(f.n)}</span><button class="btn ghost" type="button" data-open="${f.f}">새 창으로 크게</button></div><div class="pgs"><div class="load">슬라이드를 불러오는 중…</div></div></div>`).join('')}
        ${etc.length ? `<div class="atts"><h3>첨부 파일</h3>${etc.map(f => `<button type="button" class="att" data-dl="${f.f}"><span class="x">${f.t.toUpperCase()}</span><span class="m">${esc(f.n)} <small>${size(f.s)}</small></span>내려받기</button>`).join('')}</div>` : ''}
        ${d.hist?.length ? `<div class="hist"><h3>개정 기록</h3><ul>${d.hist.map(h => `<li><b>개정 ${h.v}</b> · ${ymd(h.at)} · ${esc(h.by)}${h.note ? ' · ' + esc(h.note) : ''}</li>`).join('')}<li><b>개정 1</b> · ${ymd(d.made)} · 처음 등록</li></ul></div>` : ''}
      </article>`;
    $('docWrap').querySelectorAll('.ph').forEach(b => fileUrl(d.id, b.dataset.img).then(u => { const im = new Image(); im.alt = d.files.find(f => f.f === b.dataset.img)?.n || '사진'; im.src = u; b.replaceChildren(im); b.style.minHeight = 0; }).catch(e => { b.textContent = e.message; }));
    const job = ++deckJob;
    $('docWrap').querySelectorAll('.deck').forEach(el => deck(el, d.id, el.dataset.pdf, job));
  }
  // PDF를 페이지마다 그려요 (폰에서도 넘겨 가며 볼 수 있게, 보이는 쪽만 그려서 가벼워요)
  let pdfLib = null;
  async function deck(el, id, f, job){
    const box = el.querySelector('.pgs');
    try {
      const [lib, url] = await Promise.all([pdfLib ||= import('/vendor/pdfjs/pdf.min.mjs'), fileUrl(id, f)]);
      lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
      const pdf = await lib.getDocument({ url, cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true }).promise;
      if (job !== deckJob) return pdf.destroy?.();
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      box.replaceChildren();
      const seen = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting){ seen.unobserve(e.target); draw(e.target); } }), { rootMargin: '600px' });
      const draw = async pg => {
        try {
          const page = await pdf.getPage(Number(pg.dataset.n)), v = page.getViewport({ scale: 1 });
          pg.style.aspectRatio = `${v.width}/${v.height}`;
          const c = document.createElement('canvas'), vp = page.getViewport({ scale: Math.min(2400, Math.max(pg.clientWidth * (window.devicePixelRatio || 1), 1200)) / v.width });
          c.width = vp.width; c.height = vp.height;
          await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise;
          pg.prepend(c); page.cleanup();
        } catch { pg.insertAdjacentHTML('afterbegin', '<div class="load">이 쪽을 그리지 못했어요. 새 창으로 열어 주세요.</div>'); }
      };
      for (let i = 1; i <= pdf.numPages; i++){
        const pg = document.createElement('div'); pg.className = 'pg'; pg.dataset.n = i;
        pg.style.aspectRatio = `${first.width}/${first.height}`; pg.innerHTML = `<i>${i} / ${pdf.numPages}</i>`;
        box.append(pg); seen.observe(pg);
      }
    } catch (e) { if (job === deckJob) box.innerHTML = `<div class="load">슬라이드를 열지 못했어요. ${esc(e.message)}</div>`; }
  }
  const curId = () => decodeURIComponent(location.hash.slice(1));
  function route(){
    const id = curId(), d = id && docs.find(x => x.id === id);
    if (id && !d && loaded){ toast('삭제됐거나 없는 글이에요.'); history.replaceState(null, '', location.pathname + location.search); }
    $('listCard').hidden = !!d; $('docWrap').hidden = !d; $('addBtn').hidden = !!d || !canEdit();
    document.title = (d ? d.title : 'SOP · 가이드') + ' · GWJ3 IB';
    if (d){ kind = d.kind; renderDoc(d); scrollTo(0, 0); } else { deckJob++; $('docWrap').replaceChildren(); renderList(); }
  }
  addEventListener('hashchange', route);
  // 메인 화면에서 이 탭을 다시 누르면 목록을 새로 받아요 (글을 보거나 쓰는 중이면 그대로 둬요)
  addEventListener('sop-refresh', () => { if (loaded && !$('app').hidden && !curId() && !$('dEdit').open) refresh().then(() => { if (!curId()) renderList(); }).catch(() => {}); });

  // ---- 등록 · 고치기 ----
  let ed = null;   // { id, at, v, blocks, files: [{ f, n, s, t, blob?, url? }], gone: [] }
  function openEdit(d){
    ed = { id: d?.id || '', at: d?.at || '', v: d?.v || 1, wasSop: d?.kind === 'sop', busy: false, gone: [], files: (d?.files || []).map(f => ({ ...f })), blocks: (d?.blocks || []).map(b => ({ ...b })) };
    $('eTitle').textContent = d ? '고치기' : '등록';
    $('eName').value = d?.title || ''; $('eKind').value = d?.kind || kind; $('eCat').value = d?.cat || (d ? '' : cat); $('ePin').checked = !!d?.pin;
    $('catList').innerHTML = [...new Set([...CATS, ...docs.map(x => x.cat)])].map(c => `<option value="${esc(c)}">`).join('');
    $('eRev').checked = false; $('eRevNote').value = ''; $('eRevNote').hidden = true;
    $('eRevL').textContent = `개정 ${ed.v + 1}로 올리기 (내용이 바뀌었을 때. 오타만 고쳤으면 끄세요)`;
    $('eDel').hidden = !d; $('eGo').textContent = d ? '저장' : '등록'; $('eGo').disabled = false; $('eErr').textContent = '';
    showRev(); drawFiles(); drawBlocks(); $('dEdit').showModal(); $('dEdit').scrollTop = 0;
  }
  const showRev = () => { $('rv').hidden = !(ed.id && ed.wasSop && $('eKind').value === 'sop'); };
  $('eKind').onchange = showRev;
  $('eRev').onchange = () => { $('eRevNote').hidden = !$('eRev').checked; if ($('eRev').checked) $('eRevNote').focus(); };
  function drawFiles(){
    const inBody = new Set(ed.blocks.map(b => b.img));
    $('files').innerHTML = ed.files.filter(f => !inBody.has(f.f)).map(f => `<div><span>${esc(f.n)} <small class="hint">${size(f.s)}</small></span><button type="button" class="xb" data-rm="${f.f}" aria-label="${esc(f.n)} 빼기">${I.x}</button></div>`).join('');
  }
  function drawBlocks(focus = -1){
    $('bl').innerHTML = ed.blocks.map((b, i) => `<div class="b" data-i="${i}"><select aria-label="칸 종류">${Object.entries(BT).map(([k, t]) => `<option value="${k}"${b.t === k ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <textarea rows="1" maxlength="2000" aria-label="내용">${esc(b.x)}</textarea>
      <span class="o"><button type="button" class="xb" data-b="cam" title="사진 넣기" aria-label="사진 넣기">${I.cam}</button><button type="button" class="xb" data-b="up" title="위로" aria-label="위로"${i ? '' : ' disabled'}>${I.up}</button><button type="button" class="xb" data-b="rm" title="칸 지우기" aria-label="칸 지우기">${I.x}</button></span>
      ${b.img ? `<span class="pv"><img alt="" data-pv="${b.img}">사진<button type="button" class="link" data-b="noimg">빼기</button></span>` : ''}</div>`).join('');
    $('bl').querySelectorAll('[data-pv]').forEach(im => {
      const f = ed.files.find(x => x.f === im.dataset.pv); if (!f) return im.closest('.pv').remove();
      if (f.url) im.src = f.url; else fileUrl(ed.id, f.f).then(u => im.src = u).catch(() => {});
    });
    if (focus >= 0) $('bl').querySelectorAll('textarea')[focus]?.focus();
  }
  $('bl').addEventListener('input', e => { const b = ed.blocks[e.target.closest('.b').dataset.i]; if (e.target.matches('select')) b.t = e.target.value; else b.x = e.target.value; });
  // 여러 줄을 붙여넣으면 줄마다 칸으로 나눠요 (1. 2) 로 시작하는 줄은 순서, ※ 는 주의, ■ 는 소제목)
  $('bl').addEventListener('paste', e => {
    const ls = (e.clipboardData?.getData('text') || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (ls.length < 2 || !e.target.matches('textarea')) return;
    e.preventDefault();
    const i = Number(e.target.closest('.b').dataset.i), cur = ed.blocks[i];
    const add = ls.map(s => /^\d+[.)]\s*/.test(s) ? { t: 'step', x: s.replace(/^\d+[.)]\s*/, '') } : /^※\s*/.test(s) ? { t: 'warn', x: s.replace(/^※\s*/, '') } : /^■\s*/.test(s) ? { t: 'head', x: s.replace(/^■\s*/, '') } : { t: cur.t, x: s });
    ed.blocks.splice(cur.x || cur.img ? i + 1 : i, cur.x || cur.img ? 0 : 1, ...add);
    drawBlocks();
  });
  $('addb').onclick = e => { const t = e.target.dataset.t; if (t){ ed.blocks.push({ t, x: '' }); drawBlocks(ed.blocks.length - 1); } };
  let camAt = -1;
  $('bl').addEventListener('click', e => {
    const b = e.target.closest('[data-b]'); if (!b) return;
    const i = Number(b.closest('.b').dataset.i), a = b.dataset.b;
    if (a === 'cam'){ camAt = i; $('file').accept = 'image/*'; $('file').multiple = false; $('file').click(); return; }
    if (a === 'up') ed.blocks.splice(i - 1, 0, ed.blocks.splice(i, 1)[0]);
    if (a === 'noimg' || a === 'rm') rmFile(ed.blocks[i].img);
    if (a === 'noimg') delete ed.blocks[i].img;
    if (a === 'rm') ed.blocks.splice(i, 1);
    drawBlocks(); drawFiles();
  });
  function rmFile(f){ const x = ed.files.find(y => y.f === f); if (!x) return; ed.files = ed.files.filter(y => y !== x); if (!x.blob) ed.gone.push(f); }
  // 폰 사진은 커서 긴 변 1600px JPG로 줄여서 올려요
  async function shrink(file){
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
      const b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', .82));
      if (b?.size) return b;
    } catch {}
    return file;
  }
  // 글과 사진이 같이 든 가이드 파일(.json): 제목 · 분류 · 내용 · 사진을 한 번에 채워요
  // { sop: 1, kind, cat, title, blocks: [{ t, x, photo?: 'data:image/jpeg;base64,…' }] }
  async function fillFrom(file){
    const cur = ed; let g, add = [], files = [];
    try {
      g = JSON.parse(await file.text());
      if (g?.sop !== 1 || !Array.isArray(g.blocks)) throw 0;
      for (const b of g.blocks){
        const r = { t: Object.hasOwn(BT, b.t) ? b.t : 'text', x: String(b.x ?? '') };
        const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(b.photo || '');
        if (m){
          const blob = new Blob([Uint8Array.from(atob(m[2]), c => c.charCodeAt(0))], { type: m[1] });
          const f = { f: newFid(), n: `사진 ${files.length + 1}.${m[1].slice(6).replace('jpeg', 'jpg')}`, s: blob.size, t: 'jpg', blob, url: URL.createObjectURL(blob) };
          files.push(f); r.img = f.f;
        }
        add.push(r);
      }
    } catch { $('eErr').textContent = `${file.name}: 가이드 파일이 아니에요.`; return; }
    if (ed !== cur) return;
    ed.blocks = [...ed.blocks.filter(b => b.x.trim() || b.img), ...add]; ed.files.push(...files);
    if (!$('eName').value.trim()) $('eName').value = String(g.title || '').slice(0, 100);
    if (!$('eCat').value.trim()) $('eCat').value = String(g.cat || '').slice(0, 20);
    if (!ed.id) $('eKind').value = g.kind === 'sop' ? 'sop' : 'guide';
    drawFiles(); drawBlocks();
  }
  async function addFiles(list, at = -1){
    $('eErr').textContent = '';
    const cur = ed;
    for (const file of list){
      const ext = (/\.(\w+)$/.exec(file.name) || [])[1]?.toLowerCase() || '', img = /^image\//.test(file.type) || ['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(ext);
      if (ext === 'json' && at < 0){ await fillFrom(file); if (ed !== cur) return; continue; }
      if (!img && !['pdf', 'pptx', 'xlsx', 'docx'].includes(ext)){ $('eErr').textContent = ext === 'ppt' ? `${file.name}: 옛날 PPT(.ppt) 형식이에요. PowerPoint에서 PDF로 저장해 올려 주세요.` : `${file.name}: 올릴 수 없는 파일이에요.`; continue; }
      if (at >= 0 && !img) continue;
      const blob = img ? await shrink(file) : file;
      if (ed !== cur) return;
      if (blob.size > MAX){ $('eErr').textContent = `${file.name}: 20MB가 넘어요. PowerPoint의 '그림 압축'으로 줄여서 올려 주세요.`; continue; }
      const f = { f: newFid(), n: file.name, s: blob.size, t: img ? 'jpg' : ext, blob, url: img ? URL.createObjectURL(blob) : '' };
      ed.files.push(f);
      if (at >= 0){ rmFile(ed.blocks[at].img); ed.blocks[at].img = f.f; }
      else if (!img && !$('eName').value.trim()) $('eName').value = file.name.replace(/\.\w+$/, '').replace(/_/g, ' ').slice(0, 100);
      if (ext === 'pptx') toast('PPT는 내려받기만 돼요. PDF도 같이 올리면 화면에서 바로 보여요.');
    }
    drawFiles(); if (at >= 0) drawBlocks();
  }
  $('drop').onclick = () => { camAt = -1; $('file').accept = 'image/*,.pdf,.pptx,.xlsx,.docx,.json'; $('file').multiple = true; $('file').click(); };
  $('file').onchange = e => { const l = [...e.target.files]; e.target.value = ''; addFiles(l, camAt); camAt = -1; };
  $('dEdit').addEventListener('dragover', e => { e.preventDefault(); $('drop').classList.add('on'); });
  $('dEdit').addEventListener('dragleave', () => $('drop').classList.remove('on'));
  $('dEdit').addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('on'); addFiles([...e.dataTransfer.files]); });
  $('editForm').addEventListener('submit', async e => {
    e.preventDefault(); if (ed.busy) return;
    const go = $('eGo'), label = go.textContent, err = $('eErr');
    err.textContent = '';
    const data = { kind: $('eKind').value, cat: $('eCat').value.trim(), title: $('eName').value.trim(), pin: $('ePin').checked, blocks: ed.blocks.filter(b => b.x.trim() || b.img) };
    if (!data.title){ err.textContent = '제목을 적어 주세요.'; $('eName').focus(); return; }
    if (!data.blocks.length && !ed.files.length){ err.textContent = '파일을 올리거나 내용을 적어 주세요.'; return; }
    ed.busy = true; go.disabled = true;
    try {
      go.textContent = '저장 중…';
      const rev = !$('rv').hidden && $('eRev').checked;
      let d = await net.save(ed.id, { ...data, ...(ed.id ? { at: ed.at, revise: rev, revNote: $('eRevNote').value } : {}) });
      // 여기서부터는 글이 저장된 상태예요. 파일에서 끊겨도 다시 누르면 남은 것만 이어서 올려요
      if (!ed.id) $('eTitle').textContent = '고치기';
      ed.id = d.id; ed.at = d.at; ed.wasSop = false; $('eRev').checked = false; $('rv').hidden = true;
      const todo = ed.files.filter(f => f.blob); let k = 0;
      for (const f of todo){ go.textContent = `파일 올리는 중 ${++k}/${todo.length}`; d = await net.put(d.id, f.f, f.blob, f.n); delete f.blob; }
      while (ed.gone.length){ d = await net.delFile(d.id, ed.gone[0]); ed.gone.shift(); }
      docs = [d, ...docs.filter(x => x.id !== d.id)];
      $('dEdit').close(); toast('저장했어요.');
      if (curId() === d.id) route(); else location.hash = d.id;
    } catch (ex) { err.textContent = ex.message; go.textContent = label; if (ed.id) refresh().catch(() => {}); }
    finally { ed.busy = false; go.disabled = false; }
  });
  $('eDel').onclick = async () => {
    if (ed.busy || !confirm('이 글과 첨부 파일을 지울까요? 되돌릴 수 없어요.')) return;
    try { await net.del(ed.id); docs = docs.filter(x => x.id !== ed.id); $('dEdit').close(); toast('지웠어요.'); history.replaceState(null, '', location.pathname + location.search); route(); }
    catch (ex) { $('eErr').textContent = ex.message; }
  };
  $('dEdit').addEventListener('cancel', e => { if (ed.busy) e.preventDefault(); });

  // ---- 누르기 ----
  $('addBtn').onclick = () => openEdit(null);
  $('kinds').onclick = e => { const b = e.target.closest('button'); if (b){ kind = b.dataset.k; cat = ''; renderList(); } };
  $('cats').onclick = e => { const b = e.target.closest('button'); if (b){ cat = b.dataset.c; renderList(); } };
  $('q').oninput = e => { q = e.target.value; renderList(); };
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-close],[data-rm],[data-act],[data-open],[data-dl],[data-img]'); if (!t) return;
    if ('close' in t.dataset){ if (!ed?.busy) t.closest('dialog').close(); return; }
    if (t.dataset.rm){ rmFile(t.dataset.rm); drawFiles(); return; }
    const d = docs.find(x => x.id === curId()); if (!d) return;
    if (t.dataset.act === 'edit') return openEdit(d);
    if (t.dataset.act === 'link') return navigator.clipboard.writeText(`${location.origin}/sop.html#${d.id}`).then(() => toast('링크를 복사했어요.'), () => toast('복사하지 못했어요. 주소창의 주소를 복사해 주세요.'));
    if (t.dataset.img){ const im = t.querySelector('img'); if (im){ $('big').firstElementChild.src = im.src; $('big').showModal(); } return; }
    const f = d.files.find(x => x.f === (t.dataset.open || t.dataset.dl));
    const w = t.dataset.open ? window.open('', '_blank') : null;   // 받은 뒤에 열면 팝업 차단에 걸려서 창부터 열어요
    try {
      const u = await fileUrl(d.id, f.f);
      if (w) w.location = u; else { const a = document.createElement('a'); a.href = u; a.download = f.n; document.body.append(a); a.click(); a.remove(); }
    } catch (ex) { w?.close(); toast(ex.message); }
  });
  $('big').onclick = () => $('big').close();

  // ---- 로그인 (사이트와 같은 계정) ----
  function open(){
    $('gate').hidden = true; $('app').hidden = false;
    $('who').textContent = me ? me.name + (isAdmin() ? ' · 관리자' : '') : '';
    if (!loaded) route();
    refresh().then(route).catch(e => { if (!$('app').hidden){ toast(e.message); $('list').innerHTML = `<div class="empty"><b>불러오지 못했어요</b>${esc(e.message)}</div>`; } });
  }
  function lock(msg){ $('dEdit').close(); $('app').hidden = true; $('gate').hidden = false; $('gateErr').textContent = msg || ''; $('gateId').focus(); }
  async function check(){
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
