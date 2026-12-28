(() => {
  const CATALOG = window.REPRINT_CATALOG;
  if (!CATALOG) {
    console.error("REPRINT_CATALOG not found. Make sure catalog.js is loaded.");
    return;
  }

  const STORAGE_KEY = "modhaus_reprint_gacha_v1";

  function createEmptyGroupState() {
    return {
      totalPulls: 0,
      owned: {},      // { [cardId]: { count: number, firstPulledAt: number } }
      history: [],    // [{ id, isNew, ts }] newest first, max 100
      lastPulls: [],  // [{ id, isNew, countAfter }]
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          artms: Object.assign(createEmptyGroupState(), parsed.artms || {}),
          triples: Object.assign(createEmptyGroupState(), parsed.triples || {}),
        };
      }
    } catch (err) {
      console.warn("Failed to load saved state:", err);
    }
    return {
      artms: createEmptyGroupState(),
      triples: createEmptyGroupState(),
    };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn("Failed to save state:", err);
    }
  }

  // Uniform cryptographically fair random integer in [0, maxExclusive)
  function uniformRandomInt(maxExclusive) {
    if (maxExclusive <= 1) return 0;
    if (window.crypto && window.crypto.getRandomValues) {
      const maxUint32 = 0xffffffff;
      const limit = maxUint32 - ((maxUint32 + 1) % maxExclusive);
      const buf = new Uint32Array(1);
      while (true) {
        window.crypto.getRandomValues(buf);
        if (buf[0] <= limit) return buf[0] % maxExclusive;
      }
    }
    return Math.floor(Math.random() * maxExclusive);
  }

  // Build quick lookup maps
  const cardIndex = { artms: new Map(), triples: new Map() };
  for (const g of ["artms", "triples"]) {
    for (const c of CATALOG[g].cards) {
      cardIndex[g].set(c.id, c);
    }
  }

  // App state
  let state = loadState();
  let currentGroup = "artms";
  let currentView = "gacha";
  let gachaMemberFilter = "ALL";
  let gachaSeasonFilter = "ALL";
  let albumSeasonFilter = "ALL";
  let albumMemberFilter = "ALL";
  let albumStatusFilter = "ALL";
  let albumSearchQuery = "";
  let albumViewMode = "cards"; // "cards" | "grouped"
  let revealLockedPreview = false;
  let fastPull = false;
  let historyCollapsed = false;
  let soundEnabled = true;
  let audioCtx = null;

  function playPullSound(hasNew, count) {
    if (!soundEnabled) return;
    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCtor) return;
      if (!audioCtx) audioCtx = new AudioContextCtor();
      if (audioCtx.state === "suspended") audioCtx.resume();

      const now = audioCtx.currentTime;
      const notes = hasNew
        ? (count > 1 ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880.0])
        : [440.0, 523.25];

      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = hasNew ? "triangle" : "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.055);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.055);
        gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.055 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.055 + 0.22);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.055);
        osc.stop(now + idx * 0.055 + 0.24);
      });
    } catch (_) {
      // Ignore audio autoplay / browser restriction errors
    }
  }

  // DOM Elements
  const $ = (id) => document.getElementById(id);

  const els = {
    btnGroupArtms: $("btn-group-artms"),
    btnGroupTriples: $("btn-group-triples"),
    metaArtms: $("meta-artms"),
    metaTriples: $("meta-triples"),
    tabGacha: $("tab-gacha"),
    tabAlbum: $("tab-album"),
    albumTabBadge: $("album-tab-badge"),
    viewGacha: $("view-gacha"),
    viewAlbum: $("view-album"),
    statTotalPulls: $("stat-total-pulls"),
    statUniqueCards: $("stat-unique-cards"),
    statUniqueTypes: $("stat-unique-types"),
    statPercent: $("stat-percent"),
    statProgressBar: $("stat-progress-bar"),
    heroEyebrow: $("hero-eyebrow"),
    heroTitle: $("hero-title"),
    heroPoolInfo: $("hero-pool-info"),
    memberPillBar: $("member-pill-bar"),
    gachaMemberFilter: $("gacha-member-filter"),
    gachaSeasonFilter: $("gacha-season-filter"),
    toggleFastPull: $("toggle-fast-pull"),
    btnPull1: $("btn-pull-1"),
    btnPull10: $("btn-pull-10"),
    btnPull50: $("btn-pull-50"),
    pullResultsEmpty: $("pull-results-empty"),
    pullResultsGrid: $("pull-results-grid"),
    resultSummaryBadge: $("result-summary-badge"),
    btnOpenAlbumFromGacha: $("btn-open-album-from-gacha"),
    historyList: $("history-list"),
    btnToggleHistory: $("btn-toggle-history"),
    albumSeasonBar: $("album-season-bar"),
    albumMemberFilter: $("album-member-filter"),
    albumStatusFilter: $("album-status-filter"),
    albumSearch: $("album-search"),
    modeCards: $("mode-cards"),
    modeGrouped: $("mode-grouped"),
    toggleRevealLocked: $("toggle-reveal-locked"),
    albumFilterSummary: $("album-filter-summary"),
    albumContainer: $("album-container"),
    btnSound: $("btn-sound"),
    iconSoundOn: $("icon-sound-on"),
    iconSoundOff: $("icon-sound-off"),
    labelSound: $("label-sound"),
    btnShare: $("btn-share"),
    btnReset: $("btn-reset"),
    resetModal: $("reset-modal"),
    resetCurrentGroupName: $("reset-current-group-name"),
    btnResetCurrent: $("btn-reset-current"),
    btnResetAll: $("btn-reset-all"),
    btnResetCancel: $("btn-reset-cancel"),
    cardModal: $("card-modal"),
    modalClose: $("modal-close"),
    modalCardTilt: $("modal-card-tilt"),
    modalCardImg: $("modal-card-img"),
    modalLockedOverlay: $("modal-locked-overlay"),
    modalArtistBadge: $("modal-artist-badge"),
    modalSeasonBadge: $("modal-season-badge"),
    modalNoBadge: $("modal-no-badge"),
    modalCardTitle: $("modal-card-title"),
    modalMember: $("modal-member"),
    modalOwnedCount: $("modal-owned-count"),
    modalFirstPull: $("modal-first-pull"),
    modalProb: $("modal-prob"),
    modalCosmoLink: $("modal-cosmo-link"),
    toast: $("toast"),
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add("hidden");
    }, 2600);
  }

  function getGroupData() {
    return CATALOG[currentGroup];
  }

  function getGroupState() {
    return state[currentGroup];
  }

  function getActiveGachaPool() {
    const cards = getGroupData().cards;
    return cards.filter((c) => {
      if (gachaMemberFilter !== "ALL" && c.member !== gachaMemberFilter) return false;
      if (gachaSeasonFilter !== "ALL" && c.season !== gachaSeasonFilter) return false;
      return true;
    });
  }

  function countUniqueTypesOwned(groupKey) {
    const gs = state[groupKey];
    const ownedTypes = new Set();
    for (const id of Object.keys(gs.owned)) {
      const card = cardIndex[groupKey].get(id);
      if (card) ownedTypes.add(`${card.season}|${card.no}`);
    }
    return ownedTypes.size;
  }

  function formatTimestamp(ts) {
    if (!ts) return "—";
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatMemberLabel(groupKey, member, idx) {
    if (groupKey === "triples") {
      return `S${idx + 1} ${member}`;
    }
    return member;
  }

  function renderMemberPillBar() {
    const data = getGroupData();
    const gs = getGroupState();
    const frag = document.createDocumentFragment();

    const totalOwned = Object.keys(gs.owned).length;
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "member-pill" + (gachaMemberFilter === "ALL" ? " active" : "");
    allBtn.innerHTML = `<span>全部成員</span><span class="mp-cnt">${totalOwned}/${data.cards.length}</span>`;
    allBtn.addEventListener("click", () => {
      gachaMemberFilter = "ALL";
      els.gachaMemberFilter.value = "ALL";
      updateHeaderAndStats();
    });
    frag.appendChild(allBtn);

    data.members.forEach((m, idx) => {
      const mCards = data.cards.filter((c) => c.member === m);
      const mOwned = mCards.filter((c) => Boolean(gs.owned[c.id])).length;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "member-pill" + (gachaMemberFilter === m ? " active" : "");
      btn.innerHTML = `<span>${formatMemberLabel(currentGroup, m, idx)}</span><span class="mp-cnt">${mOwned}/${mCards.length}</span>`;
      btn.addEventListener("click", () => {
        gachaMemberFilter = m;
        els.gachaMemberFilter.value = m;
        updateHeaderAndStats();
      });
      frag.appendChild(btn);
    });

    els.memberPillBar.innerHTML = "";
    els.memberPillBar.appendChild(frag);
  }

  // Populate dropdowns when switching groups
  function populateGroupSelectors() {
    const data = getGroupData();

    // Gacha member selector
    els.gachaMemberFilter.innerHTML = `<option value="ALL">全部成員（全池均等 · ${data.cards.length}張）</option>`;
    data.members.forEach((m, idx) => {
      const count = data.cards.filter((c) => c.member === m).length;
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = `${formatMemberLabel(currentGroup, m, idx)}（${count} 種）`;
      els.gachaMemberFilter.appendChild(opt);
    });
    els.gachaMemberFilter.value = gachaMemberFilter;

    // Gacha season selector
    els.gachaSeasonFilter.innerHTML = `<option value="ALL">全部季別（${data.seasons.length}季）</option>`;
    for (const s of data.seasons) {
      const count = data.cards.filter((c) => c.season === s).length;
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = `${s}（${count} 張）`;
      els.gachaSeasonFilter.appendChild(opt);
    }
    els.gachaSeasonFilter.value = gachaSeasonFilter;

    // Album member selector
    els.albumMemberFilter.innerHTML = `<option value="ALL">全部成員（${data.members.length}人）</option>`;
    data.members.forEach((m, idx) => {
      const count = data.cards.filter((c) => c.member === m).length;
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = `${formatMemberLabel(currentGroup, m, idx)}（${count} 種）`;
      els.albumMemberFilter.appendChild(opt);
    });
    els.albumMemberFilter.value = albumMemberFilter;
  }

  function updateHeaderAndStats() {
    const data = getGroupData();
    const gs = getGroupState();
    const totalCards = data.cards.length;
    const uniqueOwned = Object.keys(gs.owned).length;
    const uniqueTypes = countUniqueTypesOwned(currentGroup);
    const pct = totalCards > 0 ? ((uniqueOwned / totalCards) * 100).toFixed(1) : "0.0";

    els.statTotalPulls.textContent = gs.totalPulls.toLocaleString();
    els.statUniqueCards.textContent = `${uniqueOwned} / ${totalCards}`;
    els.statUniqueTypes.textContent = `${uniqueTypes} / ${data.objektTypeCount}`;
    els.statPercent.textContent = `${pct}%`;
    els.statProgressBar.style.width = `${pct}%`;
    els.albumTabBadge.textContent = `${uniqueOwned} / ${totalCards}`;

    // Hero pool readout
    const pool = getActiveGachaPool();
    const poolTypes = new Set(pool.map((c) => `${c.season}|${c.no}`)).size;
    els.heroEyebrow.textContent = `${data.name} · ${data.title}`;
    els.heroTitle.textContent = `${data.name} Reprint Series 均等機率抽卡機`;

    if (pool.length === 0) {
      els.heroPoolInfo.textContent = "目前篩選條件下沒有符合的卡片，請調整成員或季別條件。";
    } else {
      const probPct = (100 / pool.length).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
      const ownedInPool = pool.filter((c) => Boolean(gs.owned[c.id])).length;
      const poolLabel = gachaMemberFilter === "ALL" ? "全成員池" : `${gachaMemberFilter} 官方卡池`;
      els.heroPoolInfo.textContent = `${poolLabel}共 ${pool.length} 張（已收 ${ownedInPool}/${pool.length} · ${poolTypes} 種編號）｜單張機率完全相同：${probPct}%（1 / ${pool.length}）`;
    }

    renderMemberPillBar();

    const disabled = pool.length === 0;
    els.btnPull1.disabled = disabled;
    els.btnPull10.disabled = disabled;
    els.btnPull50.disabled = disabled;
  }

  function createObjektCardElement(card, options = {}) {
    const {
      ownedCount = 0,
      isNew = false,
      locked = false,
      animateIndex = -1,
    } = options;

    const el = document.createElement("div");
    el.className = "objekt-card";
    if (isNew) el.classList.add("is-new");
    if (locked) {
      el.classList.add("locked");
      if (revealLockedPreview) el.classList.add("reveal-preview");
    }
    if (animateIndex >= 0 && !fastPull) {
      el.classList.add("animate-reveal");
      el.style.animationDelay = `${Math.min(animateIndex * 45, 650)}ms`;
    }

    const badgeTL = isNew ? `<span class="card-badge-tl">NEW!</span>` : "";
    const badgeTR = ownedCount > 0 ? `<span class="card-badge-tr">×${ownedCount}</span>` : "";
    const lockedVeil = locked
      ? `<div class="locked-veil"><span class="locked-chip">未獲得</span></div>`
      : "";

    el.innerHTML = `
      <div class="objekt-img-wrap" style="background-color: ${card.bg || "#161825"}">
        ${badgeTL}
        ${badgeTR}
        <img src="${card.thumb}" alt="${card.collectionId}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
        ${lockedVeil}
      </div>
      <div class="objekt-card-footer">
        <div class="objekt-card-top-line">
          <span class="objekt-member">${card.member}</span>
          <span class="objekt-no">${card.no}</span>
        </div>
        <div class="objekt-season-line">
          <span>${card.season}</span>
          <span>${locked ? "未收集" : `持有 ${ownedCount}`}</span>
        </div>
      </div>
    `;

    el.addEventListener("click", () => openCardModal(card));
    return el;
  }

  function renderLastPulls(animate = false) {
    const gs = getGroupState();
    const pulls = gs.lastPulls || [];

    if (pulls.length === 0) {
      els.pullResultsEmpty.classList.remove("hidden");
      els.pullResultsGrid.classList.add("hidden");
      els.resultSummaryBadge.classList.add("hidden");
      return;
    }

    els.pullResultsEmpty.classList.add("hidden");
    els.pullResultsGrid.classList.remove("hidden");
    els.pullResultsGrid.classList.toggle("single-pull", pulls.length === 1);

    const newCount = pulls.filter((p) => p.isNew).length;
    els.resultSummaryBadge.textContent = `抽中 ${pulls.length} 張 · 新解鎖 ${newCount} 張`;
    els.resultSummaryBadge.classList.remove("hidden");

    const frag = document.createDocumentFragment();
    pulls.forEach((p, idx) => {
      const card = cardIndex[currentGroup].get(p.id);
      if (!card) return;
      const currentOwned = gs.owned[p.id]?.count || p.countAfter || 1;
      const el = createObjektCardElement(card, {
        ownedCount: currentOwned,
        isNew: p.isNew,
        locked: false,
        animateIndex: animate ? idx : -1,
      });
      frag.appendChild(el);
    });

    els.pullResultsGrid.innerHTML = "";
    els.pullResultsGrid.appendChild(frag);
  }

  function renderHistory() {
    const gs = getGroupState();
    const history = gs.history || [];

    els.historyList.classList.toggle("hidden", historyCollapsed);
    els.btnToggleHistory.textContent = historyCollapsed ? "展開" : "收合";

    if (history.length === 0) {
      els.historyList.innerHTML = `<div class="history-empty">尚未有抽卡紀錄</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of history) {
      const card = cardIndex[currentGroup].get(item.id);
      if (!card) continue;
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "history-pill";
      pill.innerHTML = `
        ${item.isNew ? '<span class="dot-new" title="新獲得"></span>' : ""}
        <span class="h-season">${card.season}</span>
        <strong>${card.member}</strong>
        <span class="h-no mono">${card.no}</span>
      `;
      pill.addEventListener("click", () => openCardModal(card));
      frag.appendChild(pill);
    }

    els.historyList.innerHTML = "";
    els.historyList.appendChild(frag);
  }

  function performPull(count) {
    const pool = getActiveGachaPool();
    if (pool.length === 0) {
      showToast("目前篩選條件內沒有可抽取的卡片");
      return;
    }

    const gs = getGroupState();
    const now = Date.now();
    const batch = [];

    for (let i = 0; i < count; i++) {
      const idx = uniformRandomInt(pool.length);
      const card = pool[idx];
      const existing = gs.owned[card.id];
      const isNew = !existing;
      if (isNew) {
        gs.owned[card.id] = { count: 1, firstPulledAt: now };
      } else {
        existing.count += 1;
      }
      gs.totalPulls += 1;
      batch.push({
        id: card.id,
        isNew,
        countAfter: gs.owned[card.id].count,
      });
      gs.history.unshift({ id: card.id, isNew, ts: now });
    }

    if (gs.history.length > 100) {
      gs.history.length = 100;
    }

    gs.lastPulls = batch;
    saveState();
    playPullSound(batch.some((b) => b.isNew), count);
    updateHeaderAndStats();
    renderLastPulls(true);
    renderHistory();

    if (currentView === "album") {
      renderAlbum();
    }
  }

  // ==================== ALBUM RENDERING ====================
  function renderAlbumSeasonBar() {
    const data = getGroupData();
    const gs = getGroupState();

    const seasons = ["ALL", ...data.seasons];
    const frag = document.createDocumentFragment();

    for (const s of seasons) {
      const seasonCards = s === "ALL" ? data.cards : data.cards.filter((c) => c.season === s);
      const ownedInSeason = seasonCards.filter((c) => Boolean(gs.owned[c.id])).length;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "season-pill" + (albumSeasonFilter === s ? " active" : "");
      btn.innerHTML = `
        <span>${s === "ALL" ? "全部季別" : s}</span>
        <span class="season-count">${ownedInSeason}/${seasonCards.length}</span>
      `;
      btn.addEventListener("click", () => {
        albumSeasonFilter = s;
        renderAlbum();
      });
      frag.appendChild(btn);
    }

    els.albumSeasonBar.innerHTML = "";
    els.albumSeasonBar.appendChild(frag);
  }

  function getFilteredAlbumCards() {
    const data = getGroupData();
    const gs = getGroupState();
    const q = albumSearchQuery.trim().toLowerCase();

    return data.cards.filter((c) => {
      if (albumSeasonFilter !== "ALL" && c.season !== albumSeasonFilter) return false;
      if (albumMemberFilter !== "ALL" && c.member !== albumMemberFilter) return false;
      const isOwned = Boolean(gs.owned[c.id]);
      if (albumStatusFilter === "OWNED" && !isOwned) return false;
      if (albumStatusFilter === "MISSING" && isOwned) return false;
      if (q) {
        const hay = `${c.season} ${c.member} ${c.no} ${c.collectionId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderAlbum() {
    renderAlbumSeasonBar();

    const gs = getGroupState();
    const filtered = getFilteredAlbumCards();
    const ownedCount = filtered.filter((c) => Boolean(gs.owned[c.id])).length;
    const typeCount = new Set(filtered.map((c) => `${c.season}|${c.no}`)).size;

    els.albumFilterSummary.textContent = `顯示 ${filtered.length} 張卡片（${typeCount} 種編號 · 已獲得 ${ownedCount} 張）`;
    els.albumContainer.innerHTML = "";

    if (filtered.length === 0) {
      els.albumContainer.innerHTML = `<div class="album-empty">找不到符合篩選條件的卡片</div>`;
      return;
    }

    if (albumViewMode === "cards") {
      const grid = document.createElement("div");
      grid.className = "album-grid";
      const frag = document.createDocumentFragment();
      for (const card of filtered) {
        const entry = gs.owned[card.id];
        const count = entry ? entry.count : 0;
        frag.appendChild(
          createObjektCardElement(card, {
            ownedCount: count,
            isNew: false,
            locked: count === 0,
          })
        );
      }
      grid.appendChild(frag);
      els.albumContainer.appendChild(grid);
    } else {
      // Grouped by Season + Objekt Number
      const groups = new Map();
      for (const card of filtered) {
        const key = `${card.season}|${card.no}`;
        if (!groups.has(key)) {
          groups.set(key, { season: card.season, no: card.no, cards: [] });
        }
        groups.get(key).cards.push(card);
      }

      const list = document.createElement("div");
      list.className = "grouped-list";
      const frag = document.createDocumentFragment();

      for (const grp of groups.values()) {
        const ownedInGrp = grp.cards.filter((c) => Boolean(gs.owned[c.id])).length;
        const isComplete = ownedInGrp === grp.cards.length;

        const section = document.createElement("div");
        section.className = "group-section";

        const header = document.createElement("div");
        header.className = "group-section-header";
        header.innerHTML = `
          <div class="group-section-title">
            <span class="group-season-tag">${grp.season}</span>
            <span class="group-no-title">${grp.no}</span>
          </div>
          <span class="group-progress-badge ${isComplete ? "complete" : ""}">
            ${ownedInGrp} / ${grp.cards.length} 成員${isComplete ? " ✓ 已齊全" : ""}
          </span>
        `;

        const cardsGrid = document.createElement("div");
        cardsGrid.className = "group-cards-grid";
        for (const card of grp.cards) {
          const entry = gs.owned[card.id];
          const count = entry ? entry.count : 0;
          cardsGrid.appendChild(
            createObjektCardElement(card, {
              ownedCount: count,
              isNew: false,
              locked: count === 0,
            })
          );
        }

        section.appendChild(header);
        section.appendChild(cardsGrid);
        frag.appendChild(section);
      }

      list.appendChild(frag);
      els.albumContainer.appendChild(list);
    }
  }

  // ==================== MODALS ====================
  function openCardModal(card) {
    const data = getGroupData();
    const gs = getGroupState();
    const entry = gs.owned[card.id];
    const owned = entry ? entry.count : 0;
    const isLocked = owned === 0;

    els.modalCardImg.src = card.frontImage;
    els.modalCardImg.alt = card.collectionId;
    els.modalCardTilt.style.backgroundColor = card.bg || "#181a28";
    els.modalCardTilt.classList.toggle("locked-modal", isLocked && !revealLockedPreview);
    els.modalLockedOverlay.classList.toggle("hidden", !isLocked);

    els.modalArtistBadge.textContent = data.name;
    els.modalSeasonBadge.textContent = card.season;
    els.modalNoBadge.textContent = card.no;
    els.modalCardTitle.textContent = card.collectionId;
    els.modalMember.textContent = card.member;
    els.modalOwnedCount.textContent = `${owned} 張`;
    els.modalFirstPull.textContent = entry ? formatTimestamp(entry.firstPulledAt) : "尚未獲得";

    const prob = (100 / data.cards.length).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
    els.modalProb.textContent = `${prob}% (1/${data.cards.length})`;
    els.modalCosmoLink.href = `https://cosmoexplorer.net/collections/${encodeURIComponent(card.id)}`;

    els.cardModal.classList.remove("hidden");
  }

  function closeCardModal() {
    els.cardModal.classList.add("hidden");
    els.modalCardTilt.style.transform = "";
  }

  // 3D Tilt effect in card modal
  els.modalCardTilt.addEventListener("mousemove", (e) => {
    const rect = els.modalCardTilt.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    els.modalCardTilt.style.transform = `rotateY(${x * 16}deg) rotateX(${-y * 16}deg)`;
  });
  els.modalCardTilt.addEventListener("mouseleave", () => {
    els.modalCardTilt.style.transform = "";
  });

  // Reset Modal
  function openResetModal() {
    els.resetCurrentGroupName.textContent = getGroupData().name;
    els.resetModal.classList.remove("hidden");
  }

  function closeResetModal() {
    els.resetModal.classList.add("hidden");
  }

  // ==================== NAVIGATION & EVENTS ====================
  function switchGroup(groupKey) {
    if (currentGroup === groupKey) return;
    currentGroup = groupKey;
    document.body.dataset.group = groupKey;

    els.btnGroupArtms.classList.toggle("active", groupKey === "artms");
    els.btnGroupArtms.setAttribute("aria-selected", String(groupKey === "artms"));
    els.btnGroupTriples.classList.toggle("active", groupKey === "triples");
    els.btnGroupTriples.setAttribute("aria-selected", String(groupKey === "triples"));

    // Reset per-group filter choices when switching groups
    gachaMemberFilter = "ALL";
    gachaSeasonFilter = "ALL";
    albumSeasonFilter = "ALL";
    albumMemberFilter = "ALL";
    albumStatusFilter = "ALL";
    albumSearchQuery = "";
    els.albumStatusFilter.value = "ALL";
    els.albumSearch.value = "";

    populateGroupSelectors();
    updateHeaderAndStats();
    renderLastPulls(false);
    renderHistory();
    if (currentView === "album") {
      renderAlbum();
    }
  }

  function switchView(view) {
    currentView = view;
    els.tabGacha.classList.toggle("active", view === "gacha");
    els.tabGacha.setAttribute("aria-selected", String(view === "gacha"));
    els.tabAlbum.classList.toggle("active", view === "album");
    els.tabAlbum.setAttribute("aria-selected", String(view === "album"));

    els.viewGacha.classList.toggle("active", view === "gacha");
    els.viewAlbum.classList.toggle("active", view === "album");

    if (view === "album") {
      renderAlbum();
    }
  }

  // Wire up listeners
  els.btnGroupArtms.addEventListener("click", () => switchGroup("artms"));
  els.btnGroupTriples.addEventListener("click", () => switchGroup("triples"));
  els.tabGacha.addEventListener("click", () => switchView("gacha"));
  els.tabAlbum.addEventListener("click", () => switchView("album"));
  els.btnOpenAlbumFromGacha.addEventListener("click", () => switchView("album"));

  els.gachaMemberFilter.addEventListener("change", (e) => {
    gachaMemberFilter = e.target.value;
    updateHeaderAndStats();
  });

  els.gachaSeasonFilter.addEventListener("change", (e) => {
    gachaSeasonFilter = e.target.value;
    updateHeaderAndStats();
  });

  els.toggleFastPull.addEventListener("change", (e) => {
    fastPull = e.target.checked;
  });

  els.btnPull1.addEventListener("click", () => performPull(1));
  els.btnPull10.addEventListener("click", () => performPull(10));
  els.btnPull50.addEventListener("click", () => performPull(50));

  els.btnToggleHistory.addEventListener("click", () => {
    historyCollapsed = !historyCollapsed;
    renderHistory();
  });

  els.albumMemberFilter.addEventListener("change", (e) => {
    albumMemberFilter = e.target.value;
    renderAlbum();
  });

  els.albumStatusFilter.addEventListener("change", (e) => {
    albumStatusFilter = e.target.value;
    renderAlbum();
  });

  let searchTimer = null;
  els.albumSearch.addEventListener("input", (e) => {
    albumSearchQuery = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderAlbum, 120);
  });

  els.modeCards.addEventListener("click", () => {
    albumViewMode = "cards";
    els.modeCards.classList.add("active");
    els.modeGrouped.classList.remove("active");
    renderAlbum();
  });

  els.modeGrouped.addEventListener("click", () => {
    albumViewMode = "grouped";
    els.modeGrouped.classList.add("active");
    els.modeCards.classList.remove("active");
    renderAlbum();
  });

  els.toggleRevealLocked.addEventListener("change", (e) => {
    revealLockedPreview = e.target.checked;
    renderAlbum();
  });

  // Sound & Share events
  els.btnSound.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    els.btnSound.setAttribute("aria-pressed", String(soundEnabled));
    els.btnSound.classList.toggle("muted", !soundEnabled);
    els.iconSoundOn.classList.toggle("hidden", !soundEnabled);
    els.iconSoundOff.classList.toggle("hidden", soundEnabled);
    els.labelSound.textContent = soundEnabled ? "音效開" : "靜音";
    if (soundEnabled) playPullSound(false, 1);
  });

  els.btnShare.addEventListener("click", async () => {
    const data = getGroupData();
    const gs = getGroupState();
    const totalCards = data.cards.length;
    const uniqueOwned = Object.keys(gs.owned).length;
    const uniqueTypes = countUniqueTypesOwned(currentGroup);
    const pct = totalCards > 0 ? ((uniqueOwned / totalCards) * 100).toFixed(1) : "0.0";
    const shareUrl = window.location.href.startsWith("http") ? `\n遊玩網址：${window.location.href}` : "";
    const text = `🎴 MODHAUS 5TH ANNIVERSARY: Reprint Series 模擬抽卡戰績\n團體：${data.name}\n總抽數：${gs.totalPulls} 抽\n圖鑑進度：${uniqueOwned} / ${totalCards} 張（${pct}%）\n解鎖編號：${uniqueTypes} / ${data.objektTypeCount} 種${shareUrl}`;

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast("已複製戰績文字，可直接貼上分享！");
      } else {
        window.prompt("請複製以下戰績文字：", text);
      }
    } catch (_) {
      window.prompt("請複製以下戰績文字：", text);
    }
  });

  // Reset events
  els.btnReset.addEventListener("click", openResetModal);
  els.btnResetCancel.addEventListener("click", closeResetModal);
  els.resetModal.addEventListener("click", (e) => {
    if (e.target === els.resetModal) closeResetModal();
  });

  els.btnResetCurrent.addEventListener("click", () => {
    const name = getGroupData().name;
    state[currentGroup] = createEmptyGroupState();
    saveState();
    updateHeaderAndStats();
    renderLastPulls(false);
    renderHistory();
    if (currentView === "album") renderAlbum();
    closeResetModal();
    showToast(`已重置 ${name} 的抽卡與圖鑑紀錄`);
  });

  els.btnResetAll.addEventListener("click", () => {
    state = {
      artms: createEmptyGroupState(),
      triples: createEmptyGroupState(),
    };
    saveState();
    updateHeaderAndStats();
    renderLastPulls(false);
    renderHistory();
    if (currentView === "album") renderAlbum();
    closeResetModal();
    showToast("已重置全部團體（ARTMS & tripleS）的紀錄");
  });

  // Card modal events
  els.modalClose.addEventListener("click", closeCardModal);
  els.cardModal.addEventListener("click", (e) => {
    if (e.target === els.cardModal) closeCardModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeCardModal();
      closeResetModal();
    }
  });

  // Init metadata labels
  els.metaArtms.textContent = `${CATALOG.artms.members.length}人 · ${CATALOG.artms.cards.length.toLocaleString()}張`;
  els.metaTriples.textContent = `${CATALOG.triples.members.length}人 · ${CATALOG.triples.cards.length.toLocaleString()}張`;

  populateGroupSelectors();
  updateHeaderAndStats();
  renderLastPulls(false);
  renderHistory();
})();
