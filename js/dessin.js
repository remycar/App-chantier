// Dessin des objets du plan sur un canvas 2D.
// Utilisé à la fois par l'éditeur (écran) et par la génération du PDF (rendu pleine résolution),
// ce qui garantit que le rapport montre exactement ce qui a été dessiné.
// Toutes les coordonnées sont en pixels de l'image de fond (repère "monde").

export const COULEURS = {
  pdl: '#c00000', coffret: '#0A198C', tranchee: '#0A198C', gaine: '#0A198C', combles: '#138a13',
  photo: '#8b008b', obstacle: '#c00000', poste: '#e00000', bt: '#00a0e6', batiment: '#111111', cote: '#e65c00'
};

// Catalogue des outils (ordre = ordre dans la barre). "legende: true" = apparaît dans la légende du rapport.
export const TYPES = {
  pdl:      { nom: 'Point de livraison proposé', court: 'PDL', legende: true, ponctuel: true },
  coffret:  { nom: 'Coffret AC (+ n° bâtiment)', court: 'Coffret', legende: true, ponctuel: true },
  tranchee: { nom: 'Tranchée (n° tronçon)', court: 'Tranchée', legende: true, polyligne: true },
  gaine:    { nom: 'Passage façade / gaine', court: 'Gaine', legende: true, polyligne: true },
  combles:  { nom: 'Accès combles', court: 'Combles', legende: true, ponctuel: true },
  photo:    { nom: 'Photo n°', court: 'Photo', legende: true, ponctuel: true },
  obstacle: { nom: 'Obstacle / point bloquant', court: 'Obstacle', legende: true, ponctuel: true },
  bt:       { nom: 'Réseau BT Enedis', court: 'Réseau BT', legende: true, polyligne: true },
  poste:    { nom: 'Poste HTA/BT Enedis', court: 'Poste', legende: true, ponctuel: true },
  batiment: { nom: 'Bâtiment (B1, B2...)', court: 'Bâtiment', ponctuel: true },
  libre:    { nom: 'Main levée', court: 'Stylo' },
  ligne:    { nom: 'Ligne', court: 'Ligne' },
  fleche:   { nom: 'Flèche', court: 'Flèche' },
  rect:     { nom: 'Rectangle', court: 'Rect.' },
  ellipse:  { nom: 'Cercle / ellipse', court: 'Cercle' },
  texte:    { nom: 'Texte', court: 'Texte', ponctuel: true },
  cote:     { nom: 'Cote (mesure)', court: 'Mesure' }
};

export const TAILLE_SYMBOLE = 24; // demi-taille d'un symbole en pixels image (plan 2000 px de large)

// Longueur d'une polyligne en pixels image
export function longueurPx(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return l;
}
export function longueurM(pts, mParPx) { return mParPx ? longueurPx(pts) * mParPx : null; }
export const fmtM = m => (m == null ? '?' : (m < 10 ? m.toFixed(1) : Math.round(m).toString()).replace('.', ',') + ' m');

function etiquette(ctx, txt, x, y, couleur, k, fond = '#fff') {
  ctx.save();
  ctx.font = `bold ${Math.round(22 * k)}px Arial, sans-serif`;
  const w = ctx.measureText(txt).width + 10 * k, h = 28 * k;
  ctx.fillStyle = fond; ctx.strokeStyle = couleur; ctx.lineWidth = 2 * k;
  ctx.beginPath(); ctx.rect(x - w / 2, y - h / 2, w, h); ctx.fill(); ctx.stroke();
  ctx.fillStyle = couleur; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(txt, x, y + 1 * k);
  ctx.restore();
}

function polyligne(ctx, pts) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
}

