const $ = (id) => document.getElementById(id);
let pollTimer = null;

function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function statusBadge(st) {
  if (['PUBLISHED', 'DONE', 'approved'].includes(st)) return `<span class="badge badge-ok">${esc(st)}</span>`;
  if (['FAILED', 'SUSPENDED', 'rejected'].includes(st)) return `<span class="badge badge-err">${esc(st)}</span>`;
  return `<span class="badge badge-warn">${esc(st)}</span>`;
}

async function loadOverview() {
  const res = await fetch('/api/admin/overview', { cache: 'no-store' });
  if (!res.ok) {
    $('adminLoginPanel').hidden = false;
    $('adminApp').hidden = true;
    $('adminLogoutBtn').hidden = true;
    return;
  }
  const d = await res.json();
  $('adminLoginPanel').hidden = true;
  $('adminApp').hidden = false;
  $('adminLogoutBtn').hidden = false;

  $('sysStrip').innerHTML = `
    <span class="badge ${d.system.dbMode === 'postgresql' ? 'badge-ok' : 'badge-warn'}">Base: ${esc(d.system.dbMode)}</span>
    <span class="badge ${d.system.storageMode === 'supabase-storage' ? 'badge-ok' : 'badge-warn'}">Stockage: ${esc(d.system.storageMode)}</span>
    <span class="badge badge-ok">FFmpeg: Actif</span>
    <span class="badge badge-neutral">Géo-blocage: ${esc((d.system.blockedCountries || []).join(', '))}</span>
    <span class="badge badge-ok">Politique: Zéro-Suppression</span>
  `;

  $('themesDatalist').innerHTML = (d.themes || []).map((t) => `<option value="${esc(t)}"></option>`).join('');
  $('cntArchives').textContent = (d.archives || []).length;
  $('cntOrders').textContent = (d.orders || []).length;

  // Jobs
  const jobs = d.jobs || [];
  $('jobsTbody').innerHTML = jobs.length
    ? jobs.map((j) => `
      <tr>
        <td><code>${esc(j.id)}</code><br><small>${esc(j.archive_id)}</small></td>
        <td>${statusBadge(j.stage)}</td>
        <td style="min-width:110px;">${esc(j.progress)} %<div class="prog-track"><div class="prog-bar" style="width:${Number(j.progress || 0)}%"></div></div></td>
        <td><small>${esc(j.error_msg || j.log_output || '')}</small></td>
      </tr>`).join('')
    : '<tr><td colspan="4" style="text-align:center;color:var(--muted);">Aucun traitement en cours.</td></tr>';

  // Auto-refresh tant qu'un job tourne
  const hasActiveJob = jobs.some((j) => !['DONE', 'FAILED'].includes(j.stage));
  if (hasActiveJob && !pollTimer) pollTimer = setInterval(loadOverview, 3000);
  if (!hasActiveJob && pollTimer) { clearInterval(pollTimer); pollTimer = null; }

  // Catalogue & QC
  const archives = d.archives || [];
  $('archivesTbody').innerHTML = archives.length
    ? archives.map((a) => `
      <tr>
        <td><code>${esc(a.id)}</code><br><strong>${esc(a.title)}</strong><br><small>${esc(a.category)} • ${esc(a.archive_year)}</small></td>
        <td>${a.duration_sec ? `${esc(a.width)}×${esc(a.height)} • ${esc(a.duration_sec)}s • ${esc(a.codec)}` : '<em>En attente FFprobe</em>'}</td>
        <td><code title="${esc(a.master_sha256 || '')}">${esc((a.master_sha256 || '').slice(0, 12))}…</code></td>
        <td>${esc(a.price_per_sec_eur)} €/s<br><small>min ${esc(a.min_license_eur)} €</small></td>
        <td>${statusBadge(a.status)}${a.suspension_reason ? `<br><small>${esc(a.suspension_reason)}</small>` : ''}</td>
        <td>
          <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
            ${a.preview_30s_url ? `<button type="button" class="btn-secondary btn-compact" data-qc="${esc(a.preview_30s_url)}" data-qctitle="${esc(a.title)}">QC 30s</button>` : ''}
            ${['QC_PENDING', 'SUSPENDED'].includes(a.status) ? `<button type="button" class="btn-buy btn-compact" data-pub="${esc(a.id)}">Publier</button>` : ''}
            ${a.status === 'PUBLISHED' ? `<button type="button" class="btn-secondary btn-compact" style="color:var(--danger);border-color:var(--danger);" data-susp="${esc(a.id)}">Suspendre</button>` : ''}
          </div>
        </td>
      </tr>`).join('')
    : '<tr><td colspan="6" style="text-align:center;color:var(--muted);">Aucune archive ingérée. Utilisez l’onglet 1 pour déposer un fichier vidéo Master.</td></tr>';

  $('archivesTbody').querySelectorAll('[data-qc]').forEach((b) => {
    b.addEventListener('click', () => {
      $('qcTitle').textContent = `QC — ${b.dataset.qctitle}`;
      $('qcVideo').src = b.dataset.qc;
      $('qcModal').hidden = false;
    });
  });

  $('archivesTbody').querySelectorAll('[data-pub]').forEach((b) => {
    b.addEventListener('click', async () => {
      const r = await fetch(`/api/admin/archives/${encodeURIComponent(b.dataset.pub)}/publish`, { method: 'POST' });
      const res = await r.json();
      if (!r.ok) alert(res.error || 'Publication refusée');
      loadOverview();
    });
  });

  $('archivesTbody').querySelectorAll('[data-susp]').forEach((b) => {
    b.addEventListener('click', async () => {
      const reason = prompt('Motif obligatoire de suspension (retrait de la vente sans suppression) :');
      if (!reason || reason.trim().length < 5) return;
      await fetch(`/api/admin/archives/${encodeURIComponent(b.dataset.susp)}/suspend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      loadOverview();
    });
  });

  // Commandes
  const orders = d.orders || [];
  $('ordersTbody').innerHTML = orders.length
    ? orders.map((o) => `
      <tr>
        <td><code>${esc(o.id)}</code></td>
        <td><strong>${esc(o.archive_title)}</strong><br><small>${esc(o.archive_id)} • ${esc(o.in_sec)}s → ${esc(o.out_sec)}s</small></td>
        <td>${esc(o.buyer_name)}<br><small>${esc(o.buyer_email)} (${esc(o.organization)})</small></td>
        <td>${esc(o.usage_type)} / ${esc(o.territory)}</td>
        <td><strong>${esc(o.price_eur)} €</strong></td>
        <td>
          ${statusBadge(o.status)}
          ${o.status === 'pending' ? `
            <div style="display:flex;gap:0.3rem;margin-top:0.35rem;">
              <button type="button" class="btn-buy btn-compact" data-app="${esc(o.id)}">Valider &amp; Livrer</button>
              <button type="button" class="btn-secondary btn-compact" data-rej="${esc(o.id)}">Refuser</button>
            </div>` : ''}
        </td>
      </tr>`).join('')
    : '<tr><td colspan="6" style="text-align:center;color:var(--muted);">Aucune commande reçue.</td></tr>';

  $('ordersTbody').querySelectorAll('[data-app]').forEach((b) => {
    b.addEventListener('click', async () => {
      const r = await fetch(`/api/admin/orders/${encodeURIComponent(b.dataset.app)}/approve`, { method: 'POST' });
      const res = await r.json();
      if (r.ok) alert(`Master prêt ! Lien envoyé par email.\n\nLien direct : ${res.downloadUrl}`);
      loadOverview();
    });
  });

  $('ordersTbody').querySelectorAll('[data-rej]').forEach((b) => {
    b.addEventListener('click', async () => {
      const reason = prompt('Motif du refus :') || 'Demande non retenue';
      await fetch(`/api/admin/orders/${encodeURIComponent(b.dataset.rej)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      loadOverview();
    });
  });

  // Users & Audit
  $('usersTbody').innerHTML = (d.users || []).length
    ? d.users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.organization)}</td><td>${u.verified ? '<span class="badge badge-ok">Vérifié</span>' : '<span class="badge badge-warn">En attente</span>'}</td><td><small>${esc(u.created_at)}</small></td></tr>`).join('')
    : '<tr><td colspan="5" style="text-align:center;color:var(--muted);">Aucun compte client.</td></tr>';

  $('auditTbody').innerHTML = (d.audit || []).map((l) => `
    <tr>
      <td><small>${esc(l.created_at)}</small></td>
      <td>${esc(l.actor)}</td>
      <td><code>${esc(l.action)}</code></td>
      <td>${esc(l.entity_type)}:${esc(l.entity_id)}</td>
      <td><small>${esc(typeof l.details === 'string' ? l.details : JSON.stringify(l.details || {}))}</small></td>
    </tr>`).join('');
}

document.querySelectorAll('.mam-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mam-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    ['ingest', 'catalog', 'orders', 'audit'].forEach((t) => {
      $(`tab-${t}`).hidden = btn.dataset.tab !== t;
    });
  });
});

$('adminLoginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('admLoginErr').hidden = true;
  const r = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: $('admUser').value, password: $('admPass').value })
  });
  const d = await r.json();
  if (!r.ok || d?.user?.role !== 'admin') {
    $('admLoginErr').textContent = 'Identifiants administrateur invalides.';
    $('admLoginErr').hidden = false;
    return;
  }
  loadOverview();
});

$('adminLogoutBtn').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  loadOverview();
});

$('ingestForm').addEventListener('submit', (e) => {
  e.preventDefault();
  $('ingErr').hidden = true;
  $('ingOk').hidden = true;
  const file = $('ingFile').files[0];
  if (!file) return;

  const fd = new FormData();
  fd.append('title', $('ingTitle').value.trim());
  fd.append('archive_year', $('ingYear').value);
  fd.append('color_mode', $('ingColor').value);
  fd.append('category', $('ingCat').value.trim());
  fd.append('price_per_sec_eur', $('ingRate').value);
  fd.append('min_license_eur', $('ingMin').value);
  fd.append('description', $('ingDesc').value.trim());
  fd.append('video', file);

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/admin/ingest');
  $('uploadWrap').hidden = false;
  $('ingSubmitBtn').disabled = true;

  xhr.upload.onprogress = (ev) => {
    if (ev.lengthComputable) {
      const pct = Math.round((ev.loaded / ev.total) * 100);
      $('uploadBar').style.width = `${pct}%`;
      $('uploadTxt').textContent = `Upload Master : ${pct} %`;
    }
  };
  xhr.onload = () => {
    $('ingSubmitBtn').disabled = false;
    let data = {};
    try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
    if (xhr.status >= 200 && xhr.status < 300) {
      $('ingOk').textContent = `Archive ${data.archive?.id} ingérée ! Traitement FFprobe / FFmpeg lancé (${data.jobId}).`;
      $('ingOk').hidden = false;
      $('ingestForm').reset();
      $('uploadWrap').hidden = true;
      loadOverview();
    } else {
      $('ingErr').textContent = data.error || `Erreur HTTP ${xhr.status}`;
      $('ingErr').hidden = false;
    }
  };
  xhr.onerror = () => {
    $('ingSubmitBtn').disabled = false;
    $('ingErr').textContent = 'Erreur réseau pendant l’envoi du Master.';
    $('ingErr').hidden = false;
  };
  xhr.send(fd);
});

$('themeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await fetch('/api/admin/themes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: $('newThemeInput').value })
  });
  $('newThemeInput').value = '';
  loadOverview();
});

$('refreshJobsBtn').addEventListener('click', loadOverview);
$('closeQcBtn').addEventListener('click', () => { $('qcVideo').pause(); $('qcModal').hidden = true; });
$('closeQcBackdrop').addEventListener('click', () => { $('qcVideo').pause(); $('qcModal').hidden = true; });

loadOverview();