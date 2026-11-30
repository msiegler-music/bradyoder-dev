let songDatabase = [];
let albumDatabase = [];
let currentActiveSong = null;
let currentChartIndex = 0;
let isRestoringState = false;
let currentAlbumSortMode = "track"; // 'track' (1..N) or 'alpha' (A..Z)

// Sticky user streaming preference (persisted in localStorage, default: "youtube")
function getUserStreamPreference() {
    try {
        const pref = localStorage.getItem("by_stream_preference");
        if (pref === "spotify" || pref === "youtube") return pref;
    } catch (e) {}
    return "youtube";
}

function setUserStreamPreference(pref) {
    if (pref !== "spotify" && pref !== "youtube") return;
    try {
        localStorage.setItem("by_stream_preference", pref);
    } catch (e) {}
}

// Collapsible sidebar management for Desktop, Tablet & Mobile portrait modes
function isMobileView() {
    return window.innerWidth <= 900;
}

function closeMobileSidebar() {
    if (isMobileView()) {
        document.body.classList.remove("sidebar-open");
    }
}

function toggleSidebar() {
    if (isMobileView()) {
        document.body.classList.toggle("sidebar-open");
    } else {
        const isCollapsed = document.body.classList.toggle("sidebar-collapsed");
        try {
            localStorage.setItem("by_sidebar_collapsed", isCollapsed ? "true" : "false");
        } catch (e) {}
    }
}

function setupSidebarToggle() {
    const toggleBtn = document.getElementById("sidebar-toggle-btn");
    const backdrop = document.getElementById("sidebar-backdrop");

    if (toggleBtn) {
        toggleBtn.onclick = (e) => {
            e.stopPropagation();
            toggleSidebar();
        };
    }

    if (backdrop) {
        backdrop.onclick = () => {
            closeMobileSidebar();
        };
    }

    // Restore desktop collapsed preference
    try {
        if (!isMobileView() && localStorage.getItem("by_sidebar_collapsed") === "true") {
            document.body.classList.add("sidebar-collapsed");
        }
    } catch (e) {}

    // Keyboard shortcuts: '[' to toggle, Escape to close mobile drawer
    document.addEventListener("keydown", (e) => {
        // Do not trigger if user is in an input / select
        if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA")) {
            return;
        }
        if (e.key === "[" || e.key === "b" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            toggleSidebar();
        } else if (e.key === "Escape") {
            if (isMobileView() && document.body.classList.contains("sidebar-open")) {
                closeMobileSidebar();
            }
        }
    });

    // Close mobile drawer on resize to larger viewport to avoid lingering state
    window.addEventListener("resize", () => {
        if (!isMobileView()) {
            document.body.classList.remove("sidebar-open");
        }
    });
}

let currentMobilePaneMode = "both";
try {
    const savedMobileMode = localStorage.getItem("bradyoder_mobile_pane_mode");
    if (savedMobileMode && ["both", "chart", "lyrics"].includes(savedMobileMode)) {
        currentMobilePaneMode = savedMobileMode;
    }
} catch (e) {}

function setMobilePaneMode(mode) {
    const modes = ["both", "chart", "lyrics"];
    const modeLabels = {
        "both": "Both",
        "chart": "Chords",
        "lyrics": "Lyrics"
    };
    if (!modes.includes(mode)) mode = "both";
    currentMobilePaneMode = mode;
    try {
        localStorage.setItem("bradyoder_mobile_pane_mode", mode);
    } catch (e) {}

    document.body.classList.remove("mobile-mode-chart", "mobile-mode-lyrics");
    if (mode === "chart") {
        document.body.classList.add("mobile-mode-chart");
    } else if (mode === "lyrics") {
        document.body.classList.add("mobile-mode-lyrics");
    }

    const labelElem = document.getElementById("mobile-view-label");
    const toggleBtn = document.getElementById("mobile-view-toggle");
    if (labelElem) {
        labelElem.innerText = modeLabels[mode] || "Both";
    }
    if (toggleBtn) {
        toggleBtn.title = `Current: ${modeLabels[mode]} (Tap to rotate view)`;
    }
}

// Setup Mobile Rotating View Mode Toggle: [ Both -> Chords -> Lyrics -> Both ]
function setupMobileViewToggle() {
    const toggleBtn = document.getElementById("mobile-view-toggle");
    if (!toggleBtn) return;

    const modes = ["both", "chart", "lyrics"];

    toggleBtn.onclick = (e) => {
        e.stopPropagation();
        const nextIdx = (modes.indexOf(currentMobilePaneMode) + 1) % modes.length;
        setMobilePaneMode(modes[nextIdx]);
    };

    // Initialize to persisted mode (defaults to "both")
    setMobilePaneMode(currentMobilePaneMode);
}

// Setup Settings popover and radio listeners
function setupSettingsPopover() {
    const btn = document.getElementById("settings-btn");
    const popover = document.getElementById("settings-popover");
    if (!btn || !popover) return;

    btn.onclick = (e) => {
        e.stopPropagation();
        popover.classList.toggle("open");
    };

    document.addEventListener("click", (e) => {
        if (!popover.contains(e.target) && e.target !== btn) {
            popover.classList.remove("open");
        }
    });

    const radios = document.querySelectorAll('input[name="stream-pref"]');
    const currentPref = getUserStreamPreference();
    radios.forEach(radio => {
        if (radio.value === currentPref) radio.checked = true;
        radio.onchange = () => {
            if (radio.checked) {
                setUserStreamPreference(radio.value);
                // Re-evaluate active audio player immediately
                if (currentActiveSong) {
                    renderAudio(currentActiveSong);
                }
            }
        };
    });

    const reloadBtn = document.getElementById("force-reload-btn");
    if (reloadBtn) {
        reloadBtn.onclick = async (e) => {
            e.stopPropagation();
            reloadBtn.innerText = "⏳";
            reloadBtn.style.animation = "spin 0.6s linear infinite";

            // 1. Unregister any active Service Workers
            if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
                try {
                    const registrations = await navigator.serviceWorker.getRegistrations();
                    await Promise.all(registrations.map(r => r.unregister()));
                } catch (err) {
                    console.warn("Could not unregister service workers:", err);
                }
            }

            // 2. Purge any CacheStorage entries (ServiceWorker / Browser caches)
            if (typeof window !== "undefined" && "caches" in window) {
                try {
                    const keys = await window.caches.keys();
                    await Promise.all(keys.map(k => window.caches.delete(k)));
                } catch (err) {
                    console.warn("Could not purge caches:", err);
                }
            }

            // 3. Clear sessionStorage
            try {
                sessionStorage.clear();
            } catch (err) {}

            // 4. Force browser network re-fetching of shell assets bypassing HTTP cache
            const cacheBustNonce = Date.now();
            try {
                await Promise.all([
                    fetch(`index.html?_v=${cacheBustNonce}`, { cache: "reload" }).catch(() => null),
                    fetch(`app.js?v=${APP_BUILD_VERSION}&_v=${cacheBustNonce}`, { cache: "reload" }).catch(() => null)
                ]);
            } catch (err) {}

            // 5. Briefly show checkmark confirmation before reloading
            reloadBtn.style.animation = "none";
            reloadBtn.innerText = "✓";
            await new Promise(r => setTimeout(r, 200));

            // 6. Hard navigate with fresh cache-busting timestamp
            const url = new URL(window.location.href);
            url.searchParams.set("_v", cacheBustNonce.toString());
            window.location.href = url.toString();
        };
    }

    // 4. Clicking the version badge opens the Revision History modal dialog
    const versionBadge = document.getElementById("app-version-badge");
    if (versionBadge) {
        versionBadge.title = "Click to view full revision list & version history";
        versionBadge.onclick = (e) => {
            e.stopPropagation();
            openRevisionHistoryModal();
        };
    }

    // 5. Initialize environment switch link (Dev <-> Prod)
    updateEnvironmentSwitchLink();
}

// Dynamically updates the "Switch to Prod / Dev" link in Settings, carrying over active song
function updateEnvironmentSwitchLink() {
    const switchLink = document.getElementById("env-switch-link");
    if (!switchLink) return;

    const isDev = window.location.hostname === "localhost" || 
                  window.location.hostname === "127.0.0.1" || 
                  window.location.pathname.includes("bradyoder-dev") ||
                  window.location.hostname.includes("lhr.life");

    const prodBase = "https://msiegler-music.github.io/bradyoder/";
    const devBase = "https://msiegler-music.github.io/bradyoder-dev/";

    const targetBase = isDev ? prodBase : devBase;
    const targetLabel = isDev ? "Switch to Prod ↗" : "Switch to Dev ↗";
    const targetTitle = isDev ? "Switch to live Production build" : "Switch to live Development build";

    const targetUrl = new URL(targetBase);

    // Carry over current active song if selected
    if (currentActiveSong) {
        const slug = getSongSlug(currentActiveSong);
        if (slug) {
            targetUrl.searchParams.set("song", slug);
        }
    }

    switchLink.innerText = targetLabel;
    switchLink.title = targetTitle;
    switchLink.href = targetUrl.toString();
}

// ----------------------------------------------------
// REVISION HISTORY MODAL DIALOG
// ----------------------------------------------------

let cachedVersionHistoryText = null;

async function openRevisionHistoryModal() {
    const backdrop = document.getElementById("revision-modal-backdrop");
    const bodyContainer = document.getElementById("revision-modal-body");
    const closeBtn = document.getElementById("revision-modal-close");
    const versionBadge = document.getElementById("modal-app-version");
    if (!backdrop || !bodyContainer) return;

    if (versionBadge) {
        versionBadge.innerText = APP_BUILD_VERSION;
    }

    // Show backdrop immediately with loading state
    backdrop.classList.add("open");
    backdrop.setAttribute("aria-hidden", "false");

    const closeModal = () => {
        backdrop.classList.remove("open");
        backdrop.setAttribute("aria-hidden", "true");
        document.removeEventListener("keydown", onEsc);
    };

    const onEsc = (e) => {
        if (e.key === "Escape") closeModal();
    };

    if (closeBtn) {
        closeBtn.onclick = (e) => {
            e.stopPropagation();
            closeModal();
        };
    }

    backdrop.onclick = (e) => {
        if (e.target === backdrop) {
            closeModal();
        }
    };

    document.addEventListener("keydown", onEsc);

    // Fetch and render version_history.txt
    try {
        if (!cachedVersionHistoryText) {
            const res = await fetch(`version_history.txt?v=${APP_BUILD_VERSION}`, { cache: "no-cache" });
            if (res.ok) {
                cachedVersionHistoryText = await res.text();
            } else {
                throw new Error("Could not load version_history.txt");
            }
        }

        renderRevisionHistoryHtml(cachedVersionHistoryText, bodyContainer);
    } catch (err) {
        bodyContainer.innerHTML = `<p style="color: #ef4444;">Failed to load revision history: ${escapeHtml(err.message)}</p>`;
    }
}

function renderRevisionHistoryHtml(rawText, container) {
    if (!rawText || !container) return;

    // Parse blocks starting with 'vX.X'
    const rawBlocks = rawText.split(/\n(?=v\d+\.\d+)/g);
    const entries = [];

    for (const b of rawBlocks) {
        const trimmed = b.trim();
        if (!trimmed.startsWith("v")) continue;
        const lines = trimmed.split("\n");
        const title = lines[0].trim();
        const bodyLines = lines.slice(1).filter(l => !/^[-=]{5,}$/.test(l.trim()));
        const body = bodyLines.join("\n").trim();
        entries.push({ title, body });
    }

    // Display newest releases first (reverse chronological order)
    const reversed = [...entries].reverse();

    if (reversed.length === 0) {
        container.innerHTML = `<pre class="revision-body">${escapeHtml(rawText)}</pre>`;
        return;
    }

    const htmlParts = reversed.map((entry, idx) => {
        const isLatest = idx === 0;
        const latestBadge = isLatest ? `<span class="revision-latest-tag">Current</span>` : "";
        
        // Format bullet points into structured lists or clean lines
        const escapedBody = escapeHtml(entry.body)
            .replace(/^-\s+(.*)$/gm, "<li>$1</li>")
            .replace(/^\s*\*\s+(.*)$/gm, "<li style='margin-left: 16px;'>$1</li>");

        return `<div class="revision-entry">
            <div class="revision-header">
                <span>${escapeHtml(entry.title)}</span>
                ${latestBadge}
            </div>
            <div class="revision-body">
                ${escapedBody}
            </div>
        </div>`;
    });

    container.innerHTML = htmlParts.join("");
}

// Helper to extract clean slug from a song URL or identifier
function getSongSlug(song) {
    if (!song) return "";
    const raw = song.song_url || song.url || "";
    const trimmed = raw.replace(/\/+$/, '');
    const parts = trimmed.split('/');
    return parts[parts.length - 1].toLowerCase();
}

// ----------------------------------------------------
// VIEW-STATE ARCHITECTURE (URL Query Parameters & History)
// ----------------------------------------------------

function readViewStateFromUrl() {
    const params = new URLSearchParams(window.location.search);
    return {
        songSlug: (params.get("song") || "").trim().toLowerCase(),
        album: (params.get("album") || "").trim().toLowerCase(),
        chartIndex: parseInt(params.get("chart") || "0", 10) || 0
    };
}

