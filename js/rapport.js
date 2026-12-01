// Génération du rapport PDF (jsPDF 2.5.2), au format validé du rapport de visite ARTZAINA :
//  p.1 Site et réseau Enedis · p.2 Plan de relevé + légende + décision raccordement
//  p.3 Relevés (bâtiments, tranchées, raccordement, points bloquants) · p.4+ Photos et synthèse
// Format A4 paysage (297 x 210 mm), comme le PowerPoint (11,69 x 8,27 pouces).
//
// Limite : les polices standard de jsPDF (Helvetica) ne couvrent que le jeu Windows-1252.
// Les caractères hors de ce jeu (flèches, émojis...) sont remplacés.

import * as db from './db.js';
import { TYPES, COULEURS, dessinerObjet, longueurM, fmtM, dessinerEchelle } from './dessin.js';
import { etiquettePolyligne } from './plan.js';
import { nomPropre } from './sauvegarde.js';

const BLEU = [31, 58, 95], ACCENT = [10, 25, 140], GRIS = [89, 89, 89], CLAIR = [242, 242, 242];
const W = 297, H = 210, M = 6.35;

// Remplace les caractères non pris en charge par la police standard du PDF
const CP1252 = /[^\x20-\x7E\xA0-\xFF\n€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/g;
const t = s => String(s ?? '').replace(/→/g, '->').replace(/≈/g, '~').replace(/[✓✔]/g, 'OK').replace(/[  ]/g, ' ').replace(CP1252, '?');

export const nomFichierRapport = v => `Rapport visite ${nomPropre(v.site.nom).replace(/_/g, ' ')} ${v.dateVisite || ''}.pdf`.replace(/\s+/g, ' ');

// Charge une image stockée et la ré-encode en JPEG (taille max en px) : uniformise les formats
// (HEIC, PNG...) et allège le PDF. Renvoie { data, w, h } ou null.
async function imageJPEG(id, max = 1800, q = 0.82) {
  if (!id) return null;
  const blob = await db.getFichier(id);
  if (!blob) return null;
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch {
    try { bmp = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(blob); }); }
    catch { return null; }
  }
  const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
  const k = Math.min(1, max / Math.max(w0, h0));
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  return { data: c.toDataURL('image/jpeg', q), w: c.width, h: c.height };
}

// Rendu du plan dessiné en pleine résolution (fond + objets) : exactement le même dessin qu'à l'écran
async function imagePlan(v) {
  let fond = null, W0 = 2000, H0 = 1500;
  if (v.fond) {
    const b = await db.getFichier(v.fond);
    if (b) { fond = await createImageBitmap(b); W0 = fond.width; H0 = fond.height; }
  }
  const c = document.createElement('canvas'); c.width = W0; c.height = H0;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, W0, H0);
  if (fond) x.drawImage(fond, 0, 0);
  if (v.echelle?.dessiner) dessinerEchelle(x, W0, H0, v.echelle.mParPx);
  const etiq = etiquettePolyligne(v);
  for (const o of v.objets) dessinerObjet(x, o, 1, { etiquette: etiq });
  return { data: c.toDataURL('image/jpeg', 0.88), w: W0, h: H0 };
}

// Légende dessinée avec les mêmes fonctions que le plan
function imageLegende() {
  const types = Object.keys(TYPES).filter(k => TYPES[k].legende);
  const L = 70, c = document.createElement('canvas'); c.width = 700; c.height = types.length * L + 10;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  types.forEach((k, i) => {
    const y = 40 + i * L;
    const o = TYPES[k].polyligne ? { type: k, pts: [[15, y], [95, y]] } : { type: k, pts: [[55, y]], num: 1, label: k === 'coffret' ? 'B1' : '' };
    dessinerObjet(x, o, 1);
    x.fillStyle = '#000'; x.font = '32px Arial'; x.textBaseline = 'middle'; x.fillText(TYPES[k].nom, 120, y);
  });
  return { data: c.toDataURL('image/png'), w: c.width, h: c.height };
}

