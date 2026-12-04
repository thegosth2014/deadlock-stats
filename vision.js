// Lecture de l'écran : reconnaît les portraits des héros dans la barre du haut du jeu.
// Rien n'est lu dans la mémoire du jeu : on capture l'écran (comme OBS) et on compare
// chaque portrait aux images officielles des héros.
//
// Principe :
//  - l'utilisateur calibre une fois l'emplacement des 6 portraits adverses (et alliés)
//  - chaque portrait est réduit en une petite vignette (ex. 17×28 px)
//  - on la compare à chaque héros par corrélation normalisée (couleur et niveaux de gris,
//    pour reconnaître aussi les portraits grisés des héros morts), avec un peu de
//    tolérance de position et d'échelle
//  - chaque héros n'est attribué qu'une fois (on prend les meilleures correspondances d'abord)

const { desktopCapturer, nativeImage, screen } = require('electron');
const fs = require('fs');
const path = require('path');

const TH = 28;                    // hauteur de la vignette de comparaison
const SHIFT = 1;                  // tolérance de position (en pixels de vignette)
const SCALES = [0.92, 1, 1.08];   // tolérance d'échelle
const KINDS = ['top_bar_vertical_image', 'icon_image_small'];

let templates = [];               // { heroId, kind, img }
const featCache = new Map();      // "largeur" → caractéristiques des modèles

// ---------- Modèles (images officielles des héros, gardées sur le disque) ----------
async function loadTemplates(heroes, dir) {
  const out = [];
  await Promise.all(heroes.map(async (h) => {
    for (const kind of KINDS) {
      const url = h.images?.[kind];
      if (!url || !/\.png$/i.test(url)) continue;
      const file = path.join(dir, `${h.id}-${kind}.png`);
      let buf = null;
      try { buf = fs.readFileSync(file); } catch {
        try {
          const r = await fetch(url);
          if (!r.ok) continue;
          buf = Buffer.from(await r.arrayBuffer());
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(file, buf);
        } catch { continue; }
      }
      const img = nativeImage.createFromBuffer(buf);
      if (!img.isEmpty()) out.push({ heroId: h.id, kind, img });
    }
  }));
  templates = out;
  featCache.clear();
  return out.length;
}

// ---------- Vignettes ----------
// Convertit une image en vecteurs couleur / gris / masque (alpha) de taille w×h
function features(img, w, h) {
  const r = img.resize({ width: w, height: h, quality: 'good' });
  const { width: rw, height: rh } = r.getSize();
  const bmp = r.toBitmap(); // BGRA
  const n = w * h;
  const rgb = new Float32Array(n * 3), gray = new Float32Array(n), mask = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.min(rw - 1, x), sy = Math.min(rh - 1, y);
      const o = (sy * rw + sx) * 4, i = y * w + x;
      const b = bmp[o], g = bmp[o + 1], rr = bmp[o + 2], a = bmp[o + 3];
      rgb[i * 3] = rr; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
      gray[i] = 0.299 * rr + 0.587 * g + 0.114 * b;
      mask[i] = a / 255;
    }
  }
  return { w, h, rgb, gray, mask };
}

// Recadre le centre d'une image pour obtenir le rapport largeur/hauteur voulu
function cropAspect(img, aspect) {
  const { width: W, height: H } = img.getSize();
  if (W / H > aspect) {
    const w = Math.round(H * aspect);
    return img.crop({ x: Math.round((W - w) / 2), y: 0, width: w, height: H });
  }
  const h = Math.round(W / aspect);
  return img.crop({ x: 0, y: 0, width: W, height: Math.min(H, h) }); // garde le haut (le visage)
}

