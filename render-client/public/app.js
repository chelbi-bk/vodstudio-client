const I18N = {
  fr: {
    page_title: "Atelier Flux - Espace Vidéo",
    home_title: "Retour à l'accueil",
    menu_label: "Ouvrir le menu",
    lang_label: "Choix de la langue",
    btn_import: "+ Importer",
    nav_cms: "Catalogue",
    nav_storage: "Archives",
    welcome_kicker: "Espace éditorial & diffusion",
    welcome_title: "Un espace calme pour explorer vos œuvres",
    welcome_text: "Parcourez les titres à votre rythme ou filtrez par thème sans surcharge visuelle.",
    search_placeholder: "Rechercher un titre ou un thème...",
    btn_reset: "Réinitialiser",
    all_themes: "Tout",
    other_theme: "Sélection",
    empty_title: "Aucune œuvre à afficher pour le moment",
    empty_desc: "Ajoutez un fichier vidéo source pour préparer automatiquement les flux de lecture.",
    player_title: "Lecture",
    protocol_title: "Flux",
    player_init: "Préparation du flux...",
    upload_title: "Ajouter une vidéo",
    label_title: "Titre",
    ph_title: "Ex: Carnet de voyage",
    label_category: "Thème",
    ph_category: "Ex: Création, Récit, Terrain",
    label_description: "Note",
    ph_description: "Présentation courte de l'œuvre...",
    label_file: "Fichier vidéo (MP4, MOV, MKV)",
    btn_cancel: "Annuler",
    btn_submit: "Lancer l'envoi"
  },
  en: {
    page_title: "Atelier Flux - Video Space",
    home_title: "Back to home",
    menu_label: "Toggle menu",
    lang_label: "Language selector",
    btn_import: "+ Import",
    nav_cms: "Catalog",
    nav_storage: "Archives",
    welcome_kicker: "Editorial & playback space",
    welcome_title: "A calm space to explore your works",
    welcome_text: "Browse titles at your own pace or filter by topic without visual clutter.",
    search_placeholder: "Search a title or topic...",
    btn_reset: "Reset",
    all_themes: "All",
    other_theme: "Selection",
    empty_title: "No works to display yet",
    empty_desc: "Add a source video file to automatically prepare playback streams.",
    player_title: "Playback",
    protocol_title: "Stream",
    player_init: "Preparing stream...",
    upload_title: "Add a video",
    label_title: "Title",
    ph_title: "Ex: Field notebook",
    label_category: "Topic",
    ph_category: "Ex: Creation, Story, Field",
    label_description: "Note",
    ph_description: "Short note about the work...",
    label_file: "Video file (MP4, MOV, MKV)",
    btn_cancel: "Cancel",
    btn_submit: "Start upload"
  },
  es: {
    page_title: "Atelier Flux - Espacio de Vídeo",
    home_title: "Volver al inicio",
    menu_label: "Abrir menú",
    lang_label: "Selector de idioma",
    btn_import: "+ Importar",
    nav_cms: "Catálogo",
    nav_storage: "Archivos",
    welcome_kicker: "Espacio editorial y reproducción",
    welcome_title: "Un espacio sereno para explorar tus obras",
    welcome_text: "Recorre los títulos a tu ritmo o filtra por tema sin saturación visual.",
    search_placeholder: "Buscar un título o tema...",
    btn_reset: "Restablecer",
    all_themes: "Todo",
    other_theme: "Selección",
    empty_title: "No hay obras para mostrar todavía",
    empty_desc: "Añade un archivo de vídeo original para preparar los flujos de reproducción.",
    player_title: "Reproducción",
    protocol_title: "Flujo",
    player_init: "Preparando flujo...",
    upload_title: "Añadir un vídeo",
    label_title: "Título",
    ph_title: "Ej: Cuaderno de viaje",
    label_category: "Tema",
    ph_category: "Ej: Creación, Relato, Campo",
    label_description: "Nota",
    ph_description: "Presentación breve de la obra...",
    label_file: "Archivo de vídeo (MP4, MOV, MKV)",
    btn_cancel: "Cancelar",
    btn_submit: "Iniciar envío"
  },
  it: {
    page_title: "Atelier Flux - Spazio Video",
    home_title: "Torna alla home",
    menu_label: "Apri menu",
    lang_label: "Selettore lingua",
    btn_import: "+ Importa",
    nav_cms: "Catalogo",
    nav_storage: "Archivi",
    welcome_kicker: "Spazio editoriale e riproduzione",
    welcome_title: "Uno spazio tranquillo per esplorare le tue opere",
    welcome_text: "Sfoglia i titoli con calma o filtra per tema senza sovraccarico visivo.",
    search_placeholder: "Cerca un titolo o un tema...",
    btn_reset: "Reimposta",
    all_themes: "Tutto",
    other_theme: "Selezione",
    empty_title: "Nessuna opera da mostrare al momento",
    empty_desc: "Carica un file video sorgente per preparare automaticamente i flussi.",
    player_title: "Riproduzione",
    protocol_title: "Flusso",
    player_init: "Preparazione flusso...",
    upload_title: "Aggiungi un video",
    label_title: "Titolo",
    ph_title: "Es: Taccuino di viaggio",
    label_category: "Tema",
    ph_category: "Es: Creazione, Racconto, Campo",
    label_description: "Nota",
    ph_description: "Breve presentazione dell'opera...",
    label_file: "File video (MP4, MOV, MKV)",
    btn_cancel: "Annulla",
    btn_submit: "Avvia invio"
  }
};

