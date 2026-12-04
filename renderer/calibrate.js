'use strict';

const $ = (s) => document.querySelector(s);
applyLanguage(new URLSearchParams(location.search).get('lang') || ''); // langue choisie dans l'overlay
const stage = $('#stage'), ctx = stage.getContext('2d');
const zoom = $('#zoom'), zctx = zoom.getContext('2d');
const COLORS = { enemy: '#e12885', ally: '#39c5bb' };

let img = null;                         // capture affichée
let view = { s: 1, ox: 0, oy: 0 };      // échelle et décalage image → écran
let regions = { enemy: null, ally: null }; // en pixels de l'image
let mode = 'enemy';
let drag = null;
let results = { enemy: [], ally: [] };
let testTimer = null;

// ---------- Chargement ----------
function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => resolve(null);
    i.src = src;
  });
}

async function init() {
  const { shot, regions: saved } = await calib.get();
  await setImage(shot);
  if (img && saved) {
    for (const k of ['enemy', 'ally']) {
      const r = saved[k];
      regions[k] = r ? { x: r.x * img.width, y: r.y * img.height, w: r.w * img.width, h: r.h * img.height } : null;
    }
    scheduleTest();
  }
  draw();
}

async function setImage(src) {
  img = await loadImage(src);
  $('#empty').style.display = img ? 'none' : 'flex';
  results = { enemy: [], ally: [] };
  resize();
}

function resize() {
  stage.width = innerWidth * devicePixelRatio;
  stage.height = innerHeight * devicePixelRatio;
  stage.style.width = innerWidth + 'px';
  stage.style.height = innerHeight + 'px';
  if (img) {
    const s = Math.min(stage.width / img.width, stage.height / img.height);
    view = { s, ox: (stage.width - img.width * s) / 2, oy: (stage.height - img.height * s) / 2 };
  }
  draw();
}
addEventListener('resize', resize);

// ---------- Dessin ----------
const toScreen = (x, y) => [view.ox + x * view.s, view.oy + y * view.s];
const toImage = (cx, cy) => [
  (cx * devicePixelRatio - view.ox) / view.s,
  (cy * devicePixelRatio - view.oy) / view.s,
];

function draw() {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, stage.width, stage.height);
  if (!img) return;
  ctx.drawImage(img, view.ox, view.oy, img.width * view.s, img.height * view.s);

  for (const k of ['enemy', 'ally']) {
    const r = regions[k];
    if (!r) continue;
    const [x, y] = toScreen(r.x, r.y), w = r.w * view.s, h = r.h * view.s;
    ctx.strokeStyle = COLORS[k];
    ctx.lineWidth = 2 * devicePixelRatio;
    ctx.strokeRect(x, y, w, h);
    // séparation des 6 portraits
    ctx.lineWidth = 1 * devicePixelRatio;
    ctx.setLineDash([4, 3]);
    for (let i = 1; i < 6; i++) { ctx.beginPath(); ctx.moveTo(x + (w * i) / 6, y); ctx.lineTo(x + (w * i) / 6, y + h); ctx.stroke(); }
    ctx.setLineDash([]);
    // noms reconnus sous chaque portrait
    ctx.font = `${12 * devicePixelRatio}px Segoe UI`;
    ctx.textAlign = 'center';
    (results[k] || []).forEach((res, i) => {
      if (!res) return;
      const cx = x + (w * (i + 0.5)) / 6, cy = y + h + 16 * devicePixelRatio;
      const ok = res.score >= 0.45;
      const label = `${res.name} ${Math.round(res.score * 100)}%`;
      const tw = ctx.measureText(label).width + 8 * devicePixelRatio;
      ctx.fillStyle = 'rgba(0,0,0,.75)';
      ctx.fillRect(cx - tw / 2, cy - 12 * devicePixelRatio, tw, 17 * devicePixelRatio);
      ctx.fillStyle = ok ? COLORS[k] : '#8d9aa0';
      ctx.fillText(label, cx, cy);
    });
  }
  drawZoom();
}

