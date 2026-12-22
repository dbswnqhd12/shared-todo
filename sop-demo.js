// 시안 확인용 예시 데이터 — 서버에 아무것도 저장하지 않아요. 새로고침하면 처음으로 돌아가요. 배포 전에 지워요
(() => {
  const ago = d => new Date(Date.now() - d * 864e5).toISOString();
  const F = new Map([['demopdf001', '/sop-demo.pdf'], ['demoimg001', '/media/stow-training-poster.jpg']]);
  const pdf = n => ({ f: 'demopdf001', n, t: 'pdf', s: 184320 });
  const ex = '예시 문장이에요. 실제 SOP를 주시면 그 내용으로 바뀌어요.';
  let docs = [
    { id: 'ex1', kind: 'sop', cat: '진열', title: '[예시] 진열 SOP (PPT를 PDF로 올린 모습)', v: 2, pin: true, by: '예시', made: ago(60), at: ago(2), blocks: [], files: [pdf('예시_진열 SOP.pdf')],
      hist: [{ v: 2, at: ago(2), by: '예시', note: '[예시] 3번 슬라이드에 주의할 점 추가' }] },
    { id: 'ex2', kind: 'sop', cat: '입고', title: '[예시] 입고 SOP', v: 1, by: '예시', made: ago(60), at: ago(60), blocks: [], files: [pdf('예시_입고 SOP.pdf')], hist: [] },
    { id: 'ex3', kind: 'sop', cat: '이관', title: '[예시] 이관 SOP', v: 1, by: '예시', made: ago(60), at: ago(60), blocks: [], files: [pdf('예시_이관 SOP.pdf')], hist: [] },
    { id: 'ex4', kind: 'sop', cat: '반출 · 회송', title: '[예시] 반출 SOP', v: 1, by: '예시', made: ago(60), at: ago(60), blocks: [], files: [pdf('예시_반출 SOP.pdf')], hist: [] },
    { id: 'ex5', kind: 'guide', cat: '장비', title: '[예시] 사이트에서 바로 쓴 가이드', v: 1, by: '예시', made: ago(1), at: ago(1), hist: [], files: [{ f: 'demoimg001', n: '예시 사진.jpg', t: 'jpg', s: 90000 }],
      blocks: [{ t: 'text', x: ex }, { t: 'head', x: '따라 하기' }, { t: 'step', x: '[예시] 첫 번째 순서를 적어요. 순서 번호는 저절로 붙어요.' }, { t: 'step', x: '[예시] 순서마다 사진을 한 장씩 넣을 수 있어요.', img: 'demoimg001' }, { t: 'step', x: '[예시] 마지막 순서를 적어요.' }, { t: 'warn', x: '[예시] 꼭 지켜야 할 점은 이렇게 눈에 띄게 보여요.' }] },
    { id: 'ex6', kind: 'guide', cat: '진열', title: '[예시] 지난달 가이드', v: 1, by: '예시', made: ago(30), at: ago(30), hist: [], files: [], blocks: [{ t: 'text', x: ex }] },
  ];
  const at = id => docs.find(d => d.id === id), cp = d => JSON.parse(JSON.stringify(d));
  window.SOP_DEMO = { me: { name: '예시 화면', role: 'admin' }, net: {
    list: async () => cp(docs),
    save: async (id, b) => {
      const now = new Date().toISOString(), { revise, revNote, at: _, ...v } = b;
      let d = at(id);
      if (!d) docs.push(d = { id: 'n' + Date.now(), files: [], hist: [], v: 1, made: now });
      Object.assign(d, v, { at: now, by: '예시', cat: v.cat || '기타' });
      if (revise) d.hist.unshift({ v: ++d.v, at: now, by: '예시', note: revNote });
      return cp(d);
    },
    del: async id => { docs = docs.filter(d => d.id !== id); },
    delFile: async (id, f) => { const d = at(id); d.files = d.files.filter(x => x.f !== f); return cp(d); },
    put: async (id, f, blob, n) => { F.set(f, blob); const e = /\.(\w+)$/.exec(n)?.[1].toLowerCase(); at(id).files.push({ f, n, s: blob.size, t: ['pdf', 'pptx', 'xlsx', 'docx'].includes(e) ? e : 'jpg' }); return cp(at(id)); },
    get: async (id, f) => { const x = F.get(f); return typeof x === 'string' ? (await fetch(x)).blob() : x; },
  } };
})();