function templateFeatures(tw) {
  if (featCache.has(tw)) return featCache.get(tw);
  const aspect = tw / TH;
  const list = templates.map((t) => {
    const f = features(cropAspect(t.img, aspect), tw, TH);
    // Modèle opaque (portrait plein) : on précalcule ses vecteurs centrés-normalisés,
    // la comparaison devient un simple produit scalaire (beaucoup plus rapide).
    const opaque = f.mask.every((m) => m >= 0.95);
    return { heroId: t.heroId, kind: t.kind, f, opaque, zc: opaque ? normalize(f.rgb) : null, zg: opaque ? normalize(f.gray) : null };
  });
  featCache.set(tw, list);
  return list;
}

// Centre (moyenne 0) et normalise (norme 1) un vecteur
function normalize(v) {
  let m = 0;
  for (let i = 0; i < v.length; i++) m += v[i];
  m /= v.length;
  const out = new Float32Array(v.length);
  let n = 0;
  for (let i = 0; i < v.length; i++) { const d = v[i] - m; out[i] = d; n += d * d; }
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) out[i] /= n;
  return out;
}
function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
// Extrait la fenêtre w×h décalée de (dx, dy) dans la vignette s (largeur sw)
function windowAt(s, sw, w, h, dx, dy) {
  const rgb = new Float32Array(w * h * 3), gray = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, j = (y + dy) * sw + (x + dx);
    rgb[i * 3] = s.rgb[j * 3]; rgb[i * 3 + 1] = s.rgb[j * 3 + 1]; rgb[i * 3 + 2] = s.rgb[j * 3 + 2];
    gray[i] = s.gray[j];
  }
  return { zc: normalize(rgb), zg: normalize(gray) };
}

// Corrélation normalisée pondérée par le masque du modèle, avec décalage (dx, dy)
function ncc(t, s, sw, dx, dy, useGray) {
  const { w, h, mask } = t.f;
  const tv = useGray ? t.f.gray : t.f.rgb, sv = useGray ? s.gray : s.rgb;
  const ch = useGray ? 1 : 3;
  let sm = 0, st = 0, ss = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, m = mask[i];
    if (m < 0.05) continue;
    const j = (y + dy) * sw + (x + dx);
    for (let c = 0; c < ch; c++) { st += m * tv[i * ch + c]; ss += m * sv[j * ch + c]; sm += m; }
  }
  if (!sm) return 0;
  const mt = st / sm, msv = ss / sm;
  let num = 0, dt = 0, ds = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, m = mask[i];
    if (m < 0.05) continue;
    const j = (y + dy) * sw + (x + dx);
    for (let c = 0; c < ch; c++) {
      const a = tv[i * ch + c] - mt, b = sv[j * ch + c] - msv;
      num += m * a * b; dt += m * a * a; ds += m * b * b;
    }
  }
  return dt && ds ? num / Math.sqrt(dt * ds) : 0;
}

