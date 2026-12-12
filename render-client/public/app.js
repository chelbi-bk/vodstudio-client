const I18N = {
  fr: {
    page_title: "VOD Studio - Plateforme Open Source",
    btn_import_video: "+ Importer une vidéo",
    btn_import_short: "Importer une vidéo",
    nav_directus: "Directus (MAM/CMS)",
    nav_storage: "SeaweedFS (Stockage)",
    search_placeholder: "Rechercher un titre, une catégorie...",
    all_categories: "Toutes",
    other_category: "Autres",
    status_published: "Publié",
    status_draft: "Brouillon",
    empty_title: "Votre catalogue VOD est vide",
    empty_desc: "Importez votre première vidéo (.mp4, .mov, .mkv) pour lancer automatiquement le pipeline FFmpeg + Shaka Packager (HLS & DASH).",
    player_title: "Lecture",
    protocol_title: "Protocole de streaming",
    player_init: "Initialisation du lecteur ABR...",
    upload_modal_title: "Importer un fichier Master",
    label_title: "Titre",
    ph_title: "Ex: Court-métrage 4K",
    label_category: "Catégorie",
    ph_category: "Ex: Film, Série, Conférence",
    label_description: "Description",
    ph_description: "Synopsis ou notes éditoriales...",
    label_file: "Fichier vidéo source (MP4, MOV, MKV)",
    btn_cancel: "Annuler",
    btn_submit_upload: "Lancer l'Ingest & Transcodage"
  },
  en: {
    page_title: "VOD Studio - Open Source Platform",
    btn_import_video: "+ Import Video",
    btn_import_short: "Import Video",
    nav_directus: "Directus (MAM/CMS)",
    nav_storage: "SeaweedFS (Storage)",
    search_placeholder: "Search a title, a category...",
    all_categories: "All",
    other_category: "Other",
    status_published: "Published",
    status_draft: "Draft",
    empty_title: "Your VOD catalog is empty",
    empty_desc: "Import your first video (.mp4, .mov, .mkv) to automatically start the FFmpeg + Shaka Packager pipeline (HLS & DASH).",
    player_title: "Now Playing",
    protocol_title: "Streaming protocol",
    player_init: "Initializing ABR player...",
    upload_modal_title: "Import Master File",
    label_title: "Title",
    ph_title: "Ex: 4K Short Film",
    label_category: "Category",
    ph_category: "Ex: Movie, Series, Talk",
    label_description: "Description",
    ph_description: "Synopsis or editorial notes...",
    label_file: "Source video file (MP4, MOV, MKV)",
    btn_cancel: "Cancel",
    btn_submit_upload: "Start Ingest & Transcode"
  },
  es: {
    page_title: "VOD Studio - Plataforma Open Source",
    btn_import_video: "+ Importar vídeo",
    btn_import_short: "Importar vídeo",
    nav_directus: "Directus (MAM/CMS)",
    nav_storage: "SeaweedFS (Almacenamiento)",
    search_placeholder: "Buscar un título, una categoría...",
    all_categories: "Todas",
    other_category: "Otros",
    status_published: "Publicado",
    status_draft: "Borrador",
    empty_title: "Tu catálogo VOD está vacío",
    empty_desc: "Importa tu primer vídeo (.mp4, .mov, .mkv) para iniciar automáticamente el pipeline FFmpeg + Shaka Packager (HLS y DASH).",
    player_title: "Reproducción",
    protocol_title: "Protocolo de streaming",
    player_init: "Inicializando reproductor ABR...",
    upload_modal_title: "Importar archivo maestro",
    label_title: "Título",
    ph_title: "Ej: Cortometraje 4K",
    label_category: "Categoría",
    ph_category: "Ej: Película, Serie, Conferencia",
    label_description: "Descripción",
    ph_description: "Sinopsis o notas editoriales...",
    label_file: "Archivo de vídeo original (MP4, MOV, MKV)",
    btn_cancel: "Cancelar",
    btn_submit_upload: "Iniciar ingestión y transcodificación"
  },
  it: {
    page_title: "VOD Studio - Piattaforma Open Source",
    btn_import_video: "+ Importa video",
    btn_import_short: "Importa video",
    nav_directus: "Directus (MAM/CMS)",
    nav_storage: "SeaweedFS (Archiviazione)",
    search_placeholder: "Cerca un titolo, una categoria...",
    all_categories: "Tutte",
    other_category: "Altro",
    status_published: "Pubblicato",
    status_draft: "Bozza",
    empty_title: "Il tuo catalogo VOD è vuoto",
    empty_desc: "Importa il tuo primo video (.mp4, .mov, .mkv) per avviare automaticamente la pipeline FFmpeg + Shaka Packager (HLS e DASH).",
    player_title: "Riproduzione",
    protocol_title: "Protocollo di streaming",
    player_init: "Inizializzazione player ABR...",
    upload_modal_title: "Importa file master",
    label_title: "Titolo",
    ph_title: "Es: Cortometraggio 4K",
    label_category: "Categoria",
    ph_category: "Es: Film, Serie, Conferenza",
    label_description: "Descrizione",
    ph_description: "Sinossi o note editoriali...",
    label_file: "File video sorgente (MP4, MOV, MKV)",
    btn_cancel: "Annulla",
    btn_submit_upload: "Avvia ingestione e transcodifica"
  }
};

