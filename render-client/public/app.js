let currentUser = null;
let allVideos = [];
let activeTheme = 'all';
let searchQuery = '';
let featuredVideo = null;
let activeVideo = null;
let activeProtocol = 'hls';
let hlsInstance = null;
let dashInstance = null;
let progressTimer = null;
let customBlobVttUrl = null;

const $ = (id) => document.getElementById(id);

function isConnected() {
  return Boolean(currentUser && currentUser.username);
}

function promptLogin(reasonMsg) {
  $('loginContextMsg').textContent =
    reasonMsg || 'Connectez-vous pour accéder à la lecture HD, à Ma Liste et à la reprise automatique.';
  $('loginError').hidden = true;
  $('loginModal').hidden = false;
  $('usernameInput').focus();
}

function getListStorageKey() {
  return `tnvod_mylist_user_${currentUser.username}`;
}

function getProgressStorageKey() {
  return `tnvod_progress_user_${currentUser.username}`;
}

function readListIds() {
  if (!isConnected()) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(getListStorageKey()) || '[]');
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.map((id) => String(id).trim()).filter(Boolean))];
  } catch {
    return [];
  }
}

function writeListIds(ids) {
  if (!isConnected()) return [];
  const clean = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))];
  localStorage.setItem(getListStorageKey(), JSON.stringify(clean));
  return clean;
}

function isInMyList(videoId) {
  if (!isConnected() || !videoId) return false;
  return readListIds().includes(String(videoId));
}

function toggleMyListItem(videoId) {
  if (!isConnected()) {
    promptLogin('Connectez-vous pour enregistrer des programmes dans Ma Liste.');
    return;
  }
  if (!videoId) return;
  const target = String(videoId);
  const current = readListIds();
  const next = current.includes(target)
    ? current.filter((id) => id !== target)
    : [...current, target];
  writeListIds(next);
  syncAllListIndicators();
  renderCatalog();
}

function getWatchProgressMap() {
  if (!isConnected()) return {};
  try {
    return JSON.parse(localStorage.getItem(getProgressStorageKey()) || '{}');
  } catch {
    return {};
  }
}

function getVideoProgress(videoId) {
  if (!isConnected()) return null;
  return getWatchProgressMap()[String(videoId)] || null;
}