function updateViewStateUrl(options = {}) {
    if (isRestoringState) return;

    const params = new URLSearchParams();
    const filterSelect = document.getElementById("album-filter");
    const currentAlbum = (filterSelect?.value || "all").trim().toLowerCase();

    // 1. Album filter (only present if not 'all')
    if (currentAlbum && currentAlbum !== "all") {
        params.set("album", currentAlbum);
    }

    // 2. Selected song slug
    if (currentActiveSong) {
        const slug = getSongSlug(currentActiveSong);
        if (slug) params.set("song", slug);
    }

    // 3. Selected chart index (only present if alternate > 0)
    if (currentChartIndex > 0) {
        params.set("chart", currentChartIndex.toString());
    }

    const newQuery = params.toString();
    const newRelativePathQuery = window.location.pathname + (newQuery ? '?' + newQuery : '') + window.location.hash;
    
    // Only update if URL actually changed
    if (window.location.search !== (newQuery ? '?' + newQuery : '')) {
        if (options.replace) {
            window.history.replaceState({ songSlug: getSongSlug(currentActiveSong), chartIndex: currentChartIndex, album: currentAlbum }, '', newRelativePathQuery);
        } else {
            window.history.pushState({ songSlug: getSongSlug(currentActiveSong), chartIndex: currentChartIndex, album: currentAlbum }, '', newRelativePathQuery);
        }
    }
}

function resetToUnselectedState() {
    currentActiveSong = null;
    currentChartIndex = 0;
    updateActiveSongHighlight();

    // Reset title bar
    const titleElem = document.getElementById("active-song-title");
    if (titleElem) titleElem.innerHTML = "Select a song";

    // Reset audio players
    renderAudio(null);

    // Reset chords pane
    const tuningMetaElem = document.getElementById("chart-tuning-meta");
    if (tuningMetaElem) tuningMetaElem.innerText = "";

    const selectorContainer = document.getElementById("version-selector");
    if (selectorContainer) {
        selectorContainer.innerHTML = "";
        selectorContainer.style.display = "none";
    }

    const chartContainer = document.getElementById("chart-container");
    if (chartContainer) {
        chartContainer.innerHTML = "<p style='color: #71717a;'>Choose a song from the playlist to view its chords/chart.</p>";
    }

    // Reset feedback button
    const feedbackBtn = document.getElementById("feedback-btn");
    if (feedbackBtn) {
        feedbackBtn.href = "mailto:matthew.siegler@gmail.com?subject=Brad%20Yoder%20Repertoire%20Feedback";
    }

    // Reset lyrics pane
    const lyricsContainer = document.getElementById("lyrics-container");
    if (lyricsContainer) {
        lyricsContainer.innerHTML = "<p style='color: #71717a;'>Choose a song from the playlist to view its lyrics.</p>";
    }
}

// Restore entire view-state from URL query params with graceful backoff
function restoreViewStateFromUrl(options = {}) {
    isRestoringState = true;
    try {
        const { songSlug, album, chartIndex } = readViewStateFromUrl();
        const filterSelect = document.getElementById("album-filter");

        // 1. Resolve Target Song (if provided)
        let targetSong = null;
        if (songSlug) {
            targetSong = songDatabase.find(s => getSongSlug(s) === songSlug);
        }

        // 2. Resolve Album Filter
        let targetAlbum = "all";
        if (album && album !== "all") {
            const albumExists = albumDatabase.some(a => (a.album_id || "").toLowerCase() === album);
            if (albumExists) {
                if (targetSong) {
                    const songAlbum = (targetSong.album_id || "").toLowerCase();
                    if (songAlbum === album) {
                        targetAlbum = album;
                    } else {
                        console.info(`Requested song '${songSlug}' is from album '${songAlbum}', backing off filter from '${album}' to 'all'`);
                        targetAlbum = "all";
                    }
                } else {
                    targetAlbum = album;
                }
            } else {
                console.warn(`Album '${album}' not recognized, backing off to 'all'`);
                targetAlbum = "all";
            }
        }

        // Apply album filter to dropdown and update sort toggle UI
        if (filterSelect) {
            filterSelect.value = targetAlbum;
        }
        updateSortToggleUI();

        // Filter and render playlist
        const visibleSongs = getSortedSongsForAlbum(targetAlbum, currentAlbumSortMode);

        // 3. Selection handling:
        // If song is valid, select it.
        // If song was bogus or not provided, render unselected and clear query params.
        if (targetSong) {
            currentActiveSong = targetSong;
            renderSongList(visibleSongs);
            selectSong(targetSong, {
                chartIndex: chartIndex >= 0 ? chartIndex : 0,
                scrollIntoView: true,
                skipUrlSync: true
            });
        } else {
            currentActiveSong = null;
            renderSongList(visibleSongs);
            resetToUnselectedState();
        }
    } finally {
        isRestoringState = false;
    }

    // Ensure URL aligns with normalized state (clearing bogus/unselected params)
    updateViewStateUrl({ replace: true });
}

// Listen for browser Back / Forward history navigation
window.addEventListener("popstate", () => {
    restoreViewStateFromUrl({ replaceUrl: true });
});

// Configure PDF.js worker
// Application build version constant for cache busting & runtime display
const APP_BUILD_VERSION = "v1.52";

if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

// 1. Load and parse normalized datasets on startup, joining on song URL & album_id
async function initApp() {
    try {
        const fetchOpts = { cache: 'no-cache' };
        const [songsRes, albumsRes, chartsRes, lyricsRes, audioRes] = await Promise.all([
            fetch(`songs.csv?v=${APP_BUILD_VERSION}`, fetchOpts),
            fetch(`albums.csv?v=${APP_BUILD_VERSION}`, fetchOpts),
            fetch(`charts.csv?v=${APP_BUILD_VERSION}`, fetchOpts).catch(() => null),
            fetch(`lyrics.csv?v=${APP_BUILD_VERSION}`, fetchOpts).catch(() => null),
            fetch(`audio.csv?v=${APP_BUILD_VERSION}`, fetchOpts).catch(() => null)
        ]);

        const songsCsvText = await songsRes.text();
        const albumsCsvText = await albumsRes.text();
        let songs = parseCSV(songsCsvText);
        albumDatabase = parseCSV(albumsCsvText);

        // Build album map
        const albumMap = {};
        albumDatabase.forEach(a => {
            const id = (a.album_id || "").trim().toLowerCase();
            if (id) albumMap[id] = a;
        });

        // Build charts map
        const chartsMap = {};
        if (chartsRes && chartsRes.ok) {
            const chartsCsvText = await chartsRes.text();
            const chartEntries = parseCSV(chartsCsvText);
            chartEntries.forEach(entry => {
                const urlKey = (entry.url || "").trim().toLowerCase();
                if (urlKey) chartsMap[urlKey] = entry;
            });
        }

        // Build lyrics map
        const lyricsMap = {};
        if (lyricsRes && lyricsRes.ok) {
            const lyricsCsvText = await lyricsRes.text();
            const lyricsEntries = parseCSV(lyricsCsvText);
            lyricsEntries.forEach(entry => {
                const urlKey = (entry.url || "").trim().toLowerCase();
                if (urlKey) lyricsMap[urlKey] = entry;
            });
        }

        // Build audio map
        const audioMap = {};
        if (audioRes && audioRes.ok) {
            const audioCsvText = await audioRes.text();
            const audioEntries = parseCSV(audioCsvText);
            audioEntries.forEach(entry => {
                const urlKey = (entry.url || entry.song_url || Object.values(entry)[0] || "").trim().toLowerCase();
                if (urlKey) audioMap[urlKey] = entry;
            });
        }

        // Relational join
        songs = songs.map(song => {
            const songUrl = (song.url || song.song_url || "").trim().toLowerCase();
            const albId = (song.album_id || "").trim().toLowerCase();
            const matchedAlbum = albumMap[albId] || {};
            const matchedCharts = chartsMap[songUrl] || {};
            const matchedLyrics = lyricsMap[songUrl] || {};
            const matchedAudio = audioMap[songUrl] || {};

            return {
                ...song,
                song_url: song.url,
                album_id: albId,
                source_album: matchedAlbum.title || song.source_album || albId,
                chart_alternates: matchedCharts.chart_alternates || "",
                alternate_count: matchedCharts.alternate_count || "0",
                lyrics_json: matchedLyrics.lyrics_json || '{"stanzas": []}',
                audio_uri: matchedAudio.audio_uri || "",
                track_id: matchedAudio.track_id || "",
                bandcamp_album_id: matchedAudio.bandcamp_album_id || "",
                embed_url: matchedAudio.embed_url || "",
                youtube_id: matchedAudio.youtube_id || "",
                spotify_id: matchedAudio.spotify_id || ""
            };
        });

        // Sort songs alphabetically by title
        songs.sort((a, b) => {
            const titleA = (a.title || "").toLowerCase();
            const titleB = (b.title || "").toLowerCase();
            return titleA.localeCompare(titleB);
        });

        songDatabase = songs;
        setupAlbumFilter();
        setupSettingsPopover();
        setupSidebarToggle();
        setupMobileViewToggle();
        setupTransposeControls();
        
        const versionBadge = document.getElementById("app-version-badge");
        if (versionBadge) {
            versionBadge.innerText = APP_BUILD_VERSION;
        }

        // Environment Badge detection (shows DEV badge only if on dev origin/hostname/path)
        const isDevEnv = window.location.hostname === "localhost" || 
                         window.location.hostname === "127.0.0.1" || 
                         window.location.pathname.includes("bradyoder-dev") ||
                         window.location.hostname.includes("lhr.life");
        const envBadge = document.getElementById("env-badge");
        if (envBadge && isDevEnv) {
            envBadge.classList.add("env-badge-dev");
        }

        // Restore initial view-state from URL query params
        restoreViewStateFromUrl({ replaceUrl: true });
    } catch (err) {
        console.error("Failed to load datasets:", err);
        document.getElementById("song-list").innerHTML = "<div style='padding: 20px; color: red;'>Error loading datasets. Ensure your local server is running.</div>";
    }
}

// 2. Setup Discography album filter dropdown and sorting
function getSortedSongsForAlbum(albumId, sortMode) {
    if (albumId === "all") {
        return [...songDatabase].sort((a, b) => {
            const titleA = (a.title || "").toLowerCase();
            const titleB = (b.title || "").toLowerCase();
            return titleA.localeCompare(titleB);
        });
    }

    const filtered = songDatabase.filter(s => (s.album_id || "").toLowerCase() === albumId);
    if (sortMode === "track") {
        return [...filtered].sort((a, b) => {
            const trackA = parseInt(a.track_number || "999", 10);
            const trackB = parseInt(b.track_number || "999", 10);
            if (trackA !== trackB) return trackA - trackB;
            return (a.title || "").localeCompare(b.title || "");
        });
    } else {
        return [...filtered].sort((a, b) => {
            return (a.title || "").localeCompare(b.title || "");
        });
    }
}

function updateSortToggleUI() {
    const filterSelect = document.getElementById("album-filter");
    const toggleContainer = document.getElementById("album-sort-toggle");
    const sortBtn = document.getElementById("album-sort-btn");
    if (!toggleContainer || !sortBtn) return;

    const currentAlbum = (filterSelect?.value || "all").toLowerCase();
    if (currentAlbum === "all") {
        toggleContainer.style.display = "none";
    } else {
        toggleContainer.style.display = "flex";
        if (currentAlbumSortMode === "track") {
            sortBtn.innerText = "Track 1–N";
            sortBtn.title = "Currently ordered by official album track sequence. Click for A–Z.";
        } else {
            sortBtn.innerText = "A–Z";
            sortBtn.title = "Currently ordered alphabetically. Click for Track sequence.";
        }
    }
}

function setupAlbumFilter() {
    const filterSelect = document.getElementById("album-filter");
    const sortBtn = document.getElementById("album-sort-btn");
    if (!filterSelect) return;

    filterSelect.innerHTML = `<option value="all">All Songs</option>`;

    albumDatabase.forEach(album => {
        const opt = document.createElement("option");
        opt.value = album.album_id;
        const yearStr = album.release_year ? ` (${album.release_year})` : '';
        const isSpecial = !album.release_year;
        opt.innerText = isSpecial ? `(${album.title})` : `${album.title}${yearStr}`;
        filterSelect.appendChild(opt);
    });

    filterSelect.onchange = (e) => {
        const val = e.target.value.toLowerCase();
        // Default to natural track order when an album is chosen
        currentAlbumSortMode = "track";
        updateSortToggleUI();
        const songsToRender = getSortedSongsForAlbum(val, currentAlbumSortMode);
        renderSongList(songsToRender);
        scrollActiveSongIntoView();
        updateViewStateUrl();
    };

    if (sortBtn) {
        sortBtn.onclick = (e) => {
            e.stopPropagation();
            currentAlbumSortMode = currentAlbumSortMode === "track" ? "alpha" : "track";
            updateSortToggleUI();
            const currentAlbum = (filterSelect.value || "all").toLowerCase();
            const songsToRender = getSortedSongsForAlbum(currentAlbum, currentAlbumSortMode);
            renderSongList(songsToRender);
            scrollActiveSongIntoView();
        };
    }
}

// Helper to convert strings to clean Title Case for standardized display
function toTitleCase(str) {
    if (!str) return "";
    return str.replace(/\w\S*/g, txt => txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase());
}