// Dessine un objet. k = facteur d'échelle des traits/symboles (1 = taille nominale).
export function dessinerObjet(ctx, o, k = 1, opts = {}) {
  const S = TAILLE_SYMBOLE * k * (o.taille || 1);
  const p = o.pts[0];
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const c = o.couleur || COULEURS[o.type] || '#e00000';
  ctx.strokeStyle = c; ctx.fillStyle = c;
  switch (o.type) {
    case 'pdl': // losange rouge
      ctx.lineWidth = 5 * k; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(p[0], p[1] - S); ctx.lineTo(p[0] + S * 0.75, p[1]); ctx.lineTo(p[0], p[1] + S); ctx.lineTo(p[0] - S * 0.75, p[1]); ctx.closePath();
      ctx.fill(); ctx.stroke();
      if (o.label) etiquette(ctx, o.label, p[0], p[1] - S - 18 * k, c, k);
      break;
    case 'coffret': // carré bleu + n° bâtiment
      ctx.lineWidth = 5 * k; ctx.fillStyle = '#fff';
      ctx.fillRect(p[0] - S * 0.8, p[1] - S * 0.8, S * 1.6, S * 1.6); ctx.strokeRect(p[0] - S * 0.8, p[1] - S * 0.8, S * 1.6, S * 1.6);
      if (o.label) {
        // dans le carré : "1" pour B1, sinon les 3 premiers caractères du nom (A2, C, E3...)
        const court = /^B\d+$/.test(o.label) ? o.label.slice(1) : o.label.replace(/^(bât(iment)?\.?|entrée)\s*/i, '').slice(0, 3);
        ctx.fillStyle = c; ctx.font = `bold ${Math.round(S * (court.length > 2 ? 0.6 : 0.9))}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(court, p[0], p[1] + k);
      }
      if (o.label) etiquette(ctx, 'AC ' + o.label, p[0], p[1] - S - 16 * k, c, k);
      break;
    case 'combles': // triangle vert
      ctx.lineWidth = 5 * k; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(p[0], p[1] - S); ctx.lineTo(p[0] + S * 0.9, p[1] + S * 0.7); ctx.lineTo(p[0] - S * 0.9, p[1] + S * 0.7); ctx.closePath(); ctx.fill(); ctx.stroke();
      if (o.label) etiquette(ctx, o.label, p[0], p[1] - S - 16 * k, c, k);
      break;
    case 'photo': // cercle violet numéroté
      ctx.lineWidth = 4 * k; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(p[0], p[1], S * 0.85, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = c; ctx.font = `bold ${Math.round(S * 1.05)}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(o.num ?? '?'), p[0], p[1] + 1.5 * k);
      break;
    case 'obstacle': // croix rouge
      ctx.lineWidth = 7 * k;
      ctx.beginPath(); ctx.moveTo(p[0] - S * 0.8, p[1] - S * 0.8); ctx.lineTo(p[0] + S * 0.8, p[1] + S * 0.8);
      ctx.moveTo(p[0] + S * 0.8, p[1] - S * 0.8); ctx.lineTo(p[0] - S * 0.8, p[1] + S * 0.8); ctx.stroke();
      break;
    case 'poste': // carré rouge plein
      ctx.fillRect(p[0] - S * 0.8, p[1] - S * 0.8, S * 1.6, S * 1.6);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * k; ctx.strokeRect(p[0] - S * 0.8, p[1] - S * 0.8, S * 1.6, S * 1.6);
      break;
    case 'batiment':
      etiquette(ctx, o.label || 'B?', p[0], p[1], '#111', k * 1.2);
      break;
    case 'texte': {
      const t = Math.round(30 * k * (o.taille || 1));
      ctx.font = `bold ${t}px Arial, sans-serif`; ctx.textBaseline = 'top';
      const lignes = String(o.texte || '').split('\n');
      // halo blanc pour la lisibilité sur la photo aérienne
      ctx.lineWidth = 6 * k; ctx.strokeStyle = 'rgba(255,255,255,.9)';
      lignes.forEach((l, i) => { ctx.strokeText(l, p[0], p[1] + i * t * 1.15); ctx.fillText(l, p[0], p[1] + i * t * 1.15); });
      break;
    }
    case 'tranchee': case 'gaine': case 'bt': case 'libre': case 'ligne': case 'fleche': case 'cote': {
      if (o.pts.length < 2) { ctx.beginPath(); ctx.arc(p[0], p[1], 5 * k, 0, 7); ctx.fill(); break; }
      const ep = (o.ep || ({ tranchee: 6, gaine: 4, bt: 5, libre: 5, ligne: 5, fleche: 5, cote: 3 })[o.type]) * k;
      ctx.lineWidth = ep;
      if (o.type === 'tranchee') ctx.setLineDash([22 * k, 12 * k]);
      if (o.type === 'bt') ctx.setLineDash([16 * k, 10 * k]);
      if (o.type === 'gaine') {
        // double trait : un trait épais de la couleur, puis un trait blanc fin au milieu
        ctx.lineWidth = ep * 3; polyligne(ctx, o.pts); ctx.stroke();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = ep; polyligne(ctx, o.pts); ctx.stroke();
      } else { polyligne(ctx, o.pts); ctx.stroke(); }
      ctx.setLineDash([]);
      const a = o.pts[o.pts.length - 2], b = o.pts[o.pts.length - 1];
      if (o.type === 'fleche' || o.type === 'cote') pointeFleche(ctx, a, b, ep * (o.type === 'cote' ? 4 : 3));
      if (o.type === 'cote') pointeFleche(ctx, o.pts[1], o.pts[0], ep * 4);
      // étiquette au milieu de la polyligne (n° tronçon et longueur)
      const lbl = opts.etiquette ? opts.etiquette(o) : null;
      if (lbl) { const m = milieu(o.pts); etiquette(ctx, lbl, m[0], m[1], o.type === 'cote' ? COULEURS.cote : c, k); }
      break;
    }
    case 'rect': case 'ellipse': {
      const [a, b] = o.pts; if (!b) break;
      ctx.lineWidth = (o.ep || 5) * k;
      if (o.type === 'rect') ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      else { ctx.beginPath(); ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, Math.PI * 2); ctx.stroke(); }
      break;
    }
  }
  ctx.restore();
}

