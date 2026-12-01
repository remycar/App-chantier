// Stockage local IndexedDB.
// Choix : les fichiers (photos, fonds de plan) sont stockés en ArrayBuffer + type MIME plutôt qu'en Blob,
// car certaines versions de Safari ont eu des bugs avec les Blob dans IndexedDB. ArrayBuffer marche partout.
//
// Magasins :
//  - sites   : pack de sites importé (métadonnées)          clé = id du site
//  - visits  : une visite = un document JSON complet         clé = id de visite
//  - blobs   : photos et images de fond                      clé = id de fichier
//  - journal : instantanés successifs des visites (historique, filet de sécurité)  clé auto
//  - meta    : réglages divers                               clé = nom

const NOM = 'visite-technique-pv';
const VERSION = 1;
let _db = null;

export function ouvrir() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const r = indexedDB.open(NOM, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('sites')) db.createObjectStore('sites', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('visits')) db.createObjectStore('visits', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('journal')) {
        const j = db.createObjectStore('journal', { keyPath: 'k', autoIncrement: true });
        j.createIndex('visit', 'visitId');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
    };
    r.onsuccess = () => {
      _db = r.result;
      // Si une autre version de l'appli s'ouvre (mise à jour), on libère la base proprement
      _db.onversionchange = () => { _db.close(); _db = null; };
      res(_db);
    };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('Base bloquée : fermer les autres onglets de l\'appli.'));
  });
}

// Exécute fn(stores) dans une transaction et résout UNIQUEMENT quand la transaction est validée
// (oncomplete). C'est ce qui garantit que la donnée est réellement écrite sur le disque.
async function tx(noms, mode, fn) {
  const db = await ouvrir();
  return new Promise((res, rej) => {
    const t = db.transaction(noms, mode);
    const stores = Object.fromEntries([].concat(noms).map(n => [n, t.objectStore(n)]));
    let resultat;
    Promise.resolve(fn(stores)).then(v => { resultat = v; }).catch(e => { try { t.abort(); } catch {} rej(e); });
    t.oncomplete = () => res(resultat);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('Transaction annulée'));
  });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const get = (store, cle) => tx(store, 'readonly', s => req(s[store].get(cle)));
export const tous = (store) => tx(store, 'readonly', s => req(s[store].getAll()));
export const put = (store, val) => tx(store, 'readwrite', s => { s[store].put(val); });
export const suppr = (store, cle) => tx(store, 'readwrite', s => { s[store].delete(cle); });

// --- Fichiers ---------------------------------------------------------------
export async function putFichier(id, blob) {
  const buf = await blob.arrayBuffer();
  await put('blobs', { id, type: blob.type || 'application/octet-stream', buf, taille: buf.byteLength });
  return id;
}
export async function getFichier(id) {
  const r = await get('blobs', id);
  return r ? new Blob([r.buf], { type: r.type }) : null;
}
// Cache d'URL objet pour l'affichage (évite de recréer des URL à chaque rendu)
const _urls = new Map();
export async function urlFichier(id) {
  if (_urls.has(id)) return _urls.get(id);
  const b = await getFichier(id);
  if (!b) return null;
  const u = URL.createObjectURL(b);
  _urls.set(id, u);
  return u;
}

// --- Visites + journal --------------------------------------------------------
// Enregistre la visite ; un instantané est ajouté au journal au plus toutes les 30 s
// (on garde les 60 derniers par visite). Le journal permet de revenir en arrière
// même après une mauvaise manipulation (effacement d'un tracé, d'un texte...).
const _dernierInstantane = new Map();
export async function enregistrerVisite(v) {
  const json = JSON.parse(JSON.stringify(v)); // copie profonde, détache l'état de l'UI
  const maintenant = Date.now();
  const faireInstantane = maintenant - (_dernierInstantane.get(v.id) || 0) > 30000;
  await tx(['visits', 'journal'], 'readwrite', s => {
    s.visits.put(json);
    if (faireInstantane) s.journal.add({ visitId: v.id, rev: v.rev, at: maintenant, doc: json });
  });
  if (faireInstantane) {
    _dernierInstantane.set(v.id, maintenant);
    purgerJournal(v.id, 60).catch(() => {});
  }
}
export async function instantaneForce(v) {
  _dernierInstantane.set(v.id, 0);
  return enregistrerVisite(v);
}
export function journalVisite(visitId) {
  return tx('journal', 'readonly', s => req(s.journal.index('visit').getAll(visitId)));
}
async function purgerJournal(visitId, garder) {
  const liste = await journalVisite(visitId);
  if (liste.length <= garder) return;
  const aSuppr = liste.sort((a, b) => a.at - b.at).slice(0, liste.length - garder);
  await tx('journal', 'readwrite', s => { aSuppr.forEach(e => s.journal.delete(e.k)); });
}

// --- Persistance et quota -----------------------------------------------------
// navigator.storage.persist() demande au navigateur de ne jamais purger les données
// de l'appli en cas de manque de place. Chrome l'accorde surtout aux PWA installées ;
// Safari iOS ne purge pas les données d'une appli ajoutée à l'écran d'accueil.
export async function demanderPersistance() {
  if (!navigator.storage || !navigator.storage.persist) return null;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return null; }
}
export async function etatStockage() {
  const r = { persistant: null, utilise: null, quota: null };
  try {
    if (navigator.storage?.persisted) r.persistant = await navigator.storage.persisted();
    if (navigator.storage?.estimate) { const e = await navigator.storage.estimate(); r.utilise = e.usage; r.quota = e.quota; }
  } catch {}
  return r;
}
