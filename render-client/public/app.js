let currentUser = null;
let allVideos = [];
let activeCategory = 'all';
let searchQuery = '';
let featuredVideo = null;
let activeVideo = null;
let activeProtocol = 'hls';
let hlsInstance = null;
let dashInstance = null;
let progressTimer = null;
let customBlobVttUrl = null;

const $ = (id) => document.getElementById(id);

function userStorageKey(prefix) {
  const u = currentUser?.username || 'guest';
  return `vodstudio_${u}_${prefix}`;
}

function getFavorites() {
  try {
    return JSON.parse(localStorage.getItem(userStorageKey('favorites')) || '[]');
  } catch {
    return [];
  }
}

function toggleFavorite(videoId) {
  if (!videoId) return;
  const favs = new Set(getFavorites());
  if (favs.has(videoId)) favs.delete(videoId);
  else favs.add(videoId);
  localStorage.setItem(userStorageKey('favorites'), JSON.stringify([...favs]));
  syncFavButtons(videoId);
  renderCatalog();
}

function getWatchProgressMap() {
  try {
    return JSON.parse(localStorage.getItem(userStorageKey('progress')) || '{}');
  } catch {
    return {};
  }
}

function getVideoProgress(videoId) {
  return getWatchProgressMap()[videoId] || null;
}

function saveVideoProgress(videoId, currentTime, duration) {
  if (!videoId || !Number.isFinite(currentTime) || currentTime < 5) return;
  const map = getWatchProgressMap();
  if (duration > 0 && currentTime / duration >= 0.96) {
    delete map[videoId];
  } else {
    map[videoId] = {
      time: Math.floor(currentTime),
      duration: Math.floor(duration || 0),
      updatedAt: Date.now(),
    };
  }
  localStorage.setItem(userStorageKey('progress'), JSON.stringify(map));
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function formatDuration(sec) {
  const s = Number(sec || 0);
  if (!s) return 'HD';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m} min`;
}

function syncFavButtons(videoId) {
  const isFav = Boolean(videoId && getFavorites().includes(videoId));
  const label = isFav ? '✓ Dans Ma Liste' : '＋ Ma Liste';
  ['heroFavBtn', 'playerFavBtn'].forEach((id) => {
    const btn = $(id);
    if (!btn) return;
    btn.textContent = label;
    btn.classList.toggle('active-fav', isFav);
  });
}

function showLogin() {
  $('loginView').hidden = false;
  $('appView').hidden = true;
}

function showApp(user) {
  currentUser = user;
  $('userNameLabel').textContent = user.name;
  $('userRoleLabel').textContent = user.role || 'Membre VIP';
  const av = $('userAvatar');
  av.textContent = user.name.charAt(0).toUpperCase();
  av.className = `avatar ${user.username === 'soumaya' ? 'avatar-rose' : 'avatar-blue'}`;
  $('loginView').hidden = true;
  $('appView').hidden = false;
}

async function checkSession() {
  try {
    const res = await fetch('/api/auth/me');
    if (res.ok) {
      const data = await res.json();
      if (data.authenticated && data.user) {
        showApp(data.user);
        await loadCatalog();
        return;
      }
    }
  } catch {}
  showLogin();
}

async function loadCatalog() {
  const res = await fetch('/api/videos');
  if (res.status === 401) {
    showLogin();
    return;
  }
  const payload = await res.json();
  allVideos = Array.isArray(payload.data) ? payload.data : [];
  buildCategoryNav();
  renderCatalog();
}

function buildCategoryNav() {
  const nav = $('categoryNav');
  const cats = [...new Set(allVideos.map((v) => v.category).filter(Boolean))];
  nav.innerHTML = '';

  const addBtn = (label, value) => {
    const btn = document.createElement('button');
    btn.className = `nav-btn ${activeCategory === value ? 'active' : ''}`;
    btn.textContent = label;
    btn.onclick = () => {
      activeCategory = value;
      buildCategoryNav();
      renderCatalog();
    };
    nav.appendChild(btn);
  };

  addBtn('Accueil', 'all');
  addBtn('Ma Liste', '__favorites__');
  cats.forEach((c) => addBtn(c, c));
}

function setHero(video) {
  featuredVideo = video;
  if (!video) {
    $('heroTitle').textContent = 'Catalogue prêt';
    $('heroDesc').textContent = 'Aucune vidéo publiée pour le moment.';
    $('heroPlayBtn').disabled = true;
    $('heroResumeBadge').hidden = true;
    return;
  }
  $('heroPlayBtn').disabled = false;
  $('heroTitle').textContent = video.title || 'Sans titre';
  $('heroDesc').textContent = video.description || 'Disponible en streaming adaptatif 1080p / 720p / 480p.';
  $('heroCategory').textContent = video.category || 'Vidéo';
  $('heroDuration').textContent = `${formatDuration(video.duration)} • HLS & DASH`;
  if (video.thumbnail_url) {
    $('heroBg').style.backgroundImage = `url("${video.thumbnail_url}")`;
  }

  const prog = getVideoProgress(video.id);
  const badge = $('heroResumeBadge');
  if (prog && prog.time > 5) {
    badge.textContent = `Reprendre à ${formatClock(prog.time)}`;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
  syncFavButtons(video.id);
}

function createVideoCard(v) {
  const card = document.createElement('article');
  card.className = 'video-card';
  const prog = getVideoProgress(v.id);
  const pct =
    prog && prog.duration > 0
      ? Math.min(100, Math.round((prog.time / prog.duration) * 100))
      : prog && prog.time > 5
      ? 35
      : 0;
  const isFav = getFavorites().includes(v.id);

  card.innerHTML = `
    <div class="thumb-box">
      <img src="${v.thumbnail_url || ''}" alt="${(v.title || '').replace(/"/g, '&quot;')}" loading="lazy" />
      <span class="quality-pill">1080p HD</span>
      <span class="duration-pill">${formatDuration(v.duration)}</span>
      <div class="thumb-overlay">
        <div class="play-circle">Lire</div>
      </div>
      ${pct > 0 ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` : ''}
    </div>
    <div class="card-body">
      <div class="card-cat">${v.category || 'Streaming'}</div>
      <h4 class="card-title">${v.title || 'Vidéo'}</h4>
      <p class="card-desc">${v.description || 'Lecture instantanée sans coupure.'}</p>
      <div class="card-actions-row">
        <span class="resume-hint">${prog && prog.time > 5 ? `Reprise ${formatClock(prog.time)}` : 'Prêt'}</span>
        <button type="button" class="fav-mini-btn ${isFav ? 'saved' : ''}">${isFav ? '✓ Liste' : '＋ Liste'}</button>
      </div>
    </div>
  `;

  card.querySelector('.fav-mini-btn').addEventListener('click', (ev) => {
    ev.stopPropagation();
    toggleFavorite(v.id);
  });

  card.onclick = () => openPlayer(v);
  return card;
}