function pointeFleche(ctx, a, b, t) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  ctx.beginPath(); ctx.moveTo(b[0], b[1]);
  ctx.lineTo(b[0] - t * Math.cos(ang - 0.45), b[1] - t * Math.sin(ang - 0.45));
  ctx.lineTo(b[0] - t * Math.cos(ang + 0.45), b[1] - t * Math.sin(ang + 0.45));
  ctx.closePath(); ctx.fill();
}

// Point situé à la moitié de la longueur d'une polyligne
export function milieu(pts) {
  const tot = longueurPx(pts); let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc + l >= tot / 2) { const t = l ? (tot / 2 - acc) / l : 0; return [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])]; }
    acc += l;
  }
  return pts[0];
}

// Distance d'un point à un objet (pour la sélection au doigt/stylet)
export function distanceObjet(o, x, y) {
  const d2seg = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  };
  const P = [x, y];
  if (TYPES[o.type]?.ponctuel) {
    if (o.type === 'texte') { // boîte approximative du texte
      const t = 30 * (o.taille || 1), lignes = String(o.texte || '').split('\n');
      const w = Math.max(...lignes.map(l => l.length)) * t * 0.6, h = lignes.length * t * 1.15;
      const [px, py] = o.pts[0];
      if (x >= px && x <= px + w && y >= py && y <= py + h) return 0;
      return Math.hypot(Math.max(px - x, 0, x - px - w), Math.max(py - y, 0, y - py - h));
    }
    return Math.max(0, Math.hypot(x - o.pts[0][0], y - o.pts[0][1]) - TAILLE_SYMBOLE);
  }
  if (o.type === 'rect' || o.type === 'ellipse') {
    const [a, b] = o.pts; if (!b) return 1e9;
    const c = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]];
    let d = 1e9; for (let i = 1; i < c.length; i++) d = Math.min(d, d2seg(P, c[i - 1], c[i])); return d;
  }
  let d = 1e9;
  for (let i = 1; i < o.pts.length; i++) d = Math.min(d, d2seg(P, o.pts[i - 1], o.pts[i]));
  if (o.pts.length === 1) d = Math.hypot(x - o.pts[0][0], y - o.pts[0][1]);
  return d;
}

