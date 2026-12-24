// 표준화양식 PPT(pptx) 읽기 — 브라우저 안에서만 풀어요 (파일 자체는 서버로 보내지 않아요)
// readFormsPptx(file) → { forms: [{…양식, photo?: Blob}], empty: 빈 슬라이드 수 }
// 슬라이드의 표 첫 줄 = 제목 칸, 나머지 줄 = 아래 칸. 표가 없으면 글상자를 위에서부터 읽어요
(() => {
  async function unzip(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), td = new TextDecoder();
    let e = buf.byteLength - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('PPT 파일(.pptx)이 아니에요.');
    const files = new Map();
    let p = dv.getUint32(e + 16, true);
    for (let n = dv.getUint16(e + 10, true); n > 0 && dv.getUint32(p, true) === 0x02014b50; n--) {
      const nl = dv.getUint16(p + 28, true);
      files.set(td.decode(u8.subarray(p + 46, p + 46 + nl)), { m: dv.getUint16(p + 10, true), c: dv.getUint32(p + 20, true), o: dv.getUint32(p + 42, true) });
      p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    }
    const blob = async name => {
      const f = files.get(name);
      if (!f) return null;
      const s = f.o + 30 + dv.getUint16(f.o + 26, true) + dv.getUint16(f.o + 28, true), raw = new Blob([u8.subarray(s, s + f.c)]);
      return f.m === 8 ? new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : raw;
    };
    const xml = async name => { const b = await blob(name); return b ? new DOMParser().parseFromString(await b.text(), 'application/xml') : null; };
    return { blob, xml };
  }
  const all = (n, t) => [...n.getElementsByTagName(t)];
  const one = (n, t) => n?.getElementsByTagName(t)[0] || null;
  const kid = (n, t) => [...(n?.children || [])].find(c => c.tagName === t) || null;
  const path = (base, t) => new URL(t, 'http://x/' + base).pathname.slice(1);
  async function rels(z, part) {
    const d = await z.xml(part.replace(/([^/]+)$/, '_rels/$1.rels'));
    return new Map(d ? all(d, 'Relationship').map(r => [r.getAttribute('Id'), path(part, r.getAttribute('Target'))]) : []);
  }

  window.readFormsPptx = async file => {
    const z = await unzip(await file.arrayBuffer()), pres = await z.xml('ppt/presentation.xml');
    if (!pres) throw new Error('PPT 파일(.pptx)이 아니에요.');
    const theme = {}, th = await z.xml('ppt/theme/theme1.xml');
    for (const c of one(th, 'a:clrScheme')?.children || []) theme[c.tagName.slice(2)] = (c.firstElementChild.getAttribute('lastClr') || c.firstElementChild.getAttribute('val')).toUpperCase();
    Object.assign(theme, { tx1: theme.dk1, bg1: theme.lt1, tx2: theme.dk2, bg2: theme.lt2 });
    const fill = n => {
      const f = kid(n, 'a:solidFill'), c = f?.firstElementChild;
      if (!c) return '';
      return (c.tagName === 'a:srgbClr' ? c.getAttribute('val').toUpperCase() : theme[c.getAttribute('val')]) || '';
    };
    // 글자: 문단마다 한 줄, 강제 줄바꿈(a:br)도 한 줄로 나눠요. 앞뒤 빈 줄은 빼요
    const lines = (body, boldDefault) => {
      const out = [];
      for (const p of all(body, 'a:p')) {
        let line = []; out.push(line);
        for (const r of p.children) {
          if (r.tagName === 'a:br') { line = []; out.push(line); continue; }
          const x = r.tagName === 'a:r' ? one(r, 'a:t')?.textContent.replace(/[\u00a0\t]/g, ' ').replace(/->/g, '→') : '';
          if (!x) continue;
          const pr = kid(r, 'a:rPr'), b = pr?.getAttribute('b'), o = { x, s: Math.round((Number(pr?.getAttribute('sz')) || 4400) / 100), c: fill(pr) };
          if (b ? b === '0' || b === 'false' : !boldDefault) o.l = 1;
          line.push(o);
        }
      }
      // 줄 앞뒤 빈칸은 가운데 맞춤을 어긋나게 해서 떼요
      for (const l of out) if (l.length) { l[0].x = l[0].x.trimStart(); l.at(-1).x = l.at(-1).x.trimEnd(); }
      const blank = l => !l.some(r => r.x.trim());
      while (out.length && blank(out[0])) out.shift();
      while (out.length && blank(out.at(-1))) out.pop();
      return out;
    };
    const xf = n => { const o = one(n, 'a:off'), e = one(n, 'a:ext'); return { x: +o?.getAttribute('x') || 0, y: +o?.getAttribute('y') || 0, w: +e?.getAttribute('cx') || 0 }; };
    const arrows = d => all(d, 'p:sp').filter(s => /^(right|left)Arrow$/.test(one(s, 'a:prstGeom')?.getAttribute('prst') || '')).map(s => {
      const t = one(s, 'a:xfrm'), turned = t?.getAttribute('flipH') === '1', half = Math.abs(Number(t?.getAttribute('rot')) || 0) === 10800000;
      const right = one(s, 'a:prstGeom').getAttribute('prst') === 'rightArrow';
      return { ...xf(s), dir: (right !== turned) !== half ? 'r' : 'l' };
    });

    const pr = await rels(z, 'ppt/presentation.xml'), forms = [];
    let empty = 0;
    for (const s of all(pres, 'p:sldId')) {
      const part = pr.get(s.getAttribute('r:id')), d = await z.xml(part);
      if (!d) continue;
      const f = { h: { bg: '000000', t: [] }, b: { bg: 'FFFFFF', t: [] } }, arw = arrows(d), tbl = one(d, 'a:tbl');
      if (tbl) {
        const rows = all(tbl, 'a:tr').map(r => all(r, 'a:tc').map(c => ({ bg: fill(kid(c, 'a:tcPr')), key: c.textContent.trim(), c })).filter((c, i, a) => c.key || a.length === 1));
        const [head, ...rest] = rows.filter(r => r.length);
        // 옆 칸에 같은 글자가 한 번 더 있으면 '좌우 2장' 양식이에요
        if (head?.length === 2 && rows.every(r => r.length < 2 || r[0].key === r[1].key)) f.dup = 1;
        const pick = (r, b) => (f.dup ? r.slice(0, 1) : r).flatMap(c => lines(c.c, b));
        if (head) { f.h.t = pick(head, true); if (head[0].bg) f.h.bg = head[0].bg; }
        for (const r of rest) { f.b.t.push(...pick(r, false)); if (r[0].bg) f.b.bg = r[0].bg; }
        if (arw[0]) f.ar = arw[0].dir;
      } else {
        f.nf = 1; f.h.bg = 'FFFFFF';
        const boxes = all(d, 'p:sp').filter(b => one(b, 'p:txBody')).map(b => ({ ...xf(b), t: lines(one(b, 'p:txBody'), false) })).filter(b => b.t.length).sort((a, b) => a.y - b.y || a.x - b.x);
        const top = boxes.filter(b => Math.abs(b.y - boxes[0].y) < 300000), mark = arw.find(a => top.length === 2 && a.x > top[0].x && a.x < top[1].x);
        const size = top[0]?.t[0][0]?.s || 44;
        top.forEach((b, i) => { if (i) f.h.t[0].push({ x: mark ? (mark.dir === 'r' ? ' → ' : ' ← ') : ' ', s: size, c: '' }); else f.h.t.push([]); f.h.t[0].push(...b.t.flat()); });
        f.b.t = boxes.slice(top.length).flatMap(b => b.t);
        if (f.b.t.length) f.b.al = 'l';
      }
      const pic = one(d, 'p:pic'), rid = one(pic, 'a:blip')?.getAttribute('r:embed');
      if (rid) f.photo = await z.blob((await rels(z, part)).get(rid));
      if (f.photo || f.h.t.length || f.b.t.length) forms.push(f); else empty++;
    }
    return { forms, empty };
  };

  // 글자 · 글자색만 바꾸면 똑같이 만들 수 있는 양식끼리 묶어서 대표 하나만 남겨요
  // 같은 모양 = 칸 바탕색, 화살표 유무, 사진 유무, 틀, 좌우 2장이 모두 같은 것 (화살표 양식은 제목 칸 색 · 방향이 달라도 하나로)
  window.mergeForms = forms => {
    const groups = new Map();
    for (const f of forms) {
      const k = [f.ar ? '' : f.h.bg, f.b.bg, !!f.ar, !!(f.photo || f.img), !!f.nf, !!f.dup, f.b.al || ''].join('|');
      groups.set(k, [...(groups.get(k) || []), f]);
    }
    // 대표: 아래 칸이 두 줄이고 강조색과 기본색이 섞인 것을 먼저 (어디를 고치는지 잘 보여요)
    const score = f => (f.b.t.length === 2) + (new Set(f.b.t.flat().map(r => r.c || '')).size > 1);
    return [...groups.values()].map(g => g.reduce((a, b) => (score(b) > score(a) ? b : a)));
  };
})();