function renderShelf(title, items, container) {
  if (!items.length) return;
  const shelf = document.createElement('div');
  shelf.innerHTML = `
    <div class="shelf-header">
      <h3 class="shelf-title">${title}</h3>
      <span class="shelf-count">${items.length} programme${items.length > 1 ? 's' : ''}</span>
    </div>
    <div class="cards-grid"></div>
  `;
  const grid = shelf.querySelector('.cards-grid');
  items.forEach((v) => grid.appendChild(createVideoCard(v)));
  container.appendChild(shelf);
}

function renderCatalog() {
  const q = searchQuery.trim().toLowerCase();
  const favIds = new Set(getFavorites());
  const progressMap = getWatchProgressMap();

  const matchesSearch = (v) =>
    !q ||
    (v.title || '').toLowerCase().includes(q) ||
    (v.description || '').toLowerCase().includes(q) ||
    (v.category || '').toLowerCase().includes(q);

  const filtered = allVideos.filter((v) => {
    const matchCat =
      activeCategory === 'all' ||
      (activeCategory === '__favorites__' ? favIds.has(v.id) : v.category === activeCategory);
    return matchCat && matchesSearch(v);
  });

  const continueWatching = allVideos
    .filter((v) => (progressMap[v.id]?.time || 0) > 5 && matchesSearch(v))
    .sort((a, b) => (progressMap[b.id]?.updatedAt || 0) - (progressMap[a.id]?.updatedAt || 0));

  const favoritesList = allVideos.filter((v) => favIds.has(v.id) && matchesSearch(v));

  setHero(continueWatching[0] || filtered[0] || allVideos[0] || null);

  const container = $('catalogContainer');
  container.innerHTML = '';

  if (activeCategory === 'all' && !q) {
    renderShelf('Reprendre la lecture', continueWatching, container);
    renderShelf('Ma Liste', favoritesList, container);
    renderShelf('Tout le catalogue', allVideos, container);
    return;
  }

  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state">Aucune vidéo ne correspond à votre sélection.</div>`;
    return;
  }

  const label =
    activeCategory === '__favorites__'
      ? 'Ma Liste'
      : activeCategory === 'all'
      ? 'Résultats de recherche'
      : activeCategory;
  renderShelf(label, filtered, container);
}

