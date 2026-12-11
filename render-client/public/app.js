let currentUser = null;
let allVideos = [];
let activeCategory = 'all';
let searchQuery = '';
let featuredVideo = null;
let activeVideo = null;
let activeProtocol = 'hls';
let hlsInstance = null;
let dashInstance = null;

const $ = (id) => document.getElementById(id);

function formatDuration(sec) {
  const s = Number(sec || 0);
  if (!s) return 'HD';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = Math.floor(s % 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(r).padStart(2, '0')}`;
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
  cats.forEach((c) => addBtn(c, c));
}

function setHero(video) {
  featuredVideo = video;
  if (!video) {
    $('heroTitle').textContent = 'Catalogue prêt';
    $('heroDesc').textContent = 'Aucune vidéo publiée pour le moment.';
    $('heroPlayBtn').disabled = true;
    return;
  }
  $('heroPlayBtn').disabled = false;
  $('heroTitle').textContent = video.title || 'Sans titre';
  $('heroDesc').textContent = video.description || 'Disponible en streaming adaptatif 1080p / 720p / 480p.';
  $('heroCategory').textContent = video.category || 'Vidéo';
  $('heroDuration').textContent = `${formatDuration(video.duration)} • Multi-débit`;
  if (video.thumbnail_url) {
    $('heroBg').style.backgroundImage = `url("${video.thumbnail_url}")`;
  }
}

function createVideoCard(v) {
  const card = document.createElement('article');
  card.className = 'video-card';
  card.innerHTML = `
    <div class="thumb-box">
      <img src="${v.thumbnail_url || ''}" alt="${(v.title || '').replace(/"/g, '&quot;')}" loading="lazy" />
      <span class="quality-pill">1080p HD</span>
      <span class="duration-pill">${formatDuration(v.duration)}</span>
      <div class="thumb-overlay">
        <div class="play-circle">▶</div>
      </div>
    </div>
    <div class="card-body">
      <div class="card-cat">${v.category || 'Streaming'}</div>
      <h4 class="card-title">${v.title || 'Vidéo'}</h4>
      <p class="card-desc">${v.description || 'Lecture instantanée sans coupure.'}</p>
    </div>
  `;
  card.onclick = () => openPlayer(v);
  return card;
}

function renderCatalog() {
  const q = searchQuery.trim().toLowerCase();
  const filtered = allVideos.filter((v) => {
    const matchCat = activeCategory === 'all' || v.category === activeCategory;
    const matchQ =
      !q ||
      (v.title || '').toLowerCase().includes(q) ||
      (v.description || '').toLowerCase().includes(q) ||
      (v.category || '').toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  setHero(filtered[0] || allVideos[0] || null);

  const container = $('catalogContainer');
  container.innerHTML = '';

  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state">Aucune vidéo ne correspond à votre recherche.</div>`;
    return;
  }

  const shelf = document.createElement('div');
  shelf.innerHTML = `
    <div class="shelf-header">
      <h3 class="shelf-title">${activeCategory === 'all' ? 'Tout le catalogue' : activeCategory}</h3>
      <span class="shelf-count">${filtered.length} programme${filtered.length > 1 ? 's' : ''}</span>
    </div>
    <div class="cards-grid"></div>
  `;
  const grid = shelf.querySelector('.cards-grid');
  filtered.forEach((v) => grid.appendChild(createVideoCard(v)));
  container.appendChild(shelf);
}

function destroyStreamers() {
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
  $('playerModal').hidden = false;
  startStream(activeProtocol);
}

function closePlayer() {
  destroyStreamers();
  $('playerModal').hidden = true;
  activeVideo = null;
}

function startStream(protocol) {
  if (!activeVideo) return;
  activeProtocol = protocol;
  $('btnHls').classList.toggle('active', protocol === 'hls');
  $('btnDash').classList.toggle('active', protocol === 'dash');

  destroyStreamers();
  const video = $('videoEl');
  const qSelect = $('qualitySelect');
  qSelect.innerHTML = '<option value="-1">Qualité : Auto</option>';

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

  $('heroInfoBtn').addEventListener('click', () => {
    if (featuredVideo) openPlayer(featuredVideo);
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