// Helper to parse comma-separated chart filenames while preserving commas inside keys/notes (e.g. "D, capo 2.docx")
function parseChartAlternates(str) {
    if (!str || !str.trim()) return [];
    const rawParts = str.split(',').map(s => s.trim()).filter(Boolean);
    const files = [];
    let current = "";
    const extRegex = /\.(pdf|docx?|html?|txt)$/i;

    for (const part of rawParts) {
        if (!current) {
            current = part;
        } else {
            current += ", " + part;
        }
        if (extRegex.test(current)) {
            files.push(current);
            current = "";
        }
    }
    if (current) {
        files.push(current);
    }
    return files;
}

// Deterministic chart priority: LETTERS (Concert Key) > NUMBERS > GTR/GUITAR (Pre-transposed) > Other; DOCX > PDF
function getChartPriorityScore(filename) {
    const name = filename.toUpperCase();
    const isDocx = /\.(docx?|html?|txt)$/i.test(filename);
    const formatScore = isDocx ? 100 : 0;

    let typeScore = 5;
    if (name.includes("LETTERS") || name.includes("LETTER")) typeScore = 30;
    else if (name.includes("NUMBERS") || name.includes("NUMBER")) typeScore = 20;
    else if (name.includes("GTR") || name.includes("GUITAR")) typeScore = 10;

    // Slightly boost UPDATE versions over older non-update versions of the same type
    const updateBonus = name.includes("UPDATE") ? 2 : 0;
    return formatScore + typeScore + updateBonus;
}

// Standardize ("de-Brad") raw chart filenames into clean musical mode labels
function formatChartModeLabel(filename, index) {
    const fileExt = filename.split('.').pop().toLowerCase();
    const stem = filename.replace(/\.[^.]+$/, '');
    const upper = stem.toUpperCase();

    // Extract any parenthetical key/capo info e.g. "(Eb)" or "(Eb, C capo 3)"
    const parenMatch = stem.match(/\(([^)]+)\)/);
    const parenNote = parenMatch ? ` (${parenMatch[1].trim()})` : '';

    let modeLabel = '';
    if (upper.includes('LETTERS') || upper.includes('LETTER')) {
        modeLabel = `Letters${parenNote || ' (Concert)'}`;
    } else if (upper.includes('NUMBERS') || upper.includes('NUMBER')) {
        modeLabel = `Numbers${parenNote}`;
    } else if (upper.includes('GTR') || upper.includes('GUITAR')) {
        modeLabel = `Guitar Capo${parenNote}`;
    } else {
        const dashParts = stem.split(/[-_]{1,2}/);
        modeLabel = dashParts.length > 1 ? dashParts[dashParts.length - 1].trim() : `Version ${index + 1}`;
    }

    return `${modeLabel} (${fileExt})`;
}

// Robust CSV parser that handles quotes and normalizes header keys
function parseCSV(text) {
    const lines = text.split('\n').filter(l => l.trim() !== '');
    if (lines.length === 0) return [];
    
    const rawHeaders = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
    const headers = rawHeaders.map(h => h.toLowerCase().replace(/[\s_-]+/g, '_'));
    
    return lines.slice(1).map(line => {
        const row = line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/).map(val => {
            let v = val.trim();
            if (v.startsWith('"') && v.endsWith('"')) {
                v = v.slice(1, -1).replace(/""/g, '"');
            }
            return v;
        });
        let obj = {};
        headers.forEach((h, i) => {
            obj[h] = row[i] || '';
        });
        rawHeaders.forEach((rh, i) => {
            obj[rh] = row[i] || '';
        });
        return obj;
    });
}

// 2. Render the master song list UI with document, lyrics, and audio indicators
function renderSongList(songs) {
    const listContainer = document.getElementById("song-list");
    listContainer.innerHTML = "";

    const filterVal = (document.getElementById("album-filter")?.value || "all").toLowerCase();
    const showAlbumSubtitle = filterVal === "all";

    songs.forEach(song => {
        const item = document.createElement("div");
        item.className = "song-item";
        const songKey = (song.song_url || song.url || "").trim().toLowerCase();
        item.dataset.songUrl = songKey;

        if (currentActiveSong) {
            const currentKey = (currentActiveSong.song_url || currentActiveSong.url || "").trim().toLowerCase();
            if (currentKey && currentKey === songKey) {
                item.classList.add("active");
            }
        }
        
        const rawTitle = song.title || song.song_title || song.canonical_title || "Untitled";
        const formattedTitle = toTitleCase(rawTitle);
        const albumName = song.album || song.source_album || song.album_name || "";
        const trackPrefix = (!showAlbumSubtitle && song.track_number) ? `<span style="color: #a1a1aa; font-variant-numeric: tabular-nums; margin-right: 6px; font-size: 0.88rem;">${song.track_number.padStart(2, '0')}.</span>` : '';
        
        // Check for chart alternates
        const alternatesStr = song.chart_alternates || "";
        const hasCharts = alternatesStr.trim() !== "";
        
        // Check for lyrics
        const hasLyrics = hasLyricsContent(song.lyrics_json);

        // Check if playable audio exists (native MP3, Bandcamp, YouTube, or Spotify)
        const hasNativeAudio = (song.audio_uri || "").trim() !== "";
        const hasBandcampAudio = (song.embed_url || song.track_id || "").trim() !== "";
        const hasYouTubeAudio = (song.youtube_id || "").trim() !== "";
        const hasSpotifyAudio = (song.spotify_id || "").trim() !== "";
        const hasPlayableAudio = hasNativeAudio || hasBandcampAudio || hasYouTubeAudio || hasSpotifyAudio;
        
        const audioIcon = hasPlayableAudio ? '<span title="Audio available" style="color: #0284c7;">♪</span>' : '';
        const chartIcon = hasCharts ? '<span title="Chart / Chords available" style="color: #71717a;">🎼</span>' : '';
        const lyricsIcon = hasLyrics ? '<span title="Lyrics available" style="color: #10b981;">📝</span>' : '';
        const albumLine = (showAlbumSubtitle && albumName) ? `<div style="color: #71717a; font-size: 0.85rem; margin-top: 3px;">- ${toTitleCase(albumName)}</div>` : '';

        item.innerHTML = `<div style="display: flex; flex-direction: column;"><div>${trackPrefix}${formattedTitle}</div>${albumLine}</div><div class="song-item-icons">${audioIcon}${chartIcon}${lyricsIcon}</div>`;
        item.onclick = () => {
            document.querySelectorAll(".song-item").forEach(el => el.classList.remove("active"));
            item.classList.add("active");
            selectSong(song, { chartIndex: 0, scrollIntoView: false });
        };
        listContainer.appendChild(item);
    });
}

// Scroll active song item into view in playlist so it's instantly centered
function scrollActiveSongIntoView(behavior = "auto") {
    const doScroll = () => {
        const activeItem = document.querySelector("#song-list .song-item.active");
        if (activeItem) {
            activeItem.scrollIntoView({ block: "center", behavior: behavior });
        }
    };
    requestAnimationFrame(doScroll);
}

// Helper to update active CSS highlight in song-list without rebuilding DOM
function updateActiveSongHighlight() {
    const listContainer = document.getElementById("song-list");
    if (!listContainer || !currentActiveSong) return;

    const currentKey = (currentActiveSong.song_url || currentActiveSong.url || "").trim().toLowerCase();
    const items = listContainer.querySelectorAll(".song-item");
    items.forEach(item => {
        if (item.dataset.songUrl && item.dataset.songUrl.toLowerCase() === currentKey) {
            item.classList.add("active");
        } else {
            item.classList.remove("active");
        }
    });
}

function hasLyricsContent(lyricsJsonStr) {
    if (!lyricsJsonStr || lyricsJsonStr.trim() === "") return false;
    try {
        const parsed = JSON.parse(lyricsJsonStr);
        return parsed.stanzas && parsed.stanzas.length > 0;
    } catch (e) {
        return false;
    }
}

// Active audio source override per song session (e.g. user clicks YouTube badge when Bandcamp is default)
let currentSongAudioSource = null;

// Render multi-source audio player (Native MP3, Bandcamp, YouTube, Spotify) based on priority
function renderAudio(song, forcedSource = null) {
    const audioPlayer = document.getElementById("song-audio-player");
    const embedContainer = document.getElementById("embed-player");
    const emptyPlaceholder = document.getElementById("audio-empty-placeholder");
    const sourcesBar = document.getElementById("audio-sources-bar");
    const badgesContainer = document.getElementById("audio-source-badges");

    // Reset audio players
    if (audioPlayer) {
        audioPlayer.pause();
        audioPlayer.src = "";
        audioPlayer.style.display = "none";
    }
    if (embedContainer) {
        embedContainer.innerHTML = "";
        embedContainer.style.display = "none";
    }
    if (emptyPlaceholder) {
        emptyPlaceholder.style.display = "none";
    }
    if (sourcesBar) {
        sourcesBar.style.display = "none";
    }
    if (badgesContainer) {
        badgesContainer.innerHTML = "";
    }

    if (!song) {
        if (emptyPlaceholder) emptyPlaceholder.style.display = "flex";
        return;
    }

    const audioUrl = (song.audio_uri || "").trim();
    const embedUrl = (song.embed_url || "").trim();
    const trackId = (song.track_id || "").trim();
    const isBandcamp = Boolean(trackId || (embedUrl && embedUrl.includes("bandcamp")));
    const ytId = (song.youtube_id || "").trim();
    const spotifyId = (song.spotify_id || "").trim();

    // Determine all valid audio sources for this song
    const availableSources = [];
    if (audioUrl) availableSources.push({ id: "mp3", label: "MP3" });
    if (isBandcamp) availableSources.push({ id: "bandcamp", label: "Bandcamp" });
    if (ytId) availableSources.push({ id: "youtube", label: "YouTube" });
    if (spotifyId) availableSources.push({ id: "spotify", label: "Spotify" });

    if (availableSources.length === 0) {
        if (emptyPlaceholder) emptyPlaceholder.style.display = "flex";
        return;
    }

    const userPref = getUserStreamPreference(); // 'youtube' or 'spotify'

    // Determine active source:
    // 1. If forced/chosen by user clicking a badge:
    let activeSourceId = forcedSource;

    // 2. Otherwise default priority:
    if (!activeSourceId || !availableSources.some(s => s.id === activeSourceId)) {
        if (audioUrl) {
            activeSourceId = "mp3";
        } else if (isBandcamp) {
            activeSourceId = "bandcamp";
        } else if (userPref === "spotify" && spotifyId) {
            activeSourceId = "spotify";
        } else if (userPref === "youtube" && ytId) {
            activeSourceId = "youtube";
        } else if (ytId) {
            activeSourceId = "youtube";
        } else if (spotifyId) {
            activeSourceId = "spotify";
        } else {
            activeSourceId = availableSources[0].id;
        }
    }
    currentSongAudioSource = activeSourceId;

    // Render the player for the chosen source
    if (activeSourceId === "mp3" && audioUrl) {
        audioPlayer.src = audioUrl;
        audioPlayer.style.display = "block";
        audioPlayer.load();
    } else if (activeSourceId === "bandcamp" && isBandcamp) {
        const finalEmbedUrl = embedUrl || `https://bandcamp.com/EmbeddedPlayer/album=${song.bandcamp_album_id || song.album_id}/size=large/bgcol=ffffff/linkcol=0284c7/tracklist=false/artwork=small/track=${song.track_id}/transparent=true/`;
        embedContainer.innerHTML = `<iframe src="${finalEmbedUrl}" seamless title="Track Player"></iframe>`;
        embedContainer.style.display = "block";
    } else if (activeSourceId === "youtube" && ytId) {
        embedContainer.innerHTML = `<iframe src="https://www.youtube.com/embed/${ytId}?rel=0&playsinline=1" title="YouTube Track Player" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
        embedContainer.style.display = "block";
    } else if (activeSourceId === "spotify" && spotifyId) {
        embedContainer.innerHTML = `<iframe src="https://open.spotify.com/embed/track/${spotifyId}?utm_source=generator&theme=0" title="Spotify Track Player" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;
        embedContainer.style.display = "block";
    }

    // Render source switcher badges if multiple sources exist
    if (availableSources.length > 1 && sourcesBar && badgesContainer) {
        sourcesBar.style.display = "flex";
        availableSources.forEach(src => {
            const badge = document.createElement("button");
            badge.type = "button";
            badge.className = `audio-source-badge ${src.id === activeSourceId ? "active" : ""}`;
            badge.innerText = src.label;
            badge.title = `Switch audio playback to ${src.label}`;
            badge.onclick = (e) => {
                e.stopPropagation();
                if (src.id !== activeSourceId) {
                    renderAudio(song, src.id);
                }
            };
            badgesContainer.appendChild(badge);
        });
    }
}