function saveVideoProgress(videoId, currentTime, duration) {
  if (!isConnected() || !videoId || !Number.isFinite(currentTime) || currentTime < 5) return;
  const key = String(videoId);
  const map = getWatchProgressMap();
  if (duration > 0 && currentTime / duration >= 0.96) {
    delete map[key];
  } else {
    map[key] = {
      time: Math.floor(currentTime),
      duration: Math.floor(duration || 0),
      updatedAt: Date.now(),
    };
  }
  localStorage.setItem(getProgressStorageKey(), JSON.stringify(map));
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

function syncModeUI() {
  const connected = isConnected();
  document.body.classList.toggle('mode-member', connected);
  document.body.classList.toggle('mode-guest', !connected);

  const badge = $('sessionStatusBadge');
  const loginBtn = $('openLoginBtn');
  const logoutBtn = $('logoutBtn');
  const listCounterBtn = $('headerListBtn');

  if (connected) {
    badge.textContent = currentUser.name || currentUser.username;
    badge.className = 'session-pill connected';
    loginBtn.hidden = true;
    logoutBtn.hidden = false;
    listCounterBtn.classList.remove('locked-feature');
  } else {
    badge.textContent = 'Aperçu';
    badge.className = 'session-pill guest';
    loginBtn.hidden = false;
    logoutBtn.hidden = true;
    listCounterBtn.classList.add('locked-feature');

    if (activeTheme === '__mylist__') {
      activeTheme = 'all';
    }
  }
}

function syncButtonListState(btn, inList) {
  if (!btn) return;
  if (!isConnected()) {
    btn.textContent = '+ Ma Liste (Connexion)';
    btn.classList.remove('active-fav');
    return;
  }
  btn.textContent = inList ? '✓ Dans Ma Liste' : '+ Ma Liste';
  btn.classList.toggle('active-fav', inList);
}

function syncAllListIndicators() {
  const connected = isConnected();
  const ids = readListIds();
  const countEl = $('headerListCount');
  if (countEl) countEl.textContent = connected ? String(ids.length) : '—';

  const headerBtn = $('headerListBtn');
  if (headerBtn) headerBtn.classList.toggle('active', connected && activeTheme === '__mylist__');

  syncButtonListState($('heroFavBtn'), isInMyList(featuredVideo?.id));
  syncButtonListState($('playerFavBtn'), isInMyList(activeVideo?.id));

  document.querySelectorAll('[data-list-toggle-id]').forEach((btn) => {
    const vid = String(btn.dataset.listToggleId);
    const saved = connected && ids.includes(vid);
    btn.textContent = !connected ? 'Connexion' : saved ? '✓ Dans Ma Liste' : '+ Ma Liste';
    btn.classList.toggle('saved', saved);
  });
}

async function refreshSession() {
  try {
    const res = await fetch('/api/auth/me', { cache: 'no-store' });
    const data = await res.json();
    currentUser = data.authenticated && data.user ? data.user : null;
  } catch {
    currentUser = null;
  }
  syncModeUI();
}

async function loadCatalog() {
  const res = await fetch('/api/videos', { cache: 'no-store' });
  const payload = await res.json();
  allVideos = Array.isArray(payload.data)
    ? payload.data.map((v) => ({ ...v, id: String(v.id), category: v.category || 'Sélection Tunisie' }))
    : [];
  buildThemeNav();
  renderCatalog();
  syncAllListIndicators();
}

function buildThemeNav() {
  const nav = $('categoryNav');
  const themes = [...new Set(allVideos.map((v) => v.category).filter(Boolean))];
  nav.innerHTML = '';

  const addBtn = (label, value) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `nav-btn ${activeTheme === value ? 'active' : ''}`;
    btn.textContent = label;
    btn.onclick = () => {
      if (value === '__mylist__' && !isConnected()) {
        promptLogin('Connectez-vous pour consulter votre liste personnelle.');
        return;
      }
      activeTheme = value;
      buildThemeNav();
      renderCatalog();
      syncAllListIndicators();
    };
    nav.appendChild(btn);
  };

  addBtn('Tous les thèmes', 'all');
  if (isConnected()) {
    addBtn('Ma Liste', '__mylist__');
  }
  themes.forEach((t) => addBtn(t, t));
}

