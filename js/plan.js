// Éditeur de plan : fond (vue aérienne + cadastre + BT) et dessin par-dessus.
// Gestes :
//  - 2 doigts : zoom / déplacement, toujours.
//  - Outil "Main" : 1 doigt déplace le plan, un appui court sélectionne un objet.
//  - Apple Pencil / stylet : dessine avec l'outil courant. Dès qu'un stylet est détecté,
//    le doigt ne dessine plus (anti-appui de paume) sauf si on désactive l'option.
//  - Souris (PC) : dessine ; molette = zoom ; outil Main pour déplacer.

import { TYPES, COULEURS, dessinerObjet, distanceObjet, longueurM, fmtM, iconeSVG, dessinerEchelle } from './dessin.js';
import * as db from './db.js';

const OUTILS = ['main', 'libre', 'texte', 'ligne', 'fleche', 'rect', 'ellipse', '|',
  'pdl', 'coffret', 'tranchee', 'gaine', 'combles', 'photo', 'obstacle', 'batiment', 'poste', 'bt', '|',
  'cote', 'gomme', 'echelle'];
const NOMS_OUTILS = { main: 'Main', gomme: 'Gomme', echelle: 'Échelle' };
const PALETTE = ['#e00000', '#0A198C', '#138a13', '#8b008b', '#ff8c00', '#111111', '#ffffff', '#00a0e6'];

export function etiquettePolyligne(v) {
  return o => {
    const L = longueurM(o.pts, v.echelle?.mParPx);
    if (o.type === 'tranchee') return `T${o.num ?? '?'}${L != null ? ' : ' + fmtM(o.longueurManuelle ?? L) : ''}`;
    if (o.type === 'gaine' || o.type === 'cote') return L != null ? fmtM(L) : null;
    return null;
  };
}