// 3. Handle song selection, populate alternates, audio player, chords, and lyrics
function selectSong(song, options = {}) {
    currentActiveSong = song;
    updateActiveSongHighlight();
    updateEnvironmentSwitchLink();
    const requestedChartIndex = typeof options.chartIndex === "number" ? options.chartIndex : 0;
    currentChartIndex = requestedChartIndex;

    // Retain user's chosen mobile pane mode across songs (persisted in currentMobilePaneMode)
    setMobilePaneMode(currentMobilePaneMode);

    const title = toTitleCase(song.title || song.song_title || song.canonical_title || "Untitled");
    const dateStr = (song.composition_date || "").trim();

    // Display: <TITLE> <album> (<composition date>)
    const titleElem = document.getElementById("active-song-title");
    const albumName = song.album || song.source_album || song.album_name || "";
    const formattedAlbum = albumName ? toTitleCase(albumName) : "";

    let albumHtml = formattedAlbum ? `<span class="song-meta-subtitle">${escapeHtml(formattedAlbum)}</span>` : "";
    let dateHtml = dateStr ? `<span class="song-meta-subtitle">(${escapeHtml(dateStr)})</span>` : "";

    const parts = [`<span class="song-meta-title">${escapeHtml(title)}</span>`, albumHtml, dateHtml].filter(Boolean);
    titleElem.innerHTML = parts.join(" ");

    // Update feedback mailto link
    const feedbackBtn = document.getElementById("feedback-btn");
    if (feedbackBtn) {
        const subject = encodeURIComponent(`Brad Yoder Chart App: ${title}`);
        const body = encodeURIComponent(
            `Hi Matthew,\n\nNotes / edits for "${title}":\n\n- Chords / Chart:\n\n- Lyrics:\n\n- Audio / Other:\n\n(Attach any .docx or .pdf files directly to this email)`
        );
        feedbackBtn.href = `mailto:matthew.siegler@gmail.com?subject=${subject}&body=${body}`;
    }

    // --- AUDIO PLAYER HANDLING (Always paused on selection/load) ---
    renderAudio(song);

    // --- CHART ALTERNATES & CHORDS (LEFT PANE) ---
    const alternatesStr = song.chart_alternates || "";
    const files = parseChartAlternates(alternatesStr).sort((a, b) => {
        return getChartPriorityScore(b) - getChartPriorityScore(a);
    });

    // Update Left Pane Header: tuning/capo value
    const tuningMetaElem = document.getElementById("chart-tuning-meta");
    const tuningVal = (song.tuning_capo || "").trim();
    if (tuningMetaElem) {
        if (tuningVal) {
            tuningMetaElem.innerText = tuningVal;
        } else {
            tuningMetaElem.innerText = "";
        }
    }

    const selectorContainer = document.getElementById("version-selector");
    const dropdownContainer = document.getElementById("version-select-dropdown");
    if (selectorContainer) selectorContainer.innerHTML = "";
    if (dropdownContainer) dropdownContainer.innerHTML = "";

    // Determine target chart file index
    let activeFileIndex = 0;
    if (files.length > 0) {
        if (requestedChartIndex >= 0 && requestedChartIndex < files.length) {
            activeFileIndex = requestedChartIndex;
        }
    }
    currentChartIndex = activeFileIndex;

    if (files.length > 1) {
        if (selectorContainer) selectorContainer.style.display = "flex";
        if (dropdownContainer) dropdownContainer.style.display = "";

        files.forEach((file, index) => {
            const labelText = formatChartModeLabel(file, index);

            // Desktop tab button
            if (selectorContainer) {
                const btn = document.createElement("button");
                btn.innerText = labelText;
                if (index === activeFileIndex) btn.classList.add("active");

                btn.onclick = () => {
                    selectorContainer.querySelectorAll("button").forEach(b => b.classList.remove("active"));
                    btn.classList.add("active");
                    if (dropdownContainer) dropdownContainer.value = index;
                    currentChartIndex = index;
                    updateViewStateUrl();
                    loadChartFile(file);
                };
                selectorContainer.appendChild(btn);
            }

            // Mobile dropdown option
            if (dropdownContainer) {
                const opt = document.createElement("option");
                opt.value = index;
                opt.innerText = labelText;
                if (index === activeFileIndex) opt.selected = true;
                dropdownContainer.appendChild(opt);
            }
        });

        if (dropdownContainer) {
            dropdownContainer.onchange = (e) => {
                const selectedIdx = parseInt(e.target.value, 10);
                if (selectorContainer) {
                    const buttons = selectorContainer.querySelectorAll("button");
                    buttons.forEach((b, i) => {
                        if (i === selectedIdx) b.classList.add("active");
                        else b.classList.remove("active");
                    });
                }
                currentChartIndex = selectedIdx;
                updateViewStateUrl();
                loadChartFile(files[selectedIdx]);
            };
        }
    } else {
        if (selectorContainer) selectorContainer.style.display = "none";
        if (dropdownContainer) dropdownContainer.style.display = "none";
    }

    if (files.length > 0) {
        loadChartFile(files[activeFileIndex]);
    } else {
        const tuningStr = (song.tuning_capo || "").trim();
        const notesStr = (song.notes || "").trim();
        const dateStr = (song.composition_date || "").trim();
        const albumName = song.album || song.source_album || "";

        let referenceCardHtml = `
            <div class="chart-reference-card">
                <div class="chart-reference-header">
                    <span class="chart-reference-badge">Musician Reference</span>
                    <span style="font-size: 0.85rem; color: #71717a;">Lead Sheet Pending</span>
                </div>
                ${tuningStr ? `
                <div class="chart-reference-item">
                    <span class="chart-reference-label">Tuning / Capo:</span>
                    <span class="chart-reference-val" style="color: #0284c7; font-weight: 600;">${escapeHtml(tuningStr)}</span>
                </div>` : ''}
                ${albumName ? `
                <div class="chart-reference-item">
                    <span class="chart-reference-label">Album / Release:</span>
                    <span class="chart-reference-val">${escapeHtml(toTitleCase(albumName))}</span>
                </div>` : ''}
                ${dateStr ? `
                <div class="chart-reference-item">
                    <span class="chart-reference-label">Written:</span>
                    <span class="chart-reference-val">${escapeHtml(dateStr)}</span>
                </div>` : ''}
                ${notesStr ? `
                <div class="chart-reference-item" style="margin-top: 14px;">
                    <span class="chart-reference-label">Brad's Notes:</span>
                    <span class="chart-reference-val" style="font-style: italic; color: #52525b;">${escapeHtml(notesStr)}</span>
                </div>` : ''}
            </div>
        `;
        document.getElementById("chart-container").innerHTML = referenceCardHtml;
    }

    // --- LYRICS (RIGHT PANE) ---
    renderLyrics(song);

    // Scroll active item into view in playlist if requested
    if (options.scrollIntoView !== false) {
        scrollActiveSongIntoView();
    }

    // Sync URL query state unless we are restoring state
    if (!options.skipUrlSync) {
        updateViewStateUrl({ replace: options.replaceUrl });
    }
}

// Render lyrics and notes inside the right pane
function renderLyrics(song) {
    const container = document.getElementById("lyrics-container");
    container.innerHTML = "";

    let hasLyrics = false;
    let stanzas = [];

    if (song.lyrics_json) {
        try {
            const parsed = JSON.parse(song.lyrics_json);
            if (parsed && parsed.stanzas && parsed.stanzas.length > 0) {
                stanzas = parsed.stanzas;
                hasLyrics = true;
            }
        } catch (e) {
            console.warn("Could not parse lyrics_json:", e);
        }
    }

    // Composition notes placed at the bottom of lyrics
    let notesHtml = "";
    const notesStr = (song.notes || "").trim();
    if (notesStr) {
        notesHtml = `
            <div class="song-notes-divider"></div>
            <div class="song-notes-box"><strong>Notes:</strong> ${escapeHtml(notesStr)}</div>
        `;
    }

    // Provenance Footer Pill for Lyrics
    const songUrl = song.url || "";
    let lyricsProvenanceHtml = "";
    if (songUrl && songUrl.includes("bradyoder.com/songs/")) {
        const pathPart = songUrl.replace("https://bradyoder.com", "").replace("http://bradyoder.com", "");
        lyricsProvenanceHtml = `
            <div class="provenance-footer">
                <a href="${escapeHtml(songUrl)}" target="_blank" rel="noopener noreferrer" class="provenance-pill" title="View canonical song page on bradyoder.com">
                    <span class="pill-label">Source</span>
                    <span>🌐 bradyoder.com${escapeHtml(pathPart)}</span>
                </a>
            </div>
        `;
    } else if (song.album_id === "unreleased-charts") {
        lyricsProvenanceHtml = `
            <div class="provenance-footer">
                <span class="provenance-pill">
                    <span class="pill-label">Source</span>
                    <span>📝 Brad's Unreleased Songbook Binder</span>
                </span>
            </div>
        `;
    }

    if (hasLyrics) {
        let lyricsHtml = `<div class="lyrics-container">`;

        stanzas.forEach(stanza => {
            const typeClass = (stanza.type || "verse").toLowerCase();
            const labelText = stanza.label || (stanza.type ? toTitleCase(stanza.type) : "");
            const linesHtml = (stanza.lines || []).map(line => `<p class="stanza-line">${escapeHtml(line) || '&nbsp;'}</p>`).join("");

            lyricsHtml += `
                <div class="stanza ${typeClass}">
                    ${labelText ? `<div class="stanza-label">${escapeHtml(labelText)}</div>` : ''}
                    ${linesHtml}
                </div>
            `;
        });

        // Append composition notes and provenance pill to bottom of lyrics
        lyricsHtml += `${notesHtml}${lyricsProvenanceHtml}</div>`;
        container.innerHTML = lyricsHtml;
    } else {
        const isInstrumentalOrRehearsal = (song.album_id === "unreleased-charts") || 
            (song.title && (song.title.toLowerCase().includes("(instr") || song.title.toLowerCase().includes("instrumental")));
        
        let emptyMessageHtml = "";
        if (isInstrumentalOrRehearsal) {
            emptyMessageHtml = `
                <div class="chart-reference-card" style="margin-top: 10px;">
                    <div class="chart-reference-header">
                        <span class="chart-reference-badge" style="background: #f4f4f5; color: #52525b;">Rehearsal Lead Sheet</span>
                        <span style="font-size: 0.85rem; color: #71717a;">Instrumental / Chords</span>
                    </div>
                    <div style="font-size: 0.9rem; color: #52525b; line-height: 1.5; margin-top: 10px;">
                        This piece is an instrumental or chord arrangement from Brad's archives. Consult the chart in the left pane for musical form, progression, and key.
                    </div>
                </div>
            `;
        } else {
            emptyMessageHtml = `<p style="color: #71717a; margin-bottom: 16px;">No lyric transcript available for this song.</p>`;
        }

        container.innerHTML = `
            ${emptyMessageHtml}
            ${notesHtml}
            ${lyricsProvenanceHtml}
        `;
    }
}