let currentLang = localStorage.getItem("vod_lang") || "fr";
if (!I18N[currentLang]) currentLang = "fr";

function t(key) {
  return (I18N[currentLang] && I18N[currentLang][key]) || I18N.fr[key] || key;
}

function applyLanguage(lang) {
  currentLang = I18N[lang] ? lang : "fr";
  localStorage.setItem("vod_lang", currentLang);
  document.documentElement.lang = currentLang;
  document.title = t("page_title");

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    el.textContent = t(key);
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    el.setAttribute("placeholder", t(key));
  });

  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const key = el.getAttribute("data-i18n-title");
    el.setAttribute("title", t(key));
  });

  document.querySelectorAll("#lang-switcher .lang-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-lang") === currentLang);
  });

  if (typeof renderCategoryFilters === "function") renderCategoryFilters();
  if (typeof renderCatalog === "function") renderCatalog();
}

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("#lang-switcher .lang-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyLanguage(btn.getAttribute("data-lang")));
  });
  applyLanguage(currentLang);
});

const gridEl = document.getElementById('catalog-grid');
const emptyEl = document.getElementById('empty-state');
const searchInput = document.getElementById('search-input');
const categoryFiltersEl = document.getElementById('category-filters');

const playerModal = document.getElementById('player-modal');
const playerTitle = document.getElementById('player-title');
const playerMeta = document.getElementById('player-meta');
const playerDesc = document.getElementById('player-description');
const playerStats = document.getElementById('player-stats');
const protocolSelect = document.getElementById('protocol-select');
const videoEl = document.getElementById('video-player');
const videoContainer = document.getElementById('video-container');

const uploadModal = document.getElementById('upload-modal');
const uploadForm = document.getElementById('upload-form');
const uploadProgressWrap = document.getElementById('upload-progress-wrap');
const uploadProgressBar = document.getElementById('upload-progress-bar');
const uploadProgressText = document.getElementById('upload-progress-text');
const submitUploadBtn = document.getElementById('btn-submit-upload');

let allVideos = [];
let activeCategory = 'Toutes';
let currentVideo = null;
let shakaPlayer = null;
let statsInterval = null;
let pollInterval = null;

