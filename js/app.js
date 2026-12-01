// Appli de relevé de visite technique PV : point d'entrée, écrans et enregistrement automatique.
// Principe "zéro perte" :
//  1. chaque modification est écrite dans IndexedDB (au plus 400 ms après, et immédiatement
//     quand l'appli passe en arrière-plan ou se ferme) ;
//  2. chaque photo est écrite sur l'appareil AVANT d'être ajoutée à la visite ;
//  3. un historique d'instantanés permet de revenir à un état antérieur ;
//  4. l'export d'une sauvegarde (.zip) est rappelé tant que la visite a changé depuis le dernier export.

import * as db from './db.js';
import { ouvrirPlan } from './plan.js';
import { genererRapport, nomFichierRapport } from './rapport.js';
import { exporterVisite, importerFichier, partagerOuTelecharger } from './sauvegarde.js';
import { longueurM, fmtM } from './dessin.js';

const VERSION_APPLI = '1.0.4';
const REVETEMENTS = ['Terre', 'Espace vert', 'Enrobé', 'Béton', 'Pavés', 'Gravier', 'Dallage', 'Autre'];
const ACCES = ['Trappe', 'Clé', 'Tournevis', 'Échelle nécessaire', 'Par logement', 'Non trouvé', 'Autre'];

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtDate = t => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const estIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const estInstallee = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// ============================================================================
// Enregistrement automatique
// ============================================================================
let visite = null;          // visite ouverte
let minuterie = null;
let enCours = Promise.resolve();
let nettoyerOnglet = null;

function changer() {
  if (!visite) return;
  visite.rev = (visite.rev || 0) + 1;
  visite.modifieLe = Date.now();
  etatSauvegarde('…');
  clearTimeout(minuterie);
  minuterie = setTimeout(sauverMaintenant, 400);
}
function sauverMaintenant() {
  clearTimeout(minuterie); minuterie = null;
  if (!visite) return enCours;
  const v = visite;
  // les écritures sont chaînées : jamais deux écritures concurrentes de la même visite
  enCours = enCours.then(() => db.enregistrerVisite(v)).then(() => {
    etatSauvegarde('Enregistré ✓ ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    majBandeauExport();
  }).catch(e => {
    console.error(e);
    etatSauvegarde('⚠ Échec enregistrement', true);
    alerte('L\'enregistrement sur l\'appareil a échoué (' + (e.message || e) + '). Exportez une sauvegarde tout de suite (menu ⋮).');
  });
  return enCours;
}
function etatSauvegarde(t, err) { const el = $('#save-state'); el.textContent = t; el.classList.toggle('err', !!err); }
// Quand l'appli passe en arrière-plan (changement d'appli, verrouillage, fermeture), on écrit tout de suite.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && minuterie) sauverMaintenant(); });
window.addEventListener('pagehide', () => { if (minuterie) sauverMaintenant(); });

// ============================================================================
// Petites briques d'interface : toast, modales, choix, saisie
// ============================================================================
function toast(t, ms = 2200) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), ms); }
function modal(html, init) {
  return new Promise(res => {
    const fond = document.createElement('div'); fond.className = 'modal-fond';
    fond.innerHTML = `<div class="modal">${html}</div>`;
    $('#modal-root').appendChild(fond);
    const fermer = v => { fond.remove(); res(v); };
    fond.addEventListener('click', e => { if (e.target === fond) fermer(null); });
    init(fond, fermer);
  });
}
function alerte(msg) { return modal(`<p>${msg}</p><div class="actions"><button class="btn primaire" data-ok>OK</button></div>`, (m, f) => { $('[data-ok]', m).onclick = () => f(true); }); }
function confirmer(msg, oui = 'Confirmer', danger = false) {
  return modal(`<p>${msg}</p><div class="actions"><button class="btn" data-n>Annuler</button><button class="btn ${danger ? 'danger' : 'primaire'}" data-o>${oui}</button></div>`,
    (m, f) => { $('[data-n]', m).onclick = () => f(false); $('[data-o]', m).onclick = () => f(true); });
}
function saisie(titre, valeur = '', ph = '', multi = false, mode = 'text') {
  return modal(`<h3>${titre}</h3>${multi ? `<textarea data-i placeholder="${esc(ph)}">${esc(valeur)}</textarea>` : `<input type="text" inputmode="${mode}" data-i value="${esc(valeur)}" placeholder="${esc(ph)}">`}
    <div class="actions"><button class="btn" data-n>Annuler</button><button class="btn primaire" data-o>OK</button></div>`, (m, f) => {
    const i = $('[data-i]', m); setTimeout(() => i.focus(), 50);
    $('[data-n]', m).onclick = () => f(null); $('[data-o]', m).onclick = () => f(i.value);
    if (!multi) i.addEventListener('keydown', e => { if (e.key === 'Enter') f(i.value); });
  });
}
function choix(titre, options, actuel, enLigne = false) {
  return modal(`<h3>${titre}</h3><div class="${enLigne ? 'rangee' : ''}">${options.map(o =>
    `<button class="btn ${o.v === actuel ? 'primaire' : ''}" data-v="${esc(o.v)}" style="${enLigne ? '' : 'display:block;width:100%;text-align:left;margin:6px 0'}">${o.t}</button>`).join('')}</div>
    <div class="actions"><button class="btn" data-n>Annuler</button></div>`, (m, f) => {
    m.querySelectorAll('[data-v]').forEach(b => b.onclick = () => f(b.dataset.v));
    $('[data-n]', m).onclick = () => f(null);
  });
}

// ============================================================================
// Bâtiments, revêtements, photos (fonctions partagées avec l'éditeur de plan)
// ============================================================================
function prochainBatiment() {
  const n = visite.batiments.map(b => parseInt(String(b.label).replace(/\D/g, ''), 10)).filter(x => x > 0);
  return 'B' + ((n.length ? Math.max(...n) : 0) + 1);
}
function assurerBatiment(label) {
  if (label && !visite.batiments.some(b => b.label === label)) { visite.batiments.push(nouveauBatiment(label)); changer(); }
}
// Demande le nom réel du bâtiment (celui noté par le bailleur à l'entrée : A2, Bât. C, Entrée 3...)
async function nomBatiment(titre, valeur) {
  while (true) {
    const n = (await saisie(titre, valeur, 'Nom noté à l\'entrée : A2, Bât. C, Entrée 3...') || '').trim();
    if (!n) return null;
    if (n !== valeur && visite.batiments.some(b => b.label === n)) { await alerte(`Le bâtiment « ${esc(n)} » existe déjà.`); valeur = n; continue; }
    return n;
  }
}
async function creerBatiment() {
  const n = await nomBatiment('Nom du bâtiment', prochainBatiment());
  if (n) assurerBatiment(n);
  return n;
}
// Renomme un bâtiment partout : fiche, symboles du plan (coffret, combles, étiquette), photos
async function renommerBatiment(ancien) {
  const n = await nomBatiment('Renommer le bâtiment ' + ancien, ancien);
  if (!n || n === ancien) return null;
  visite.objets.forEach(o => { if (o.label === ancien && ['coffret', 'combles', 'batiment'].includes(o.type)) o.label = n; });
  visite.photos.forEach(p => { if (p.lien?.bat === ancien) p.lien.bat = n; });
  const b = visite.batiments.find(x => x.label === ancien); if (b) b.label = n;
  changer(); toast(`Renommé en ${n} partout`);
  return n;
}
const nouveauBatiment = label => ({ id: uid('b'), label, niveaux: '', acces: [], accesDetail: '', charpente: '', coffret: '', lToitCoffret: '', lCoffretPdl: '', notes: '' });
function optionsBatiments(actuel) {
  const l = visite.batiments.map(b => b.label);
  if (actuel && !l.includes(actuel)) l.push(actuel);
  return '<option value="">(non précisé)</option>' + l.map(x => `<option ${x === actuel ? 'selected' : ''}>${esc(x)}</option>`).join('');
}
async function choisirBatiment(titre) {
  const opts = visite.batiments.map(b => ({ v: b.label, t: b.label }));
  opts.push({ v: '__nouveau', t: '+ Nouveau bâtiment…' }, { v: '__aucun', t: 'Sans bâtiment' });
  const r = await choix(titre, opts, null, true);
  if (r === null) return null;
  if (r === '__aucun') return '';
  if (r === '__nouveau') return await creerBatiment();
  return r;
}
const chipsRevetement = (sel = []) => REVETEMENTS.map(r => `<button type="button" class="chip ${sel.includes(r) ? 'on' : ''}" data-c="${r}">${r}</button>`).join('');
function brancherChips(el, valeurs, surChange) {
  const v = [...valeurs];
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    const i = v.indexOf(b.dataset.c); if (i >= 0) v.splice(i, 1); else v.push(b.dataset.c);
    b.classList.toggle('on'); surChange([...v]);
  });
}

