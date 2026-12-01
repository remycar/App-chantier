# Visite technique PV

Application web installable (PWA) pour faire les relevés de visite technique photovoltaïque sur chantier, **hors connexion**, sur téléphone, tablette (Apple Pencil) ou PC, et produire le rapport PDF au format validé.

## Ce que fait la V1

- Liste des sites issue d'un **pack de sites** (.zip) importé une fois par appareil : fond de plan (vue aérienne IGN + cadastre + réseau BT Enedis), calepinage, vue réseau, adresse, GPS, échelle.
- Plan : main levée, ligne, flèche, rectangle, cercle, texte, et symboles de la légende (PDL, coffret AC + bâtiment, tranchée numérotée, passage façade/gaine, accès combles, repère photo, obstacle, poste HTA/BT, réseau BT, étiquette bâtiment), cote de mesure, gomme, annuler/rétablir.
- **Métrés automatiques** : longueur de chaque tranchée, gaine ou cote calculée avec l'échelle du plan (barre d'échelle détectée dans le pack, ou outil « Échelle » pour la recaler).
- Photos prises dans l'appli et **rattachées** à un symbole du plan, à un bâtiment ou à une rubrique, avec légende.
- Fiches : bâtiments (niveaux, accès combles, charpente, coffret, longueurs), tranchées (longueur, revêtement, remarque), raccordement et existant, décision de raccordement, points bloquants, synthèse.
- Rapport PDF A4 paysage (4 pages + pages photos), partageable directement vers OneDrive, mail, etc.

## Zéro perte de données

1. Enregistrement automatique dans le stockage de l'appareil (IndexedDB) à chaque modification, immédiat quand l'appli passe en arrière-plan.
2. Chaque photo est écrite sur l'appareil avant d'être rattachée à la visite.
3. Historique : un instantané toutes les 30 s (60 derniers par visite), restaurable.
4. Corbeille : une visite supprimée reste récupérable.
5. **Sauvegarde .zip** (données + photos + fonds) à exporter vers OneDrive après chaque visite ; réimportable sur n'importe quel appareil pour reprendre ou corriger.
6. Demande de stockage persistant au navigateur (`navigator.storage.persist`).

## Installation sur l'appareil

- **iPhone / iPad** : ouvrir l'adresse dans **Safari**, bouton Partager, « Sur l'écran d'accueil ». Indispensable : un site non installé peut voir ses données effacées par Safari après 7 jours sans visite.
- **Android (Pixel)** : ouvrir dans Chrome, menu ⋮, « Installer l'application ».
- Puis dans l'appli : « Importer un fichier » et choisir le pack de sites (.zip) depuis OneDrive.

## Structure

```
index.html, manifest.webmanifest, sw.js   coquille PWA et cache hors ligne
css/app.css
js/app.js         écrans, enregistrement automatique, photos
js/plan.js        éditeur de plan (pointeurs, stylet, zoom)
js/dessin.js      dessin des symboles (partagé écran / PDF)
js/rapport.js     génération du PDF
js/sauvegarde.js  export / import .zip, import du pack
js/db.js          IndexedDB
vendor/           jsPDF 2.5.2 (MIT), JSZip 3.10.1 (MIT)
```

Aucune étape de compilation : les fichiers sont servis tels quels (GitHub Pages).

## Publier une mise à jour

Modifier les fichiers, puis **incrémenter `CACHE` dans `sw.js`** (sinon les appareils gardent l'ancienne version en cache). L'appli se met à jour au prochain lancement avec réseau, en revenant à l'accueil.

## Données client

Le dépôt ne contient **aucune donnée client**. Les adresses, vues aériennes et réseaux sont dans le pack de sites, distribué hors dépôt (OneDrive).

Format du pack : `pack.json` (`{ format: "vt-pv-pack-1", nom, sites: [...] }`) et `images/`. Chaque site : `id, nom, client, agence, adresse, lat, lon, reseau, liens[], img_plan, img_calepinage, img_reseau, echelle { m, px, m_par_px }`.