let currentLang = localStorage.getItem("atelier_flux_lang") || "fr";
if (!I18N[currentLang]) currentLang = "fr";

function t(key) {
  return (I18N[currentLang] && I18N[currentLang][key]) || I18N.fr[key] || key;
}

let allVideos = [];
let activeTheme = "__ALL__";
let searchQuery = "";
let shakaPlayer = null;
let currentVideoItem = null;

function formatDuration(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return "";
  const total = Math.floor(n);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function applyLanguage(lang) {
  currentLang = I18N[lang] ? lang : "fr";
  localStorage.setItem("atelier_flux_lang", currentLang);
  document.documentElement.lang = currentLang;
  document.title = t("page_title");

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.getAttribute("data-i18n"));
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
  });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.setAttribute("title", t(el.getAttribute("data-i18n-title")));
  });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria")));
  });
  document.querySelectorAll("#lang-switcher .lang-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-lang") === currentLang);
  });

  renderThemes();
  renderCatalog();
}

function renderThemes() {
  const wrap = document.getElementById("category-filters");
  if (!wrap) return;
  const rawThemes = Array.from(
    new Set(allVideos.map((v) => (v.category || v.theme || "").trim()).filter(Boolean))
  );
  const themes = ["__ALL__", ...rawThemes];

  wrap.innerHTML = themes
    .map((th) => {
      const label = th === "__ALL__" ? t("all_themes") : th;
      const cls = th === activeTheme ? "theme-pill active" : "theme-pill";
      return `<button type="button" class="${cls}" data-theme="${escapeHtml(th)}">${escapeHtml(label)}</button>`;
    })
    .join("");

  wrap.querySelectorAll(".theme-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTheme = btn.getAttribute("data-theme") || "__ALL__";
      renderThemes();
      renderCatalog();
      syncResetButton();
    });
  });
}

function syncResetButton() {
  const btn = document.getElementById("btn-reset-filters");
  if (!btn) return;
  const isFiltered = activeTheme !== "__ALL__" || searchQuery.trim().length > 0;
  btn.classList.toggle("hidden", !isFiltered);
}

function getStreamUrl(video, protocol) {
  if (!video) return "";
  if (protocol === "dash") return video.dash_url || video.mpd_url || video.hls_url || video.m3u8_url || "";
  return video.hls_url || video.m3u8_url || video.dash_url || video.mpd_url || "";
}