const photosDe = objId => visite.photos.filter(p => p.lien?.objId === objId);
function delierPhotos(objId) { visite.photos.forEach(p => { if (p.lien?.objId === objId) p.lien = null; }); }
function photosLien(lien) {
  if (!lien) return visite.photos.filter(p => !p.lien);
  if (lien.objId) return photosDe(lien.objId);
  if (lien.bat) return visite.photos.filter(p => p.lien?.bat === lien.bat);
  if (lien.rubrique) return visite.photos.filter(p => p.lien?.rubrique === lien.rubrique);
  return [];
}

// Prise de photo : <input type=file capture> ouvre directement l'appareil photo sur iOS et Android.
// L'image est réduite (grand côté 2560 px, JPEG 88 %) pour tenir des centaines de photos sur l'appareil,
// sauf si le réglage "Conserver les originaux" est activé.
function prendrePhoto(lien, depuisGalerie = false, { dossier = null, sansLegende = false } = {}) {
  return new Promise(res => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    if (!depuisGalerie) inp.setAttribute('capture', 'environment');
    else inp.multiple = true;
    inp.style.display = 'none'; document.body.appendChild(inp);
    inp.onchange = async () => {
      const fichiers = [...inp.files]; inp.remove();
      if (!fichiers.length) return res([]);
      const ajoutees = [];
      for (const f of fichiers) {
        try {
          const blob = reglages.originaux ? f : await reduireImage(f, 2560, 0.88);
          const id = uid('ph');
          await db.putFichier(id, blob);                 // 1) la photo est écrite sur l'appareil
          const p = { id, fichier: id, legende: '', lien: lien || null, dossier, prisLe: Date.now(), nomOrigine: f.name };
          visite.photos.push(p); ajoutees.push(p);        // 2) puis rattachée à la visite
          changer();
        } catch (e) { console.error(e); alerte('Photo non enregistrée : ' + (e.message || e)); }
      }
      await sauverMaintenant();
      toast(ajoutees.length > 1 ? ajoutees.length + ' photos enregistrées' : 'Photo enregistrée');
      if (ajoutees.length === 1 && !sansLegende) await editerPhoto(ajoutees[0]);
      res(ajoutees);
    };
    inp.click();
  });
}
async function reduireImage(fichier, max, qualite) {
  // createImageBitmap applique l'orientation EXIF (photos prises en portrait) sur les navigateurs récents
  let src;
  try { src = await createImageBitmap(fichier, { imageOrientation: 'from-image' }); }
  catch { src = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(fichier); }); }
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return await new Promise((ok, ko) => c.toBlob(b => b ? ok(b) : ko(new Error('Conversion image impossible')), 'image/jpeg', qualite));
}

function libelleLien(lien) {
  if (!lien) return 'Photo générale';
  if (lien.bat) return 'Bâtiment ' + lien.bat;
  if (lien.rubrique) return lien.rubrique;
  const o = visite.objets.find(x => x.id === lien.objId);
  if (!o) return 'Photo générale';
  return ({ photo: 'Repère photo ' + o.num, coffret: 'Coffret AC ' + (o.label || ''), tranchee: 'Tranchée T' + o.num, combles: 'Accès combles ' + (o.label || ''),
    pdl: 'Point de livraison', poste: 'Poste HTA/BT', obstacle: 'Obstacle', gaine: 'Passage façade / gaine', batiment: 'Bâtiment ' + (o.label || ''),
    bt: 'Réseau BT', texte: 'Texte « ' + (o.texte || '').slice(0, 20) + ' »' })[o.type] || o.type;
}
function cibles() {
  // toutes les cibles possibles d'un rattachement de photo
  const l = [{ v: '', t: 'Photo générale' }];
  visite.batiments.forEach(b => l.push({ v: 'bat:' + b.label, t: 'Bâtiment ' + b.label }));
  ['Raccordement et existant', 'Points bloquants'].forEach(r => l.push({ v: 'rub:' + r, t: r }));
  visite.objets.filter(o => ['photo', 'coffret', 'tranchee', 'combles', 'pdl', 'poste', 'obstacle', 'gaine'].includes(o.type))
    .forEach(o => l.push({ v: 'obj:' + o.id, t: libelleLien({ objId: o.id }) }));
  return l;
}
const lienVersCle = l => !l ? '' : l.objId ? 'obj:' + l.objId : l.bat ? 'bat:' + l.bat : l.rubrique ? 'rub:' + l.rubrique : '';
const cleVersLien = k => !k ? null : k.startsWith('obj:') ? { objId: k.slice(4) } : k.startsWith('bat:') ? { bat: k.slice(4) } : { rubrique: k.slice(4) };

async function afficherVignettes(el, lien, apres) {
  const ph = photosLien(lien);
  el.innerHTML = '';
  for (const p of ph) {
    const d = document.createElement('button'); d.className = 'vignette';
    d.innerHTML = `<img alt=""><span class="num">${esc(p.legende ? p.legende.slice(0, 14) : '')}</span>`;
    if (!p.legende) d.querySelector('.num').remove();
    db.urlFichier(p.fichier).then(u => { if (u) d.querySelector('img').src = u; });
    d.onclick = async () => { await editerPhoto(p); apres && apres(); };
    el.appendChild(d);
  }
  const plus = document.createElement('button'); plus.className = 'ajout-photo'; plus.textContent = '📷'; plus.title = 'Prendre une photo';
  plus.onclick = async () => { await prendrePhoto(lien); apres && apres(); };
  const gal = document.createElement('button'); gal.className = 'ajout-photo'; gal.textContent = '🖼'; gal.title = 'Depuis la galerie';
  gal.onclick = async () => { await prendrePhoto(lien, true); apres && apres(); };
  el.append(plus, gal);
}