// Petite icône SVG de chaque outil (barre d'outils et légende à l'écran)
export function iconeSVG(type) {
  const c = COULEURS[type] || '#333';
  const s = {
    pdl: `<path d="M13 3 L21 13 L13 23 L5 13Z" fill="none" stroke="${c}" stroke-width="2.5"/>`,
    coffret: `<rect x="6" y="6" width="14" height="14" fill="none" stroke="${c}" stroke-width="2.5"/>`,
    tranchee: `<path d="M2 13 H24" stroke="${c}" stroke-width="3" stroke-dasharray="5 3"/>`,
    gaine: `<path d="M2 10 H24 M2 16 H24" stroke="${c}" stroke-width="2"/>`,
    combles: `<path d="M13 4 L22 21 H4Z" fill="none" stroke="${c}" stroke-width="2.5"/>`,
    photo: `<circle cx="13" cy="13" r="9" fill="none" stroke="${c}" stroke-width="2"/><text x="13" y="17.5" font-size="12" text-anchor="middle" fill="${c}" font-family="Arial">1</text>`,
    obstacle: `<path d="M5 5 L21 21 M21 5 L5 21" stroke="${c}" stroke-width="3"/>`,
    bt: `<path d="M2 13 H24" stroke="${c}" stroke-width="3" stroke-dasharray="4 3"/>`,
    poste: `<rect x="5" y="5" width="16" height="16" fill="${c}"/>`,
    batiment: `<rect x="3" y="7" width="20" height="12" fill="#fff" stroke="#111" stroke-width="1.5"/><text x="13" y="17" font-size="10" text-anchor="middle" font-weight="bold" font-family="Arial">B1</text>`,
    libre: `<path d="M3 18 C7 6, 11 22, 15 10 S22 8, 23 12" fill="none" stroke="#c00" stroke-width="2.5"/>`,
    ligne: `<path d="M4 21 L22 5" stroke="#c00" stroke-width="2.5"/>`,
    fleche: `<path d="M4 21 L20 7" stroke="#c00" stroke-width="2.5"/><path d="M22 5 L14 8 L19 13Z" fill="#c00"/>`,
    rect: `<rect x="4" y="7" width="18" height="12" fill="none" stroke="#c00" stroke-width="2.5"/>`,
    ellipse: `<ellipse cx="13" cy="13" rx="9" ry="7" fill="none" stroke="#c00" stroke-width="2.5"/>`,
    texte: `<text x="13" y="19" font-size="17" text-anchor="middle" font-weight="bold" fill="#c00" font-family="Arial">T</text>`,
    cote: `<path d="M3 13 H23 M3 8 V18 M23 8 V18" stroke="${COULEURS.cote}" stroke-width="2"/>`,
    main: `<path d="M9 12 V5.5a1.5 1.5 0 0 1 3 0V11 M12 10 V4a1.5 1.5 0 0 1 3 0v7 M15 10.5V6a1.5 1.5 0 0 1 3 0v8c0 4-2.5 7-6.5 7S5 18 4 15l-1-3a1.5 1.5 0 0 1 2.6-1.2L9 14" fill="none" stroke="#333" stroke-width="1.6"/>`,
    gomme: `<path d="M4 17 L13 8 L20 15 L14 21 H8Z" fill="none" stroke="#333" stroke-width="2"/><path d="M4 21 H22" stroke="#333" stroke-width="1.5"/>`,
    echelle: `<path d="M3 16 H23 M3 12 V20 M23 12 V20 M13 14 V18" stroke="#333" stroke-width="2"/><text x="13" y="10" font-size="8" text-anchor="middle" font-family="Arial">m</text>`
  }[type] || '';
  return `<svg viewBox="0 0 26 26" aria-hidden="true">${s}</svg>`;
}

// Barre d'échelle + flèche nord dessinées par l'appli, quand celles du fond ont été rognées
// (cadrage refait dans PowerPoint) ou que l'échelle a été calibrée à la main. Plans orientés nord en haut.
export function dessinerEchelle(ctx, W, H, mParPx) {
  if (!mParPx) return;
  const cible = W * 0.18 * mParPx;                       // longueur visée : ~18 % de la largeur
  const pas = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].reduce((a, b) => Math.abs(b - cible) < Math.abs(a - cible) ? b : a);
  const L = pas / mParPx, k = Math.max(0.8, W / 2000);
  const x = 20 * k, y = H - 20 * k, h = 10 * k;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fillRect(x - 8 * k, y - 50 * k, L + 60 * k, 58 * k);
  ctx.fillStyle = '#000'; ctx.fillRect(x, y - h - 4 * k, L / 2, h);
  ctx.strokeStyle = '#000'; ctx.lineWidth = 2 * k; ctx.strokeRect(x, y - h - 4 * k, L, h);
  ctx.font = `bold ${Math.round(22 * k)}px Arial`; ctx.textBaseline = 'bottom';
  ctx.fillText('0', x, y - h - 8 * k); ctx.textAlign = 'right'; ctx.fillText(pas + ' m', x + L + 40 * k, y - h - 8 * k);
  // nord
  const nx = W - 40 * k, ny = 20 * k;
  ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fillRect(nx - 22 * k, ny, 44 * k, 70 * k);
  ctx.fillStyle = '#000'; ctx.beginPath(); ctx.moveTo(nx, ny + 6 * k); ctx.lineTo(nx + 12 * k, ny + 38 * k); ctx.lineTo(nx - 12 * k, ny + 38 * k); ctx.fill();
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillText('N', nx, ny + 64 * k);
  ctx.restore();
}
