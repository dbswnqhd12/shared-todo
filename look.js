// 시안 비교용 (임시): ?look=m|t|l|n 또는 왼쪽 아래 버튼으로 바꿔요. 하나를 고르면 look.js · look.css는 지워요
(() => {
  const L = { m:'무신사', t:'토스', l:'Linear', n:'Notion' }, H = document.documentElement, KEY = 'look';
  const get = () => { try { return localStorage.getItem(KEY); } catch { return ''; } };
  const q = new URLSearchParams(location.search).get('look');
  const set = k => { for (const x in L) H.classList.toggle('look-' + x, x === k); H.classList.toggle('side', k === 'l' || k === 'n');
    document.querySelectorAll('.look-pick button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === k)); };
  if (L[q]) try { localStorage.setItem(KEY, q); } catch {}
  let cur = L[q] ? q : L[get()] ? get() : 'm';
  set(cur);
  addEventListener('storage', e => { if (e.key === KEY && L[e.newValue]) set(cur = e.newValue); });
  if (self !== top) return;
  addEventListener('DOMContentLoaded', () => {
    const d = document.createElement('div'); d.className = 'look-pick'; d.setAttribute('role', 'group'); d.setAttribute('aria-label', '디자인 시안');
    for (const k in L){ const b = document.createElement('button'); b.type = 'button'; b.dataset.k = k; b.textContent = L[k];
      b.onclick = () => { try { localStorage.setItem(KEY, k); } catch {} set(cur = k); }; d.append(b); }
    document.body.append(d); set(cur);
  });
})();