function setupSubtitles(video) {
  const select = $('subtitleSelect');
  const videoEl = $('videoEl');
  [...videoEl.querySelectorAll('track')].forEach((t) => t.remove());
  select.innerHTML = '<option value="off">Sous-titres : Désactivés</option>';

  const tracks = Array.isArray(video?.subtitles) ? video.subtitles : [];
  tracks.forEach((tr, i) => {
    if (!tr.url) return;
    const trackEl = document.createElement('track');
    trackEl.kind = 'subtitles';
    trackEl.label = tr.label || tr.srclang || `Piste ${i + 1}`;
    trackEl.srclang = tr.srclang || 'fr';
    trackEl.src = tr.url;
    videoEl.appendChild(trackEl);

    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = `CC : ${trackEl.label}`;
    select.appendChild(opt);
  });

  if (customBlobVttUrl) {
    const trackEl = document.createElement('track');
    trackEl.kind = 'subtitles';
    trackEl.label = 'Fichier .vtt local';
    trackEl.srclang = 'fr';
    trackEl.src = customBlobVttUrl;
    trackEl.default = true;
    videoEl.appendChild(trackEl);

    const opt = document.createElement('option');
    opt.value = 'custom';
    opt.textContent = 'CC : Fichier .vtt local';
    opt.selected = true;
    select.appendChild(opt);
    applySubtitleSelection('custom');
  } else {
    applySubtitleSelection('off');
  }
}

function applySubtitleSelection(val) {
  const videoEl = $('videoEl');
  const tracks = [...videoEl.textTracks];
  tracks.forEach((t, idx) => {
    const isCustom = val === 'custom' && idx === tracks.length - 1;
    const isMatch = String(idx) === val || isCustom;
    t.mode = isMatch ? 'showing' : 'disabled';
  });
}

function destroyStreamers() {
  if (progressTimer) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
  if (hlsInstance) {
    hlsInstance.destroy();
    hlsInstance = null;
  }
  if (dashInstance) {
    dashInstance.reset();
    dashInstance = null;
  }
  const video = $('videoEl');
  video.pause();
  video.removeAttribute('src');
  video.load();
}

function openPlayer(video) {
  activeVideo = video;
  $('playerTitle').textContent = video.title || 'Lecture';
  $('playerBadge').textContent = video.category || 'Streaming HD';
  $('playerDescription').textContent = video.description || '';
  syncFavButtons(video.id);
  $('playerModal').hidden = false;
  startStream(activeProtocol);

  const videoEl = $('videoEl');
  const prog = getVideoProgress(video.id);
  if (prog && prog.time > 5) {
    const seekOnce = () => {
      if (Math.abs((videoEl.currentTime || 0) - prog.time) > 2) {
        videoEl.currentTime = prog.time;
      }
      $('streamStats').textContent = `Reprise automatique à ${formatClock(prog.time)}`;
      videoEl.removeEventListener('loadedmetadata', seekOnce);
    };
    videoEl.addEventListener('loadedmetadata', seekOnce);
  }

  progressTimer = setInterval(() => {
    if (activeVideo && !videoEl.paused && videoEl.currentTime > 5) {
      saveVideoProgress(activeVideo.id, videoEl.currentTime, videoEl.duration);
    }
  }, 4000);
}

