# Plateforme VOD Open Source / Self-Hosted (v1)

Première version fonctionnelle complète d'une plateforme VOD auto-hébergée reproduisant la chaîne complète :
**Ingest → MAM/CMS (Directus) → Transcodage ABR (FFmpeg) → Packaging CMAF HLS/DASH (Shaka Packager) → Stockage Origin (MinIO) → Cache Edge (Nginx) → Lecteur Web (Shaka Player)**.

## Prérequis
- Docker & Docker Compose v2 (`docker compose`)
- 4 Go de RAM minimum recommandés

## Démarrage rapide

```bash
# 1. Copier le fichier d'environnement
cp .env.example .env

# 2. Construire et démarrer toute la pile
docker compose up -d --build
```

Au premier démarrage (environ 30 à 60 secondes) :
- **MinIO** initialise automatiquement les buckets `raw-ingest`, `proxies` et `vod-public`.
- **Directus** démarre et le **Worker** crée automatiquement la collection MAM/CMS `videos`.

## Accès aux interfaces

| Service | URL | Identifiants par défaut |
| :--- | :--- | :--- |
| **Portail VOD & Ingest Studio** | http://localhost:8080 | Accès direct |
| **Directus (MAM / CMS)** | http://localhost:8055 | `admin@vod.local` / `AdminVod2026!` |
| **Console MinIO (Stockage S3)** | http://localhost:9001 | `minioadmin` / `minioadmin_secret_password` |

## Tester la chaîne complète
1. Ouvrez **http://localhost:8080**.
2. Cliquez sur **« + Importer une vidéo »** et sélectionnez un fichier `.mp4`, `.mov` ou `.mkv`.
3. Le fichier est déposé dans MinIO (`raw-ingest`), indexé dans Directus (`status: processing`), puis transcodé en **1080p / 720p / 480p** (selon la résolution source) par **FFmpeg** et découpé en segments CMAF **HLS + MPEG-DASH** par **Shaka Packager**.
4. Dès que le badge passe à **Publié**, cliquez sur la vignette pour lancer la lecture adaptative (ABR) via **Shaka Player**.
5. Dans l'onglet *Réseau* du navigateur, observez l'en-tête HTTP `X-Cache-Status: HIT` sur les segments `.m4s` servis par **Nginx Edge**.

## Évolutions prévues pour la v2
- Ajout de l'authentification spectateurs (Keycloak / JWT) et d'URLs signées Nginx (`secure_link`).
- Accélération matérielle FFmpeg (NVIDIA NVENC / Intel QuickSync).
- Gestion multi-langues (pistes audio multiples et sous-titres WebVTT).
- Applications dédiées Android TV (Media3) et Samsung Tizen / LG webOS.