function formatDuration(sec) {
  if (!sec || isNaN(sec)) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function fetchCatalog() {
  try {
    const res = await fetch('/api/videos?_t=' + Date.now(), { cache: 'no-store' });
    const json = await res.json();
    allVideos = json.data || [];
    renderFilters();
    renderCatalog();

    const hasProcessing = allVideos.some((v) => v.status === 'processing');
    if (hasProcessing && !pollInterval) {
      pollInterval = setInterval(fetchCatalog, 4000);
    } else if (!hasProcessing && pollInterval) {
      clearInterval(pollInterval);
      pollInterval = null;
    }
  } catch (err) {
    console.error('Erreur chargement catalogue:', err);
  }
}

function renderFilters() {
  const categories = ['Toutes', ...new Set(allVideos.map((v) => v.category || 'Autres'))];
  categoryFiltersEl.innerHTML = '';
  categories.forEach((cat) => {
    const btn = document.createElement('button');
    btn.className = `pill ${cat === activeCategory ? 'active' : ''}`;
    btn.textContent = cat;
    btn.onclick = () => {
      activeCategory = cat;
      renderFilters();
      renderCatalog();
    };
    categoryFiltersEl.appendChild(btn);
  });
}

function renderCatalog() {
  const q = searchInput.value.trim().toLowerCase();
  const filtered = allVideos.filter((v) => {
    const matchCat = activeCategory === 'Toutes' || (v.category || 'Autres') === activeCategory;
    const matchQuery =
      !q ||
      (v.title || '').toLowerCase().includes(q) ||
      (v.description || '').toLowerCase().includes(q) ||
      (v.category || '').toLowerCase().includes(q);
    return matchCat && matchQuery;
  });

  if (allVideos.length === 0) {
    gridEl.innerHTML = '';
    emptyEl.classList.remove('hidden');
    return;
  }
  emptyEl.classList.add('hidden');

  gridEl.innerHTML = filtered
    .map((v) => {
      const statusLabel =
        v.status === 'published'
          ? 'Publié'
          : v.status === 'processing'
          ? `Transcodage ${v.progress || 0}%`
          : v.status === 'error'
          ? 'Erreur'
          : v.status;

      const renditions = Array.isArray(v.renditions) ? v.renditions.join(' / ') : '';

      return `
        <article class="card">
          <div class="thumb-wrap" data-id="${v.id}">
            ${
              v.thumbnail_url
                ? `<img src="${v.thumbnail_url}" alt="${v.title}" loading="lazy" />`
                : `<span class="muted">${v.status === 'processing' ? 'Encodage en cours...' : 'Aperçu indisponible'}</span>`
            }
            <span class="status-badge status-${v.status}">${statusLabel}</span>
            ${v.duration ? `<span class="duration-badge">${formatDuration(v.duration)}</span>` : ''}
          </div>
          <div class="card-body">
            <h3 class="card-title">${v.title}</h3>
            <div class="card-meta">
              <span>${v.category || 'Autres'}</span>
              ${v.resolution ? `<span>• ${v.resolution}</span>` : ''}
              ${renditions ? `<span>• ABR: ${renditions}</span>` : ''}
            </div>
            ${v.description ? `<p class="card-desc">${v.description}</p>` : ''}
            ${v.error_log ? `<p class="card-error">${v.error_log}</p>` : ''}
          </div>
        </article>
      `;
    })
    .join('');

  document.querySelectorAll('.thumb-wrap').forEach((el) => {
    el.onclick = () => {
      const vid = allVideos.find((item) => item.id === el.dataset.id);
      if (vid && vid.status === 'published') openPlayer(vid);
    };
  });
}

async function initShaka() {
  shaka.polyfill.installAll();
  if (!shaka.Player.isBrowserSupported()) {
    alert('Votre navigateur ne supporte pas Shaka Player.');
    return;
  }
  if (!shakaPlayer) {
    shakaPlayer = new shaka.Player();
    await shakaPlayer.attach(videoEl);
    const ui = new shaka.ui.Overlay(shakaPlayer, videoContainer, videoEl);
    ui.configure({
      controlPanelElements: [
        'play_pause', 'time_and_duration', 'spacer', 'mute', 'volume', 'quality', 'fullscreen', 'overflow_menu'
      ],
    });
  }
}

async function loadStream() {
  if (!currentVideo || !shakaPlayer) return;
  const proto = protocolSelect.value;
  const url = proto === 'dash' ? currentVideo.dash_url : currentVideo.hls_url;
  try {
    await shakaPlayer.load(url);
    playerStats.textContent = `Flux ${proto.toUpperCase()} chargé (${url})`;
  } catch (err) {
    playerStats.textContent = `Erreur de lecture : ${err.message || err.code}`;
  }
}

async function openPlayer(video) {
  currentVideo = video;
  playerTitle.textContent = video.title;
  playerMeta.textContent = `${video.category || ''} • Source ${video.resolution || '-'} (${video.codec || '-'})`;
  playerDesc.textContent = video.description || '';
  playerModal.classList.remove('hidden');

  await initShaka();
  await loadStream();

  if (statsInterval) clearInterval(statsInterval);
  statsInterval = setInterval(() => {
    if (!shakaPlayer) return;
    const stats = shakaPlayer.getStats();
    const bwMbps = (stats.estimatedBandwidth / 1_000_000).toFixed(2);
    playerStats.textContent = `Protocole: ${protocolSelect.value.toUpperCase()} | Résolution active: ${stats.width}x${stats.height} | Débit estimé: ${bwMbps} Mbps | Frames perdues: ${stats.droppedFrames}`;
  }, 1500);
}

function closePlayer() {
  playerModal.classList.add('hidden');
  if (statsInterval) clearInterval(statsInterval);
  if (shakaPlayer) shakaPlayer.unload();
  videoEl.pause();
  currentVideo = null;
}

protocolSelect.addEventListener('change', loadStream);
document.getElementById('btn-close-player').onclick = closePlayer;

function openUpload() {
  uploadForm.reset();
  uploadProgressWrap.classList.add('hidden');
  submitUploadBtn.disabled = false;
  uploadModal.classList.remove('hidden');
}

function closeUpload() {
  uploadModal.classList.add('hidden');
}

document.getElementById('btn-open-upload').onclick = openUpload;
document.getElementById('btn-empty-upload').onclick = openUpload;
document.getElementById('btn-close-upload').onclick = closeUpload;
document.getElementById('btn-cancel-upload').onclick = closeUpload;

uploadForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const formData = new FormData(uploadForm);
  const xhr = new XMLHttpRequest();

  uploadProgressWrap.classList.remove('hidden');
  submitUploadBtn.disabled = true;

  xhr.upload.onprogress = (evt) => {
    if (evt.lengthComputable) {
      const pct = Math.round((evt.loaded / evt.total) * 100);
      uploadProgressBar.style.width = `${pct}%`;
      uploadProgressText.textContent = `Upload vers MinIO : ${pct} %`;
    }
  };

  xhr.onload = () => {
    if (xhr.status >= 200 && xhr.status < 300) {
      closeUpload();
      fetchCatalog();
    } else {
      uploadProgressText.textContent = `Erreur (${xhr.status}) : ${xhr.responseText}`;
      submitUploadBtn.disabled = false;
    }
  };

  xhr.onerror = () => {
    uploadProgressText.textContent = 'Erreur réseau pendant le transfert.';
    submitUploadBtn.disabled = false;
  };

  xhr.open('POST', '/api/upload');
  xhr.send(formData);
});

searchInput.addEventListener('input', renderCatalog);

fetchCatalog();