async function openPlayer(video) {
  currentVideoItem = video;
  const modal = document.getElementById("player-modal");
  const titleEl = document.getElementById("player-title");
  const metaEl = document.getElementById("player-meta");
  const descEl = document.getElementById("player-description");
  const statsEl = document.getElementById("player-stats");
  const videoEl = document.getElementById("video-player");
  const protoSelect = document.getElementById("protocol-select");

  titleEl.textContent = video.title || t("player_title");
  const themeLabel = (video.category || video.theme || "").trim();
  const durLabel = formatDuration(video.duration_seconds ?? video.duration);
  metaEl.textContent = [themeLabel, durLabel].filter(Boolean).join(" · ");
  descEl.textContent = video.description || "";
  statsEl.textContent = t("player_init");
  modal.classList.remove("hidden");

  if (!shakaPlayer && window.shaka && window.shaka.Player.isBrowserSupported()) {
    shakaPlayer = new window.shaka.Player(videoEl);
  }

  const chosenProto = protoSelect ? protoSelect.value : "hls";
  let url = getStreamUrl(video, chosenProto);

  try {
    if (shakaPlayer && url) {
      await shakaPlayer.load(url);
      statsEl.textContent = `${chosenProto.toUpperCase()} active`;
    } else if (url) {
      videoEl.src = url;
      await videoEl.play().catch(() => {});
      statsEl.textContent = chosenProto.toUpperCase();
    }
  } catch (err) {
    const fallbackProto = chosenProto === "hls" ? "dash" : "hls";
    const fallbackUrl = getStreamUrl(video, fallbackProto);
    if (shakaPlayer && fallbackUrl && fallbackUrl !== url) {
      try {
        await shakaPlayer.load(fallbackUrl);
        if (protoSelect) protoSelect.value = fallbackProto;
        statsEl.textContent = `${fallbackProto.toUpperCase()}`;
        return;
      } catch (_) {}
    }
    statsEl.textContent = err && err.message ? err.message : "Lecture indisponible";
  }
}

async function closePlayer() {
  const modal = document.getElementById("player-modal");
  const videoEl = document.getElementById("video-player");
  if (shakaPlayer) {
    try { await shakaPlayer.unload(); } catch (_) {}
  }
  if (videoEl) {
    videoEl.pause();
    videoEl.removeAttribute("src");
    videoEl.load();
  }
  currentVideoItem = null;
  modal.classList.add("hidden");
}

function renderCatalog() {
  const grid = document.getElementById("catalog-grid");
  const empty = document.getElementById("empty-state");
  if (!grid || !empty) return;

  const q = searchQuery.trim().toLowerCase();
  const filtered = allVideos.filter((v) => {
    const th = (v.category || v.theme || "").trim();
    const matchTheme = activeTheme === "__ALL__" || th === activeTheme;
    const title = String(v.title || "").toLowerCase();
    const desc = String(v.description || "").toLowerCase();
    const matchSearch = !q || title.includes(q) || desc.includes(q) || th.toLowerCase().includes(q);
    return matchTheme && matchSearch;
  });

  if (filtered.length === 0) {
    grid.innerHTML = "";
    empty.classList.remove("hidden");
    return;
  }

  empty.classList.add("hidden");
  grid.innerHTML = filtered
    .map((v, idx) => {
      const title = escapeHtml(v.title || t("other_theme"));
      const theme = escapeHtml((v.category || v.theme || "").trim());
      const desc = escapeHtml(v.description || "");
      const thumb = v.thumbnail_url || v.poster_url || "";
      const dur = formatDuration(v.duration_seconds ?? v.duration);

      const thumbHtml = thumb
        ? `<img src="${escapeHtml(thumb)}" alt="${title}" loading="lazy" />`
        : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--ink-soft);font-size:0.85rem;">${escapeHtml(t("player_title"))}</div>`;

      const durHtml = dur ? `<span class="duration-tag">${escapeHtml(dur)}</span>` : "";

      return `
        <article class="media-card" data-idx="${idx}">
          <div class="thumb-wrap" data-play="${idx}">
            ${thumbHtml}
            ${durHtml}
          </div>
          <div class="card-body">
            ${theme ? `<div class="card-meta">${theme}</div>` : ""}
            <h3 class="card-title" data-play="${idx}">${title}</h3>
            ${desc ? `<p class="card-desc">${desc}</p>` : ""}
          </div>
        </article>
      `;
    })
    .join("");

  grid.querySelectorAll("[data-play]").forEach((el) => {
    el.addEventListener("click", () => {
      const i = Number(el.getAttribute("data-play"));
      if (filtered[i]) openPlayer(filtered[i]);
    });
  });
}

