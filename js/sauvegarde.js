// Export / import des sauvegardes de visite et import du pack de sites (fichiers .zip, JSZip 3.10.1).
//
// Sauvegarde de visite (VT_<SITE>_<date>.zip) :
//   visite.json          document complet de la visite
//   fichiers/<id>        photos et images de fond, octets d'origine
//   LISEZMOI.txt
// Pack de sites (pack-sites-*.zip) :
//   pack.json            { format: 'vt-pv-pack-1', nom, sites: [...] }
//   images/<fichier>     fonds de plan, calepinages, vues réseau

import * as db from './db.js';

const horodatage = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}h${p(d.getMinutes())}`; };
export const nomPropre = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');

export async function exporterVisite(v) {
  const zip = new JSZip();
  zip.file('visite.json', JSON.stringify(v, null, 1));
  const manquants = [];
  // fonds de plan : fichiers/<id>
  for (const id of [v.fond, v.calepinage, v.reseauImg].filter(Boolean)) {
    const r = await db.get('blobs', id);
    if (r) zip.file('fichiers/' + id, r.buf, { binary: true }); else manquants.push(id);
  }
  // photos : rangées comme dans l'appli, lisibles directement sur PC
  //   photos/<Dossier>/<Sous-dossier>/001_<légende>__<id>.jpg   (l'id après "__" sert à la réimportation)
  // noms de fichiers Windows : on garde les accents, on retire seulement les caractères interdits
  const nomFichier = t => String(t || '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  const chemin = id => { const l = []; let d = (v.dossiers || []).find(x => x.id === id); while (d) { l.unshift(nomFichier(d.nom) || 'dossier'); d = (v.dossiers || []).find(x => x.id === d.parent); } return l.join('/'); };
  let n = 0;
  for (const p of v.photos) {
    const r = await db.get('blobs', p.fichier);
    if (!r) { manquants.push(p.fichier); continue; }
    const dos = p.dossier ? chemin(p.dossier) : 'Non classées';
    const ext = r.type === 'image/png' ? 'png' : 'jpg';
    zip.file(`photos/${dos}/${String(++n).padStart(3, '0')}_${nomFichier(p.legende).slice(0, 50).trim() || 'photo'}__${p.fichier}.${ext}`, r.buf, { binary: true });
  }
  zip.file('LISEZMOI.txt', `Sauvegarde de visite technique : ${v.site.nom}\nExportée le ${new Date().toLocaleString('fr-FR')}\n` +
    `Réimporter ce fichier dans l'appli (Importer un fichier) pour reprendre la visite.\n` +
    `${v.photos.length} photos, ${v.objets.length} éléments dessinés.\n` + (manquants.length ? `ATTENTION fichiers manquants : ${manquants.join(', ')}\n` : ''));
  // STORE (sans compression) : les JPEG sont déjà compressés, et c'est beaucoup plus rapide sur téléphone
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE', mimeType: 'application/zip' });
  // Vérification : on relit l'archive produite avant de la proposer
  const relu = await JSZip.loadAsync(blob);
  if (!relu.file('visite.json')) throw new Error('archive invalide');
  return { blob, nom: `VT_${nomPropre(v.site.nom)}_${horodatage()}.zip` };
}

// Importe une sauvegarde de visite ou un pack de sites (détection automatique)
export async function importerFichier(fichier, { confirmer }) {
  const zip = await JSZip.loadAsync(fichier);
  if (zip.file('pack.json')) return importerPack(zip);
  if (zip.file('visite.json')) return importerVisite(zip, confirmer);
  throw new Error('fichier non reconnu (ni sauvegarde de visite, ni pack de sites)');
}

async function importerVisite(zip, confirmer) {
  const v = JSON.parse(await zip.file('visite.json').async('string'));
  if (!v.id || !v.site) throw new Error('visite.json incomplet');
  const existante = await db.get('visits', v.id);
  if (existante) {
    const plusRecente = (existante.modifieLe || 0) > (v.modifieLe || 0);
    const remplacer = await confirmer(
      `Cette visite existe déjà sur l'appareil (modifiée le ${new Date(existante.modifieLe).toLocaleString('fr-FR')}).` +
      (plusRecente ? ' <b>La version de l\'appareil est plus récente que la sauvegarde.</b>' : '') +
      '<br>Remplacer ? (« Annuler » importe la sauvegarde comme une copie séparée)', 'Remplacer', plusRecente);
    if (remplacer) await db.instantaneForce(existante); // on archive la version écrasée dans l'historique
    else { v.id = 'v' + Date.now().toString(36); v.site.nom += ' (import)'; }
  }
  // Fichiers d'abord, document ensuite : jamais de visite qui pointe vers une photo absente
  for (const f of Object.values(zip.files)) {
    if (f.dir) continue;
    let id;
    if (f.name.startsWith('fichiers/')) id = f.name.slice(9);
    else if (f.name.startsWith('photos/')) { const m = f.name.match(/__([A-Za-z0-9]+)\.[a-z]+$/i); if (!m) continue; id = m[1]; }
    else continue;
    const buf = await f.async('arraybuffer');
    const type = id.includes(':') || /^ph/.test(id) ? 'image/jpeg' : 'application/octet-stream';
    await db.put('blobs', { id, type: sniffType(buf) || type, buf, taille: buf.byteLength });
  }
  v.exportRev = v.rev; // ce qui vient d'une sauvegarde est, par définition, sauvegardé
  v.supprime = false;
  await db.instantaneForce(v);
  return { type: 'visite', id: v.id };
}

async function importerPack(zip) {
  const pack = JSON.parse(await zip.file('pack.json').async('string'));
  let n = 0;
  for (const s of pack.sites) {
    for (const cle of ['img_plan', 'img_calepinage', 'img_reseau']) {
      if (!s[cle]) continue;
      const f = zip.file('images/' + s[cle]);
      if (!f) { s[cle] = null; continue; }
      const buf = await f.async('arraybuffer');
      const id = 'site:' + s.id + ':' + cle;
      await db.put('blobs', { id, type: sniffType(buf) || 'image/jpeg', buf, taille: buf.byteLength });
      s[cle] = id;
    }
    s.pack = pack.nom;
    await db.put('sites', s);
    n++;
  }
  return { type: 'pack', n };
}

function sniffType(buf) {
  const b = new Uint8Array(buf.slice(0, 4));
  if (b[0] === 0xFF && b[1] === 0xD8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  return null;
}

// Partage (feuille de partage iOS/Android : OneDrive, mail, Fichiers...) sinon téléchargement.
// Limite connue : Chrome Android n'accepte pas les .zip dans le partage, le fichier est alors
// téléchargé dans « Téléchargements ». Le PDF, lui, se partage partout.
export async function partagerOuTelecharger(blob, nom, titre) {
  const fichier = new File([blob], nom, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [fichier] })) {
    try { await navigator.share({ files: [fichier], title: titre }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; console.warn('partage impossible, téléchargement', e); }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nom;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
