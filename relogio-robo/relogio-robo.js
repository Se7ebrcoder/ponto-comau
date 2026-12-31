/* Relógio com robô: componente independente, sem bibliotecas.
   Uso:  <div class="relogio-robo"></div>
         <link rel="stylesheet" href="relogio-robo.css">  e  <script src="relogio-robo.js"></script>
   Opções no próprio elemento:
     data-hora="nao"    esconde a hora e a data escritas embaixo
     data-loop="nao"    faz o movimento uma vez e para segurando o CLP
     data-tema="claro"  ou "escuro" (sem isso, segue data-theme="light" do <html>)
   Laranja = hora; azul = do 12 até o minuto atual. Tocar no relógio pausa ou continua.
   As peças do robô foram recortadas da logo; as coordenadas são as da imagem original (2048 x 2048).
   Ajustado para o Ponto Automisa: sem style= no HTML (a CSP do painel não aceita; a posição vai pelo CSSOM)
   e o relógio para sozinho quando o elemento sai da página (a tela de início do app é redesenhada). */
(() => {
  'use strict';
  // A pasta "robo" deve ficar ao lado deste arquivo
  const DIR = new URL('robo/', document.currentScript.src).href;
  const criar = root => {
  if (root.dataset.pronto) return; root.dataset.pronto = '1';
  const dial = document.createElement('div'); dial.className = 'rr-dial'; root.append(dial);
  // ---------- relógio ----------
  dial.innerHTML = `<svg class="rr-marcas" viewBox="0 0 100 100" aria-hidden="true">${Array.from({ length: 60 }, (_, k) => `<line x1="50" x2="50" y1="${k % 5 ? 2.6 : 1.2}" y2="5.4" transform="rotate(${k * 6} 50 50)"/>`).join('')}</svg>`;
  const linhas = [...dial.querySelectorAll('line')], hora = document.createElement('div'); hora.className = 'rr-hora';
  if (root.dataset.hora !== 'nao') { hora.innerHTML = '<b></b><span></span>'; root.append(hora); }
  let minuto = -1;
  const relogio = () => {
    const d = new Date(), m = d.getMinutes(), h = Math.floor(d.getHours() % 12 * 5 + m / 12), id = d.getDate() * 1440 + d.getHours() * 60 + m; if (id === minuto) return; minuto = id;
    linhas.forEach((l, k) => l.setAttribute('class', `${k % 5 ? '' : 'h '}${k === h ? 'agora' : k <= m ? 'azul' : ''}`));
    if (!hora.firstChild) return;
    const dia = d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    hora.firstChild.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(m).padStart(2, '0')}`; hora.lastChild.textContent = dia.charAt(0).toUpperCase() + dia.slice(1);
  };
  relogio(); const tique = setInterval(() => root.isConnected ? relogio() : clearInterval(tique), 1000);

  // ---------- robô ----------
  const X0 = 255, Y0 = 155, SIZE = 1540;
  const J = [968, 1122], E = [778, 757], W = [1098, 578], P1 = [1184, 490], P2 = [1216, 572]; // base, cotovelo, punho e dedos
  const L = [1390, 438], CLP_XY = [1520, 842];  // onde o CLP fica preso na garra e onde ele espera, no trilho
  const LAYERS = {"frente": [694, 671, 418, 585], "traseira": [677, 656, 441, 478], "motor": [1004, 972, 199, 234], "antebraco": [677, 514, 478, 344], "garra": [1071, 432, 191, 195], "dedo1": [1150, 395, 226, 117], "dedo2": [1202, 457, 192, 153]};
  // CLP genérico, desenhado para o app (sem marca). Origem no centro.
  const bornes = y => Array.from({ length: 9 }, (_, i) => `<rect x="${-112 + i * 25}" y="${y}" width="19" height="26" rx="3" fill="#aab6c5"/><circle cx="${-102.5 + i * 25}" cy="${y + 13}" r="6" fill="#5b6a7f"/>`).join('');
  const CLP = `<rect x="-124" y="-104" width="248" height="208" rx="14" fill="#1d2a3d"/><rect x="-118" y="-99" width="236" height="38" rx="8" fill="#dfe5ec"/>${bornes(-93)}<rect x="-118" y="61" width="236" height="38" rx="8" fill="#dfe5ec"/>${bornes(67)}
    <rect x="-118" y="-55" width="236" height="110" rx="6" fill="#33445c"/><rect x="-118" y="-55" width="58" height="110" rx="6" fill="#f47b20"/><text x="-89" y="0" fill="#0b1526" font-family="Manrope,Arial,sans-serif" font-weight="800" font-size="38" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 -89 0)">CLP</text>
    ${[-34, -6, 22].map((y, i) => `<circle class="led l${i}" cx="-34" cy="${y + 6}" r="9"/><rect x="-16" y="${y + 1}" width="34" height="9" rx="4" fill="#7f90a8"/>`).join('')}
    ${[36, 78].map(x => `<rect x="${x}" y="-38" width="34" height="76" rx="4" fill="#16202f"/><rect x="${x + 6}" y="-29" width="22" height="26" rx="2" fill="#8fa1b8"/><rect x="${x + 6}" y="5" width="22" height="26" rx="2" fill="#8fa1b8"/>`).join('')}`;
  const pct = r => `data-pos="${r.join(',')}"`; // aplicado depois, pelo CSSOM
  const RAIL = [CLP_XY[0] - 160, CLP_XY[1] - 26, 460, 52], PLC = [L[0] - 124, L[1] - 104, 248, 208];
  const img = k => `<img data-g="${k}" src="${DIR}${k}.webp" alt="" ${pct(LAYERS[k])}>`;
  const box = document.createElement('div'); box.className = 'rr-robo'; box.hidden = true; box.setAttribute('aria-hidden', 'true');
  box.innerHTML = `<img class="rr-base" src="${DIR}base.jpg" alt="">
    <svg viewBox="0 0 460 52" ${pct(RAIL)}><rect width="460" height="52" fill="#b9c4d1"/><rect width="460" height="10" fill="#e6ebf1"/><rect y="42" width="460" height="10" fill="#8796aa"/>${[0, 1, 2, 3].map(i => `<rect x="${30 + i * 110}" y="20" width="44" height="12" rx="6" fill="#6b7b91"/>`).join('')}</svg>
    ${img('traseira')}${img('motor')}<svg data-g="clp" viewBox="-124 -104 248 208" ${pct(PLC)}>${CLP}</svg>${img('antebraco')}${img('frente')}${img('dedo1')}${img('dedo2')}${img('garra')}`;
  box.querySelectorAll('[data-pos]').forEach(e => {
    const [x, y, w, h] = e.dataset.pos.split(',').map(Number);
    Object.assign(e.style, { left: (x - X0) / SIZE * 100 + '%', top: (y - Y0) / SIZE * 100 + '%', width: w / SIZE * 100 + '%', height: h / SIZE * 100 + '%' });
  });
  dial.append(box);
  // Luz discreta atrás do relógio
  const luz = document.createElement('i'); luz.className = 'rr-luz'; dial.prepend(luz);
  const g = {}; box.querySelectorAll('[data-g]').forEach(e => (g[e.dataset.g] = e));
  const RECT = { ...LAYERS, clp: PLC };

  // ---------- geometria ----------
  const D = Math.PI / 180, mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const R = (d, [x, y]) => { const c = Math.cos(d * D), s = Math.sin(d * D); return [c, s, -s, c, x - c * x + s * y, y - s * x - c * y]; };
  const put = (k, m) => { const [x, y] = RECT[k], u = box.clientWidth / SIZE; g[k].style.transform = `matrix(${m[0]},${m[1]},${m[2]},${m[3]},${(m[0] * x + m[2] * y + m[4] - x) * u},${(m[1] * x + m[3] * y + m[5] - y) * u})`; };
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) / D;
  const l1 = len(J, E), l2 = len(E, W), a1 = ang(J, E), a2 = ang(E, W), grip = ang(W, L), reach = len(W, L);
  // Ângulos das três juntas para levar o punho a um ponto, com a garra na inclinação pedida
  function ik(p, tilt = 0) {
    const d = len(J, p), j = ang(J, p) - Math.acos((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)) / D;
    const e = [J[0] + l1 * Math.cos(j * D), J[1] + l1 * Math.sin(j * D)], s = j - a1, f = ang(e, p) - a2;
    return [s, f - s, tilt - grip - f];
  }
  const target = [CLP_XY[0] - reach, CLP_XY[1]], at = (x, y, t) => ik([target[0] + x, target[1] + y], t);
  const PEGA = at(0, 0), FIM = [0, 13, -5], PTILT = PEGA[0] + PEGA[1] + PEGA[2];

  // Curva suave que passa pelos pontos sem trancos (Hermite monótona)
  function curve(T, V) {
    const n = T.length, h = T.slice(1).map((t, i) => t - T[i]), d = h.map((x, i) => (V[i + 1] - V[i]) / x);
    const m = T.map((_, i) => i === 0 || i === n - 1 || d[i - 1] * d[i] <= 0 ? 0 : 3 * (h[i - 1] + h[i]) / ((2 * h[i] + h[i - 1]) / d[i - 1] + (h[i] + 2 * h[i - 1]) / d[i]));
    return t => { if (t <= T[0]) return V[0]; if (t >= T[n - 1]) return V[n - 1]; let i = 0; while (t > T[i + 1]) i++; const x = (t - T[i]) / h[i], y = x * x, z = y * x; return (2 * z - 3 * y + 1) * V[i] + (z - 2 * y + x) * h[i] * m[i] + (3 * y - 2 * z) * V[i + 1] + (z - y) * h[i] * m[i + 1]; };
  }
  const DESVIO = at(-150, -170, -22), APROX = at(-125, -20, -5), ALTO = at(-6, -75, -4), ZERO = [0, 0, 0];
  const KEYS = [[.25, ZERO], [1, DESVIO], [1.5, APROX], [2.05, PEGA], [2.3, PEGA], [2.8, ALTO], [4, FIM], [4.9, [.6, 11, -2]], [6.05, ALTO], [6.6, PEGA], [6.9, PEGA], [7.5, APROX], [8, DESVIO], [8.8, ZERO], [9, ZERO]];
  const joints = [0, 1, 2].map(k => curve(KEYS.map(x => x[0]), KEYS.map(x => x[1][k])));
  const fingers = curve([.45, 1.65, 1.98, 2.26, 6.65, 6.95, 7.3, 8.5], [0, 39, 39, 25, 25, 39, 39, 0]);
  const CYCLE = 9000, SHOW = 4100, HOLD = 2.22, DROP = 6.7;
  const PULSE = 4.5, LUZ = [.26, .44]; // 2 pulsos por ciclo, sem emenda; LUZ = opacidade mínima e máxima
  let last = 0;
  function pose(ms) {
    last = ms; const t = ms / 1000, [s, f, p] = joints.map(c => c(t)), d = fingers(t), held = t >= HOLD && t < DROP;
    const m1 = R(s, J), m2 = mul(m1, R(f, E)), m3 = mul(m2, R(p, W));
    put('traseira', m1); put('frente', m1); put('antebraco', m2); put('garra', m3); put('dedo1', mul(m3, R(-d, P1))); put('dedo2', mul(m3, R(d, P2)));
    put('clp', held ? mul(m3, R(-PTILT, L)) : [1, 0, 0, 1, CLP_XY[0] - L[0], CLP_XY[1] - L[1]]);
    luz.style.opacity = LUZ[0] + (LUZ[1] - LUZ[0]) * (.5 - .5 * Math.cos(2 * Math.PI * t / PULSE));
    box.classList.toggle('on', held); box.classList.toggle('pisca', held && Math.floor((t - HOLD) / .5) % 2 === 1);
  }
  const loop = root.dataset.loop !== 'nao', still = matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0, before = 0, paused = false, seen = true;
  const step = now => {
    const t = last + Math.min(50, now - (before || now)); before = now; // se o celular engasgar, o robô não dá salto
    if (!loop && t >= SHOW) return pose(SHOW), stop();
    pose(t % CYCLE); raf = requestAnimationFrame(step);
  };
  const stop = () => { cancelAnimationFrame(raf); raf = before = 0; };
  const run = () => { if (still.matches) { stop(); return pose(SHOW); } if (!raf && !paused && seen) raf = requestAnimationFrame(step); };
  still.addEventListener?.('change', () => { if (!still.matches) last = 0; run(); });
  if (window.ResizeObserver) new ResizeObserver(() => box.clientWidth && pose(last)).observe(box);
  // Fora da tela de abertura, para de animar e não gasta bateria
  if (window.IntersectionObserver) new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; seen ? run() : stop(); }).observe(dial);
  const b = document.createElement('button'); b.className = 'rr-botao'; const label = () => b.setAttribute('aria-label', !loop ? 'Repetir animação do robô' : paused ? 'Continuar animação do robô' : 'Pausar animação do robô'); label();
  b.onclick = () => { if (!loop) { stop(); last = 0; } else paused = !paused; paused ? stop() : run(); label(); };
  dial.append(b);
  // Só começa com todas as peças carregadas; se alguma faltar, fica só o relógio
  Promise.all([...box.querySelectorAll('img')].map(i => i.decode())).then(() => { box.hidden = false; pose(0); run(); }).catch(() => { box.remove(); b.remove(); });
  root.robo = { pose: t => { paused = true; stop(); box.hidden = false; pose(t); }, now: () => last };
  };
  const iniciar = () => document.querySelectorAll('.relogio-robo').forEach(criar);
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', iniciar) : iniciar();
  window.RelogioRobo = { iniciar }; // chame RelogioRobo.iniciar() se criar o elemento depois de a página carregar
})();