async function loadCatalog() {
  try {
    const res = await fetch("/api/videos");
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    allVideos = Array.isArray(data) ? data : (data.videos || data.data || []);
  } catch (_) {
    allVideos = [];
  }
  renderThemes();
  renderCatalog();
}

document.addEventListener("DOMContentLoaded", () => {
  const navToggle = document.getElementById("nav-toggle");
  const mainNav = document.getElementById("main-nav");
  if (navToggle && mainNav) {
    navToggle.addEventListener("click", () => {
      const opened = mainNav.classList.toggle("open");
      navToggle.setAttribute("aria-expanded", String(opened));
    });
  }

  const logoHome = document.getElementById("logo-home");
  if (logoHome) {
    logoHome.addEventListener("click", (e) => {
      e.preventDefault();
      activeTheme = "__ALL__";
      searchQuery = "";
      const input = document.getElementById("search-input");
      if (input) input.value = "";
      if (mainNav) mainNav.classList.remove("open");
      syncResetButton();
      renderThemes();
      renderCatalog();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  document.querySelectorAll("#lang-switcher .lang-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyLanguage(btn.getAttribute("data-lang")));
  });

  const searchInput = document.getElementById("search-input");
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value || "";
      renderCatalog();
      syncResetButton();
    });
  }

  const resetBtn = document.getElementById("btn-reset-filters");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      activeTheme = "__ALL__";
      searchQuery = "";
      if (searchInput) searchInput.value = "";
      syncResetButton();
      renderThemes();
      renderCatalog();
    });
  }

  const uploadModal = document.getElementById("upload-modal");
  const openUpload = () => uploadModal && uploadModal.classList.remove("hidden");
  const closeUpload = () => uploadModal && uploadModal.classList.add("hidden");

  document.getElementById("btn-open-upload")?.addEventListener("click", openUpload);
  document.getElementById("btn-empty-upload")?.addEventListener("click", openUpload);
  document.getElementById("btn-close-upload")?.addEventListener("click", closeUpload);
  document.getElementById("btn-cancel-upload")?.addEventListener("click", closeUpload);

  document.getElementById("btn-close-player")?.addEventListener("click", closePlayer);
  document.getElementById("protocol-select")?.addEventListener("change", () => {
    if (currentVideoItem) openPlayer(currentVideoItem);
  });

  const uploadForm = document.getElementById("upload-form");
  if (uploadForm) {
    uploadForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const wrap = document.getElementById("upload-progress-wrap");
      const bar = document.getElementById("upload-progress-bar");
      const txt = document.getElementById("upload-progress-text");
      const submitBtn = document.getElementById("btn-submit-upload");
      const formData = new FormData(uploadForm);

      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/upload");
      if (wrap) wrap.classList.remove("hidden");
      if (submitBtn) submitBtn.disabled = true;

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          const pct = Math.round((ev.loaded / ev.total) * 100);
          if (bar) bar.style.width = pct + "%";
          if (txt) txt.textContent = pct + " %";
        }
      };

      xhr.onload = () => {
        if (submitBtn) submitBtn.disabled = false;
        if (xhr.status >= 200 && xhr.status < 300) {
          uploadForm.reset();
          if (wrap) wrap.classList.add("hidden");
          if (bar) bar.style.width = "0%";
          closeUpload();
          loadCatalog();
        } else if (txt) {
          txt.textContent = "Erreur " + xhr.status;
        }
      };

      xhr.onerror = () => {
        if (submitBtn) submitBtn.disabled = false;
        if (txt) txt.textContent = "Erreur réseau";
      };

      xhr.send(formData);
    });
  }

  applyLanguage(currentLang);
  loadCatalog();
});