// ---- Dossiers de photos (arborescence libre : Bâtiment 1 / Combles ...) ----
const dossiers = () => (visite.dossiers ||= []);
const dossier = id => dossiers().find(d => d.id === id);
function cheminDossier(id) {
  const l = []; let d = dossier(id);
  while (d) { l.unshift(d.nom); d = dossier(d.parent); }
  return l.join(' / ');
}
// liste à plat, dans l'ordre de l'arbre (pour les menus et le PDF)
function arbreDossiers(parent = null, prof = 0, acc = []) {
  dossiers().filter(d => (d.parent || null) === parent).sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { numeric: true }))
    .forEach(d => { acc.push({ d, prof }); arbreDossiers(d.id, prof + 1, acc); });
  return acc;
}
async function editerPhoto(p) {
  const url = await db.urlFichier(p.fichier);
  return new Promise(res => {
    const v = document.createElement('div'); v.className = 'visionneuse';
    v.innerHTML = `<img src="${url}" alt="">
      <div class="barre">
        <input type="text" placeholder="Légende (ex. coffret existant façade SE)" value="${esc(p.legende)}">
        <select style="max-width:220px" title="Rattachement">${cibles().map(c => `<option value="${esc(c.v)}" ${c.v === lienVersCle(p.lien) ? 'selected' : ''}>${esc(c.t)}</option>`).join('')}</select>
        <select style="max-width:200px" title="Dossier" data-dos><option value="">📁 (racine)</option>${arbreDossiers().map(({ d, prof }) => `<option value="${d.id}" ${d.id === p.dossier ? 'selected' : ''}>📁 ${'  '.repeat(prof)}${esc(d.nom)}</option>`).join('')}</select>
        <button class="btn petit danger" data-s>Supprimer</button>
        <button class="btn petit primaire" data-ok>OK</button>
      </div>`;
    document.body.appendChild(v);
    const inp = $('input', v), sel = $('select', v);
    const fin = () => { p.legende = inp.value.trim(); p.lien = cleVersLien(sel.value); p.dossier = $('[data-dos]', v).value || null; changer(); v.remove(); res(); };
    $('[data-ok]', v).onclick = fin;
    $('[data-s]', v).onclick = async () => {
      if (!(await confirmer('Supprimer cette photo de la visite ?', 'Supprimer', true))) return;
      // la photo est retirée de la visite ; le fichier reste dans le journal jusqu'à purge manuelle
      visite.photos = visite.photos.filter(x => x !== p); changer(); v.remove(); res();
    };
    if (!p.legende) setTimeout(() => inp.focus(), 100);
  });
}

// ============================================================================
// Réglages et bandeaux
// ============================================================================
let reglages = { originaux: false };
async function chargerReglages() { const r = await db.get('meta', 'reglages'); if (r) reglages = { ...reglages, ...r.v }; }
async function sauverReglages() { await db.put('meta', { k: 'reglages', v: reglages }); }

function majBandeauExport() {
  const b = $('#banner');
  const msgs = [];
  if (estIOS && !estInstallee()) msgs.push(`<div class="bandeau alerte">⚠ Sur iPhone/iPad, installez l'appli : bouton Partager puis « Sur l'écran d'accueil ». Sinon Safari peut effacer les données après 7 jours sans ouverture.</div>`);
  if (visite && (visite.rev || 0) > (visite.exportRev || 0)) {
    const n = (visite.rev || 0) - (visite.exportRev || 0);
    msgs.push(`<div class="bandeau info">Sauvegarde hors appareil à faire (${n} modif.). <button class="btn petit" id="bn-exp">Exporter</button></div>`);
  }
  b.innerHTML = msgs.join('');
  const e = $('#bn-exp'); if (e) e.onclick = () => exporter(visite);
}

// ============================================================================
// Navigation
// ============================================================================
const app = {
  get visite() { return visite; }, changer, toast, saisie, choix, confirmer, alerte,
  prochainBatiment, assurerBatiment, renommerBatiment, creerBatiment, optionsBatiments, choisirBatiment, chipsRevetement, brancherChips,
  photosDe, delierPhotos, prendrePhoto, afficherVignettes, libelleLien, cheminDossier, arbreDossiers
};

function entete(titre, retour) {
  $('#title').textContent = titre;
  const b = $('#btn-back'); b.hidden = !retour; b.onclick = retour || null;
}

// ---------------------------------------------------------------------------
// Accueil : liste des visites
// ---------------------------------------------------------------------------
async function ecranAccueil() {
  if (nettoyerOnglet) { nettoyerOnglet(); nettoyerOnglet = null; }
  if (visite) await sauverMaintenant();
  visite = null; etatSauvegarde(''); majBandeauExport();
  entete('Visites techniques', null);
  const visites = (await db.tous('visits')).filter(v => !v.supprime).sort((a, b) => b.modifieLe - a.modifieLe);
  const sites = await db.tous('sites');
  const st = await db.etatStockage();
  const go = n => (n / 1e6).toFixed(0) + ' Mo';
  $('#view').innerHTML = `<div class="page">
    <div class="rangee"><button class="btn primaire" id="a-new">+ Nouvelle visite</button>
      <button class="btn" id="a-imp">Importer un fichier</button></div>
    <h2>Visites sur cet appareil</h2>
    ${visites.length ? `<div class="liste">${visites.map(v => {
      const aExp = (v.rev || 0) > (v.exportRev || 0);
      return `<div class="item" data-id="${v.id}"><div class="grow"><div class="nom">${esc(v.site.nom)}</div>
        <div class="muted">${esc(v.site.agence || '')} · modifiée le ${fmtDate(v.modifieLe)} · ${v.photos.length} photo(s)</div></div>
        <span class="pastille ${aExp ? 'alerte' : 'ok'}">${aExp ? 'à sauvegarder' : 'sauvegardée'}</span></div>`;
    }).join('')}</div>` : '<p class="muted">Aucune visite. Commencez par importer le pack de sites, puis créez une visite.</p>'}
    <h2>Pack de sites</h2>
    <p class="muted">${sites.length ? sites.length + ' sites chargés.' : 'Aucun pack importé. Utilisez « Importer un fichier » avec le fichier pack-sites-*.zip.'}</p>
    <h2>Stockage</h2>
    <div class="carte">
      <div>Protection contre l'effacement automatique : <b>${st.persistant === true ? 'active ✓' : st.persistant === false ? 'non accordée' : 'inconnue'}</b>
        ${st.persistant !== true ? '<button class="btn petit" id="a-pers">Demander</button>' : ''}</div>
      ${st.utilise != null ? `<div class="muted">Utilisé : ${go(st.utilise)} sur ${go(st.quota)} disponibles</div>` : ''}
      <label class="rangee" style="margin-top:8px"><input type="checkbox" id="a-orig" ${reglages.originaux ? 'checked' : ''} style="width:22px;height:22px">
        <span>Conserver les photos en pleine résolution (plus lourd)</span></label>
      <div class="muted" style="margin-top:6px">Version ${VERSION_APPLI} · ${estInstallee() ? 'appli installée' : 'ouverte dans le navigateur'}</div>
    </div>
    ${visites.length ? '' : ''}
    <div class="rangee" style="margin-top:10px"><button class="btn petit" id="a-corb">Corbeille</button></div>
  </div>`;
  $('#a-new').onclick = ecranNouvelleVisite;
  $('#a-imp').onclick = importer;
  $('#a-corb').onclick = ecranCorbeille;
  const pe = $('#a-pers'); if (pe) pe.onclick = async () => { const r = await db.demanderPersistance(); toast(r ? 'Protection accordée' : 'Refusée par le navigateur : installez l\'appli puis réessayez'); ecranAccueil(); };
  $('#a-orig').onchange = e => { reglages.originaux = e.target.checked; sauverReglages(); };
  $('#view').querySelectorAll('.item[data-id]').forEach(el => el.onclick = () => ouvrirVisite(el.dataset.id));
}