export async function genererRapport(v, { libelleLien, cheminDossier = () => '', arbreDossiers = () => [], progression = () => {} }) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: 'Rapport visite ' + v.site.nom, subject: 'Visite technique photovoltaïque', creator: 'Visite technique PV' });
  const sections = [];
  const mParPx = v.echelle?.mParPx;

  const texte = (s, x, y, o = {}) => {
    doc.setFont('helvetica', o.gras ? 'bold' : 'normal'); doc.setFontSize(o.taille || 10); doc.setTextColor(...(o.couleur || [0, 0, 0]));
    const lignes = o.largeur ? doc.splitTextToSize(t(s), o.largeur) : [t(s)];
    doc.text(lignes, x, y, { baseline: 'top', align: o.align || 'left' });
    return lignes.length * (o.taille || 10) * 0.3528 * 1.2; // hauteur occupée en mm
  };
  const titre = (s, x, y) => texte(s, x, y, { gras: true, taille: 12, couleur: ACCENT });
  const cadre = (x, y, w, h) => { doc.setDrawColor(160); doc.setLineWidth(0.3); doc.rect(x, y, w, h); };
  const nouvellePage = (section, premiere = false) => {
    if (!premiere) doc.addPage();
    sections.push(section);
    doc.setFillColor(...BLEU); doc.rect(0, 0, W, 14, 'F');
    texte('RÉSIDENCE ' + v.site.nom, M, 3.2, { gras: true, taille: 16, couleur: [255, 255, 255] });
  };
  const pied = s => texte(s, M, 202, { taille: 8, couleur: GRIS, largeur: W - 2 * M });
  // place une image dans une boîte en conservant ses proportions, centrée
  const imageDans = (img, x, y, w, h, fmt = 'JPEG') => {
    if (!img) { cadre(x, y, w, h); texte('(image absente)', x + w / 2, y + h / 2 - 2, { couleur: GRIS, align: 'center' }); return; }
    const k = Math.min(w / img.w, h / img.h), iw = img.w * k, ih = img.h * k;
    doc.addImage(img.data, fmt, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih, undefined, 'FAST');
    cadre(x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  };
  const s = v.site;

  // ---------------------------------------------------------------- page 1
  progression('Page 1 : site et réseau…');
  nouvellePage('Site et réseau Enedis', true);
  let y = 22;
  const infos = [
    ['Adresse', s.adresse], s.lat ? ['GPS', `${s.lat}, ${s.lon}`] : null,
    ['Date de visite', v.dateVisite ? new Date(v.dateVisite).toLocaleDateString('fr-FR') : ''], ['Intervenant(s)', v.intervenant],
    ['Contact sur site', v.contact || '....................................']
  ].filter(Boolean);
  for (const [k, val] of infos) { texte(k + ' : ', M, y, { gras: true }); y += texte(val, M + 30, y, { largeur: 110 }) + 1; }
  if (s.lat) { doc.setTextColor(...ACCENT); doc.textWithLink('Ouvrir dans Google Maps', M, y, { url: `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lon}`, baseline: 'top' }); }
  let y2 = 22;
  if (s.reseau) y2 += texte(/^R[ée]seau/i.test(s.reseau) ? s.reseau : 'Réseau BT Enedis : ' + s.reseau, 151, y2, { largeur: 140 }) + 2;
  const lienEnedis = (s.liens || []).find(l => /enedis/.test(l.url));
  if (lienEnedis) { doc.setFontSize(10); doc.setTextColor(...ACCENT); doc.textWithLink('Carte officielle Enedis : ouvrir sur la zone', 151, y2, { url: lienEnedis.url, baseline: 'top' }); y2 += 6; }
  if (mParPx) texte(`Échelle du plan : ${v.echelle.source || ''}`, 151, y2, { taille: 8, couleur: GRIS });
  const yImg = 54;
  titre('Implantation PV (calepinage Archelios)', M, yImg);
  titre('Réseau basse tension Enedis sur vue aérienne IGN', 151, yImg);
  imageDans(await imageJPEG(v.calepinage, 1600), M, yImg + 7, 141, 135);
  imageDans(await imageJPEG(v.reseauImg, 1600), 151, yImg + 7, 140, 135);
  pied('Sources : vue calepinage du dossier HI DRIVE, orthophoto et cadastre IGN, réseau BT Enedis open data (indicatif, ne remplace pas une DT-DICT).');

  // ---------------------------------------------------------------- page 2
  progression('Page 2 : plan…');
  nouvellePage('Plan de relevé');
  imageDans(await imagePlan(v), M, 18, 222, 182);
  const xr = 232.5, wr = W - M - xr;
  titre('Légende', xr, 18);
  const leg = imageLegende();
  imageDans(leg, xr, 24, wr, wr * leg.h / leg.w, 'PNG');
  let yd = 24 + wr * leg.h / leg.w + 4;
  titre('Décision raccordement', xr, yd); yd += 7;
  const caseCoch = (on, lib, yy) => { doc.setDrawColor(0); doc.rect(xr, yy, 3.5, 3.5); if (on) { doc.setLineWidth(0.6); doc.line(xr + 0.6, yy + 1.8, xr + 1.5, yy + 3); doc.line(xr + 1.5, yy + 3, xr + 3.2, yy + 0.4); doc.setLineWidth(0.3); } texte(lib, xr + 5, yy - 0.2); };
  caseCoch(v.decision.type === 'unique', 'Point unique', yd); yd += 6;
  caseCoch(v.decision.type === 'multiple', 'Plusieurs points' + (v.decision.nb ? ' : ' + v.decision.nb : ''), yd); yd += 7;
  yd += texte('Justification : ' + (v.decision.justification || ''), xr, yd, { largeur: wr, taille: 9 }) + 3;
  // métrés issus du plan
  const tr = v.objets.filter(o => o.type === 'tranchee');
  const totT = tr.reduce((a, o) => a + (o.longueurManuelle ?? longueurM(o.pts, mParPx) ?? 0), 0);
  const totG = v.objets.filter(o => o.type === 'gaine').reduce((a, o) => a + (longueurM(o.pts, mParPx) ?? 0), 0);
  if (yd < 185) {
    titre('Métrés', xr, yd); yd += 7;
    yd += texte(`Tranchées : ${tr.length ? fmtM(totT) : '-'}`, xr, yd, { taille: 9 });
    yd += texte(`Façade / gaine : ${totG ? fmtM(totG) : '-'}`, xr, yd, { taille: 9 });
    if (!mParPx) texte('(échelle non définie)', xr, yd, { taille: 8, couleur: GRIS });
  }
  pied('Fond : orthophoto et cadastre IGN (traits noirs = limites de propriété), réseau BT Enedis open data. Longueurs mesurées sur le plan à l\'échelle, à confirmer sur site.');

  // ---------------------------------------------------------------- page 3
  progression('Page 3 : relevés…');
  nouvellePage('Relevés par bâtiment');
  y = 18;
  titre('Bâtiments', M, y); y += 7;
  const acces = b => [b.acces.join(', '), b.accesDetail].filter(Boolean).join(' : ');
  y = tableau(doc, M, y, [18, 22, 62, 34, 60, 28, 28], ['Bât.', 'Niveaux', 'Accès combles (trappe, clé, outil)', 'Charpente', 'Coffret AC (emplacement)', 'L toiture -> coffret (m)', 'L coffret -> PDL (m)'],
    (v.batiments.length ? v.batiments : [{ label: '', acces: [] }]).map(b => [b.label, b.niveaux, acces(b), b.charpente, b.coffret, b.lToitCoffret, b.lCoffretPdl]), nouvellePage, 'Relevés par bâtiment (suite)');
  y += 5;
  const notesBat = v.batiments.filter(b => b.notes);
  if (notesBat.length) { for (const b of notesBat) y += texte(`${b.label} : ${b.notes}`, M, y, { taille: 9, largeur: W - 2 * M }); y += 3; }
  if (y > 120) { nouvellePage('Relevés (suite)'); y = 18; }
  const yT = y;
  titre('Tranchées', M, y); titre('Raccordement et existant', 151, y);
  const lignesT = tr.sort((a, b) => a.num - b.num).map(o => ['T' + o.num, fmtM(o.longueurManuelle ?? longueurM(o.pts, mParPx)).replace(' m', ''), (o.revetement || []).join(', '), o.remarque || '']);
  const yFinT = tableau(doc, M, y + 7, [16, 22, 50, 53], ['Tronçon', 'Longueur (m)', 'Revêtement', 'Remarque'], lignesT.length ? lignesT : [['', '', '', '']], nouvellePage, 'Relevés (suite)');
  const r = v.raccordement;
  const yFinR = tableau(doc, 151, yT + 7, [55, 85], ['Point', 'Relevé'], [
    ['PDL existants (nb, PRM SG)', r.pdlExistants], ['TGBT communs', r.tgbt], ['Poste Enedis : distance', r.posteDistance],
    ['Limite de propriété (PDL)', r.limitePropriete], ['Passerelle comm. (4G, box)', r.passerelle], ['Terre existante', r.terre]], nouvellePage, 'Relevés (suite)');
  y = Math.max(yFinT, yFinR) + 5;
  if (y > 170) { nouvellePage('Relevés (suite)'); y = 18; }
  titre('Points bloquants / questions pour ' + (v.site.client || 'le client'), M, y); y += 7;
  const hB = Math.max(20, 200 - y - 2);
  cadre(M, y, W - 2 * M, hB);
  texte(v.bloquants || '', M + 2, y + 2, { largeur: W - 2 * M - 4, taille: 10 });
  pied('Longueurs mesurées sur site ou sur le plan de la page 2 grâce à l\'échelle.');

  // ---------------------------------------------------------------- photos et synthèse
  const ordreType = { photo: 1, pdl: 2, poste: 3, coffret: 4, combles: 5, tranchee: 6, gaine: 7, obstacle: 8 };
  const objetDe = p => p.lien?.objId && v.objets.find(o => o.id === p.lien.objId);
  const cle = p => {
    const o = objetDe(p);
    if (o) return [ordreType[o.type] || 9, o.num || 0, o.label || '', p.prisLe];
    if (p.lien?.bat) return [10, 0, p.lien.bat, p.prisLe];
    if (p.lien?.rubrique) return [11, 0, p.lien.rubrique, p.prisLe];
    return [12, 0, '', p.prisLe];
  };
  // ordre : dossiers dans l'ordre de l'arbre (Bâtiment A2, puis ses sous-dossiers...), photos non classées à la fin ;
  // dans un même dossier, par élément du plan puis par heure de prise
  const rangDossier = new Map(arbreDossiers().map(({ d }, i) => [d.id, i]));
  const rd = p => p.dossier && rangDossier.has(p.dossier) ? rangDossier.get(p.dossier) : 1e6;
  const photos = [...v.photos].sort((a, b) => { const A = [rd(a), ...cle(a)], B = [rd(b), ...cle(b)]; for (let i = 0; i < 5; i++) { if (A[i] < B[i]) return -1; if (A[i] > B[i]) return 1; } return 0; });
  const legendePhoto = (p, n) => {
    const ch = p.dossier ? cheminDossier(p.dossier) : '';
    const li = libelleLien(p.lien);
    const quoi = [ch, li === 'Photo générale' && ch ? '' : li].filter(Boolean).join(' · ');
    return `Photo ${n} : ${quoi}${p.legende ? ' - ' + p.legende : ''}`;
  };
  const parPage1 = 6, parPageSuite = 9;
  let i = 0, page = 0;
  do {
    nouvellePage('Photos et synthèse');
    const premiere = page === 0;
    const n = premiere ? parPage1 : parPageSuite;
    const rangs = premiere ? 2 : 3, cw = 91.4, gap = (W - 2 * M - 3 * cw) / 2;
    const ch = premiere ? 50.8 : 50, pas = premiere ? 59 : 61;
    for (let k = 0; k < n && i < photos.length; k++, i++) {
      progression(`Photos ${i + 1}/${photos.length}…`);
      const p = photos[i], col = k % 3, rang = Math.floor(k / 3);
      const x = M + col * (cw + gap), yy = 18 + rang * pas;
      imageDans(await imageJPEG(p.fichier, 1400, 0.8), x, yy, cw, ch);
      texte(legendePhoto(p, i + 1), x, yy + ch + 1, { taille: 8.5, largeur: cw, gras: false });
    }
    if (premiere) {
      if (!photos.length) texte('Aucune photo.', M, 20, { couleur: GRIS });
      titre('Synthèse et proposition d\'implantation', M, 138);
      cadre(M, 145, W - 2 * M, 55);
      texte(v.synthese || '', M + 2, 147, { largeur: W - 2 * M - 4 });
      pied('Les repères ronds numérotés du plan (page 2) renvoient aux photos « Repère photo n ».');
    }
    page++;
  } while (i < photos.length);

  // ---------------------------------------------------------------- en-têtes (numéros de page)
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    texte(`${s.agence ? 'Agence ' + s.agence + '  |  ' : ''}${sections[p - 1] || ''}  |  p. ${p}/${total}`, W - M, 4.5, { taille: 10, couleur: [255, 255, 255], align: 'right' });
  }
  progression('Finalisation…');
  return doc.output('blob');
}