function closePlayer() {
  if (activeVideo) {
    const videoEl = $('videoEl');
    saveVideoProgress(activeVideo.id, videoEl.currentTime, videoEl.duration);
  }
  destroyStreamers();
  $('playerModal').hidden = true;
  activeVideo = null;
  renderCatalog();
}

function startStream(protocol) {
  if (!activeVideo) return;
  activeProtocol = protocol;
  $('btnHls').classList.toggle('active', protocol === 'hls');
  $('btnDash').classList.toggle('active', protocol === 'dash');

  if (hlsInstance) {
    hlsInstance.destroy();
    hlsInstance = null;
  }
  if (dashInstance) {
    dashInstance.reset();
    dashInstance = null;
  }

  const video = $('videoEl');
  const qSelect = $('qualitySelect');
  qSelect.innerHTML = '<option value="-1">Qualité : Auto</option>';
  setupSubtitles(activeVideo);

  if (protocol === 'hls') {
    const src = activeVideo.hls_url;
    if (window.Hls && Hls.isSupported()) {
      hlsInstance = new Hls({ enableWorker: true, lowLatencyMode: false });
      hlsInstance.loadSource(src);
      hlsInstance.attachMedia(video);
      hlsInstance.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        data.levels.forEach((lvl, idx) => {
          const opt = document.createElement('option');
          opt.value = String(idx);
          opt.textContent = `${lvl.height}p (${Math.round(lvl.bitrate / 1000)} kbps)`;
          qSelect.appendChild(opt);
        });
        $('streamStats').textContent = `HLS actif • ${data.levels.length} qualités`;
        video.play().catch(() => {});
      });
      hlsInstance.on(Hls.Events.LEVEL_SWITCHED, (_, data) => {
        const lvl = hlsInstance.levels[data.level];
        if (lvl) $('streamStats').textContent = `HLS • ${lvl.height}p`;
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
      $('streamStats').textContent = 'HLS natif Safari/iOS';
      video.play().catch(() => {});
    }
  } else {
    const src = activeVideo.dash_url;
    if (window.dashjs) {
      dashInstance = dashjs.MediaPlayer().create();
      dashInstance.initialize(video, src, true);
      $('streamStats').textContent = 'MPEG-DASH actif';
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.profile-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.profile-chip').forEach((c) => c.classList.remove('selected'));
      chip.classList.add('selected');
      $('usernameInput').value = chip.dataset.user;
      $('passwordInput').focus();
    });
  });

  $('togglePwdBtn').addEventListener('click', () => {
    const inp = $('passwordInput');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('loginError');
    const btn = $('loginSubmitBtn');
    errBox.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Connexion...';

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: $('usernameInput').value,
          password: $('passwordInput').value,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        errBox.textContent = data.error || 'Échec de connexion.';
        errBox.hidden = false;
      } else {
        showApp(data.user);
        await loadCatalog();
      }
    } catch {
      errBox.textContent = 'Impossible de joindre le serveur.';
      errBox.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Accéder au catalogue';
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    closePlayer();
    showLogin();
  });

  $('searchInput').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderCatalog();
  });

  $('heroPlayBtn').addEventListener('click', () => {
    if (featuredVideo) openPlayer(featuredVideo);
  });

  $('heroFavBtn').addEventListener('click', () => {
    if (featuredVideo) toggleFavorite(featuredVideo.id);
  });

  $('playerFavBtn').addEventListener('click', () => {
    if (activeVideo) toggleFavorite(activeVideo.id);
  });

  $('subtitleSelect').addEventListener('change', (e) => {
    applySubtitleSelection(e.target.value);
  });

  $('vttFileInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (customBlobVttUrl) URL.revokeObjectURL(customBlobVttUrl);
    customBlobVttUrl = URL.createObjectURL(file);
    if (activeVideo) setupSubtitles(activeVideo);
  });

  $('btnHls').addEventListener('click', () => startStream('hls'));
  $('btnDash').addEventListener('click', () => startStream('dash'));
  $('qualitySelect').addEventListener('change', (e) => {
    const val = Number(e.target.value);
    if (hlsInstance) hlsInstance.currentLevel = val;
  });

  $('closePlayerBtn').addEventListener('click', closePlayer);
  $('closePlayerBackdrop').addEventListener('click', closePlayer);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('playerModal').hidden) closePlayer();
  });

  checkSession();
});