async function ecranCorbeille() {
  entete('Corbeille', ecranAccueil);
  const vs = (await db.tous('visits')).filter(v => v.supprime);
  $('#view').innerHTML = `<div class="page"><p class="muted">Les visites supprimées restent ici tant que vous ne les effacez pas définitivement.</p>
    ${vs.length ? `<div class="liste">${vs.map(v => `<div class="item"><div class="grow"><div class="nom">${esc(v.site.nom)}</div><div class="muted">${fmtDate(v.modifieLe)}</div></div>
      <button class="btn petit" data-r="${v.id}">Restaurer</button><button class="btn petit danger" data-d="${v.id}">Effacer</button></div>`).join('')}</div>` : '<p>Corbeille vide.</p>'}</div>`;
  $('#view').querySelectorAll('[data-r]').forEach(b => b.onclick = async () => { const v = await db.get('visits', b.dataset.r); v.supprime = false; await db.put('visits', v); ecranCorbeille(); });
  $('#view').querySelectorAll('[data-d]').forEach(b => b.onclick = async () => {
    if (!(await confirmer('Effacer définitivement cette visite et ses photos ? Cette action est irréversible.', 'Effacer', true))) return;
    const v = await db.get('visits', b.dataset.d);
    for (const id of [v.fond, v.calepinage, v.reseauImg, ...v.photos.map(p => p.fichier)].filter(Boolean)) await db.suppr('blobs', id);
    for (const e of await db.journalVisite(v.id)) await db.suppr('journal', e.k);
    await db.suppr('visits', v.id); ecranCorbeille();
  });
}

// ---------------------------------------------------------------------------
// Nouvelle visite
// ---------------------------------------------------------------------------
async function ecranNouvelleVisite() {
  entete('Nouvelle visite', ecranAccueil);
  const sites = (await db.tous('sites')).sort((a, b) => (a.agence + a.nom).localeCompare(b.agence + b.nom));
  const parAgence = {};
  sites.forEach(s => (parAgence[s.agence] ||= []).push(s));
  $('#view').innerHTML = `<div class="page">
    <input type="text" id="nv-f" placeholder="Rechercher un site..." style="margin:6px 0">
    ${Object.entries(parAgence).map(([ag, l]) => `<h2>${esc(ag)}</h2><div class="liste">${l.map(s =>
      `<div class="item" data-s="${s.id}" data-n="${esc((s.nom + ' ' + s.adresse).toLowerCase())}"><div class="grow"><div class="nom">${esc(s.nom)}</div><div class="muted">${esc(s.adresse)}</div></div>›</div>`).join('')}</div>`).join('')}
    <h2>Autre site</h2>
    <div class="carte"><p class="muted">Site hors pack : choisissez une image de fond (capture de carte, plan, photo). L'échelle se règle ensuite avec l'outil « Échelle ».</p>
      <button class="btn" id="nv-libre">Créer un site libre</button></div>
  </div>`;
  $('#nv-f').oninput = e => { const q = e.target.value.toLowerCase(); $('#view').querySelectorAll('[data-n]').forEach(el => el.style.display = el.dataset.n.includes(q) ? '' : 'none'); };
  $('#view').querySelectorAll('[data-s]').forEach(el => el.onclick = () => creerVisite(sites.find(s => s.id === el.dataset.s)));
  $('#nv-libre').onclick = creerSiteLibre;
}

function visiteVide(site) {
  return {
    id: uid('v'), format: 'vt-pv-1', site, creeLe: Date.now(), modifieLe: Date.now(), rev: 1, exportRev: 0,
    dateVisite: new Date().toISOString().slice(0, 10), intervenant: localStorage.getItem('vt-intervenant') || '', contact: '',
    fond: null, calepinage: null, reseauImg: null, echelle: null,
    objets: [], batiments: [], photos: [],
    raccordement: { pdlExistants: '', tgbt: '', posteDistance: '', limitePropriete: '', passerelle: '', terre: '' },
    decision: { type: '', nb: '', justification: '' }, bloquants: '', synthese: ''
  };
}
async function copierFichier(depuis, vers) { const b = await db.getFichier(depuis); if (!b) return null; await db.putFichier(vers, b); return vers; }

async function creerVisite(s) {
  const site = { id: s.id, nom: s.nom, client: s.client || '', agence: s.agence, adresse: s.adresse, lat: s.lat, lon: s.lon, reseau: s.reseau, liens: s.liens || [] };
  const v = visiteVide(site);
  // la visite embarque sa propre copie des images : elle reste complète même si le pack change
  v.fond = s.img_plan ? await copierFichier(s.img_plan, v.id + ':fond') : null;
  v.calepinage = s.img_calepinage ? await copierFichier(s.img_calepinage, v.id + ':calepinage') : null;
  v.reseauImg = s.img_reseau ? await copierFichier(s.img_reseau, v.id + ':reseau') : null;
  if (s.echelle?.m_par_px) v.echelle = { mParPx: s.echelle.m_par_px, source: `barre d'échelle ${s.echelle.m} m du plan` + (s.echelle.dessiner ? ' (plan recadré)' : ''), dessiner: !!s.echelle.dessiner };
  await db.instantaneForce(v);
  db.demanderPersistance();
  ouvrirVisite(v.id, 'plan');
}

async function creerSiteLibre() {
  const nom = await saisie('Nom du site', '', 'ex. Résidence Les Pins');
  if (!nom) return;
  const v = visiteVide({ id: uid('s'), nom: nom.trim().toUpperCase(), agence: '', adresse: '', lat: null, lon: null, reseau: '', liens: [] });
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files[0];
    if (f) { const b = await reduireImage(f, 2400, 0.9); v.fond = await db.putFichier(v.id + ':fond', b); }
    await db.instantaneForce(v); ouvrirVisite(v.id, 'plan');
  };
  if (await confirmer('Choisir maintenant une image de fond pour le plan ?', 'Choisir une image')) inp.click();
  else { await db.instantaneForce(v); ouvrirVisite(v.id, 'infos'); }
}

// ---------------------------------------------------------------------------
// Visite : onglets
// ---------------------------------------------------------------------------
const ONGLETS = [['infos', 'Site'], ['plan', 'Plan'], ['batiments', 'Bâtiments'], ['tranchees', 'Tranchées'], ['raccordement', 'Raccordement'], ['photos', 'Photos'], ['synthese', 'Synthèse'], ['rapport', 'Rapport']];
let ongletCourant = 'infos';