function drawZoom() {
  const r = regions[mode];
  if (!img || !r || r.w < 4 || r.h < 4) { $('#zoomBox').style.display = 'none'; return; }
  $('#zoomBox').style.display = 'block';
  $('#zoomTitle').textContent = mode === 'enemy' ? t('Zoom — portraits adverses') : t('Zoom — portraits alliés');
  const pad = 0.15;
  const sx = r.x - r.w * pad / 6, sy = r.y - r.h * pad, sw = r.w * (1 + pad / 3), sh = r.h * (1 + 2 * pad);
  const z = Math.min(560 / sw, 220 / sh);
  zoom.width = Math.round(sw * z); zoom.height = Math.round(sh * z);
  zctx.imageSmoothingEnabled = false;
  zctx.drawImage(img, sx, sy, sw, sh, 0, 0, zoom.width, zoom.height);
  zctx.strokeStyle = COLORS[mode]; zctx.lineWidth = 2;
  const rx = (r.x - sx) * z, ry = (r.y - sy) * z, rw = r.w * z, rh = r.h * z;
  zctx.strokeRect(rx, ry, rw, rh);
  zctx.setLineDash([4, 3]);
  for (let i = 1; i < 6; i++) { zctx.beginPath(); zctx.moveTo(rx + (rw * i) / 6, ry); zctx.lineTo(rx + (rw * i) / 6, ry + rh); zctx.stroke(); }
  zctx.setLineDash([]);
}

// ---------- Sélection à la souris ----------
stage.addEventListener('mousedown', (e) => {
  if (!img) return;
  const [x, y] = toImage(e.clientX, e.clientY);
  drag = { x0: x, y0: y };
});
addEventListener('mousemove', (e) => {
  if (!drag) return;
  const [x, y] = toImage(e.clientX, e.clientY);
  regions[mode] = {
    x: Math.max(0, Math.min(drag.x0, x)), y: Math.max(0, Math.min(drag.y0, y)),
    w: Math.abs(x - drag.x0), h: Math.abs(y - drag.y0),
  };
  draw();
});
addEventListener('mouseup', () => {
  if (!drag) return;
  drag = null;
  const r = regions[mode];
  if (r && (r.w < 12 || r.h < 6)) regions[mode] = null; // simple clic : on annule
  scheduleTest();
  draw();
});

// ---------- Clavier ----------
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return calib.cancel();
  if (e.key === 'Enter') return save();
  const r = regions[mode];
  if (!r) return;
  const step = e.ctrlKey ? 5 : 1;
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d) return;
  e.preventDefault();
  if (e.shiftKey) { r.w = Math.max(12, r.w + d[0] * step); r.h = Math.max(6, r.h + d[1] * step); }
  else { r.x += d[0] * step; r.y += d[1] * step; }
  scheduleTest();
  draw();
});

// ---------- Boutons ----------
function setMode(m) {
  mode = m;
  $('#modeEnemy').classList.toggle('on', m === 'enemy');
  $('#modeAlly').classList.toggle('on', m === 'ally');
  draw();
}
$('#modeEnemy').addEventListener('click', () => setMode('enemy'));
$('#modeAlly').addEventListener('click', () => setMode('ally'));
$('#cancelBtn').addEventListener('click', () => calib.cancel());
$('#saveBtn').addEventListener('click', save);
$('#testBtn').addEventListener('click', test);
$('#openBtn').addEventListener('click', async () => {
  const src = await calib.open();
  if (src) { await setImage(src); scheduleTest(); }
});

const toFractions = () => {
  const f = (r) => (r ? { x: r.x / img.width, y: r.y / img.height, w: r.w / img.width, h: r.h / img.height } : null);
  return { enemy: f(regions.enemy), ally: f(regions.ally) };
};

function scheduleTest() {
  clearTimeout(testTimer);
  testTimer = setTimeout(test, 350);
}

async function test() {
  if (!img || !regions.enemy) { $('#msg').textContent = t('Encadre d\'abord les portraits adverses.'); return; }
  $('#msg').textContent = t('Reconnaissance…');
  try {
    results = await calib.detect(toFractions());
    const ok = (results.enemy || []).filter((r) => r && r.score >= 0.45).length;
    $('#msg').textContent = t('{n}/6 adversaires reconnus', { n: ok });
  } catch (err) {
    $('#msg').textContent = t('Erreur : {err}', { err: errText(err) });
  }
  draw();
}

async function save() {
  if (!img || !regions.enemy) { $('#msg').textContent = t('Encadre d\'abord les portraits adverses.'); return; }
  await calib.save(toFractions());
}

init();