// ---------- Détection sur une image ----------
// regions = { enemy: {x,y,w,h}, ally: {x,y,w,h}|null } en fractions de l'image (0–1)
async function detect(image, regions, slots = 6) {
  if (!templates.length) throw new Error('Portraits des héros pas encore chargés');
  const { width: W, height: H } = image.getSize();
  const candidates = []; // { region, slot, heroId, score }

  for (const region of ['enemy', 'ally']) {
    const r = regions?.[region];
    if (!r) continue;
    const rx = r.x * W, ry = r.y * H, rw = r.w * W, rh = r.h * H;
    const slotW = rw / slots;
    const tw = Math.max(8, Math.round(TH * slotW / rh));
    const tf = templateFeatures(tw);

    for (let i = 0; i < slots; i++) {
      const best = new Map(); // heroId → meilleur score
      const samples = [];     // vignettes du portrait aux différentes échelles
      for (const sc of SCALES) {
        // Zone du portrait, agrandie de SHIFT pixels de vignette de chaque côté
        const cw = slotW * sc, chh = rh * sc;
        const cx = rx + slotW * (i + 0.5), cy = ry + rh / 2;
        const padX = (SHIFT / tw) * cw, padY = (SHIFT / TH) * chh;
        const x0 = Math.round(cx - cw / 2 - padX), y0 = Math.round(cy - chh / 2 - padY);
        const x1 = Math.round(cx + cw / 2 + padX), y1 = Math.round(cy + chh / 2 + padY);
        const crop = { x: Math.max(0, x0), y: Math.max(0, y0), width: Math.min(W, x1) - Math.max(0, x0), height: Math.min(H, y1) - Math.max(0, y0) };
        if (crop.width < 4 || crop.height < 4) continue;
        const sw = tw + 2 * SHIFT, sh = TH + 2 * SHIFT;
        const s = features(image.crop(crop), sw, sh);
        samples.push(s);
        // Fenêtres décalées, calculées une seule fois et partagées par tous les héros
        const wins = [];
        for (let dy = 0; dy <= 2 * SHIFT; dy++) for (let dx = 0; dx <= 2 * SHIFT; dx++) wins.push(windowAt(s, sw, tw, TH, dx, dy));
        for (const t of tf) {
          if (!t.opaque) continue;
          let sBest = -1;
          for (const wv of wins) {
            const col = dot(t.zc, wv.zc);
            // niveaux de gris seulement si la couleur ne colle pas (portrait grisé d'un héros mort)
            const v = col >= 0.6 ? col : Math.max(col, 0.97 * dot(t.zg, wv.zg));
            if (v > sBest) sBest = v;
          }
          if (sBest > (best.get(t.heroId) ?? -1)) best.set(t.heroId, sBest);
        }
      }
      // Secours : si aucun portrait plein ne colle bien, on essaie les icônes détourées (plus lent)
      if (Math.max(-1, ...best.values()) < 0.6) {
        const sw = tw + 2 * SHIFT;
        for (const s of samples) for (const t of tf) {
          if (t.opaque) continue;
          let sBest = -1;
          for (let dy = 0; dy <= 2 * SHIFT; dy++) for (let dx = 0; dx <= 2 * SHIFT; dx++) {
            const col = ncc(t, s, sw, dx, dy, false);
            const v = col >= 0.6 ? col : Math.max(col, 0.97 * ncc(t, s, sw, dx, dy, true));
            if (v > sBest) sBest = v;
          }
          if (sBest > (best.get(t.heroId) ?? -1)) best.set(t.heroId, sBest);
        }
      }
      for (const [heroId, score] of best) candidates.push({ region, slot: i, heroId, score });
    }
  }

  // Attribution : meilleures correspondances d'abord, un héros par portrait et par partie
  candidates.sort((a, b) => b.score - a.score);
  const usedHero = new Set(), usedSlot = new Set();
  const result = { enemy: Array(slots).fill(null), ally: Array(slots).fill(null) };
  for (const c of candidates) {
    const key = `${c.region}:${c.slot}`;
    if (usedHero.has(c.heroId) || usedSlot.has(key)) continue;
    usedHero.add(c.heroId); usedSlot.add(key);
    // 2e meilleur score de ce portrait : sert à mesurer la certitude
    const second = candidates.find((o) => o.region === c.region && o.slot === c.slot && o.heroId !== c.heroId);
    result[c.region][c.slot] = { heroId: c.heroId, score: c.score, margin: c.score - (second?.score ?? 0) };
  }
  if (!regions?.ally) result.ally = [];
  return result;
}

// ---------- Capture de l'écran principal ----------
async function captureScreen(display = screen.getPrimaryDisplay()) {
  // Les portraits sont comparés en vignettes de 28 px de haut : une image de 1920 px de large suffit
  // largement, et copier un écran 1440p ou 4K en pleine taille coûte cher pendant que le jeu tourne.
  const k = Math.min(1, 1920 / (display.size.width * display.scaleFactor));
  const w = Math.round(display.size.width * display.scaleFactor * k);
  const h = Math.round(display.size.height * display.scaleFactor * k);
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } });
  const src = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
  if (!src || src.thumbnail.isEmpty()) throw new Error('Capture d\'écran impossible');
  return src.thumbnail;
}

module.exports = { loadTemplates, detect, captureScreen, templatesCount: () => templates.length };