async function ouvrirVisite(id, onglet) {
  if (visite && visite.id !== id) await sauverMaintenant();
  visite = await db.get('visits', id);
  if (!visite) return ecranAccueil();
  entete(visite.site.nom, ecranAccueil);
  etatSauvegarde('Enregistré ✓');
  majBandeauExport();
  afficherOnglet(onglet || sessionStorage.getItem('vt-onglet-' + id) || 'infos');
}

function afficherOnglet(nom) {
  if (nettoyerOnglet) { nettoyerOnglet(); nettoyerOnglet = null; }
  ongletCourant = nom; sessionStorage.setItem('vt-onglet-' + visite.id, nom);
  const plan = nom === 'plan';
  $('#view').style.position = plan ? 'relative' : '';
  $('#view').style.overflow = plan ? 'hidden' : '';
  $('#view').innerHTML = `<nav class="onglets">${ONGLETS.map(([k, t]) => `<button data-t="${k}" class="${k === nom ? 'actif' : ''}">${t}</button>`).join('')}</nav>
    <div id="contenu" style="${plan ? 'position:absolute;top:53px;left:0;right:0;bottom:0' : ''}"></div>`;
  $('#view').querySelectorAll('[data-t]').forEach(b => b.onclick = () => afficherOnglet(b.dataset.t));
  $('.onglets .actif')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  const c = $('#contenu');
  ({ infos: ongletInfos, plan: ongletPlan, batiments: ongletBatiments, tranchees: ongletTranchees, raccordement: ongletRaccordement, photos: ongletPhotos, synthese: ongletSynthese, rapport: ongletRapport })[nom](c);
}

// Lie un champ de formulaire à une propriété : chaque frappe déclenche l'enregistrement automatique
function lierChamps(racine, obj) {
  racine.querySelectorAll('[data-f]').forEach(el => {
    el.addEventListener('input', () => { obj[el.dataset.f] = el.value; changer(); });
  });
}