// Tableau simple avec retour à la ligne automatique et changement de page si nécessaire.
// Renvoie l'ordonnée sous le tableau.
function tableau(doc, x, y, largeurs, entetes, lignes, nouvellePage, sectionSuite) {
  const fs = 9, lh = fs * 0.3528 * 1.2, pad = 1.5;
  const wTot = largeurs.reduce((a, b) => a + b, 0);
  const ligne = (cells, ent) => {
    doc.setFont('helvetica', ent ? 'bold' : 'normal'); doc.setFontSize(fs);
    const split = cells.map((c, i) => doc.splitTextToSize(t(c ?? ''), largeurs[i] - 2 * pad));
    const h = Math.max(7, Math.max(...split.map(s => s.length)) * lh + 2 * pad);
    if (y + h > 198) { nouvellePage(sectionSuite); y = 18; if (!ent) ligne(entetes, true); }
    let cx = x;
    if (ent) { doc.setFillColor(...BLEU); doc.rect(x, y, wTot, h, 'F'); doc.setTextColor(255, 255, 255); }
    else doc.setTextColor(0, 0, 0);
    split.forEach((s, i) => {
      doc.setDrawColor(200); doc.setLineWidth(0.2); doc.rect(cx, y, largeurs[i], h);
      doc.text(s, cx + pad, y + pad, { baseline: 'top' }); cx += largeurs[i];
    });
    y += h;
  };
  ligne(entetes, true);
  lignes.forEach(l => ligne(l, false));
  return y;
}