export function ouvrirPlan(racine, app) {
  const v = app.visite;
  racine.innerHTML = `
    <div class="plan-wrap">
      <div class="plan-zone">
        <canvas id="plan-canvas"></canvas>
        <div class="plan-info" id="plan-info"></div>
        <div class="plan-flottants">
          <button id="pz-fit" title="Recadrer">⤢</button>
          <button id="pz-undo" title="Annuler">↶</button>
          <button id="pz-redo" title="Rétablir">↷</button>
          <button id="pz-pen" title="Doigt / stylet">✍︎</button>
          <button id="pz-col" title="Couleur" style="font-size:0"><span id="pz-col-c" style="display:inline-block;width:22px;height:22px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px #999"></span></button>
        </div>
        <div class="plan-action" id="plan-action"></div>
        <div id="plan-panneau"></div>
      </div>
      <div class="outils" id="outils"></div>
    </div>`;
  const cv = racine.querySelector('#plan-canvas');
  const ctx = cv.getContext('2d');
  const zone = racine.querySelector('.plan-zone');
  const elInfo = racine.querySelector('#plan-info');
  const elAction = racine.querySelector('#plan-action');
  const elPanneau = racine.querySelector('#plan-panneau');

  // --- État de l'éditeur ---
  let rafDemande = false;
  const E = {
    outil: 'main', vue: { s: 1, tx: 0, ty: 0 }, sel: null, temp: null, poly: null,
    pointeurs: new Map(), pinch: null, geste: null,
    styletVu: localStorage.getItem('vt-stylet') === '1',
    doigtNavigue: localStorage.getItem('vt-doigt-navigue') !== '0',
    couleur: localStorage.getItem('vt-couleur') || '#e00000',
    annuler: [], retablir: [], img: null, W: 2000, H: 1500
  };
  const etiq = etiquettePolyligne(v);

  // --- Barre d'outils ---
  const barre = racine.querySelector('#outils');
  barre.innerHTML = OUTILS.map(t => t === '|' ? '<div class="sep"></div>' :
    `<button class="outil" data-o="${t}">${iconeSVG(t)}<span>${NOMS_OUTILS[t] || TYPES[t].court}</span></button>`).join('');
  barre.addEventListener('click', e => { const b = e.target.closest('[data-o]'); if (b) choisirOutil(b.dataset.o); });
  function choisirOutil(t) {
    finirPoly();
    E.outil = t; E.sel = null; fermerPanneau();
    barre.querySelectorAll('.outil').forEach(b => b.classList.toggle('actif', b.dataset.o === t));
    majInfo(); dessiner();
  }

  // --- Boutons flottants ---
  racine.querySelector('#pz-fit').onclick = () => { recadrer(); dessiner(); };
  racine.querySelector('#pz-undo').onclick = () => histo(E.annuler, E.retablir);
  racine.querySelector('#pz-redo').onclick = () => histo(E.retablir, E.annuler);
  racine.querySelector('#pz-pen').onclick = async () => {
    const r = await app.choix('Saisie au doigt', [
      { v: '1', t: 'Le doigt déplace, seul le stylet dessine (recommandé avec Apple Pencil)' },
      { v: '0', t: 'Le doigt dessine aussi' }], E.doigtNavigue && E.styletVu ? '1' : '0');
    if (r == null) return;
    E.doigtNavigue = r === '1'; E.styletVu = r === '1';
    localStorage.setItem('vt-doigt-navigue', E.doigtNavigue ? '1' : '0'); localStorage.setItem('vt-stylet', E.styletVu ? '1' : '0');
    majInfo();
  };
  const pastille = racine.querySelector('#pz-col-c');
  pastille.style.background = E.couleur;
  racine.querySelector('#pz-col').onclick = async () => {
    const r = await app.choix('Couleur des traits libres et du texte', PALETTE.map(c => ({ v: c, t: `<span style="display:inline-block;width:26px;height:26px;border-radius:50%;background:${c};border:1px solid #999;vertical-align:middle"></span>` })), E.couleur, true);
    if (r) { E.couleur = r; pastille.style.background = r; localStorage.setItem('vt-couleur', r); }
  };

  // --- Historique annuler/rétablir (instantanés des objets) ---
  function memoriser() {
    E.annuler.push(JSON.stringify(v.objets)); if (E.annuler.length > 80) E.annuler.shift();
    E.retablir.length = 0;
  }
  function histo(de, vers) {
    if (!de.length) return app.toast('Rien à annuler');
    vers.push(JSON.stringify(v.objets));
    v.objets = JSON.parse(de.pop());
    E.sel = null; fermerPanneau(); app.changer(); dessiner();
  }

  // --- Fond de plan ---
  (async () => {
    if (v.fond) {
      const url = await db.urlFichier(v.fond);
      if (url) {
        const img = new Image();
        img.onload = () => { E.img = img; E.W = img.naturalWidth; E.H = img.naturalHeight; recadrer(); dessiner(); };
        img.src = url;
        return;
      }
    }
    E.W = 2000; E.H = 1500; recadrer(); dessiner();
  })();

  // --- Repères ---
  function taille() {
    const r = zone.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    return { w: r.width, h: r.height, dpr };
  }
  function recadrer() {
    const { w, h } = taille();
    const s = Math.min(w / E.W, h / E.H) * 0.98;
    E.vue = { s, tx: (w - E.W * s) / 2, ty: (h - E.H * s) / 2 };
  }
  const ro = new ResizeObserver(() => { taille(); dessiner(); });
  ro.observe(zone);
  function versMonde(ev) {
    const r = cv.getBoundingClientRect();
    return [(ev.clientX - r.left - E.vue.tx) / E.vue.s, (ev.clientY - r.top - E.vue.ty) / E.vue.s];
  }

  // --- Rendu ---
  function dessiner() {
    if (rafDemande) return; rafDemande = true;
    requestAnimationFrame(() => {
      rafDemande = false;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#2b2f36'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.setTransform(dpr * E.vue.s, 0, 0, dpr * E.vue.s, dpr * E.vue.tx, dpr * E.vue.ty);
      if (E.img) ctx.drawImage(E.img, 0, 0);
      else { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, E.W, E.H); }
      if (v.echelle?.dessiner) dessinerEchelle(ctx, E.W, E.H, v.echelle.mParPx);
      const liste = v.objets.concat(E.temp ? [E.temp] : [], E.poly ? [E.poly] : []);
      for (const o of liste) {
        if (E.sel === o.id) { // halo de sélection
          ctx.save(); ctx.globalAlpha = 0.35;
          dessinerObjet(ctx, { ...o, couleur: '#ffd400', ep: (o.ep || 6) * 2.4, taille: (o.taille || 1) * 1.35 }, 1);
          ctx.restore();
        }
        dessinerObjet(ctx, o, 1, { etiquette: etiq });
      }
      // sommets de la polyligne en cours
      if (E.poly) { ctx.fillStyle = '#ffd400'; E.poly.pts.forEach(p => { ctx.beginPath(); ctx.arc(p[0], p[1], 7 / E.vue.s, 0, 7); ctx.fill(); }); }
    });
  }

  function majInfo() {
    const t = E.outil;
    const aide = {
      main: 'Glisser pour déplacer, pincer pour zoomer, toucher un élément pour le modifier.',
      libre: 'Dessiner à main levée.', texte: 'Toucher l\'endroit du texte.',
      tranchee: 'Toucher chaque point du tracé, puis « Terminer ». La longueur est calculée.',
      gaine: 'Toucher chaque point du passage, puis « Terminer ».', bt: 'Toucher chaque point du réseau, puis « Terminer ».',
      cote: 'Tirer un trait pour mesurer une distance.', gomme: 'Toucher un élément pour l\'effacer.',
      echelle: 'Tirer un trait sur une longueur connue, puis saisir sa valeur.'
    }[t] || (TYPES[t]?.ponctuel ? 'Toucher le plan pour placer : ' + TYPES[t].nom : 'Tirer pour dessiner : ' + (TYPES[t]?.nom || ''));
    const ech = v.echelle?.mParPx ? `Échelle : 1 px = ${(v.echelle.mParPx * 100).toFixed(1).replace('.', ',')} cm` : '<b style="color:#b45309">Échelle inconnue : outil « Échelle »</b>';
    const saisie = E.styletVu && E.doigtNavigue ? ' · Stylet seul dessine' : '';
    elInfo.innerHTML = `${aide}<br><span class="muted">${ech}${saisie}</span>`;
    elAction.innerHTML = '';
    if (E.poly) {
      const L = longueurM(E.poly.pts, v.echelle?.mParPx);
      elAction.innerHTML = `<button class="btn" id="pa-moins">↶ Point</button><button class="btn primaire" id="pa-ok">Terminer${L != null ? ' (' + fmtM(L) + ')' : ''}</button>`;
      elAction.querySelector('#pa-moins').onclick = () => { E.poly.pts.pop(); if (!E.poly.pts.length) E.poly = null; majInfo(); dessiner(); };
      elAction.querySelector('#pa-ok').onclick = () => finirPoly();
    }
  }

  // --- Création d'objets ---
  const nouvelId = () => 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const maxNum = type => v.objets.filter(o => o.type === type).reduce((m, o) => Math.max(m, o.num || 0), 0);

  function ajouterObjet(o) {
    memoriser();
    v.objets.push(o);
    app.changer(); dessiner();
    return o;
  }
  function finirPoly() {
    if (!E.poly) return;
    const p = E.poly; E.poly = null;
    // retire les points doublons (tap sans glisser)
    p.pts = p.pts.filter((q, i) => i === 0 || Math.hypot(q[0] - p.pts[i - 1][0], q[1] - p.pts[i - 1][1]) > 3);
    if (p.pts.length >= 2) {
      ajouterObjet(p);
      if (p.type === 'tranchee') { E.sel = p.id; ouvrirPanneau(p); }
    }
    majInfo(); dessiner();
  }

  async function placerPonctuel(type, pt) {
    const o = { id: nouvelId(), type, pts: [pt] };
    if (type === 'photo') o.num = maxNum('photo') + 1;
    if (type === 'batiment') {
      const lbl = await app.choisirBatiment('Étiquette de quel bâtiment ?');
      if (!lbl) return;
      o.label = lbl;
    }
    if (type === 'coffret' || type === 'combles') {
      const lbl = await app.choisirBatiment(type === 'coffret' ? 'Coffret AC de quel bâtiment ?' : 'Accès combles de quel bâtiment ?');
      if (lbl === null) return;
      o.label = lbl || '';
    }
    if (type === 'texte') {
      const t = await app.saisie('Texte', '', 'Votre texte', true);
      if (!t) return;
      o.texte = t; o.couleur = E.couleur;
    }
    ajouterObjet(o);
    if (type === 'photo') {
      E.sel = o.id; ouvrirPanneau(o);
      app.prendrePhoto({ objId: o.id }).then(() => { if (E.sel === o.id) ouvrirPanneau(o); });
    }
  }

  // --- Gestion des pointeurs ---
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp);
  cv.addEventListener('pointercancel', onCancel);
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    const r = cv.getBoundingClientRect(), f = Math.exp(-e.deltaY * 0.0015);
    zoomAutour(e.clientX - r.left, e.clientY - r.top, f); dessiner();
  }, { passive: false });

  function zoomAutour(x, y, f) {
    const s2 = Math.max(0.05, Math.min(20, E.vue.s * f)); f = s2 / E.vue.s;
    E.vue.tx = x - (x - E.vue.tx) * f; E.vue.ty = y - (y - E.vue.ty) * f; E.vue.s = s2;
  }

  function dessine(ev) {
    if (E.outil === 'main') return false;
    if (ev.pointerType === 'touch' && E.styletVu && E.doigtNavigue) return false;
    return true;
  }

  function onDown(ev) {
    cv.setPointerCapture?.(ev.pointerId);
    if (ev.pointerType === 'pen' && !E.styletVu) { E.styletVu = true; localStorage.setItem('vt-stylet', '1'); majInfo(); }
    E.pointeurs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, type: ev.pointerType });
    const tactiles = [...E.pointeurs.values()].filter(p => p.type === 'touch');
    if (tactiles.length === 2) {
      // second doigt : on passe en zoom, en annulant le trait commencé par le premier doigt
      if (E.geste?.type === 'trait' && E.geste.pointerType === 'touch') { E.temp = null; }
      E.geste = null;
      const [a, b] = tactiles;
      E.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      dessiner();
      return;
    }
    if (E.pinch) return;
    const P = versMonde(ev);
    const tol = 22 / E.vue.s;

    if (!dessine(ev)) {
      // Déplacement du plan, ou d'un objet sélectionné si on appuie dessus
      const o = E.sel && v.objets.find(x => x.id === E.sel);
      if (o && E.outil === 'main' && distanceObjet(o, P[0], P[1]) < tol) {
        E.geste = { type: 'deplacerObjet', depart: P, orig: JSON.stringify(o.pts), o, bouge: false, t0: Date.now() };
      } else {
        E.geste = { type: 'pan', x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY, t0: Date.now(), P };
      }
      return;
    }

    const t = E.outil;
    if (t === 'gomme') {
      const o = objetSous(P, tol);
      if (o) { memoriser(); v.objets = v.objets.filter(x => x !== o); app.changer(); dessiner(); app.toast('Élément effacé (↶ pour annuler)'); }
      return;
    }
    if (TYPES[t]?.polyligne) {
      if (!E.poly) E.poly = { id: nouvelId(), type: t, pts: [P, [...P]], num: t === 'tranchee' ? maxNum('tranchee') + 1 : undefined };
      else E.poly.pts.push([...P]);
      E.geste = { type: 'poly', pointerType: ev.pointerType };
      majInfo(); dessiner();
      return;
    }
    if (TYPES[t]?.ponctuel) { E.geste = { type: 'ponctuel', P, pointerType: ev.pointerType }; return; }
    // traits : libre, ligne, flèche, rect, ellipse, cote, échelle
    E.temp = { id: nouvelId(), type: t === 'echelle' ? 'cote' : t, pts: [P, [...P]] };
    if (['libre', 'ligne', 'fleche', 'rect', 'ellipse'].includes(t)) E.temp.couleur = E.couleur;
    if (t === 'libre') E.temp.pts = [P];
    E.geste = { type: 'trait', pointerType: ev.pointerType };
    dessiner();
  }

  function onMove(ev) {
    if (!E.pointeurs.has(ev.pointerId)) return;
    E.pointeurs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, type: ev.pointerType });
    if (E.pinch) {
      const tactiles = [...E.pointeurs.values()].filter(p => p.type === 'touch');
      if (tactiles.length < 2) return;
      const [a, b] = tactiles, d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const r = cv.getBoundingClientRect();
      E.vue.tx += cx - E.pinch.cx; E.vue.ty += cy - E.pinch.cy;
      zoomAutour(cx - r.left, cy - r.top, d / E.pinch.d);
      E.pinch = { d, cx, cy }; dessiner();
      return;
    }
    const g = E.geste; if (!g) return;
    if (g.type === 'pan') { E.vue.tx += ev.clientX - g.x; E.vue.ty += ev.clientY - g.y; g.x = ev.clientX; g.y = ev.clientY; dessiner(); return; }
    const P = versMonde(ev);
    if (g.type === 'deplacerObjet') {
      const dx = P[0] - g.depart[0], dy = P[1] - g.depart[1];
      if (!g.bouge && Math.hypot(dx, dy) * E.vue.s < 6) return;
      if (!g.bouge) { memoriser(); g.bouge = true; }
      g.o.pts = JSON.parse(g.orig).map(p => [p[0] + dx, p[1] + dy]); dessiner();
      return;
    }
    if (g.type === 'poly' && E.poly) { E.poly.pts[E.poly.pts.length - 1] = P; dessiner(); return; }
    if (g.type === 'trait' && E.temp) {
      if (E.temp.type === 'libre') {
        // points intermédiaires fournis par le navigateur (stylet rapide = tracé plus fluide)
        const evts = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
        for (const e of evts) {
          const q = versMonde(e), last = E.temp.pts[E.temp.pts.length - 1];
          if (Math.hypot(q[0] - last[0], q[1] - last[1]) * E.vue.s > 1.5) E.temp.pts.push(q);
        }
      } else E.temp.pts[1] = P;
      dessiner();
    }
  }

  async function onUp(ev) {
    E.pointeurs.delete(ev.pointerId);
    if (E.pinch) { if ([...E.pointeurs.values()].filter(p => p.type === 'touch').length < 2) E.pinch = null; E.geste = null; return; }
    const g = E.geste; E.geste = null; if (!g) return;
    if (g.type === 'pan') {
      // appui court sans bouger = sélection
      if (Math.hypot(ev.clientX - g.x0, ev.clientY - g.y0) < 8 && Date.now() - g.t0 < 500) {
        const o = objetSous(g.P, 22 / E.vue.s);
        E.sel = o ? o.id : null;
        if (o) ouvrirPanneau(o); else fermerPanneau();
        dessiner();
      }
      return;
    }
    if (g.type === 'deplacerObjet') {
      if (g.bouge) app.changer();
      else if (Date.now() - g.t0 < 500) { ouvrirPanneau(g.o); }
      return;
    }
    if (g.type === 'poly') { majInfo(); return; }
    if (g.type === 'ponctuel') { await placerPonctuel(E.outil, g.P); return; }
    if (g.type === 'trait' && E.temp) {
      const o = E.temp; E.temp = null;
      const ok = o.type === 'libre' ? o.pts.length >= 2 : Math.hypot(o.pts[1][0] - o.pts[0][0], o.pts[1][1] - o.pts[0][1]) * E.vue.s > 6;
      if (!ok) { dessiner(); return; }
      if (E.outil === 'echelle') { await calibrer(o); dessiner(); return; }
      ajouterObjet(o);
      if (o.type === 'cote' && !v.echelle?.mParPx) app.toast('Échelle inconnue : utilisez l\'outil Échelle');
    }
  }
  function onCancel(ev) {
    E.pointeurs.delete(ev.pointerId);
    if (E.pinch) E.pinch = null;
    if (E.geste?.type === 'trait') E.temp = null;
    E.geste = null; dessiner();
  }

  function objetSous(P, tol) {
    let best = null, bd = tol;
    for (let i = v.objets.length - 1; i >= 0; i--) {
      const d = distanceObjet(v.objets[i], P[0], P[1]);
      if (d < bd) { bd = d; best = v.objets[i]; }
    }
    return best;
  }

  async function calibrer(o) {
    const px = Math.hypot(o.pts[1][0] - o.pts[0][0], o.pts[1][1] - o.pts[0][1]);
    const actuel = v.echelle?.mParPx ? (px * v.echelle.mParPx).toFixed(1) : '';
    const r = await app.saisie('Longueur réelle du trait (m)', actuel, 'ex. 20', false, 'decimal');
    const m = parseFloat(String(r || '').replace(',', '.'));
    if (!(m > 0)) return;
    v.echelle = { mParPx: m / px, source: 'calibrée sur le plan', dessiner: true };
    app.changer(); majInfo(); app.toast('Échelle enregistrée');
  }

  // --- Panneau de propriétés de l'objet sélectionné ---
  function fermerPanneau() { elPanneau.innerHTML = ''; }
  async function ouvrirPanneau(o) {
    E.sel = o.id; dessiner();
    const def = TYPES[o.type] || { nom: o.type };
    const L = longueurM(o.pts, v.echelle?.mParPx);
    let h = `<div class="rangee" style="justify-content:space-between"><h3 style="margin:0">${o.type === 'photo' ? 'Repère photo ' + o.num : o.type === 'tranchee' ? 'Tranchée T' + o.num : def.nom + (o.label ? ' ' + esc(o.label) : '')}</h3>
      <button class="btn petit" id="pp-x">Fermer</button></div>`;
    if (o.type === 'coffret' || o.type === 'combles' || o.type === 'batiment')
      h += `<label class="champ"><span>Bâtiment</span><div class="rangee" style="flex-wrap:nowrap"><select id="pp-bat">${app.optionsBatiments(o.label)}<option value="__nouveau">+ Nouveau bâtiment…</option></select>
        ${o.label ? '<button class="btn petit" id="pp-ren" type="button">Renommer</button>' : ''}</div></label>`;
    if (o.type === 'texte') h += `<label class="champ"><span>Texte</span><textarea id="pp-texte">${esc(o.texte || '')}</textarea></label>`;
    if (o.type === 'tranchee') {
      h += `<p class="muted">Longueur mesurée sur le plan : <b>${fmtM(L)}</b></p>
        <label class="champ"><span>Longueur retenue (m), vide = longueur du plan</span><input type="text" inputmode="decimal" id="pp-lm" value="${o.longueurManuelle ?? ''}"></label>
        <div class="champ"><span class="muted">Revêtement</span><div class="chips" id="pp-rev">${app.chipsRevetement(o.revetement)}</div></div>
        <label class="champ"><span>Remarque</span><input type="text" id="pp-rem" value="${esc(o.remarque || '')}"></label>`;
    } else if (L != null && o.pts.length > 1 && ['gaine', 'cote', 'bt', 'ligne', 'libre'].includes(o.type)) {
      h += `<p class="muted">Longueur : <b>${fmtM(L)}</b></p>`;
    }
    if (o.type === 'gaine') h += `<label class="champ"><span>Remarque</span><input type="text" id="pp-rem" value="${esc(o.remarque || '')}"></label>`;
    if (o.type === 'obstacle' || o.type === 'pdl' || o.type === 'poste') h += `<label class="champ"><span>Note</span><input type="text" id="pp-rem" value="${esc(o.remarque || '')}"></label>`;
    if (def.ponctuel && o.type !== 'texte') h += `<div class="rangee" style="margin:6px 0"><span class="muted">Taille</span><button class="btn petit" id="pp-tm">−</button><button class="btn petit" id="pp-tp">+</button></div>`;
    if (o.type === 'texte') h += `<div class="rangee" style="margin:6px 0"><span class="muted">Taille</span><button class="btn petit" id="pp-tm">−</button><button class="btn petit" id="pp-tp">+</button></div>`;
    h += `<h3>Photos liées</h3><div class="vignettes" id="pp-ph"></div>
      <div class="rangee" style="margin-top:10px"><button class="btn danger" id="pp-sup">Supprimer l'élément</button></div>`;
    elPanneau.innerHTML = `<div class="panneau">${h}</div>`;
    const $ = s => elPanneau.querySelector(s);
    $('#pp-x').onclick = () => { E.sel = null; fermerPanneau(); dessiner(); };
    $('#pp-sup').onclick = async () => {
      const n = app.photosDe(o.id).length;
      if (n && !(await app.confirmer(`Supprimer cet élément ? Ses ${n} photo(s) seront conservées comme photos générales.`))) return;
      memoriser(); v.objets = v.objets.filter(x => x.id !== o.id);
      app.delierPhotos(o.id); E.sel = null; fermerPanneau(); app.changer(); dessiner();
    };
    const lier = (sel, fn) => { const el = $(sel); if (el) el.addEventListener('change', () => { memoriser(); fn(el); app.changer(); dessiner(); }); };
    const selBat = $('#pp-bat');
    if (selBat) selBat.addEventListener('change', async () => {
      let val = selBat.value;
      if (val === '__nouveau') { val = await app.creerBatiment(); if (!val) { selBat.value = o.label || ''; return; } }
      memoriser(); o.label = val; app.changer(); dessiner(); ouvrirPanneau(o);
    });
    const ren = $('#pp-ren');
    if (ren) ren.onclick = async () => { if (await app.renommerBatiment(o.label)) { dessiner(); ouvrirPanneau(o); } };
    lier('#pp-texte', el => { o.texte = el.value; });
    lier('#pp-lm', el => { const m = parseFloat(el.value.replace(',', '.')); o.longueurManuelle = m > 0 ? m : null; });
    lier('#pp-rem', el => { o.remarque = el.value; });
    const rev = $('#pp-rev');
    if (rev) app.brancherChips(rev, o.revetement || [], vals => { o.revetement = vals; app.changer(); });
    const tm = $('#pp-tm'), tp = $('#pp-tp');
    if (tm) tm.onclick = () => { memoriser(); o.taille = Math.max(0.4, (o.taille || 1) / 1.2); app.changer(); dessiner(); };
    if (tp) tp.onclick = () => { memoriser(); o.taille = Math.min(4, (o.taille || 1) * 1.2); app.changer(); dessiner(); };
    await app.afficherVignettes($('#pp-ph'), { objId: o.id }, () => ouvrirPanneau(o));
  }

  // Raccourcis clavier sur PC
  const clavier = e => {
    if (e.target.matches('input,textarea,select')) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); histo(E.annuler, E.retablir); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); histo(E.retablir, E.annuler); }
    if (e.key === 'Enter') finirPoly();
    if (e.key === 'Escape') { E.poly = null; E.sel = null; fermerPanneau(); majInfo(); dessiner(); }
  };
  document.addEventListener('keydown', clavier);

  choisirOutil('main');
  // Fonction de nettoyage appelée quand on quitte l'onglet Plan
  return () => { finirPoly(); ro.disconnect(); document.removeEventListener('keydown', clavier); };
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