function escapeHtml(str) {
    if (!str) return "";
    return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

// Helper to fetch file with fallback locations and filename variants
async function fetchChartBuffer(filename) {
    const nameCandidates = [filename];
    if (filename.includes('--')) {
        nameCandidates.push(filename.replace(/--+/g, '-'));
    } else if (filename.includes('-')) {
        nameCandidates.push(filename.replace(/-/g, '--'));
    }
    if (filename.toLowerCase().endsWith('.doc')) {
        nameCandidates.push(filename + 'x');
    }

    const candidatePaths = [];
    for (const name of nameCandidates) {
        candidatePaths.push(
            `./charts/input/${name}`,
            `./charts/output/${name}`,
            `./charts/${name}`,
            `./${name}`
        );
    }

    for (const path of candidatePaths) {
        try {
            const res = await fetch(`${path}?v=${APP_BUILD_VERSION}`, { cache: 'no-cache' });
            if (res.ok) {
                const buffer = await res.arrayBuffer();
                return { ok: true, buffer, path };
            }
        } catch (e) {
            // continue to next path candidate
        }
    }
    return { ok: false };
}

// Normalize Mammoth HTML output by properly resolving Word superscript/subscript formatting artifacts.
// In MS Word, Brad writes flats as root letter + superscript 'b' (e.g. B<sup>b</sup>),
// sharps as root + superscript '#' (F<sup>#</sup>), slash chords as <sup>Eb/</sup>Bb or <sup>B</sup><sup>b/</sup>D,
// and chord qualities/extensions as <sup>9</sup>, <sup>maj7</sup>, <sup>sus</sup>.
// This function collapses accidentals onto their roots while preserving typographic sup/sub tags
// for musical extensions so they can be toggled via Fancy Formatting mode (¶).
function cleanMammothDocxHtml(html) {
    if (!html) return html;
    
    // 0. Trim whitespace inside sup / sub tags and clean empty tags:
    let h = html.replace(/<sup[^>]*>\s*/gi, '<sup>').replace(/\s*<\/sup>/gi, '</sup>');
    h = h.replace(/<sub[^>]*>\s*/gi, '<sub>').replace(/\s*<\/sub>/gi, '</sub>');
    h = h.replace(/<sup>\s*<\/sup>/gi, '');
    h = h.replace(/<sub>\s*<\/sub>/gi, '');

    // 1. Merge adjacent sup/sub tags: <sup>X</sup><sup>Y</sup> -> <sup>XY</sup>
    h = h.replace(/<\/sup>\s*<sup>/g, '');
    h = h.replace(/<\/sub>\s*<sub>/g, '');
    
    // 2. Attach superscript accidentals (b, #) to the preceding musical root letter:
    // e.g. B<sup>b</sup> -> Bb, B<sup>b/</sup> -> Bb/, F<sup>#</sup> -> F#
    h = h.replace(/([A-Ga-g])\s*<sup>\s*b\s*<\/sup>/gi, '$1b');
    h = h.replace(/([A-Ga-g])\s*<sup>\s*#\s*<\/sup>/g, '$1#');
    h = h.replace(/([A-Ga-g])\s*<sup>\s*b([/a-zA-Z0-9_#+-]*)\s*<\/sup>/gi, '$1b$2');
    h = h.replace(/([A-Ga-g])\s*<sup>\s*#([/a-zA-Z0-9_#+-]*)\s*<\/sup>/g, '$1#$2');
    
    // 3. Move trailing slashes outside <sup>: e.g. <sup>7/</sup> -> <sup>7</sup>/, <sup>/</sup> -> /
    h = h.replace(/<sup>([^<]*)\/<\/sup>/g, (m, inner) => inner ? `<sup>${inner}</sup>/` : '/');

    // 4. Unwrap chord roots mistakenly enclosed in <sup>:
    // In MS Word, Brad frequently formatted whole chords or roots as superscript (e.g. <sup>C</sup>/G, <sup>Cmaj7</sup>/G, <sup>Am</sup>/D, <sup>Fadd9/</sup>A).
    // We unwrap the musical root note onto the standard baseline so that roots stay full-size:
    h = h.replace(/<sup>\s*([A-Ga-g][#b]?)([^<]*)<\/sup>/g, (m, root, rest) => {
        if (rest) {
            if (rest.endsWith('/')) {
                const inner = rest.slice(0, -1);
                return inner ? `${root}<sup>${inner}</sup>/` : `${root}/`;
            }
            return `${root}<sup>${rest}</sup>`;
        }
        return root;
    });

    // 5. Unwrap subscript bass notes (e.g. <sub>Eb</sub> -> Eb)
    h = h.replace(/<sub>\s*([A-Ga-g][#b]?)\s*<\/sub>/gi, '$1');

    // 6. Unwrap standalone <sup>add...</sup> onto baseline (e.g. C<sup>add9</sup> -> Cadd9)
    h = h.replace(/<sup>\s*(add[0-9a-zA-Z#b+-]*)\s*<\/sup>/gi, ' $1');

    // 7. Attach standalone superscript slashes: e.g. <sup>/</sup>C -> /C
    h = h.replace(/<sup>\s*\/\s*<\/sup>\s*([A-Ga-g][#b]?)/g, '/$1');
    h = h.replace(/<sup>\s*\/\s*<\/sup>/g, '/');
    
    // 8. Normalize accidental spaces inside chords: e.g. "B  b" -> "Bb", "F  #" -> "F#"
    h = h.replace(/\b([A-Ga-g])\s+([b#])\b/g, '$1$2');
    
    // 9. Smush unsmushed chord extensions separated by spaces:
    // e.g. "C maj7" -> "Cmaj7", "Bb add9maj7" -> "Bbadd9maj7", "Am add9" -> "Amadd9", "Bb 69" -> "Bb69", "G sus" -> "Gsus"
    const smushPattern = /\b([A-Ga-g][#b]?m?)\s+((?:maj|min|dim|aug|sus|add|m7|m9|m11|[0-9])[a-zA-Z0-9#b+-]*)/gi;
    let prev = null;
    while (prev !== h) {
        prev = h;
        h = h.replace(smushPattern, '$1$2');
    }
    
    // 10. Strip redundant top header line if it repeats the song title / Brad Yoder / tuning
    // e.g. <p>AGAIN -- brad yoder (D, G capo 7)</p>, <p>earring -- brad yoder E (Ab capo 9)</p>,
    // <p>em/G (am/C, capo 7)</p>, <p>ONE EXCUSE - brad yoder (G, D capo 5)</p>
    h = h.replace(/^\s*<p[^>]*>(?:.*?(?:brad\s+yoder|capo|[A-Ga-g][#b♯♭]?\s*\(.*?\)).*?)<\/p>\s*/i, '');

    return h;
}

// Format chord extensions (e.g. m, maj7, 7, (add9), sus):
// In fancy mode:
// - 'add' chords are formatted with parentheses on the baseline: C(add9), G(add9), Aᵐ(add9), F(add9)/ₐ
// - qualities like 'm', 'maj7', '7', 'sus' sit in superscript: Bᵐ, Cᵐᵃʲ⁷, Gˢᵘˢ
// In plain mode:
// - flattens cleanly: C(add9), Am(add9), Bm, Cmaj7
function formatChordExtensionHtml(finalExt, isFancy) {
    if (!finalExt) return '';
    const addMatch = finalExt.match(/^(m|maj|dim|aug|sus|[0-9]+)?\(?add([0-9a-zA-Z♯♭+-]*)\)?(.*)$/i);
    if (addMatch) {
        const prefix = addMatch[1] || '';
        const addNum = addMatch[2] || '';
        const suffix = addMatch[3] || '';
        const addToken = `(add${addNum})`;
        if (isFancy) {
            const prefixHtml = prefix ? `<sup>${prefix}</sup>` : '';
            const suffixHtml = suffix ? `<sup>${suffix}</sup>` : '';
            return `${prefixHtml}${addToken}${suffixHtml}`;
        } else {
            return `${prefix}${addToken}${suffix}`;
        }
    }
    return isFancy ? `<sup>${finalExt}</sup>` : finalExt;
}

// Format chords for display:
// In Fancy mode ([¶] ON):
// 1. Root stays full-size on the baseline (e.g. B, G, A, F♯).
// 2. Extensions / minor qualities sit in superscript (e.g. B<sup>m</sup>, B<sup>m7</sup>, F♯<sup>msus</sup>, G<sup>maj7</sup>).
//    Chords with 'add' (like Cadd9, Fadd9) format with parentheses on the baseline: C(add9), F(add9)/<sub>A</sub>, A<sup>m</sup>(add9).
// 3. Slash bass notes sit in subscript (e.g. B<sup>m</sup>/<sub>A</sub>, G/<sub>D</sub>, A/<sub>C♯</sub>, /<sub>F♯</sub>).
// In Plain mode ([¶] OFF):
// Everything flattens to clean single-line ASCII text (e.g. Bm/A, G/D, A/C#, F#msus, C(add9)).
function formatChordTokenHtml(root, qualityAndExt, bass, bassExt, isFancy) {
    if (!root) return '';
    const capRoot = root.charAt(0).toUpperCase() + root.slice(1);
    const finalRoot = isFancy ? capRoot.replace(/#/g, '♯').replace(/b/g, '♭') : capRoot.replace(/♯/g, '#').replace(/♭/g, 'b');

    // Clean any existing HTML tags from Mammoth (e.g. <sup>9</sup>)
    const cleanExt = (qualityAndExt || '').replace(/<\/?(?:sup|sub)>/gi, '');
    let finalExt = isFancy ? cleanExt.replace(/#/g, '♯').replace(/b/g, '♭') : cleanExt.replace(/♯/g, '#').replace(/♭/g, 'b');

    const extHtml = formatChordExtensionHtml(finalExt, isFancy);

    let bassHtml = '';
    if (bass) {
        const capBass = bass.charAt(0).toUpperCase() + bass.slice(1);
        const bExt = (bassExt || '').replace(/<\/?(?:sup|sub)>/gi, '');
        const finalBass = isFancy ? (capBass + bExt).replace(/#/g, '♯').replace(/b/g, '♭') : (capBass + bExt).replace(/♯/g, '#').replace(/♭/g, 'b');
        bassHtml = isFancy ? `/<sub>${finalBass}</sub>` : `/${finalBass}`;
    }

    return `${finalRoot}${extHtml}${bassHtml}`;
}

function formatChordsFancy(html) {
    if (!html) return html;
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${html}</div>`, 'text/html');
    const container = doc.body.firstElementChild;
    if (!container) return html;

    const paragraphs = container.querySelectorAll('p, tr');
    paragraphs.forEach(p => {
        const text = p.textContent || "";
        if (text.includes('|') || text.includes('||:') || text.includes(':||')) {
            const parts = p.innerHTML.split(/(<[^>]+>)/g);
            for (let k = 0; k < parts.length; k += 2) {
                parts[k] = parts[k].replace(CHORD_TOKEN_REGEX, (match, soloSlash, root, qualityAndExt, bass, bassExt) => {
                    if (/^[1-9]\/[1-9]$/.test(match)) return match;
                    if (soloSlash) {
                        const pitch = soloSlash.slice(1);
                        const capPitch = pitch.charAt(0).toUpperCase() + pitch.slice(1).replace(/#/g, '♯').replace(/b/g, '♭');
                        return isFancyFormattingMode ? `/<sub>${capPitch}</sub>` : `/${capPitch}`;
                    }
                    return formatChordTokenHtml(root, qualityAndExt, bass, bassExt, isFancyFormattingMode);
                });
            }
            p.innerHTML = parts.join('');
        } else if (text.includes('capo') || (text.includes('(') && text.includes(')'))) {
            p.innerHTML = p.innerHTML.replace(/\(([^)]+)\)/g, (parenMatch, innerContent) => {
                const formattedInner = innerContent.replace(CHORD_TOKEN_REGEX, (match, soloSlash, root, qualityAndExt, bass, bassExt) => {
                    if (soloSlash) {
                        const pitch = soloSlash.slice(1);
                        const capPitch = pitch.charAt(0).toUpperCase() + pitch.slice(1).replace(/#/g, '♯').replace(/b/g, '♭');
                        return isFancyFormattingMode ? `/<sub>${capPitch}</sub>` : `/${capPitch}`;
                    }
                    return formatChordTokenHtml(root, qualityAndExt, bass, bassExt, isFancyFormattingMode);
                });
                return `(${formattedInner})`;
            });
        }
    });

    return container.innerHTML;
}

// Convert chord accidentals (# and b) to authentic musical typographic glyphs (♯ and ♭)
function applyMusicalAccidentalGlyphs(html) {
    if (!html) return html;
    let h = html;
    h = h.replace(/(?<=\/[A-Ga-g])#/g, '♯');
    h = h.replace(/\b([A-Ga-g])#/g, '$1♯');
    h = h.replace(/\b([A-Ga-g])b(?=[0-9/m\s:\|,\(\)\-\.<>]|$)/g, '$1♭');
    h = h.replace(/(?<=\/[A-Ga-g])b(?=[0-9/m\s:\|,\(\)\-\.<>]|$)/g, '♭');
    return h;
}

// Revert musical accidental glyphs (♯ and ♭) to standard ASCII (# and b)
function revertToAsciiAccidentals(html) {
    if (!html) return html;
    return html.replace(/♯/g, '#').replace(/♭/g, 'b');
}

// Convert Word-authored 1st and 2nd repeat indicators into authentic sheet-music volta brackets:
// In Word docx charts (e.g. Matter of Time, Better With Practice, Lite Brite, Local Band):
// Brad wrote "1._________ 2.______" on the line above repeat measures.
// In Fancy mode ([¶] ON):
// - Renders clean CSS volta brackets over the respective measures:
//   Ending 1 has a closed right tick at ':||', Ending 2 has an open right tick.
// In Plain mode ([¶] OFF):
// - Leaves the original docx volta bars and ASCII layout 100% as-is so users see Brad's exact raw notation.
function compressMeasureWhitespaceFancy(html, isFancy) {
    if (!html || !isFancy) return html;
    const paras = html.match(/<p[^>]*>[\s\S]*?<\/p>/gi);
    if (!paras || paras.length === 0) return html;

    const outParas = [];
    let i = 0;
    while (i < paras.length) {
        let currP = paras[i];
        let nextP = (i + 1 < paras.length) ? paras[i + 1] : null;

        let rawCurr = currP.replace(/<[^>]+>/g, '');
        let rawNext = nextP ? nextP.replace(/<[^>]+>/g, '') : '';

        // Check if currP starts with a section label (e.g. 'VERSE 2:') but also has floating annotations
        const secLabelMatch = rawCurr.match(/^\s*(VERSE\s*[0-9]*|CHORUS\s*[0-9]*|BRIDGE|INTRO|OUTRO|TAG)\s*:\s*/i);
        if (secLabelMatch && !rawCurr.includes('|') && !/(?:\b|\s)1\.[_\s]+/.test(rawCurr)) {
            const afterLabel = rawCurr.slice(secLabelMatch[0].length);
            if ((/\b[1-9](?:-[0-9&]+|\s+[0-9&]+)+/.test(afterLabel) || /\b&-[0-9]+/.test(afterLabel)) && nextP && rawNext.includes('|')) {
                outParas.push(`<p>${secLabelMatch[0].trim()}</p>`);
                const padSpaces = ' '.repeat(secLabelMatch[0].length);
                currP = `<p>${padSpaces}${afterLabel}</p>`;
                rawCurr = padSpaces + afterLabel;
            }
        }

        // Check if currP is a floating annotation line indexing nextP:
        // (has spaces before meter like 1/2, 2/2, 3/4, or arrows ←, or beat counts 1 2 3, 1-2 &-3 4, above a chord line with '|')
        const isFloatingAnnotation = nextP && rawNext.includes('|') && !rawCurr.includes('|') &&
            !/(?:\b|\s)1\.[_\s]+/.test(rawCurr) &&
            (/(?:\s{2,}|^)\b[1-9]\/[1-9]\b/.test(rawCurr) ||
             /[\uf0df\uf0e0←→]/.test(rawCurr) ||
             /\b1\s+2\s+3\b/.test(rawCurr) ||
             /\b[1-9](?:-[0-9&]+|\s+[0-9&]+)+/.test(rawCurr) ||
             /\b&-[0-9]+/.test(rawCurr));

        if (isFloatingAnnotation) {
            // Measure-aware alignment: find bar boundaries in original vs compressed chord line
            const delimRegex = /(\|{1,2}:?|:?\|{1,2})/g;
            const delims = [];
            let dm;
            while ((dm = delimRegex.exec(rawNext)) !== null) {
                delims.push({ text: dm[0], start: dm.index });
            }

            // Calculate compressed barline coordinates
            const parts = rawNext.split(/(\|{1,2}:?|:?\|{1,2})/g);
            const compParts = [];
            const compBarStarts = [];
            let currLen = 0;
            for (const p of parts) {
                if (/^(\|{1,2}:?|:?\|{1,2})$/.test(p)) {
                    compBarStarts.push(currLen);
                    compParts.push(p);
                    currLen += p.length;
                } else {
                    const compressedText = p.replace(/ {2,}/g, ' ');
                    compParts.push(compressedText);
                    currLen += compressedText.length;
                }
            }
            const compNextRaw = compParts.join('');
            const origBarStarts = delims.map(d => d.start);

            // Remap tokens in rawCurr so they stay measure-aware and locked above target bars
            const cleanedCurr = rawCurr.replace(/\uf0df/g, '←').replace(/\uf0e0/g, '→');
            const tokenRegex = /\S+/g;
            let m;
            const tokens = [];
            while ((m = tokenRegex.exec(cleanedCurr)) !== null) {
                tokens.push({ text: m[0], start: m.index });
            }

            if (tokens.length > 0) {
                const compTopArr = new Array(compNextRaw.length).fill(' ');
                let prevTargetPos = -1;

                // Check if tokens are rhythmic hits (e.g. 1-2 &-3 4) targeting a multi-chord push measure
                const isRhythmHits = tokens.some(t => /\b[1-9](?:-[0-9&]+|\s+[0-9&]+)+/.test(t.text) || /\b&-[0-9]+/.test(t.text));
                let pushMeasureIdx = -1;
                if (isRhythmHits) {
                    for (let b = 0; b < origBarStarts.length - 1; b++) {
                        const mText = rawNext.slice(origBarStarts[b], origBarStarts[b + 1]);
                        if ((mText.match(/\//g) || []).length >= 2) {
                            pushMeasureIdx = b;
                            break;
                        }
                    }
                }

                for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
                    const tok = tokens[tIdx];
                    let targetMeasureIdx = -1;
                    for (let idx = 0; idx < origBarStarts.length; idx++) {
                        if (tok.start >= origBarStarts[idx]) {
                            targetMeasureIdx = idx;
                        } else {
                            break;
                        }
                    }

                    if (isRhythmHits && pushMeasureIdx !== -1) {
                        targetMeasureIdx = pushMeasureIdx;
                    }

                    let targetPos;
                    if (targetMeasureIdx >= 0 && targetMeasureIdx < compBarStarts.length) {
                        const mStart = compBarStarts[targetMeasureIdx];
                        const mEnd = (targetMeasureIdx + 1 < compBarStarts.length) ? compBarStarts[targetMeasureIdx + 1] : compNextRaw.length;
                        const mText = compNextRaw.slice(mStart, mEnd);

                        // If measure contains multiple chords with '/', align tokens to chords
                        const chordMatches = [];
                        const cRegex = /[A-Ga-g][#b♭♯]?[^\s\/\|]*/g;
                        let cm;
                        while ((cm = cRegex.exec(mText)) !== null) {
                            chordMatches.push(mStart + cm.index);
                        }

                        if (isRhythmHits && chordMatches.length >= tokens.length && tIdx < chordMatches.length) {
                            targetPos = chordMatches[tIdx];
                        } else if (!isRhythmHits && targetMeasureIdx < origBarStarts.length) {
                            const origMStart = origBarStarts[targetMeasureIdx];
                            const origMEnd = (targetMeasureIdx + 1 < origBarStarts.length) ? origBarStarts[targetMeasureIdx + 1] : rawNext.length;
                            const ratio = (tok.start - origMStart) / Math.max(1, origMEnd - origMStart);
                            targetPos = Math.round(mStart + ratio * Math.max(1, mEnd - mStart));
                        } else {
                            targetPos = mStart + 1 + tIdx * 5;
                        }
                    } else {
                        targetPos = tok.start;
                    }

                    if (targetPos <= prevTargetPos) {
                        targetPos = prevTargetPos + 1;
                    }

                    while (compTopArr.length < targetPos + tok.text.length) {
                        compTopArr.push(' ');
                    }

                    for (let j = 0; j < tok.text.length; j++) {
                        compTopArr[targetPos + j] = tok.text[j];
                    }

                    prevTargetPos = targetPos + tok.text.length;
                }

                outParas.push(`<p>${compTopArr.join('').replace(/\s+$/, '')}</p>`);
            } else {
                outParas.push(currP);
            }
            i++;
            continue;
        }

        // Only compress lines with measure bars '|' that are NOT volta header lines ('1.___')
        if (rawCurr.includes('|') && !/(?:\b|\s)1\.[_\s]+/.test(rawCurr)) {
            // Check if next line is an under-chord annotation (backing vocals, dialogue, performance cues)
            const isUnderChordAnnotation = nextP && !rawNext.includes('|') &&
                !/^\s*(?:VERSE|CHORUS|BRIDGE|INTRO|OUTRO|TAG)\b/i.test(rawNext) &&
                (rawNext.startsWith(' ') || rawNext.startsWith('\t') || rawNext.search(/\S/) >= 2) &&
                /[a-zA-Z0-9]/.test(rawNext) &&
                !/(?:\b|\s)1\.[_\s]+/.test(rawNext);

            // Compress runs of 2+ spaces down to 1 space outside HTML tags
            const parts = currP.split(/(<[^>]+>)/g);
            for (let k = 0; k < parts.length; k += 2) {
                parts[k] = parts[k].replace(/ {2,}/g, ' ');
            }
            outParas.push(parts.join(''));

            if (isUnderChordAnnotation) {
                const delimRegex = /(\|{1,2}:?|:?\|{1,2})/g;
                const delims = [];
                let dm;
                while ((dm = delimRegex.exec(rawCurr)) !== null) {
                    delims.push({ text: dm[0], start: dm.index });
                }

                const compParts = [];
                const compBarStarts = [];
                let currLen = 0;
                const splitCurr = rawCurr.split(/(\|{1,2}:?|:?\|{1,2})/g);
                for (const p of splitCurr) {
                    if (/^(\|{1,2}:?|:?\|{1,2})$/.test(p)) {
                        compBarStarts.push(currLen);
                        compParts.push(p);
                        currLen += p.length;
                    } else {
                        const pClean = p.replace(/ {2,}/g, ' ');
                        compParts.push(pClean);
                        currLen += pClean.length;
                    }
                }
                const compChordRaw = compParts.join('');
                const origBarStarts = delims.map(d => d.start);

                // Group words into phrases (separated by 2+ spaces or tabs) so multi-word lyrics remain intact
                const phraseRegex = /\S+(?:\s\S+)*/g;
                const phrases = [];
                let pm;
                while ((pm = phraseRegex.exec(rawNext)) !== null) {
                    phrases.push({ text: pm[0], start: pm.index });
                }

                if (phrases.length > 0) {
                    const compBotArr = new Array(compChordRaw.length).fill(' ');
                    let currCursor = 0;
                    for (const phr of phrases) {
                        let targetMeasureIdx = -1;
                        for (let idx = 0; idx < origBarStarts.length; idx++) {
                            if (phr.start >= origBarStarts[idx]) {
                                targetMeasureIdx = idx;
                            } else {
                                break;
                            }
                        }

                        let targetPos;
                        if (targetMeasureIdx >= 0 && targetMeasureIdx < compBarStarts.length) {
                            targetPos = compBarStarts[targetMeasureIdx] + 1;
                        } else {
                            targetPos = phr.start;
                        }

                        if (targetPos < currCursor) {
                            targetPos = currCursor;
                        }

                        while (compBotArr.length < targetPos + phr.text.length) {
                            compBotArr.push(' ');
                        }

                        for (let j = 0; j < phr.text.length; j++) {
                            compBotArr[targetPos + j] = phr.text[j];
                        }

                        currCursor = targetPos + phr.text.length + 1;
                    }

                    outParas.push(`<p>${compBotArr.join('').replace(/\s+$/, '')}</p>`);
                } else {
                    outParas.push(nextP);
                }
                i += 2;
                continue;
            }

            i++;
            continue;
        } else {
            outParas.push(currP);
            i++;
        }
    }

    return outParas.join('');
}

function formatVoltaEndings(html, isFancy) {
    if (!html || !isFancy) return html;
    const ENDING_HDR_REGEX = /(?:\b|\s)(1\.[_\s]+(?:[1-9]\/[1-9][_\s]*)*(?:2\.|➔|->|\uf0e0)[_\s]*)/i;

    const rawParas = html.match(/<p[^>]*>[\s\S]*?<\/p>/gi);
    if (!rawParas || rawParas.length === 0) return html;

    // Pre-split any paragraph that combines a 1.___ 2.___ header with '||: ... :||' on the same line
    // (e.g. pocket-knife CHORUS 1 & 2, sugar-town CHORUS 3)
    const paras = [];
    for (const p of rawParas) {
        const txt = p.replace(/<[^>]+>/g, '');
        const mSameLine = txt.match(ENDING_HDR_REGEX);
        if (mSameLine && txt.includes(':||')) {
            const afterHdrIdx = mSameLine.index + mSameLine[0].length;
            const chordStartRel = txt.slice(afterHdrIdx).search(/\|\|:|\|/);
            if (chordStartRel !== -1) {
                const splitIdx = afterHdrIdx + chordStartRel;
                paras.push(`<p>${txt.slice(0, splitIdx)}</p>`);
                paras.push(`<p>${txt.slice(splitIdx)}</p>`);
                continue;
            }
        }
        paras.push(p);
    }

    const outParas = [];
    let i = 0;
    while (i < paras.length) {
        const pCurr = paras[i];
        const txtCurr = pCurr.replace(/<[^>]+>/g, '');
        const mHdr = txtCurr.match(ENDING_HDR_REGEX);

        if (mHdr) {
            // Look ahead up to 3 paragraphs for the target chord line containing ':||'
            let targetIdx = -1;
            for (let k = i + 1; k < Math.min(i + 4, paras.length); k++) {
                const txtCandidate = paras[k].replace(/<[^>]+>/g, '');
                if (txtCandidate.includes(':||')) {
                    targetIdx = k;
                    break;
                }
            }

            if (targetIdx !== -1) {
                // Extract prefix before 1.___ and suffix after 2.___
                let prefix = txtCurr.slice(0, mHdr.index).trim();
                const suffix = txtCurr.slice(mHdr.index + mHdr[0].length).trim();

                // If prefix is an orphan opening meter like 2/2 and next line is a section label (VERSE, INTRO, CHORUS, BRIDGE):
                // Merge it cleanly into the section label to eliminate the orphan 1-token line at the top
                if (prefix && /^[1-9]\/[1-9]$/.test(prefix) && i + 1 < targetIdx) {
                    const pNextLine = paras[i + 1];
                    const txtNextLine = pNextLine.replace(/<[^>]+>/g, '');
                    if (/^\s*(?:VERSE|INTRO|CHORUS|BRIDGE)\b/i.test(txtNextLine)) {
                        paras[i + 1] = pNextLine.replace(/^(<p[^>]*>\s*(?:VERSE|INTRO|CHORUS|BRIDGE)[^:]*:)/i, `$1 (${prefix})`);
                        prefix = '';
                    }
                }

                if (prefix) {
                    outParas.push(`<p>${prefix}</p>`);
                }

                // Check intervening lines for trailing meter annotations (e.g. '1/2 2/2' in VERSE 1)
                let interveningAnnot = null;
                for (let j = i + 1; j < targetIdx; j++) {
                    const pInter = paras[j];
                    const txtInter = pInter.replace(/<[^>]+>/g, '');
                    const mInterMeter = txtInter.match(/(?:\s{2,}|^)([1-9]\/[1-9]\s+[1-9]\/[1-9]|[1-9]\/[1-9])\s*$/);
                    if (mInterMeter) {
                        interveningAnnot = mInterMeter[1].trim();
                        const cleanInter = txtInter.slice(0, mInterMeter.index).trim();
                        outParas.push(`<p>${cleanInter}</p>`);
                    } else {
                        outParas.push(pInter);
                    }
                }

                // Wrap ending measures in paras[targetIdx] with volta brackets
                const pNext = paras[targetIdx];
                const rawNext = pNext.replace(/<[^>]+>/g, '');

                const delimRegex = /(\|{1,2}:?|:?\|{1,2})/g;
                const delims = [];
                let dm;
                while ((dm = delimRegex.exec(rawNext)) !== null) {
                    delims.push({ text: dm[0], start: dm.index, end: dm.index + dm[0].length });
                }
                const repBars = delims.filter(d => d.text.includes(':||'));

                if (repBars.length > 0) {
                    const repBar = repBars[0];
                    const m1 = txtCurr.match(/1\.[_]+/);
                    const m2 = txtCurr.match(/2\.[_]+/);

                    const delimsBefore = delims.filter(d => d.end <= repBar.start);
                    const delimsAfter = delims.filter(d => d.start >= repBar.end);

                    // Ending 2 end bar:
                    // If a trailing meter (e.g. '2/4 2/2') exists and more than 1 measure follows :||,
                    // the last measure is the turnaround exit measure under that annotation!
                    const trailingMatch = txtCurr.slice(mHdr.index + mHdr[0].length).match(/\S.*$/);
                    let e2_end_bar = null;
                    if (trailingMatch && delimsAfter.length > 1) {
                        e2_end_bar = delimsAfter[delimsAfter.length - 2];
                    } else if (delimsAfter.length > 0) {
                        e2_end_bar = delimsAfter[delimsAfter.length - 1];
                    }

                    const barsInE2 = Math.max(1, delimsAfter.filter(d => d.end <= e2_end_bar.end).length);
                    let barsInE1 = barsInE2;
                    if (m1 && m2) {
                        const u1 = (m1[0].match(/_/g) || []).length;
                        const u2 = (m2[0].match(/_/g) || []).length;
                        if (u1 >= u2 * 1.4) {
                            barsInE1 = Math.round(barsInE2 * (u1 / u2));
                        }
                    }

                    let e1_start_bar = null;
                    if (m1) {
                        for (const d of delimsBefore) {
                            if (d.start >= m1.index - 3) {
                                e1_start_bar = d;
                                break;
                            }
                        }
                    }
                    if (!e1_start_bar) {
                        if (delimsBefore.length >= barsInE1) {
                            e1_start_bar = delimsBefore[delimsBefore.length - barsInE1];
                        } else if (delimsBefore.length > 0) {
                            e1_start_bar = delimsBefore[0];
                        }
                    }

                    const mainBody = e1_start_bar ? rawNext.slice(0, e1_start_bar.start) : '';
                    const ending1Content = e1_start_bar ? rawNext.slice(e1_start_bar.end, repBar.start) : rawNext.slice(0, repBar.start);
                    const ending2Content = e2_end_bar ? rawNext.slice(repBar.end, e2_end_bar.start) : rawNext.slice(repBar.end);
                    const trailingChords = e2_end_bar ? rawNext.slice(e2_end_bar.start) : '';

                    const v1 = `<span class="volta-box volta-1"><span class="volta-num">1.</span><span class="volta-content">${ending1Content}:||</span></span>`;
                    const hasV2Content = ending2Content.trim().length > 0;
                    const v2 = hasV2Content ? `<span class="volta-box volta-2"><span class="volta-num">2.</span><span class="volta-content">${ending2Content}</span></span>` : '';

                    const sep = mainBody.endsWith('|') ? '' : '|';

                    const plainBeforeV2 = mainBody + sep + `1. ${ending1Content}:|| `;
                    const plainBeforeTrailing = plainBeforeV2 + (hasV2Content ? `2. ${ending2Content} ` : '');

                    if (interveningAnnot) {
                        const v2AnnotP = ' '.repeat(Math.max(1, plainBeforeV2.length)) + interveningAnnot;
                        outParas.push(`<p>${v2AnnotP}</p>`);
                    } else if (suffix && (/[1-9]\/[1-9]/.test(suffix) || /[\uf0df\uf0e0←→]/.test(suffix))) {
                        const trailingAnnotP = ' '.repeat(Math.max(1, plainBeforeTrailing.length)) + suffix;
                        outParas.push(`<p>${trailingAnnotP}</p>`);
                    }

                    const chordP = `<p>${mainBody}${sep}${v1}${v2 ? ' ' + v2 : ''}${trailingChords}</p>`;
                    outParas.push(chordP);
                    i = targetIdx + 1;
                    continue;
                }
            }
        }

        outParas.push(pCurr);
        i++;
    }

    return outParas.join('');
}
let currentTransposeSemitones = 0;
let rawCurrentDocxHtml = null;
let currentAccidentalMode = 'auto'; // 'auto', 'sharp', 'flat'
let isFancyFormattingMode = true; // Toggle for superscript/subscript visual styling (¶)

// Chart Font Size Zoom controls (persisted in localStorage)
let currentChartFontScale = 1.0;
try {
    const savedScale = parseFloat(localStorage.getItem('bradyoder_chart_font_scale'));
    if (!isNaN(savedScale) && savedScale >= 0.6 && savedScale <= 1.6) {
        currentChartFontScale = savedScale;
    }
} catch (e) {}

function applyChartFontScale(scale) {
    currentChartFontScale = Math.min(1.6, Math.max(0.6, Math.round(scale * 100) / 100));
    document.documentElement.style.setProperty('--chart-font-scale', currentChartFontScale.toString());
    try {
        localStorage.setItem('bradyoder_chart_font_scale', currentChartFontScale.toString());
    } catch (e) {}
}

// Pitch transposition data structures
const PITCH_SEMITONE_MAP = {
    'C': 0, 'B#': 0, 'B♯': 0,
    'C#': 1, 'C♯': 1, 'Db': 1, 'D♭': 1,
    'D': 2,
    'D#': 3, 'D♯': 3, 'Eb': 3, 'E♭': 3,
    'E': 4, 'Fb': 4, 'F♭': 4,
    'F': 5, 'E#': 5, 'E♯': 5,
    'F#': 6, 'F♯': 6, 'Gb': 6, 'G♭': 6,
    'G': 7,
    'G#': 8, 'G♯': 8, 'Ab': 8, 'A♭': 8,
    'A': 9,
    'A#': 10, 'A♯': 10, 'Bb': 10, 'B♭': 10,
    'B': 11, 'Cb': 11, 'C♭': 11
};
// Scales with authentic musical glyphs: Sharp ♯ (U+266F) and Flat ♭ (U+266D)
const SHARP_SCALE_FANCY = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT_SCALE_FANCY  = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
// Scales with standard ASCII characters: Sharp # and Flat b
const SHARP_SCALE_ASCII = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_SCALE_ASCII  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function transposePitchString(pitch, semitones, preferFlat = false) {
    if (!pitch) return pitch;
    const isLower = pitch === pitch.toLowerCase();
    // Normalize pitch casing e.g. "f#" -> "F#", "f♯" -> "F♯", "eb" -> "Eb", "e♭" -> "E♭", "b" -> "B"
    let norm = pitch.charAt(0).toUpperCase();
    if (pitch.length > 1) {
        norm += pitch.slice(1).replace(/b/g, 'b');
    }
    if (!(norm in PITCH_SEMITONE_MAP)) return pitch;
    let semitoneVal = (PITCH_SEMITONE_MAP[norm] + semitones) % 12;
    if (semitoneVal < 0) semitoneVal += 12;
    let scale;
    if (isFancyFormattingMode) {
        scale = preferFlat ? FLAT_SCALE_FANCY : SHARP_SCALE_FANCY;
    } else {
        scale = preferFlat ? FLAT_SCALE_ASCII : SHARP_SCALE_ASCII;
    }
    const transposed = scale[semitoneVal];
    if (isFancyFormattingMode) {
        return transposed;
    }
    return isLower ? transposed.toLowerCase() : transposed;
}

// Regex matching individual chords and slash bass tokens across all Brad Yoder charts
// Handles standard ASCII (#, b) and Unicode musical accidentals (♯, ♭):
// Handles: G, f#m, f#msus, F#7/A#, bm, /C#, /A, B579, Gadd9, C/E, D♭, E♭, dm11, Em9-5, Gmaj7+11, Am#6, Dsus79, Emb5, G/Bo, Bbadd9maj7,
// and supports inner HTML tags like dm<sup>9</sup> or F<sup>maj7</sup> in fancy mode,
// as well as parenthesized add extensions like C(add9) or G(+11).
const CHORD_TOKEN_REGEX = /(?<![A-Za-z0-9_#♯*])(?:(\/[A-Ga-g][#b♯♭]?)|([A-Ga-g][#b♯♭]?)((?:<[^>]+>|\([+0-9a-zA-Z#b♯♭-]+\)|maj|min|dim|aug|sus|add|m|[0-9#b♯♭+-])*)(?:\/([A-Ga-g][#b♯♭]?)([0-9a-z#b♯♭+-]*)?)?)(?![A-Za-z0-9_#♯])/g;

function transposeChordString(text, semitones, preferFlat = false) {
    if (semitones === 0) return text;
    return text.replace(CHORD_TOKEN_REGEX, (match, soloSlash, root, qualityAndExt, bass, bassExt) => {
        if (soloSlash) {
            const pitch = soloSlash.slice(1);
            const capPitch = transposePitchString(pitch, semitones, preferFlat);
            const finalPitch = isFancyFormattingMode ? `/<sub>${capPitch}</sub>` : `/${capPitch}`;
            return `<span class="docx-chord-transposed">${finalPitch}</span>`;
        }
        if (!root) return match;
        const newRoot = transposePitchString(root, semitones, preferFlat);

        // Quality and extensions (m, maj7, (add9), sus, etc.)
        const cleanExt = (qualityAndExt || '').replace(/<\/?(?:sup|sub)>/gi, '');
        let finalExt = isFancyFormattingMode ? cleanExt.replace(/#/g, '♯').replace(/b/g, '♭') : cleanExt.replace(/♯/g, '#').replace(/♭/g, 'b');
        const extHtml = formatChordExtensionHtml(finalExt, isFancyFormattingMode);

        // Bass note: subscript in fancy mode
        let bassHtml = '';
        if (bass) {
            const capBass = transposePitchString(bass, semitones, preferFlat);
            const bExt = (bassExt || '').replace(/<\/?(?:sup|sub)>/gi, '');
            const finalExt = isFancyFormattingMode ? bExt.replace(/#/g, '♯').replace(/b/g, '♭') : bExt.replace(/♯/g, '#').replace(/♭/g, 'b');
            bassHtml = isFancyFormattingMode ? `/<sub>${capBass}${finalExt}</sub>` : `/${capBass}${finalExt}`;
        }

        return `<span class="docx-chord-transposed">${newRoot}${extHtml}${bassHtml}</span>`;
    });
}

function transposeChartHtml(html, semitones) {
    if (!html) return html;

    // Decide flat vs sharp preference based on accidentalMode toggle or transposition direction
    let preferFlat = false;
    if (currentAccidentalMode === 'flat') {
        preferFlat = true;
    } else if (currentAccidentalMode === 'sharp') {
        preferFlat = false;
    } else {
        // 'auto' mode: default to flat when transposing downward, sharp when upward
        preferFlat = semitones < 0;
    }

    // Use DOMParser to process paragraph by paragraph without corrupting HTML tags
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${html}</div>`, 'text/html');
    const container = doc.body.firstElementChild;
    if (!container) return html;

    const paragraphs = container.querySelectorAll('p, tr');
    paragraphs.forEach(p => {
        const text = p.textContent || "";
        // Transpose if line contains measure bars (|) or chord indicators
        if (text.includes('|') || text.includes('||:') || text.includes(':||')) {
            // Chord measure line
            p.innerHTML = transposeChordString(p.innerHTML, semitones, preferFlat);
        } else if (text.includes('capo') || (text.includes('(') && text.includes(')'))) {
            // Header line with key metadata like "(D, C capo 2)" or "(Eb=C capo3)"
            p.innerHTML = p.innerHTML.replace(/\(([^)]+)\)/g, (parenMatch, innerContent) => {
                const transposedInner = transposeChordString(innerContent, semitones, preferFlat);
                return `(${transposedInner})`;
            });
        }
    });

    return container.innerHTML;
}

function updateTransposeUI() {
    const container = document.getElementById("chart-tools-container");
    const pill = document.getElementById("chart-tools-pill");
    const pillKeyBadge = document.getElementById("chart-pill-key-badge");
    const controls = document.getElementById("transpose-controls");
    const label = document.getElementById("transpose-semitones");
    const accidentalBtn = document.getElementById("transpose-accidental-btn");
    const fancyBtn = document.getElementById("transpose-fancy-btn");
    const divider = document.querySelector(".chart-tools-divider");
    if (!container || !label) return;

    // Check if current chart is DOCX / flexible notation
    const hasDocx = Boolean(rawCurrentDocxHtml || document.querySelector("#chart-container .docx-content"));
    if (!hasDocx) {
        container.style.display = "none";
        container.classList.remove("expanded");
        return;
    }

    container.style.display = "inline-flex";

    // If Numbers chart or un-transposable docx, hide transpose group but show view group
    if (!rawCurrentDocxHtml) {
        if (controls) controls.style.display = "none";
        if (divider) divider.style.display = "none";
        if (pillKeyBadge) pillKeyBadge.innerText = "View";
        if (pill) pill.classList.remove("active");
    } else {
        if (controls) controls.style.display = "inline-flex";
        if (divider) divider.style.display = "block";

        if (currentTransposeSemitones === 0) {
            label.innerText = "Orig";
            label.classList.remove("active");
            label.title = "Original key (click to reset)";
            if (pillKeyBadge) pillKeyBadge.innerText = "Orig";
            if (pill) pill.classList.remove("active");
        } else {
            const sign = currentTransposeSemitones > 0 ? `+${currentTransposeSemitones}` : `${currentTransposeSemitones}`;
            label.innerText = sign;
            label.classList.add("active");
            label.title = `Transposed ${sign} semitones (click to reset to original)`;
            if (pillKeyBadge) pillKeyBadge.innerText = sign;
            if (pill) pill.classList.add("active");
        }
    }

    if (accidentalBtn) {
        if (currentTransposeSemitones === 0) {
            accidentalBtn.style.visibility = "hidden";
            accidentalBtn.style.pointerEvents = "none";
        } else {
            accidentalBtn.style.visibility = "visible";
            accidentalBtn.style.pointerEvents = "auto";
        }

        if (currentAccidentalMode === 'sharp') {
            accidentalBtn.innerText = "♯";
            accidentalBtn.title = "Spelling: Sharps (click for Flats ♭)";
            accidentalBtn.style.color = "#0284c7";
        } else if (currentAccidentalMode === 'flat') {
            accidentalBtn.innerText = "♭";
            accidentalBtn.title = "Spelling: Flats (click for Auto)";
            accidentalBtn.style.color = "#0284c7";
        } else {
            accidentalBtn.innerText = "♯/♭";
            accidentalBtn.title = "Spelling: Auto (click for Sharps ♯)";
            accidentalBtn.style.color = "#71717a";
        }
    }

    if (fancyBtn) {
        if (isFancyFormattingMode) {
            fancyBtn.classList.add("active");
            fancyBtn.title = "Fancy formatting: ON (superscripts/subscripts active). Click to flatten.";
        } else {
            fancyBtn.classList.remove("active");
            fancyBtn.title = "Fancy formatting: OFF (flattened baseline). Click for fancy.";
        }
    }
}

// Generate the top tuning/capo banner for the chart with dynamic Capo fret shifting
function getTuningBannerHtml(semitones) {
    if (!currentActiveSong) return '';
    const rawTuning = (currentActiveSong.tuning_capo || '').trim();
    if (!rawTuning) return '';

    let preferFlat = false;
    if (currentAccidentalMode === 'flat') {
        preferFlat = true;
    } else if (currentAccidentalMode === 'sharp') {
        preferFlat = false;
    } else {
        preferFlat = semitones < 0;
    }

    let displayTuning = rawTuning;

    if (semitones === 0) {
        if (isFancyFormattingMode) {
            displayTuning = applyMusicalAccidentalGlyphs(displayTuning);
        } else {
            displayTuning = revertToAsciiAccidentals(displayTuning);
        }
    } else {
        // 1. Transpose the root sounding key (first pitch at beginning of string)
        displayTuning = displayTuning.replace(/^\s*([A-Ga-g][#b♯♭]?(?:\/[A-Ga-g][#b♯♭]?)?)/, (m, fullKey) => {
            if (fullKey.includes('/')) {
                const parts = fullKey.split('/');
                return transposePitchString(parts[0], semitones, preferFlat) + '/' + transposePitchString(parts[1], semitones, preferFlat);
            }
            return transposePitchString(fullKey, semitones, preferFlat);
        });

        // 2. Dynamically calculate the new Capo fret position:
        // By shifting the capo fret by +semitones, the guitarist maintains the exact same hand shapes!
        // E.g. "D (G/Em, capo 7)" + 1 -> "D♯ (G/Em, capo 8)"
        // "D (G/Em, capo 7)" - 2 -> "C (G/Em, capo 5)"
        // "D (G/Em, capo 7)" - 7 -> "G (G/Em, open (no capo))"
        const capoRegex = /\bcapo\s*(\d+)(!?)/i;
        const capoMatch = displayTuning.match(capoRegex);
        if (capoMatch) {
            const origFret = parseInt(capoMatch[1], 10);
            const bang = capoMatch[2] || '';
            const newFret = origFret + semitones;
            let newCapoStr;
            if (newFret === 0) {
                newCapoStr = 'open (no capo)';
            } else if (newFret > 0) {
                newCapoStr = `capo ${newFret}${bang}`;
            } else {
                // When new fret is negative, wrap around 12 frets (e.g. fret -2 -> fret 10)
                const wrappedFret = ((newFret % 12) + 12) % 12;
                newCapoStr = `capo ${wrappedFret}${bang}`;
            }
            displayTuning = displayTuning.replace(capoRegex, newCapoStr);
        }

        // Apply accidental styling
        if (isFancyFormattingMode) {
            displayTuning = applyMusicalAccidentalGlyphs(displayTuning);
        } else {
            displayTuning = revertToAsciiAccidentals(displayTuning);
        }
    }

    let transBadge = '';
    if (semitones !== 0) {
        const sign = semitones > 0 ? `+${semitones}` : `${semitones}`;
        transBadge = `<span class="chart-tuning-pill-transposed">Transposed ${sign}</span>`;
    }

    return `<div class="chart-tuning-banner">
        <span class="chart-tuning-icon">🎸</span>
        <span class="chart-tuning-label">Key & Tuning:</span>
        <span class="chart-tuning-value">${displayTuning}</span>
        ${transBadge}
    </div>`;
}

function renderDocxChartHtml() {
    const chartContainer = document.getElementById("chart-container");
    if (!chartContainer) return;
    const docxDiv = chartContainer.querySelector(".docx-content");
    if (!docxDiv || !rawCurrentDocxHtml) return;

    let html;
    if (currentTransposeSemitones === 0 && currentAccidentalMode === 'auto') {
        html = isFancyFormattingMode ? formatChordsFancy(rawCurrentDocxHtml) : revertToAsciiAccidentals(rawCurrentDocxHtml);
    } else {
        html = transposeChartHtml(rawCurrentDocxHtml, currentTransposeSemitones);
        if (!isFancyFormattingMode) {
            html = revertToAsciiAccidentals(html);
        }
    }

    html = formatVoltaEndings(html, isFancyFormattingMode);
    html = compressMeasureWhitespaceFancy(html, isFancyFormattingMode);
    const bannerHtml = getTuningBannerHtml(currentTransposeSemitones);
    docxDiv.innerHTML = bannerHtml + html;
}

function toggleFancyFormattingMode() {
    isFancyFormattingMode = !isFancyFormattingMode;
    const chartContainer = document.getElementById("chart-container");
    if (chartContainer) {
        const docxDiv = chartContainer.querySelector(".docx-content");
        if (docxDiv) {
            if (isFancyFormattingMode) {
                docxDiv.classList.add("docx-fancy-mode");
            } else {
                docxDiv.classList.remove("docx-fancy-mode");
            }
        }
    }
    renderDocxChartHtml();
    updateTransposeUI();
}

function applyTransposition(delta, absolute = false) {
    if (!rawCurrentDocxHtml) return;
    if (absolute) {
        currentTransposeSemitones = delta;
    } else {
        currentTransposeSemitones += delta;
        // Clamp to -11 to +11 semitones
        if (currentTransposeSemitones > 11) currentTransposeSemitones -= 12;
        if (currentTransposeSemitones < -11) currentTransposeSemitones += 12;
    }

    updateTransposeUI();
    renderDocxChartHtml();
}

function toggleAccidentalMode() {
    if (currentAccidentalMode === 'auto') {
        currentAccidentalMode = 'sharp';
    } else if (currentAccidentalMode === 'sharp') {
        currentAccidentalMode = 'flat';
    } else {
        currentAccidentalMode = 'auto';
    }

    updateTransposeUI();
    renderDocxChartHtml();
}

function setupTransposeControls() {
    const toolsContainer = document.getElementById("chart-tools-container");
    const toolsPill = document.getElementById("chart-tools-pill");
    const toolsCloseBtn = document.getElementById("chart-tools-close-btn");
    const toolsDrawer = document.getElementById("chart-tools-drawer");

    if (toolsPill && toolsContainer) {
        toolsPill.onclick = (e) => {
            e.stopPropagation();
            toolsContainer.classList.add("expanded");
        };
    }
    if (toolsCloseBtn && toolsContainer) {
        toolsCloseBtn.onclick = (e) => {
            e.stopPropagation();
            toolsContainer.classList.remove("expanded");
        };
    }
    // Clicking anywhere outside collapses the drawer
    document.addEventListener("click", (e) => {
        if (toolsContainer && toolsContainer.classList.contains("expanded")) {
            if (!toolsContainer.contains(e.target)) {
                toolsContainer.classList.remove("expanded");
            }
        }
    });

    const downBtn = document.getElementById("transpose-down-btn");
    const upBtn = document.getElementById("transpose-up-btn");
    const resetBtn = document.getElementById("transpose-semitones");
    const accidentalBtn = document.getElementById("transpose-accidental-btn");
    const fancyBtn = document.getElementById("transpose-fancy-btn");

    if (downBtn) {
        downBtn.onclick = (e) => {
            e.stopPropagation();
            applyTransposition(-1);
        };
    }
    if (upBtn) {
        upBtn.onclick = (e) => {
            e.stopPropagation();
            applyTransposition(+1);
        };
    }
    if (resetBtn) {
        resetBtn.onclick = (e) => {
            e.stopPropagation();
            currentAccidentalMode = 'auto';
            applyTransposition(0, true);
        };
    }
    if (accidentalBtn) {
        accidentalBtn.onclick = (e) => {
            e.stopPropagation();
            toggleAccidentalMode();
        };
    }
    if (fancyBtn) {
        fancyBtn.onclick = (e) => {
            e.stopPropagation();
            toggleFancyFormattingMode();
        };
    }

    const fontDecBtn = document.getElementById("chart-font-decrease-btn");
    const fontIncBtn = document.getElementById("chart-font-increase-btn");
    if (fontDecBtn) {
        fontDecBtn.onclick = (e) => {
            e.stopPropagation();
            applyChartFontScale(currentChartFontScale - 0.08);
        };
    }
    if (fontIncBtn) {
        fontIncBtn.onclick = (e) => {
            e.stopPropagation();
            applyChartFontScale(currentChartFontScale + 0.08);
        };
    }
    // Initialize root CSS variable from persisted scale
    applyChartFontScale(currentChartFontScale);
}

// 4. Client-side chart rendering (PDF.js Canvas & Mammoth.js DOM injection)
async function loadChartFile(filename) {
    const ext = filename.split('.').pop().toLowerCase();
    const container = document.getElementById("chart-container");
    container.innerHTML = "<p style='color: #71717a;'>Loading chart...</p>";
    
    // Reset transposition state for new chart
    currentTransposeSemitones = 0;
    rawCurrentDocxHtml = null;
    updateTransposeUI();

    try {
        const fileResult = await fetchChartBuffer(filename);
        if (!fileResult.ok) {
            throw new Error(`Could not find chart file "${filename}"`);
        }

        const buffer = fileResult.buffer;
        const resolvedExt = (fileResult.path || filename).split('.').pop().toLowerCase();

        if (resolvedExt === 'docx' || resolvedExt === 'doc') {
            // Mammoth.js converts DOCX arrayBuffer into semantic HTML and injects directly into DOM
            const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
            let docxHtml = result.value || '<p>Document has no readable text.</p>';
            
            // Map Wingdings & Word SMP arrows (U+1F868 / 🡨) and Private Use Area (PUA) symbols to safe standard Unicode arrows
            docxHtml = docxHtml
                .replace(/[\u{1F800}-\u{1F8FF}\uF000-\uF0FF🡨\uD83E\uDC68]+/gu, '←')
                .replace(/&#x(?:[fF]0[dD][fF7]|1[fF]868);/gi, '←')
                .replace(/&#(?:61663|129128);/g, '←')
                .replace(/[\u{1F86A}\u{1F862}\uF0E0\uF0D8🡪]+/gu, '→')
                .replace(/[\u{1F869}\u{1F861}\uF0E1🡩]+/gu, '↑')
                .replace(/[\u{1F86B}\u{1F863}\uF0E2🡫]+/gu, '↓');
                
            // Clean Word formatting artifacts (superscripts for flats like B<sup>b</sup>, slashes, etc.)
            docxHtml = cleanMammothDocxHtml(docxHtml);
                
            // Check if this chart is a NUMBERS / Nashville chart (which is key-independent and shouldn't transpose)
            const isNumbersChart = /[-_ ]numbers(?:\.|\b)/i.test(filename) || 
                                   /[-_ ]numbers(?:\.|\b)/i.test(fileResult.path || "");
            if (!isNumbersChart) {
                rawCurrentDocxHtml = docxHtml;
            } else {
                rawCurrentDocxHtml = null; // Do not enable transposition controls for numbers charts
            }
            const fancyClass = isFancyFormattingMode ? "docx-fancy-mode" : "";
            let initialHtml = docxHtml;
            if (rawCurrentDocxHtml) {
                initialHtml = isFancyFormattingMode ? formatChordsFancy(docxHtml) : revertToAsciiAccidentals(docxHtml);
            }
            initialHtml = formatVoltaEndings(initialHtml, isFancyFormattingMode);
            initialHtml = compressMeasureWhitespaceFancy(initialHtml, isFancyFormattingMode);
            const bannerHtml = getTuningBannerHtml(0);
            container.innerHTML = `<div class="docx-content ${fancyClass}">${bannerHtml}${initialHtml}</div>`;
            updateTransposeUI();
        } else if (ext === 'pdf') {
            // PDF.js renders PDF pages client-side onto HTML5 Canvas elements
            container.innerHTML = `<div id="pdf-wrapper" class="pdf-viewer-container"></div>`;
            const pdfWrapper = document.getElementById("pdf-wrapper");

            const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
            const pdf = await loadingTask.promise;

            for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
                const page = await pdf.getPage(pageNum);
                
                // Set appropriate scale for crisp display
                const viewport = page.getViewport({ scale: 1.5 });
                const canvas = document.createElement("canvas");
                canvas.className = "pdf-page-canvas";
                const context = canvas.getContext("2d");
                canvas.height = viewport.height;
                canvas.width = viewport.width;

                pdfWrapper.appendChild(canvas);

                const renderContext = {
                    canvasContext: context,
                    viewport: viewport
                };
                await page.render(renderContext).promise;
            }
        } else if (ext === 'html' || ext === 'htm') {
            const text = new TextDecoder().decode(buffer);
            container.innerHTML = text;
        } else {
            // Plain text or fallback
            const text = new TextDecoder().decode(buffer);
            container.innerHTML = `<pre style="white-space: pre-wrap; font-family: inherit; font-size: 1rem; line-height: 1.5;">${text}</pre>`;
        }
    } catch (err) {
        console.error("Error rendering chart:", err);
        container.innerHTML = `<p style='color: #dc2626;'>Error loading chart file (${filename}): ${err.message}</p>`;
    }
}

window.onload = initApp;