function ongletInfos(c) {
  const v = visite, s = v.site;
  c.innerHTML = `<div class="page">
    <div class="carte">
      <div><b>${esc(s.nom)}</b> ${s.agence ? '· ' + esc(s.agence) : ''}</div>
      <div class="muted">${esc(s.adresse)}</div>
      ${s.lat ? `<div class="muted">GPS : ${s.lat}, ${s.lon}</div>` : ''}
      <div class="rangee" style="margin-top:8px">
        ${s.lat ? `<a class="btn petit" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lon}">Google Maps</a>
        <a class="btn petit" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}">Itinéraire</a>` : ''}
        ${(s.liens || []).filter(l => /enedis/.test(l.url)).map(l => `<a class="btn petit" target="_blank" rel="noopener" href="${esc(l.url)}">Carte Enedis</a>`).join('')}
      </div>
      ${s.reseau ? `<p class="muted">${esc(s.reseau)}</p>` : ''}
    </div>
    <div class="grille2">
      <label class="champ"><span>Date de visite</span><input type="date" data-f="dateVisite" value="${esc(v.dateVisite)}"></label>
      <label class="champ"><span>Intervenant(s)</span><input type="text" data-f="intervenant" value="${esc(v.intervenant)}"></label>
    </div>
    <label class="champ"><span>Contact sur site</span><input type="text" data-f="contact" value="${esc(v.contact)}" placeholder="Nom, fonction, téléphone"></label>
    <label class="champ"><span>Adresse (corriger si besoin)</span><input type="text" id="i-adr" value="${esc(s.adresse)}"></label>
    <h2>Implantation PV (calepinage)</h2><div id="i-cal" class="muted">Aucune image.</div>
    <h2>Réseau BT Enedis</h2><div id="i-res" class="muted">Aucune image.</div>
  </div>`;
  lierChamps(c, v);
  $('[data-f=intervenant]', c).addEventListener('change', e => localStorage.setItem('vt-intervenant', e.target.value));
  $('#i-adr', c).oninput = e => { s.adresse = e.target.value; changer(); };
  const img = async (id, el) => { if (!id) return; const u = await db.urlFichier(id); if (u) el.innerHTML = `<img src="${u}" style="width:100%;border-radius:8px;border:1px solid #ccc">`; };
  img(v.calepinage, $('#i-cal', c)); img(v.reseauImg, $('#i-res', c));
}

function ongletPlan(c) { nettoyerOnglet = ouvrirPlan(c, app); }

function ongletBatiments(c) {
  const v = visite;
  const rendu = () => {
    c.innerHTML = `<div class="page">
      <p class="muted">Un bâtiment est créé quand vous placez un coffret, un accès combles ou une étiquette bâtiment sur le plan. Donnez-lui le nom noté à l'entrée (A2, Bât. C...) : « Renommer » le met à jour partout.</p>
      ${v.batiments.map((b, i) => {
        const coffret = v.objets.find(o => o.type === 'coffret' && o.label === b.label);
        const pdl = v.objets.find(o => o.type === 'pdl');
        const vol = coffret && pdl && v.echelle?.mParPx ? longueurM([coffret.pts[0], pdl.pts[0]], v.echelle.mParPx) : null;
        return `<div class="ligne-bat" data-i="${i}">
        <div class="entete"><b>${esc(b.label)}</b><span class="grow"></span>
          <button class="btn petit" data-ren>Renommer</button><button class="btn petit danger" data-sup>Supprimer</button></div>
        <div class="grille2">
          <label class="champ"><span>Niveaux</span><input type="text" data-f="niveaux" value="${esc(b.niveaux)}" placeholder="R+1, R+2..."></label>
          <label class="champ"><span>Charpente</span><input type="text" data-f="charpente" value="${esc(b.charpente)}" placeholder="fermettes, traditionnelle..."></label>
        </div>
        <div class="champ"><span class="muted">Accès combles</span><div class="chips" data-acces>${ACCES.map(a => `<button type="button" class="chip ${b.acces.includes(a) ? 'on' : ''}" data-c="${a}">${a}</button>`).join('')}</div></div>
        <label class="champ"><span>Comment on y accède (peut être complété après la visite)</span><input type="text" data-f="accesDetail" value="${esc(b.accesDetail)}" placeholder="trappe palier 2e étage, clé chez le gardien..."></label>
        <label class="champ"><span>Coffret AC (emplacement)</span><input type="text" data-f="coffret" value="${esc(b.coffret)}" placeholder="façade SE, local technique..."></label>
        <div class="grille2">
          <label class="champ"><span>L toiture vers coffret (m)</span><input type="text" inputmode="decimal" data-f="lToitCoffret" value="${esc(b.lToitCoffret)}"></label>
          <label class="champ"><span>L coffret vers PDL (m)${vol != null ? ' · plan à vol d\'oiseau : ' + fmtM(vol) : ''}</span><input type="text" inputmode="decimal" data-f="lCoffretPdl" value="${esc(b.lCoffretPdl)}"></label>
        </div>
        <label class="champ"><span>Notes</span><input type="text" data-f="notes" value="${esc(b.notes)}"></label>
        <div class="muted">Photos du bâtiment</div><div class="vignettes" data-ph></div>
      </div>`;
      }).join('')}
      <button class="btn primaire" id="b-add">+ Ajouter un bâtiment</button>
    </div>`;
    c.querySelectorAll('.ligne-bat').forEach(el => {
      const b = v.batiments[+el.dataset.i];
      lierChamps(el, b);
      brancherChips($('[data-acces]', el), b.acces, vals => { b.acces = vals; changer(); });
      afficherVignettes($('[data-ph]', el), { bat: b.label }, rendu);
      $('[data-sup]', el).onclick = async () => { if (await confirmer(`Supprimer le bâtiment ${b.label} ? Ses photos deviennent des photos générales.`, 'Supprimer', true)) {
        v.batiments.splice(+el.dataset.i, 1); v.photos.forEach(p => { if (p.lien?.bat === b.label) p.lien = null; }); changer(); rendu(); } };
      $('[data-ren]', el).onclick = async () => { if (await renommerBatiment(b.label)) rendu(); };
    });
    $('#b-add', c).onclick = async () => { if (await creerBatiment()) rendu(); };
  };
  rendu();
}

function ongletTranchees(c) {
  const v = visite, m = v.echelle?.mParPx;
  const rendu = () => {
    const tr = v.objets.filter(o => o.type === 'tranchee').sort((a, b) => a.num - b.num);
    const ga = v.objets.filter(o => o.type === 'gaine');
    const tot = tr.reduce((s, o) => s + (o.longueurManuelle ?? longueurM(o.pts, m) ?? 0), 0);
    const totG = ga.reduce((s, o) => s + (longueurM(o.pts, m) ?? 0), 0);
    c.innerHTML = `<div class="page">
      <p class="muted">Les tronçons se dessinent sur le plan (outil Tranchée). La longueur est mesurée sur le plan${m ? '' : ' <b>(échelle inconnue : réglez-la sur le plan)</b>'} ; saisissez une longueur retenue si vous avez mesuré sur site.</p>
      <div class="carte"><b>Total tranchées : ${fmtM(tot)}</b> · Passages façade / gaine : ${fmtM(totG)}</div>
      ${tr.length ? '' : '<p>Aucune tranchée dessinée.</p>'}
      ${tr.map(o => `<div class="ligne-bat" data-id="${o.id}">
        <div class="entete"><b>T${o.num}</b><span class="muted">plan : ${fmtM(longueurM(o.pts, m))}</span></div>
        <div class="grille2">
          <label class="champ"><span>Longueur retenue (m)</span><input type="text" inputmode="decimal" data-lm value="${o.longueurManuelle ?? ''}" placeholder="${longueurM(o.pts, m)?.toFixed(1) ?? ''}"></label>
          <label class="champ"><span>Remarque</span><input type="text" data-rem value="${esc(o.remarque || '')}"></label>
        </div>
        <div class="champ"><span class="muted">Revêtement</span><div class="chips" data-rev>${chipsRevetement(o.revetement || [])}</div></div>
        <div class="vignettes" data-ph></div>
      </div>`).join('')}
    </div>`;
    c.querySelectorAll('[data-id]').forEach(el => {
      const o = v.objets.find(x => x.id === el.dataset.id);
      $('[data-lm]', el).oninput = e => { const x = parseFloat(e.target.value.replace(',', '.')); o.longueurManuelle = x > 0 ? x : null; changer(); };
      $('[data-rem]', el).oninput = e => { o.remarque = e.target.value; changer(); };
      brancherChips($('[data-rev]', el), o.revetement || [], vals => { o.revetement = vals; changer(); });
      afficherVignettes($('[data-ph]', el), { objId: o.id }, rendu);
    });
  };
  rendu();
}

function ongletRaccordement(c) {
  const v = visite, r = v.raccordement, d = v.decision;
  const champs = [['pdlExistants', 'PDL existants (nb, PRM SG)'], ['tgbt', 'TGBT communs'], ['posteDistance', 'Poste Enedis : distance'],
    ['limitePropriete', 'Limite de propriété (PDL)'], ['passerelle', 'Passerelle comm. (4G, box)'], ['terre', 'Terre existante']];
  c.innerHTML = `<div class="page">
    <h2>Décision raccordement</h2>
    <div class="chips" id="r-dec">
      <button type="button" class="chip ${d.type === 'unique' ? 'on' : ''}" data-d="unique">Point unique</button>
      <button type="button" class="chip ${d.type === 'multiple' ? 'on' : ''}" data-d="multiple">Plusieurs points</button></div>
    <label class="champ" id="r-nbw" ${d.type === 'multiple' ? '' : 'hidden'}><span>Nombre de points</span><input type="text" inputmode="numeric" id="r-nb" value="${esc(d.nb)}"></label>
    <label class="champ"><span>Justification</span><textarea id="r-just">${esc(d.justification)}</textarea></label>
    <h2>Raccordement et existant</h2>
    ${champs.map(([k, t]) => `<label class="champ"><span>${t}</span><input type="text" data-f="${k}" value="${esc(r[k])}"></label>`).join('')}
    <div class="muted">Photos raccordement / existant</div><div class="vignettes" id="r-ph"></div>
  </div>`;
  lierChamps(c, r);
  $('#r-dec', c).onclick = e => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    d.type = d.type === b.dataset.d ? '' : b.dataset.d; changer();
    c.querySelectorAll('[data-d]').forEach(x => x.classList.toggle('on', x.dataset.d === d.type));
    $('#r-nbw', c).hidden = d.type !== 'multiple';
  };
  $('#r-nb', c).oninput = e => { d.nb = e.target.value; changer(); };
  $('#r-just', c).oninput = e => { d.justification = e.target.value; changer(); };
  const ph = () => afficherVignettes($('#r-ph', c), { rubrique: 'Raccordement et existant' }, ph); ph();
}

let dossierCourant = null;   // dossier ouvert dans l'onglet Photos (null = racine)
let vuePhotos = 'dossiers'; // 'dossiers' ou 'rattachement'
function ongletPhotos(c) {
  if (dossierCourant && !dossier(dossierCourant)) dossierCourant = null;
  const vignette = (p, el) => {
    const d = document.createElement('button'); d.className = 'vignette';
    d.innerHTML = `<img alt="">${p.legende ? `<span class="num">${esc(p.legende.slice(0, 14))}</span>` : ''}`;
    db.urlFichier(p.fichier).then(u => { if (u) d.querySelector('img').src = u; });
    d.onclick = async () => { await editerPhoto(p); rendu(); };
    el.appendChild(d);
  };
  const nbDans = id => { // photos du dossier et de ses sous-dossiers
    let n = visite.photos.filter(p => p.dossier === id).length;
    dossiers().filter(d => d.parent === id).forEach(d => n += nbDans(d.id)); return n;
  };
  const rendu = () => {
    const bascule = `<div class="chips" style="margin-bottom:8px"><button class="chip ${vuePhotos === 'dossiers' ? 'on' : ''}" data-vue="dossiers">📁 Dossiers</button>
      <button class="chip ${vuePhotos === 'rattachement' ? 'on' : ''}" data-vue="rattachement">📍 Par élément du plan</button></div>`;
    if (vuePhotos === 'rattachement') {
      const groupes = new Map();
      for (const p of visite.photos) { const k = libelleLien(p.lien); (groupes.get(k) || groupes.set(k, []).get(k)).push(p); }
      c.innerHTML = `<div class="page">${bascule}<p class="muted">${visite.photos.length} photo(s), regroupées selon l'élément du plan auquel elles sont rattachées.</p>
        ${[...groupes.keys()].map((k, i) => `<h3>${esc(k)}</h3><div class="vignettes" data-g="${i}"></div>`).join('')}</div>`;
      [...groupes.values()].forEach((l, i) => l.forEach(p => vignette(p, c.querySelector(`[data-g="${i}"]`))));
    } else {
      const cur = dossierCourant, sous = dossiers().filter(d => (d.parent || null) === cur).sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { numeric: true }));
      const ici = visite.photos.filter(p => (p.dossier || null) === cur);
      const fil = [];
      let d = dossier(cur); while (d) { fil.unshift(d); d = dossier(d.parent); }
      c.innerHTML = `<div class="page">${bascule}
        <div class="rangee" style="font-size:15px;margin:4px 0 10px"><button class="btn petit" data-nav="">📁 Photos</button>
          ${fil.map(x => `› <button class="btn petit" data-nav="${x.id}">${esc(x.nom)}</button>`).join(' ')}</div>
        <div class="rangee">
          <button class="btn primaire" id="ph-cam" style="font-size:18px;padding:12px 20px">📷 Prendre des photos${cur ? ' dans « ' + esc(dossier(cur).nom) + ' »' : ''}</button>
          <button class="btn" id="ph-gal">🖼 Galerie</button>
        </div>
        <label class="rangee muted" style="margin:6px 0;flex-wrap:nowrap"><input type="checkbox" id="ph-rafale" ${reglages.rafale !== false ? 'checked' : ''} style="width:20px;height:20px">
          Mode rafale : enchaîner les photos sans demander la légende (légender ensuite en touchant la photo)</label>
        <h3>Dossiers</h3>
        <div class="liste">${sous.map(x => `<div class="item" data-ouvrir="${x.id}"><span style="font-size:22px">📁</span><div class="grow"><div class="nom">${esc(x.nom)}</div>
          <div class="muted">${nbDans(x.id)} photo(s)</div></div><button class="btn petit" data-ren="${x.id}">Renommer</button>›</div>`).join('') ||
          '<div class="item muted">Aucun sous-dossier.</div>'}</div>
        <div class="rangee" style="margin-top:8px"><button class="btn" id="ph-newdos">+ Nouveau dossier${cur ? ' ici' : ''}</button>
          ${!cur && visite.batiments.length ? '<button class="btn" id="ph-dosbat">+ Un dossier par bâtiment</button>' : ''}
          ${cur ? '<button class="btn danger" id="ph-supdos">Supprimer ce dossier</button>' : ''}</div>
        <h3>Photos ${cur ? 'de ce dossier' : 'non classées'} (${ici.length})</h3>
        <div class="vignettes" id="ph-ici"></div></div>`;
      ici.forEach(p => vignette(p, $('#ph-ici', c)));
      c.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => { dossierCourant = b.dataset.nav || null; rendu(); });
      c.querySelectorAll('[data-ouvrir]').forEach(el => el.onclick = e => { if (e.target.closest('[data-ren]')) return; dossierCourant = el.dataset.ouvrir; rendu(); });
      c.querySelectorAll('[data-ren]').forEach(b => b.onclick = async () => {
        const x = dossier(b.dataset.ren), n = (await saisie('Renommer le dossier', x.nom) || '').trim();
        if (n) { x.nom = n; changer(); rendu(); }
      });
      $('#ph-rafale', c).onchange = e => { reglages.rafale = e.target.checked; sauverReglages(); };
      const prendre = async galerie => {
        const l = await prendrePhoto(null, galerie, { dossier: cur, sansLegende: reglages.rafale !== false });
        rendu();
        // rafale : on repropose tout de suite l'appareil photo, tant que l'utilisateur prend des photos
        if (!galerie && l.length && reglages.rafale !== false) setTimeout(() => $('#ph-cam')?.focus(), 50);
      };
      $('#ph-cam', c).onclick = () => prendre(false);
      $('#ph-gal', c).onclick = () => prendre(true);
      $('#ph-newdos', c).onclick = async () => {
        const n = (await saisie('Nom du dossier', '', 'ex. Bâtiment A2, Combles, Toiture...') || '').trim();
        if (!n) return;
        dossiers().push({ id: uid('d'), nom: n, parent: cur }); changer(); rendu();
      };
      const db1 = $('#ph-dosbat', c);
      if (db1) db1.onclick = () => {
        let n = 0;
        visite.batiments.forEach(b => { if (!dossiers().some(d => !d.parent && d.nom === 'Bâtiment ' + b.label)) { dossiers().push({ id: uid('d'), nom: 'Bâtiment ' + b.label, parent: null }); n++; } });
        changer(); toast(n + ' dossier(s) créé(s)'); rendu();
      };
      const sd = $('#ph-supdos', c);
      if (sd) sd.onclick = async () => {
        const x = dossier(cur);
        if (!(await confirmer(`Supprimer le dossier « ${esc(x.nom)} » ? Ses photos et sous-dossiers remontent d'un niveau, rien n'est effacé.`, 'Supprimer', true))) return;
        visite.photos.forEach(p => { if (p.dossier === x.id) p.dossier = x.parent || null; });
        dossiers().forEach(d => { if (d.parent === x.id) d.parent = x.parent || null; });
        visite.dossiers = dossiers().filter(d => d !== x); dossierCourant = x.parent || null; changer(); rendu();
      };
    }
    c.querySelectorAll('[data-vue]').forEach(b => b.onclick = () => { vuePhotos = b.dataset.vue; rendu(); });
  };
  rendu();
}

function ongletSynthese(c) {
  const v = visite;
  c.innerHTML = `<div class="page">
    <label class="champ"><span>Points bloquants / questions pour le client</span><textarea data-f="bloquants" style="min-height:130px">${esc(v.bloquants)}</textarea></label>
    <div class="muted">Photos des points bloquants</div><div class="vignettes" id="s-ph"></div>
    <label class="champ"><span>Synthèse et proposition d'implantation</span><textarea data-f="synthese" style="min-height:160px">${esc(v.synthese)}</textarea></label>
  </div>`;
  lierChamps(c, v);
  const ph = () => afficherVignettes($('#s-ph', c), { rubrique: 'Points bloquants' }, ph); ph();
}

function ongletRapport(c) {
  const v = visite;
  const manque = [];
  if (!v.contact) manque.push('contact sur site');
  if (!v.decision.type) manque.push('décision raccordement');
  if (!v.objets.some(o => o.type === 'pdl')) manque.push('PDL sur le plan');
  if (!v.batiments.length) manque.push('bâtiments');
  v.batiments.forEach(b => { if (!b.acces.length && !b.accesDetail) manque.push('accès combles ' + b.label); });
  if (v.objets.some(o => o.type === 'tranchee' && !(o.revetement || []).length)) manque.push('revêtement de tranchée');
  if (visite.photos.some(p => !p.legende)) manque.push(visite.photos.filter(p => !p.legende).length + ' photo(s) sans légende');
  c.innerHTML = `<div class="page">
    ${manque.length ? `<div class="carte" style="border-color:#f0c27a;background:#fffaf0"><b>À compléter :</b> ${manque.map(esc).join(', ')}.<br><span class="muted">Le rapport peut être généré quand même.</span></div>` : '<div class="carte" style="background:#f0fbf4">Toutes les rubriques principales sont remplies.</div>'}
    <div class="rangee"><button class="btn primaire" id="r-pdf">Générer le rapport PDF</button></div>
    <p class="muted" id="r-etat"></p>
    <h2>Sauvegarde</h2>
    <p class="muted">Le fichier de sauvegarde (.zip) contient toute la visite : saisies, dessins, photos, fonds de plan. Rangez-le dans OneDrive. Il se réimporte avec « Importer un fichier » pour reprendre ou corriger la visite.</p>
    <div class="rangee"><button class="btn" id="r-exp">Exporter la sauvegarde</button><button class="btn" id="r-hist">Historique des versions</button>
      <button class="btn" id="r-dup">Dupliquer</button><button class="btn danger" id="r-sup">Supprimer la visite</button></div>
  </div>`;
  $('#r-pdf', c).onclick = async () => {
    const etat = $('#r-etat', c); etat.textContent = 'Génération en cours…';
    $('#r-pdf', c).disabled = true;
    try {
      await sauverMaintenant();
      const blob = await genererRapport(v, { libelleLien, cheminDossier, arbreDossiers, progression: t => etat.textContent = t });
      etat.textContent = `Rapport généré (${(blob.size / 1e6).toFixed(1)} Mo).`;
      await partagerOuTelecharger(blob, nomFichierRapport(v), 'Rapport de visite ' + v.site.nom);
      if ((v.rev || 0) > (v.exportRev || 0) && await confirmer('Exporter aussi la sauvegarde de la visite (pour pouvoir la reprendre plus tard) ?', 'Exporter')) await exporter(v);
    } catch (e) { console.error(e); etat.textContent = 'Erreur : ' + (e.message || e); }
    $('#r-pdf', c).disabled = false;
  };
  $('#r-exp', c).onclick = () => exporter(v);
  $('#r-hist', c).onclick = () => ecranHistorique(v);
  $('#r-dup', c).onclick = async () => {
    if (!(await confirmer('Créer une copie indépendante de cette visite ?', 'Dupliquer'))) return;
    await sauverMaintenant();
    const copie = JSON.parse(JSON.stringify(v)); copie.id = uid('v'); copie.site.nom += ' (copie)'; copie.exportRev = 0; copie.creeLe = Date.now();
    await db.instantaneForce(copie); toast('Copie créée'); ouvrirVisite(copie.id);
  };
  $('#r-sup', c).onclick = async () => {
    if (!(await confirmer('Envoyer cette visite à la corbeille ? Elle restera récupérable.', 'Supprimer', true))) return;
    v.supprime = true; changer(); await sauverMaintenant(); ecranAccueil();
  };
}

async function ecranHistorique(v) {
  await sauverMaintenant();
  const j = (await db.journalVisite(v.id)).sort((a, b) => b.at - a.at);
  modal(`<h3>Historique des versions</h3><p class="muted">Un instantané est gardé au plus toutes les 30 s (60 derniers). Restaurer remplace l'état actuel, qui reste lui aussi dans l'historique.</p>
    <div class="liste">${j.map(e => `<div class="item"><div class="grow">${fmtDate(e.at)}<div class="muted">${e.doc.objets.length} éléments, ${e.doc.photos.length} photos</div></div>
    <button class="btn petit" data-k="${e.k}">Restaurer</button></div>`).join('')}</div>
    <div class="actions"><button class="btn" data-n>Fermer</button></div>`, (m, f) => {
    $('[data-n]', m).onclick = () => f(null);
    m.querySelectorAll('[data-k]').forEach(b => b.onclick = async () => {
      const e = j.find(x => x.k === +b.dataset.k);
      await db.instantaneForce(visite); // l'état actuel est d'abord archivé
      const rev = visite.rev, exp = visite.exportRev;
      visite = JSON.parse(JSON.stringify(e.doc)); visite.rev = rev; visite.exportRev = exp; changer(); await sauverMaintenant();
      f(true); toast('Version restaurée'); afficherOnglet('rapport');
    });
  });
}

// ---------------------------------------------------------------------------
// Export / import
// ---------------------------------------------------------------------------
async function exporter(v) {
  try {
    await sauverMaintenant();
    toast('Préparation de la sauvegarde…', 4000);
    const { blob, nom } = await exporterVisite(v);
    const ok = await partagerOuTelecharger(blob, nom, 'Sauvegarde visite ' + v.site.nom);
    if (ok) {
      v.exportRev = v.rev; v.exportLe = Date.now();
      await db.enregistrerVisite(v);
      majBandeauExport(); toast('Sauvegarde exportée : rangez-la dans OneDrive');
    }
  } catch (e) { console.error(e); alerte('Export impossible : ' + (e.message || e)); }
}

function importer() {
  const inp = document.createElement('input'); inp.type = 'file';
  // pas de filtre « accept » : sur Android, Drive/OneDrive annoncent parfois le zip en application/x-zip-compressed
  // ou application/octet-stream, et un filtre strict grise le fichier. Le contenu est vérifié à l'import.
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      toast('Import en cours…', 6000);
      const r = await importerFichier(f, { confirmer });
      if (r.type === 'pack') { await alerte(`Pack importé : ${r.n} sites.`); ecranAccueil(); }
      else if (r.type === 'visite') { toast('Visite importée'); ouvrirVisite(r.id); }
    } catch (e) { console.error(e); alerte('Import impossible : ' + (e.message || e)); }
  };
  inp.click();
}

// ---------------------------------------------------------------------------
// Menu général
// ---------------------------------------------------------------------------
$('#btn-menu').onclick = async () => {
  const opts = [{ v: 'accueil', t: 'Accueil' }, { v: 'importer', t: 'Importer un fichier (pack ou sauvegarde)' }];
  if (visite) opts.push({ v: 'exporter', t: 'Exporter la sauvegarde de cette visite' }, { v: 'rapport', t: 'Générer le rapport' });
  opts.push({ v: 'aide', t: 'Aide' });
  const r = await choix('Menu', opts);
  if (r === 'accueil') ecranAccueil();
  if (r === 'importer') importer();
  if (r === 'exporter') exporter(visite);
  if (r === 'rapport') afficherOnglet('rapport');
  if (r === 'aide') alerte(`<b>Sur chantier</b> : ouvrez la visite, dessinez sur l'onglet Plan, touchez un symbole pour lui associer des photos.<br><br>
    <b>Stylet</b> : avec l'Apple Pencil, le doigt sert à déplacer et zoomer, le stylet dessine.<br><br>
    <b>Zéro perte</b> : tout est enregistré sur l'appareil à chaque action. Exportez la sauvegarde (.zip) vers OneDrive après chaque visite : c'est elle qui protège en cas de perte ou de casse de l'appareil.`);
};

// ============================================================================
// Démarrage
// ============================================================================
async function demarrer() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
    // nouvelle version installée : on recharge au prochain retour à l'accueil, jamais pendant une saisie
    // (au tout premier lancement il n'y a pas encore de contrôleur : on ne recharge pas)
    const avaitControleur = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (avaitControleur && !visite) location.reload(); });
  }
  try { await db.ouvrir(); } catch (e) { $('#view').innerHTML = `<div class="page"><p>Stockage local indisponible : ${esc(e.message)}. En navigation privée, l'appli ne peut pas enregistrer.</p></div>`; return; }
  await chargerReglages();
  db.demanderPersistance();
  ecranAccueil();
}
demarrer();
