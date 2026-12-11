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