function setHero(video) {
  featuredVideo = video;
  if (!video) {
    $('heroTitle').textContent = 'Grille TN•VOD prête';
    $('heroDesc').textContent = 'Aucun programme disponible dans ce filtre.';
    $('heroPlayBtn').textContent = 'Regarder';
    $('heroResumeBadge').hidden = true;
    syncAllListIndicators();
    return;
  }
  $('heroPlayBtn').textContent = isConnected() ? 'Regarder' : 'Regarder l’extrait (30s)';
  $('heroTitle').textContent = video.title || 'Programme';
  $('heroDesc').textContent = video.description || 'Programme disponible en streaming adaptatif HD.';
  $('heroCategory').textContent = video.category || 'Sélection Tunisie';
  $('heroDuration').textContent = `${formatDuration(video.duration)} • HLS & DASH`;
  if (video.thumbnail_url) {
    $('heroBg').style.backgroundImage = `url("${video.thumbnail_url}")`;
  }

  const prog = getVideoProgress(video.id);
  const badge = $('heroResumeBadge');
  if (isConnected() && prog && prog.time > 5) {
    badge.textContent = `Reprendre à ${formatClock(prog.time)}`;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
  syncAllListIndicators();
}

function createVideoCard(v) {
  const card = document.createElement('article');
  const isMystery = Boolean(v.mystery && !isConnected());
  card.className = `video-card${isMystery ? ' is-mystery' : ''}`;
  const connected = isConnected();
  const prog = getVideoProgress(v.id);
  const pct =
    connected && prog && prog.duration > 0
      ? Math.min(100, Math.round((prog.time / prog.duration) * 100))
      : connected && prog && prog.time > 5
      ? 35
      : 0;
  const saved = isInMyList(v.id);

  card.innerHTML = `
    <div class="thumb-box">
      <img src="${v.thumbnail_url || ''}" alt="${(v.title || '').replace(/"/g, '&quot;')}" loading="lazy" />
      <span class="quality-pill">${connected ? 'TN•HD' : isMystery ? 'EXCLUSIF' : 'EXTRAIT'}</span>
      ${v.duration ? `<span class="duration-pill">${formatDuration(v.duration)}</span>` : ''}
      ${
        isMystery
          ? `<div class="mystery-veil"><span class="mystery-tag">Contenu verrouillé</span><span class="mystery-sub">Connectez-vous pour révéler</span></div>`
          : ''
      }
      ${pct > 0 ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` : ''}
    </div>
    <div class="card-body">
      <div class="card-cat">${v.category || 'Sélection Tunisie'}</div>
      <h3 class="card-title">${v.title || 'Programme'}</h3>
      <p class="card-desc">${v.description || 'Diffusion adaptative haute définition.'}</p>
      <div class="card-actions-row">
        <span class="resume-hint">${
          connected && prog && prog.time > 5
            ? `Reprise ${formatClock(prog.time)}`
            : connected
            ? 'Lecture HD'
            : isMystery
            ? 'Réservé aux membres'
            : 'Extrait 30s'
        }</span>
        <button type="button" class="fav-mini-btn ${saved ? 'saved' : ''}" data-list-toggle-id="${v.id}">${
          !connected ? 'Débloquer' : saved ? '✓ Dans Ma Liste' : '+ Ma Liste'
        }</button>
      </div>
    </div>
  `;

  const toggleBtn = card.querySelector('[data-list-toggle-id]');
  toggleBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (!connected) {
      promptLogin('Connectez-vous pour révéler tout le catalogue et gérer Ma Liste.');
      return;
    }
    toggleMyListItem(v.id);
  });

  card.onclick = () => openPlayer(v);
  return card;
}

function renderShelf(title, items, container) {
  if (!items.length) return;
  const shelf = document.createElement('section');
  shelf.innerHTML = `
    <div class="shelf-header">
      <h2 class="shelf-title">${title}</h2>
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
  const connected = isConnected();
  const listIds = readListIds();
  const progressMap = getWatchProgressMap();

  const matchesSearch = (v) =>
    !q ||
    (v.title || '').toLowerCase().includes(q) ||
    (v.description || '').toLowerCase().includes(q) ||
    (v.category || '').toLowerCase().includes(q);

  const byId = new Map(allVideos.map((v) => [String(v.id), v]));
  const myListVideos = connected
    ? listIds.map((id) => byId.get(String(id))).filter((v) => Boolean(v) && matchesSearch(v))
    : [];

  const continueWatching = connected
    ? allVideos
        .filter((v) => (progressMap[String(v.id)]?.time || 0) > 5 && matchesSearch(v))
        .sort((a, b) => (progressMap[String(b.id)]?.updatedAt || 0) - (progressMap[String(a.id)]?.updatedAt || 0))
    : [];

  const container = $('catalogContainer');
  container.innerHTML = '';

  if (activeTheme === '__mylist__' && connected) {
    setHero(myListVideos[0] || allVideos[0] || null);
    if (!myListVideos.length) {
      container.innerHTML = `<div class="empty-state">Votre liste est vide. Cliquez sur <strong>+ Ma Liste</strong> sur un programme pour l'ajouter ici.</div>`;
      return;
    }
    renderShelf('Ma Liste', myListVideos, container);
    return;
  }

  if (activeTheme !== 'all') {
    const themeItems = allVideos.filter((v) => v.category === activeTheme && matchesSearch(v));
    setHero(themeItems[0] || allVideos[0] || null);
    if (!themeItems.length) {
      container.innerHTML = `<div class="empty-state">Aucun programme trouvé dans ce thème.</div>`;
      return;
    }
    renderShelf(activeTheme, themeItems, container);
    return;
  }

  const searchedAll = allVideos.filter(matchesSearch);
  setHero(continueWatching[0] || searchedAll[0] || null);

  if (!searchedAll.length) {
    container.innerHTML = `<div class="empty-state">Aucun programme ne correspond à votre recherche.</div>`;
    return;
  }

  if (!q && connected) {
    renderShelf('Reprendre la lecture', continueWatching, container);
    renderShelf('Ma Liste', myListVideos, container);
  }

  const themes = [...new Set(searchedAll.map((v) => v.category || 'Sélection Tunisie'))];
  themes.forEach((themeName) => {
    const group = searchedAll.filter((v) => (v.category || 'Sélection Tunisie') === themeName);
    renderShelf(themeName, group, container);
  });

  if (!connected) {
    const wall = document.createElement('div');
    wall.className = 'suspense-wall';
    wall.innerHTML = `
      <div class="suspense-wall-copy">
        <h3>Envie de découvrir la suite de la grille TN•VOD ?</h3>
        <p>Vous visualisez actuellement un aperçu limité. Connectez-vous pour révéler tous les programmes cachés, lancer la diffusion HD et enregistrer vos favoris.</p>
      </div>
      <button type="button" class="btn-play" id="wallUnlockBtn">Débloquer tout le catalogue</button>
    `;
    wall.querySelector('#wallUnlockBtn').addEventListener('click', () => {
      promptLogin('Connectez-vous pour débloquer l’intégralité des programmes TN•VOD.');
    });
    container.appendChild(wall);
  }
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
  detachPreviewGuards();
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

let previewGuardHandler = null;
let previewSeekHandler = null;

function detachPreviewGuards() {
  const videoEl = $('videoEl');
  if (previewGuardHandler) {
    videoEl.removeEventListener('timeupdate', previewGuardHandler);
    previewGuardHandler = null;
  }
  if (previewSeekHandler) {
    videoEl.removeEventListener('seeking', previewSeekHandler);
    previewSeekHandler = null;
  }
}

function openPlayer(video) {
  const isGuestPreview = Boolean(!isConnected() && video?.isPreview && (video.hls_url || video.dash_url));

  if (!isConnected() && !isGuestPreview) {
    promptLogin('Ce programme est réservé aux membres. Connectez-vous pour le débloquer.');
    return;
  }
  if (!video.hls_url && !video.dash_url) {
    promptLogin('Connectez-vous pour charger le flux vidéo complet.');
    return;
  }

  detachPreviewGuards();
  activeVideo = video;
  const maxPreviewSec = isGuestPreview ? Number(video.previewLimit || 30) : 0;

  $('playerTitle').textContent = video.title || 'Lecture';
  $('playerBadge').textContent = isGuestPreview
    ? `${video.category || 'Extrait'} • Aperçu ${maxPreviewSec}s`
    : (video.category || 'Sélection Tunisie');
  $('playerDescription').textContent = video.description || '';
  syncAllListIndicators();
  $('playerModal').hidden = false;
  startStream(activeProtocol);

  const videoEl = $('videoEl');

  if (isGuestPreview) {
    videoEl.currentTime = 0;
    previewSeekHandler = () => {
      if (videoEl.currentTime > maxPreviewSec) {
        videoEl.currentTime = maxPreviewSec;
      }
    };
    previewGuardHandler = () => {
      const remaining = Math.max(0, Math.ceil(maxPreviewSec - videoEl.currentTime));
      $('streamStats').textContent = `Extrait gratuit • ${remaining}s restantes`;
      if (videoEl.currentTime >= maxPreviewSec) {
        videoEl.pause();
        closePlayer();
        promptLogin(`Fin de l’extrait de ${maxPreviewSec} secondes. Connectez-vous pour regarder la vidéo complète.`);
      }
    };
    videoEl.addEventListener('seeking', previewSeekHandler);
    videoEl.addEventListener('timeupdate', previewGuardHandler);
    return;
  }

  const prog = getVideoProgress(video.id);
  if (prog && prog.time > 5) {
    const seekOnce = () => {
      if (Math.abs((videoEl.currentTime || 0) - prog.time) > 2) {
        videoEl.currentTime = prog.time;
      }
      $('streamStats').textContent = `Reprise à ${formatClock(prog.time)}`;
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
  if (activeVideo && isConnected()) {
    const videoEl = $('videoEl');
    saveVideoProgress(activeVideo.id, videoEl.currentTime, videoEl.duration);
  }
  destroyStreamers();
  $('playerModal').hidden = true;
  activeVideo = null;
  renderCatalog();
  syncAllListIndicators();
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
    if (window.Hls && Hls.isSupported() && src) {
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
        video.play().catch(() => {
          video.muted = true;
          video.play().catch(() => {});
        });
      });
      hlsInstance.on(Hls.Events.LEVEL_SWITCHED, (_, data) => {
        const lvl = hlsInstance.levels[data.level];
        if (lvl) $('streamStats').textContent = `HLS • ${lvl.height}p`;
      });
      hlsInstance.on(Hls.Events.ERROR, (_, data) => {
        if (data && data.fatal && activeVideo && activeVideo.dash_url) {
          $('streamStats').textContent = 'Bascule vers DASH...';
          startStream('dash');
        } else if (data && data.fatal) {
          $('streamStats').textContent = 'Flux indisponible sur le CDN';
        }
      });
    } else if (activeVideo.dash_url) {
      startStream('dash');
      return;
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
      $('streamStats').textContent = 'HLS natif';
      video.play().catch(() => {});
    }
  } else {
    const src = activeVideo.dash_url;
    if (window.dashjs && src) {
      dashInstance = dashjs.MediaPlayer().create();
      dashInstance.initialize(video, src, true);
      $('streamStats').textContent = 'MPEG-DASH actif';
    } else {
      $('streamStats').textContent = 'Aucun flux DASH disponible';
    }
  }
}

