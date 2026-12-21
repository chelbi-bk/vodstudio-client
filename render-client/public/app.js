const $ = (id) => document.getElementById(id);
const USAGE_M = { editorial: 1.0, institutional: 0.85, digital: 1.25, broadcast: 2.0, cinema: 2.5 };
const TERR_M = { tunisia: 0.7, mena: 1.0, europe: 1.2, world: 1.6 };

let currentUser = null;
let allArchives = [];
let allThemes = [];
let activeArchive = null;
let hlsInstance = null;

function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtTC(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function syncUserUI() {
  const logged = Boolean(currentUser);
  const badge = $('sessionStatusBadge');
  badge.className = logged ? 'session-pill connected' : 'session-pill guest';
  badge.textContent = logged ? `${currentUser.name || currentUser.username}` : 'Visiteur (Extraits 30s)';
  $('openLoginBtn').hidden = logged;
  $('logoutBtn').hidden = !logged;
  $('myOrdersBtn').hidden = !logged;
  $('adminPanelLink').hidden = !(logged && currentUser.role === 'admin');
  $('heroLoginCta').hidden = logged;
}

function populateThemes() {
  const sel = $('themeSelect');
  const set = new Set([...allThemes, ...allArchives.map((a) => a.category).filter(Boolean)]);
  const prev = sel.value || 'all';
  sel.innerHTML = '<option value="all">Tous les thèmes</option>' +
    Array.from(set).sort().map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  sel.value = set.has(prev) ? prev : 'all';
}

function renderHero() {
  const first = allArchives[0];
  if (!first) {
    $('heroPlayBtn').hidden = true;
    return;
  }
  $('heroRef').textContent = `${first.id} • ${first.year}`;
  $('heroSpecs').textContent = `${first.width}×${first.height} • ${first.aspect_ratio || 'HD'} • ${fmtTC(first.duration)}`;
  $('heroTitle').textContent = first.title;
  $('heroDesc').textContent = first.description || 'Archive officielle certifiée de la Télévision Tunisienne.';
  if (first.thumbnail_url) $('heroBg').style.backgroundImage = `url("${first.thumbnail_url.replace(/"/g, '')}")`;
  $('heroPlayBtn').hidden = false;
  $('heroPlayBtn').onclick = () => openArchiveModal(first);
}

function renderCatalog() {
  const wrap = $('catalogContainer');
  const q = ($('searchInput').value || '').trim().toLowerCase();
  const theme = $('themeSelect').value;
  const dec = $('decadeSelect').value;
  const col = $('colorSelect').value;

  const list = allArchives.filter((a) => {
    if (theme !== 'all' && a.category !== theme) return false;
    if (col !== 'all' && a.color_mode !== col) return false;
    if (dec !== 'all') {
      const [minY, maxY] = dec.split('-').map(Number);
      if (a.year < minY || a.year > maxY) return false;
    }
    if (q) {
      const hay = `${a.id} ${a.title} ${a.description} ${a.category} ${a.year}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (!list.length) {
    wrap.innerHTML = '<div class="empty-state">Aucune archive publiée ne correspond à vos critères pour le moment.</div>';
    return;
  }

  const grouped = new Map();
  list.forEach((a) => {
    const k = a.category || 'Archives 1966';
    if (!grouped.has(k)) grouped.set(k, []);
    grouped.get(k).push(a);
  });

  wrap.innerHTML = '';
  grouped.forEach((items, cat) => {
    const sec = document.createElement('div');
    sec.className = 'shelf';
    sec.innerHTML = `<h2 class="shelf-title">${esc(cat)} (${items.length})</h2><div class="shelf-row"></div>`;
    const row = sec.querySelector('.shelf-row');

    items.forEach((a) => {
      const card = document.createElement('article');
      card.className = 'vod-card';
      card.innerHTML = `
        <div class="card-poster">
          ${a.thumbnail_url ? `<img src="${esc(a.thumbnail_url)}" alt="${esc(a.title)}" loading="lazy" />` : ''}
          <span class="quality-pill">${currentUser ? 'PROXY COMPLET' : 'EXTRAIT 30S'}</span>
          <span class="price-pill">dès ${esc(a.min_license_eur)} €</span>
          <span class="duration-pill">${esc(fmtTC(a.duration))}</span>
        </div>
        <div class="card-body">
          <div class="card-ref">${esc(a.id)} • ${esc(a.year)} • ${a.color_mode === 'bw' ? 'N&B' : 'Couleur'}</div>
          <h3 class="card-title">${esc(a.title)}</h3>
          <div class="card-specs">${esc(a.width)}×${esc(a.height)} • ${esc(a.aspect_ratio || '')} • ${esc(a.price_per_sec_eur)} €/sec</div>
          <div class="card-actions-row">
            <button type="button" class="btn-secondary btn-compact" data-open>Visionner</button>
            <button type="button" class="btn-buy btn-compact" data-open>Licence &amp; IN/OUT</button>
          </div>
        </div>
      `;
      card.querySelectorAll('.card-poster, .card-title, [data-open]').forEach((el) => {
        el.addEventListener('click', () => openArchiveModal(a));
      });
      row.appendChild(card);
    });
    wrap.appendChild(sec);
  });
}

function updateCalculatedPrice() {
  if (!activeArchive) return;
  const maxD = Number(activeArchive.duration || 30);
  const inS = Math.max(0, Math.min(Number($('licIn').value || 0), maxD));
  const outS = Math.max(inS + 1, Math.min(Number($('licOut').value || maxD), maxD));
  const dur = Math.max(5, outS - inS);
  const rate = Number(activeArchive.price_per_sec_eur || 5);
  const minP = Number(activeArchive.min_license_eur || 150);
  const u = USAGE_M[$('licUsage').value] || 1;
  const t = TERR_M[$('licTerritory').value] || 1;
  const total = Math.round(Math.max(minP, dur * rate) * u * t);
  $('licDurationTxt').textContent = `${Math.round(dur)} s (${fmtTC(inS)} → ${fmtTC(outS)})`;
  $('licPriceTxt').textContent = `${total} €`;
}

function stopPlayer() {
  if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
  const v = $('videoEl');
  v.pause();
  v.removeAttribute('src');
  v.load();
}

function openArchiveModal(a) {
  activeArchive = a;
  stopPlayer();
  $('playerModal').classList.remove('is-minimized');
  $('minimizePlayerBtn').textContent = '─';
  $('playerMetaLine').textContent = `${a.id} • ${a.year} • ${a.width}×${a.height} • ${a.codec || 'H.264'}`;
  $('playerTitle').textContent = a.title;
  $('playerDescription').textContent = a.description || '';
  $('licIn').value = 0;
  $('licOut').value = Math.round(a.duration || 30);
  $('licOrg').value = currentUser?.organization || '';
  $('licFeedback').hidden = true;
  $('licError').hidden = true;
  updateCalculatedPrice();

  const video = $('videoEl');
  if (currentUser && a.proxy_hls_url) {
    $('streamNote').textContent = 'Proxy complet watermarké (HLS) — utilisez IN / OUT pour sélectionner vos secondes exactes.';
    if (window.Hls && Hls.isSupported()) {
      hlsInstance = new Hls();
      hlsInstance.loadSource(a.proxy_hls_url);
      hlsInstance.attachMedia(video);
    } else {
      video.src = a.proxy_hls_url;
    }
  } else {
    $('streamNote').textContent = 'Extrait public physique de 30 secondes. Connectez-vous pour accéder au proxy complet.';
    video.src = a.preview_30s_url || '';
  }

  $('playerModal').hidden = false;
}

function closeArchiveModal() {
  stopPlayer();
  activeArchive = null;
  $('playerModal').hidden = true;
}

async function loadData() {
  const [meR, thR, vidR] = await Promise.all([
    fetch('/api/auth/me', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
    fetch('/api/themes', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ themes: [] })),
    fetch('/api/videos', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ data: [] }))
  ]);
  currentUser = meR.authenticated ? meR.user : null;
  allThemes = thR.themes || [];
  allArchives = vidR.data || [];
  syncUserUI();
  populateThemes();
  renderHero();
  renderCatalog();
}

async function openClientOrders() {
  const res = await fetch('/api/my-orders', { cache: 'no-store' });
  const data = await res.json();
  const tbody = $('clientOrdersBody');
  const orders = data.orders || [];
  if (!orders.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:1.5rem;">Aucune demande de licence enregistrée.</td></tr>';
  } else {
    tbody.innerHTML = orders.map((o) => `
      <tr>
        <td><code>${esc(o.id)}</code></td>
        <td><strong>${esc(o.archive_title)}</strong><br><small>${esc(o.archive_id)}</small></td>
        <td>${esc(fmtTC(o.in_sec))} → ${esc(fmtTC(o.out_sec))} (${esc(Math.round(o.clip_duration_sec))}s)</td>
        <td>${esc(o.usage_type)} / ${esc(o.territory)}</td>
        <td><strong>${esc(o.price_eur)} €</strong></td>
        <td>
          ${o.status === 'approved' && o.download_token
            ? `<a href="/api/downloads/${encodeURIComponent(o.download_token)}" class="btn-buy btn-compact">Télécharger Master (${o.download_count}/${o.max_downloads})</a>`
            : `<span class="badge ${o.status === 'rejected' ? 'badge-err' : 'badge-warn'}">${esc(o.status)}</span>`
          }
        </td>
      </tr>
    `).join('');
  }
  $('ordersModal').hidden = false;
}

window.addEventListener('DOMContentLoaded', () => {
  $('searchInput').addEventListener('input', renderCatalog);
  $('themeSelect').addEventListener('change', renderCatalog);
  $('decadeSelect').addEventListener('change', renderCatalog);
  $('colorSelect').addEventListener('change', renderCatalog);

  $('logoHomeLink').addEventListener('click', (e) => {
    e.preventDefault();
    $('searchInput').value = '';
    $('themeSelect').value = 'all';
    $('decadeSelect').value = 'all';
    $('colorSelect').value = 'all';
    renderCatalog();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Lecteur + IN/OUT
  $('videoEl').addEventListener('timeupdate', () => {
    $('liveTimecode').textContent = `TC ${fmtTC($('videoEl').currentTime)}`;
  });
  $('markInBtn').addEventListener('click', () => { $('licIn').value = Math.floor($('videoEl').currentTime); updateCalculatedPrice(); });
  $('markOutBtn').addEventListener('click', () => { $('licOut').value = Math.ceil($('videoEl').currentTime); updateCalculatedPrice(); });
  $('resetMarksBtn').addEventListener('click', () => {
    $('licIn').value = 0;
    $('licOut').value = Math.round(activeArchive?.duration || 30);
    updateCalculatedPrice();
  });
  ['licIn', 'licOut', 'licUsage', 'licTerritory'].forEach((id) => $(id).addEventListener('input', updateCalculatedPrice));

  $('minimizePlayerBtn').addEventListener('click', () => {
    const min = $('playerModal').classList.toggle('is-minimized');
    $('minimizePlayerBtn').textContent = min ? '▢' : '─';
  });
  $('closePlayerBtn').addEventListener('click', closeArchiveModal);
  $('closePlayerBackdrop').addEventListener('click', closeArchiveModal);

  $('licenseForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('licError').hidden = true;
    $('licFeedback').hidden = true;
    if (!currentUser) {
      $('loginModal').hidden = false;
      return;
    }
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        archiveId: activeArchive.id,
        inSec: Number($('licIn').value),
        outSec: Number($('licOut').value),
        usageType: $('licUsage').value,
        territory: $('licTerritory').value,
        organization: $('licOrg').value
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      $('licError').textContent = data.error || 'Erreur commande.';
      $('licError').hidden = false;
    } else {
      $('licFeedback').textContent = `Demande ${data.order.id} enregistrée (${data.order.price_eur} €). Suivez la livraison dans "Mes Licences".`;
      $('licFeedback').hidden = false;
    }
  });

  // Auth modal
  const openAuth = (tab = 'login') => {
    $('loginModal').hidden = false;
    const isReg = tab === 'register';
    $('tabLoginBtn').classList.toggle('active', !isReg);
    $('tabRegisterBtn').classList.toggle('active', isReg);
    $('loginForm').hidden = isReg;
    $('registerForm').hidden = !isReg;
  };
  $('openLoginBtn').addEventListener('click', () => openAuth('login'));
  $('heroLoginCta').addEventListener('click', () => openAuth('register'));
  $('tabLoginBtn').addEventListener('click', () => openAuth('login'));
  $('tabRegisterBtn').addEventListener('click', () => openAuth('register'));
  $('closeLoginBtn').addEventListener('click', () => { $('loginModal').hidden = true; });
  $('closeLoginBackdrop').addEventListener('click', () => { $('loginModal').hidden = true; });

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginError').hidden = true;
    $('resendVerifyBtn').hidden = true;
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('loginEmail').value.trim(), password: $('loginPwd').value })
    });
    const data = await res.json();
    if (!res.ok || !data.authenticated) {
      $('loginError').textContent = data.error || 'Connexion refusée.';
      $('loginError').hidden = false;
      if (res.status === 403) $('resendVerifyBtn').hidden = false;
      return;
    }
    if (data.user?.role === 'admin') {
      window.location.href = '/admin';
      return;
    }
    $('loginModal').hidden = true;
    $('loginForm').reset();
    await loadData();
  });

  $('resendVerifyBtn').addEventListener('click', async () => {
    await fetch('/api/auth/resend-verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('loginEmail').value.trim() })
    });
    $('loginError').textContent = 'Nouvel email de confirmation envoyé.';
  });

  $('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('regErr').hidden = true;
    $('regOk').hidden = true;
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: $('regName').value.trim(),
        email: $('regEmail').value.trim(),
        organization: $('regOrg').value.trim(),
        password: $('regPwd').value
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      $('regErr').textContent = data.error || 'Erreur inscription.';
      $('regErr').hidden = false;
    } else {
      $('regOk').textContent = data.message;
      $('regOk').hidden = false;
      $('registerForm').reset();
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    await loadData();
  });

  $('myOrdersBtn').addEventListener('click', openClientOrders);
  $('closeOrdersBtn').addEventListener('click', () => { $('ordersModal').hidden = true; });
  $('closeOrdersBackdrop').addEventListener('click', () => { $('ordersModal').hidden = true; });

  loadData();
});