window.addEventListener('DOMContentLoaded', async () => {
  $('openLoginBtn').addEventListener('click', () => promptLogin());
  $('closeLoginBtn').addEventListener('click', () => { $('loginModal').hidden = true; });
  $('closeLoginBackdrop').addEventListener('click', () => { $('loginModal').hidden = true; });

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
        currentUser = data.user;
        $('loginForm').reset();
        $('loginModal').hidden = true;
        syncModeUI();
        await loadCatalog();
      }
    } catch {
      errBox.textContent = 'Erreur réseau.';
      errBox.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Se connecter';
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    currentUser = null;
    activeTheme = 'all';
    closePlayer();
    syncModeUI();
    await loadCatalog();
  });

  $('headerListBtn').addEventListener('click', () => {
    if (!isConnected()) {
      promptLogin('Connectez-vous pour accéder à Ma Liste.');
      return;
    }
    activeTheme = activeTheme === '__mylist__' ? 'all' : '__mylist__';
    buildThemeNav();
    renderCatalog();
    syncAllListIndicators();
  });

  $('searchInput').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderCatalog();
    syncAllListIndicators();
  });

  $('heroPlayBtn').addEventListener('click', () => {
    if (featuredVideo) openPlayer(featuredVideo);
  });

  $('heroFavBtn').addEventListener('click', () => {
    if (featuredVideo) toggleMyListItem(featuredVideo.id);
  });

  $('playerFavBtn').addEventListener('click', () => {
    if (activeVideo) toggleMyListItem(activeVideo.id);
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
    if (e.key === 'Escape') {
      if (!$('playerModal').hidden) closePlayer();
      if (!$('loginModal').hidden) $('loginModal').hidden = true;
    }
  });

  await refreshSession();
  await loadCatalog();
});