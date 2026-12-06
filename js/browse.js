(function (global) {
  'use strict';

  const {
    CONFIG,
    TMDBError,
    discoverMovies,
    escapeHtml,
    formatRating,
    formatReleaseDate,
    formatRuntime,
    formatYear,
    getBackdropUrl,
    getGenres,
    getMovieFullDetails,
    getMovieRecommendations,
    getMovieVideos,
    getMyList,
    getNowPlaying,
    getPopular,
    getPosterUrl,
    getTopGenresFromMyList,
    getTopRated,
    getTrendingWeek,
    getUpcoming,
    initApiKeyModal,
    initPageTransition,
    isInMyList,
    navigateWithFade,
    searchMovies,
    toggleMyList,
  } = global.CinePulse;

const state = {
  genreMap: new Map(),
  genreList: [],
  activeMoodId: 'all',
  activeGenreId: null,
  searchQuery: '',
  searchAbortController: null,
  featuredMovie: null,
  spotlightPool: [],
  spotlightIndex: 0,
  spotlightTimer: null,
  heroTrailerKey: null,
  heroMuted: true,
  heroPausedByModal: false,
  activeModalMovieId: null,
  modalMuted: true,
  rowMovies: new Map(),
  trendingMovies: [],
};

const els = {
  header: document.getElementById('siteHeader'),
  featuredHero: document.getElementById('featuredHero'),
  discoveryToolbar: document.getElementById('discoveryToolbar'),
  moodBar: document.getElementById('moodFilterBar'),
  genreBar: document.getElementById('genreFilterBar'),
  globalBanner: document.getElementById('globalBannerSection'),
  searchResultsSection: document.getElementById('searchResultsSection'),
  filteredResultsSection: document.getElementById('filteredResultsSection'),
  rowsStack: document.getElementById('rowsStack'),
  searchControl: document.getElementById('searchControl'),
  searchToggleBtn: document.getElementById('searchToggleBtn'),
  searchInput: document.getElementById('movieSearchInput'),
  searchClearBtn: document.getElementById('searchClearBtn'),
  movieModal: document.getElementById('movieModal'),
  movieModalBody: document.getElementById('movieModalBody'),
  movieModalCloseBtn: document.getElementById('movieModalCloseBtn'),
  footerYear: document.getElementById('footerYear'),
};

if (els.footerYear) {
  els.footerYear.textContent = String(new Date().getFullYear());
}

initPageTransition();

/* =========================================================
   YouTube Iframe PostMessage Helper (Mute / Unmute / Pause)
   ========================================================= */
function sendYouTubeCommand(iframeEl, func) {
  if (!iframeEl || !iframeEl.contentWindow) return;
  try {
    iframeEl.contentWindow.postMessage(
      JSON.stringify({ event: 'command', func, args: [] }),
      '*'
    );
  } catch {
    // Ignore cross-origin postMessage errors before frame readiness
  }
}

function getSpeakerSvg(muted) {
  if (muted) {
    return `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
        <line x1="22" y1="9" x2="16" y2="15"></line>
        <line x1="16" y1="9" x2="22" y2="15"></line>
      </svg>
    `;
  }
  return `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
    </svg>
  `;
}

function pickYouTubeTrailer(videosPayload) {
  const list = Array.isArray(videosPayload?.results) ? videosPayload.results : [];
  const yt = list.filter((v) => v.site === 'YouTube' && v.key);
  return (
    yt.find((v) => v.type === 'Trailer' && v.official) ||
    yt.find((v) => v.type === 'Trailer') ||
    yt.find((v) => v.type === 'Teaser') ||
    yt[0] ||
    null
  );
}

/* =========================================================
   Sticky Header & Scroll-Aware Hero Trailer Pause
   ========================================================= */
function updateHeaderScroll() {
  if (!els.header) return;
  const scrolled = window.scrollY > 24;
  els.header.classList.toggle('is-scrolled', scrolled);

  const heroIframe = document.getElementById('heroTrailerIframe');
  if (heroIframe && !state.heroPausedByModal) {
    if (window.scrollY > 520) {
      sendYouTubeCommand(heroIframe, 'pauseVideo');
    } else {
      sendYouTubeCommand(heroIframe, 'playVideo');
    }
  }
}
window.addEventListener('scroll', updateHeaderScroll, { passive: true });
updateHeaderScroll();

document.querySelectorAll('[data-landing-link]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    navigateWithFade(link.getAttribute('href') || 'index.html');
  });
});

document.querySelectorAll('[data-nav-target]').forEach((navLink) => {
  navLink.addEventListener('click', (e) => {
    e.preventDefault();
    const target = navLink.getAttribute('data-nav-target');
    document.querySelectorAll('[data-nav-target]').forEach((item) => {
      item.classList.toggle('is-active', item.getAttribute('data-nav-target') === target);
    });

    if (target === 'home') {
      resetDiscoveryFilters();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const sectionId =
      target === 'now-playing'
        ? 'row-now-playing'
        : target === 'popular'
          ? 'row-popular'
          : target === 'top-rated'
            ? 'row-top-rated'
            : 'row-my-list';

    if (state.searchQuery) {
      clearSearch();
    }
    const section = document.getElementById(sectionId);
    if (section) {
      const topOffset = section.getBoundingClientRect().top + window.scrollY - 82;
      window.scrollTo({ top: Math.max(0, topOffset), behavior: 'smooth' });
    }
  });
});

/* =========================================================
   Silent API Key Fallback Modal (Only on missing/invalid key error)
   ========================================================= */
const keyModal = initApiKeyModal({
  onKeyUpdated: () => {
    loadAllBrowseData();
  },
});

/* =========================================================
   Netflix-Style Movie Poster Cards
   ========================================================= */
function computeMatchScore(voteAverage) {
  if (typeof voteAverage !== 'number' || voteAverage <= 0) return null;
  return Math.min(99, Math.max(62, Math.round(voteAverage * 10)));
}

function buildMovieCardHtml(movie) {
  const title = movie.title || movie.name || 'Untitled';
  const poster = getPosterUrl(movie.poster_path);
  const match = computeMatchScore(movie.vote_average);
  const rating = formatRating(movie.vote_average);
  const year = formatYear(movie.release_date);
  const genreIds = Array.isArray(movie.genre_ids)
    ? movie.genre_ids
    : Array.isArray(movie.genres)
      ? movie.genres.map((g) => g.id)
      : [];
  const genresText = genreIds
    .map((id) => state.genreMap.get(id))
    .filter(Boolean)
    .slice(0, 2)
    .join(' · ');
  const saved = isInMyList(movie.id);

  return `
    <article class="movie-card" tabindex="0" data-movie-id="${movie.id}" aria-label="${escapeHtml(title)}">
      <img
        src="${escapeHtml(poster)}"
        alt="${escapeHtml(title)} poster"
        class="movie-card-img"
        loading="lazy"
        referrerpolicy="no-referrer"
        onerror="this.onerror=null;this.src='${CONFIG.FALLBACK_POSTER}';"
      />
      <div class="movie-card-overlay">
        <div class="movie-card-actions">
          <button type="button" class="btn-icon btn-icon-play" data-action="play" aria-label="Play trailer for ${escapeHtml(title)}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <polygon points="6 4 20 12 6 20 6 4"></polygon>
            </svg>
          </button>
          <button
            type="button"
            class="btn-icon ${saved ? 'is-saved' : ''}"
            data-action="watchlist"
            aria-label="${saved ? 'Remove from My List' : 'Add to My List'}"
            aria-pressed="${saved ? 'true' : 'false'}"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              ${saved ? '<path d="M20 6 9 17l-5-5"></path>' : '<path d="M12 5v14"></path><path d="M5 12h14"></path>'}
            </svg>
          </button>
          <button type="button" class="btn-icon btn-icon-info" data-action="info" aria-label="More info for ${escapeHtml(title)}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6"></path>
            </svg>
          </button>
        </div>
        <h3 class="movie-card-title">${escapeHtml(title)}</h3>
        <div class="movie-card-meta tabular-nums">
          ${match ? `<span class="movie-card-match">${match}% Match</span>` : `<span class="movie-card-rating">★ ${escapeHtml(rating)}</span>`}
          <span aria-hidden="true">·</span>
          <span>${escapeHtml(year)}</span>
        </div>
        ${genresText ? `<p class="movie-card-genres">${escapeHtml(genresText)}</p>` : ''}
      </div>
    </article>
  `;
}

function buildTopTenCardHtml(movie, rank) {
  const rankStr = String(rank);
  const viewBoxWidth = rank >= 10 ? 115 : 85;
  const xPos = rank >= 10 ? 2 : 8;
  return `
    <div class="top10-item">
      <svg class="top10-rank-svg" viewBox="0 0 ${viewBoxWidth} 180" aria-hidden="true">
        <text x="${xPos}" y="156" class="top10-rank-text">${rankStr}</text>
      </svg>
      ${buildMovieCardHtml(movie)}
    </div>
  `;
}

function attachCardInteractions(container, movies) {
  const lookup = new Map(movies.map((m) => [m.id, m]));

  container.querySelectorAll('.movie-card').forEach((card) => {
    const movieId = Number(card.getAttribute('data-movie-id'));
    const movie = lookup.get(movieId);

    card.addEventListener('click', (e) => {
      const watchBtn = e.target.closest('[data-action="watchlist"]');
      if (watchBtn && movie) {
        e.stopPropagation();
        handleWatchlistToggle(movie);
        return;
      }

      const playBtn = e.target.closest('[data-action="play"]');
      if (playBtn) {
        e.stopPropagation();
        openMovieModal(movieId, { autoplayTrailer: true, unmuteOnStart: false });
        return;
      }

      openMovieModal(movieId, { autoplayTrailer: true, unmuteOnStart: false });
    });

    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMovieModal(movieId, { autoplayTrailer: true, unmuteOnStart: false });
      }
    });
  });
}

function syncAllWatchlistButtons() {
  document.querySelectorAll('.movie-card').forEach((card) => {
    const movieId = Number(card.getAttribute('data-movie-id'));
    const btn = card.querySelector('[data-action="watchlist"]');
    if (!btn) return;
    const saved = isInMyList(movieId);
    btn.classList.toggle('is-saved', saved);
    btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
    btn.setAttribute('aria-label', saved ? 'Remove from My List' : 'Add to My List');
    const svg = btn.querySelector('svg');
    if (svg) {
      svg.innerHTML = saved
        ? '<path d="M20 6 9 17l-5-5"></path>'
        : '<path d="M12 5v14"></path><path d="M5 12h14"></path>';
    }
  });

  if (state.featuredMovie) {
    const heroWatchBtn = document.getElementById('heroWatchlistBtn');
    if (heroWatchBtn) {
      const saved = isInMyList(state.featuredMovie.id);
      heroWatchBtn.textContent = saved ? '✓ In My List' : '+ My List';
      heroWatchBtn.setAttribute('aria-pressed', saved ? 'true' : 'false');
    }
  }

  const modalWatchBtn = document.getElementById('modalWatchlistBtn');
  if (modalWatchBtn && state.activeModalMovieId) {
    const saved = isInMyList(state.activeModalMovieId);
    modalWatchBtn.textContent = saved ? '✓ In My List' : '+ My List';
    modalWatchBtn.setAttribute('aria-pressed', saved ? 'true' : 'false');
  }
}

function handleWatchlistToggle(movie) {
  toggleMyList(movie);
  syncAllWatchlistButtons();
  renderMyListRow();
  loadRecommendedRow();
  loadBecauseRow();
}

/* =========================================================
   Featured Billboard Hero with Autoplaying Background Trailer
   ========================================================= */
function renderFeaturedSkeleton() {
  if (!els.featuredHero) return;
  els.featuredHero.innerHTML = `
    <div class="featured-hero-scrim"></div>
    <div class="featured-skeleton">
      <div class="skeleton-line is-short"></div>
      <div class="skeleton-line is-title"></div>
      <div class="skeleton-line"></div>
      <div class="skeleton-line is-short"></div>
    </div>
  `;
}

async function mountFeaturedTrailer(movieId) {
  try {
    const videosData = await getMovieVideos(movieId);
    const trailer = pickYouTubeTrailer(videosData);
    if (!trailer || state.featuredMovie?.id !== movieId) return;

    state.heroTrailerKey = trailer.key;
    const videoWrap = document.getElementById('heroVideoWrap');
    const muteBtn = document.getElementById('heroMuteBtn');
    if (!videoWrap) return;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const originParam =
      window.location.origin && window.location.origin.startsWith('http')
        ? `&origin=${encodeURIComponent(window.location.origin)}`
        : '';
    videoWrap.innerHTML = `
      <iframe
        id="heroTrailerIframe"
        class="featured-hero-iframe"
        src="https://www.youtube.com/embed/${encodeURIComponent(trailer.key)}?autoplay=1&mute=1&controls=0&rel=0&loop=1&playlist=${encodeURIComponent(trailer.key)}&modestbranding=1&iv_load_policy=3&playsinline=1&enablejsapi=1${originParam}"
        title="Featured trailer background preview"
        allow="autoplay; encrypted-media; picture-in-picture"
        tabindex="-1"
      ></iframe>
    `;

    const iframe = document.getElementById('heroTrailerIframe');
    iframe?.addEventListener('load', () => {
      window.setTimeout(() => {
        videoWrap.classList.add('is-playing');
        if (muteBtn) muteBtn.hidden = false;
      }, 650);
    });
  } catch {
    // Keep crisp high-res backdrop if trailer fetch fails
  }
}

function buildSpotlightPool(nowPlaying, trending, popular) {
  const seen = new Set();
  const combined = [...(nowPlaying || []), ...(trending || []), ...(popular || [])];
  const pool = [];
  for (const movie of combined) {
    if (!movie || !movie.id || seen.has(movie.id)) continue;
    if (movie.adult === true || !movie.backdrop_path || !movie.overview) continue;
    seen.add(movie.id);
    pool.push(movie);
    if (pool.length >= 8) break;
  }
  return pool;
}

function pickInitialSpotlightIndex(pool) {
  if (pool.length <= 1) return 0;
  let lastId = null;
  try {
    lastId = Number(sessionStorage.getItem('cinepulse_last_spotlight_id')) || null;
  } catch {
    lastId = null;
  }
  const candidates = pool
    .map((m, idx) => ({ id: m.id, idx }))
    .filter((item) => item.id !== lastId);
  const pickFrom = candidates.length ? candidates : pool.map((m, idx) => ({ id: m.id, idx }));
  const chosen = pickFrom[Math.floor(Math.random() * pickFrom.length)];
  return chosen ? chosen.idx : 0;
}

function stopSpotlightAutoRotate() {
  if (state.spotlightTimer) {
    window.clearInterval(state.spotlightTimer);
    state.spotlightTimer = null;
  }
}

function startSpotlightAutoRotate() {
  stopSpotlightAutoRotate();
  if (state.spotlightPool.length <= 1) return;
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced) return;

  state.spotlightTimer = window.setInterval(() => {
    const isSearching = Boolean(state.searchQuery);
    const isModalOpen = Boolean(state.activeModalMovieId);
    const isUnmuted = !state.heroMuted;
    const isScrolledPast = window.scrollY > 480;
    if (isSearching || isModalOpen || isUnmuted || isScrolledPast) return;

    const nextIdx = (state.spotlightIndex + 1) % state.spotlightPool.length;
    showSpotlightAt(nextIdx);
  }, 18000);
}

async function showSpotlightAt(index) {
  const pool = state.spotlightPool;
  if (!pool.length) {
    await renderFeaturedBanner([]);
    return;
  }
  const safeIndex = ((index % pool.length) + pool.length) % pool.length;
  state.spotlightIndex = safeIndex;
  const candidate = pool[safeIndex];
  try {
    sessionStorage.setItem('cinepulse_last_spotlight_id', String(candidate.id));
  } catch {
    // Ignore storage errors
  }
  await renderFeaturedCandidate(candidate);
}

async function renderFeaturedBanner(movies) {
  if (!els.featuredHero) return;
  if (!movies.length) {
    els.featuredHero.innerHTML = `
      <img src="${CONFIG.FALLBACK_BACKDROP}" alt="" class="featured-hero-backdrop" referrerpolicy="no-referrer" />
      <div class="featured-hero-scrim"></div>
      <div class="featured-hero-content">
        <p class="featured-kicker"><span class="featured-kicker-mark">C</span> CinePulse Film</p>
        <h1 class="featured-title">Find tonight’s film by mood or genre</h1>
        <p class="featured-overview">Discover live theatrical releases, trending hits, and personalized recommendations tailored to your taste.</p>
      </div>
    `;
    return;
  }

  if (!state.spotlightPool.length) {
    state.spotlightPool = movies.slice(0, 8);
  }
  const startIdx = pickInitialSpotlightIndex(state.spotlightPool);
  await showSpotlightAt(startIdx);
  startSpotlightAutoRotate();
}

async function renderFeaturedCandidate(candidate) {
  if (!els.featuredHero || !candidate) return;
  state.featuredMovie = candidate;
  state.heroMuted = true;

  const backdrop = getBackdropUrl(candidate.backdrop_path);
  const title = candidate.title || 'Featured Release';
  const match = computeMatchScore(candidate.vote_average);
  const rating = formatRating(candidate.vote_average);
  const year = formatYear(candidate.release_date);
  const genres = (candidate.genre_ids || [])
    .map((id) => state.genreMap.get(id))
    .filter(Boolean)
    .slice(0, 3)
    .join(' · ');
  const saved = isInMyList(candidate.id);
  const hasMultiple = state.spotlightPool.length > 1;

  const dotsHtml = hasMultiple
    ? `<div class="hero-spotlight-dots" role="tablist" aria-label="Spotlight movies">
        ${state.spotlightPool
          .map(
            (m, i) => `
              <button
                type="button"
                class="hero-spotlight-dot ${i === state.spotlightIndex ? 'is-active' : ''}"
                data-spotlight-index="${i}"
                aria-label="Spotlight ${i + 1}: ${escapeHtml(m.title || 'Movie')}"
                aria-selected="${i === state.spotlightIndex ? 'true' : 'false'}"
              ></button>
            `
          )
          .join('')}
      </div>`
    : '';

  const navArrowsHtml = hasMultiple
    ? `
      <button type="button" class="hero-spotlight-nav is-prev" id="heroSpotlightPrev" aria-label="Previous spotlight movie">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m15 18-6-6 6-6"></path>
        </svg>
      </button>
      <button type="button" class="hero-spotlight-nav is-next" id="heroSpotlightNext" aria-label="Next spotlight movie">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m9 18 6-6-6-6"></path>
        </svg>
      </button>
    `
    : '';

  els.featuredHero.innerHTML = `
    <img
      src="${escapeHtml(backdrop)}"
      alt="${escapeHtml(title)} backdrop"
      class="featured-hero-backdrop"
      referrerpolicy="no-referrer"
      onerror="this.onerror=null;this.src='${CONFIG.FALLBACK_BACKDROP}';"
    />
    <div class="featured-hero-video-wrap" id="heroVideoWrap" aria-hidden="true"></div>
    <div class="featured-hero-scrim"></div>
    ${navArrowsHtml}
    <div class="featured-hero-content">
      <p class="featured-kicker"><span class="featured-kicker-mark">C</span> Featured Spotlight</p>
      <h1 class="featured-title">${escapeHtml(title)}</h1>
      <div class="featured-meta tabular-nums">
        ${match ? `<span class="featured-match">${match}% Match</span>` : `<span class="featured-rating">★ ${escapeHtml(rating)}</span>`}
        <span aria-hidden="true">·</span>
        <span>${escapeHtml(year)}</span>
        ${genres ? `<span aria-hidden="true">·</span><span>${escapeHtml(genres)}</span>` : ''}
      </div>
      <p class="featured-overview">${escapeHtml(candidate.overview || 'Explore cast details, trailer, and similar picks.')}</p>
      <div class="featured-actions">
        <button type="button" class="btn btn-netflix-play btn-lg" id="heroPlayBtn">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <polygon points="6 4 20 12 6 20 6 4"></polygon>
          </svg>
          <span>Play</span>
        </button>
        <button type="button" class="btn btn-secondary btn-lg" id="heroMoreInfoBtn">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="16" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12.01" y2="8"></line>
          </svg>
          <span>More Info</span>
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-lg"
          id="heroWatchlistBtn"
          aria-pressed="${saved ? 'true' : 'false'}"
        >
          ${saved ? '✓ In My List' : '+ My List'}
        </button>
      </div>
      ${dotsHtml}
    </div>
    <div class="featured-right-controls">
      <button
        type="button"
        class="hero-mute-btn"
        id="heroMuteBtn"
        aria-label="Unmute trailer"
        hidden
      >
        ${getSpeakerSvg(true)}
      </button>
      <div class="hero-maturity-tag tabular-nums">★ ${escapeHtml(rating)}</div>
    </div>
  `;

  document.getElementById('heroPlayBtn')?.addEventListener('click', () => {
    openMovieModal(candidate.id, { autoplayTrailer: true, unmuteOnStart: false });
  });
  document.getElementById('heroMoreInfoBtn')?.addEventListener('click', () => {
    openMovieModal(candidate.id, { autoplayTrailer: true, unmuteOnStart: false });
  });
  document.getElementById('heroWatchlistBtn')?.addEventListener('click', () => {
    handleWatchlistToggle(candidate);
  });

  document.getElementById('heroSpotlightPrev')?.addEventListener('click', () => {
    showSpotlightAt(state.spotlightIndex - 1);
    startSpotlightAutoRotate();
  });
  document.getElementById('heroSpotlightNext')?.addEventListener('click', () => {
    showSpotlightAt(state.spotlightIndex + 1);
    startSpotlightAutoRotate();
  });
  els.featuredHero.querySelectorAll('[data-spotlight-index]').forEach((dot) => {
    dot.addEventListener('click', () => {
      const idx = Number(dot.getAttribute('data-spotlight-index'));
      if (!Number.isNaN(idx)) {
        showSpotlightAt(idx);
        startSpotlightAutoRotate();
      }
    });
  });

  const muteBtn = document.getElementById('heroMuteBtn');
  muteBtn?.addEventListener('click', () => {
    const iframe = document.getElementById('heroTrailerIframe');
    state.heroMuted = !state.heroMuted;
    sendYouTubeCommand(iframe, state.heroMuted ? 'mute' : 'unMute');
    muteBtn.innerHTML = getSpeakerSvg(state.heroMuted);
    muteBtn.setAttribute('aria-label', state.heroMuted ? 'Unmute trailer' : 'Mute trailer');
  });

  mountFeaturedTrailer(candidate.id);
}

/* =========================================================
   Horizontal Carousel Rows (Arrows + Swipe + Top 10)
   ========================================================= */
function renderRowSkeleton(sectionEl, title) {
  if (!sectionEl) return;
  const skeletons = Array.from({ length: 8 })
    .map(() => '<div class="skeleton-card" aria-hidden="true"></div>')
    .join('');

  sectionEl.innerHTML = `
    <div class="row-header">
      <h2 class="row-title">${escapeHtml(title)}</h2>
    </div>
    <div class="row-carousel-wrap">
      <div class="row-track">${skeletons}</div>
    </div>
  `;
}

function renderRowError(sectionEl, title, err, onRetry) {
  if (!sectionEl) return;
  sectionEl.innerHTML = `
    <div class="row-header">
      <h2 class="row-title">${escapeHtml(title)}</h2>
    </div>
    <div class="row-state-wrap">
      <div class="state-panel">
        <p class="state-panel-title">Could not load ${escapeHtml(title)}</p>
        <p class="state-panel-text">${escapeHtml(err?.message || 'Network or API error occurred.')}</p>
        <div class="state-panel-actions">
          <button type="button" class="btn btn-ghost" data-row-retry>Retry</button>
        </div>
      </div>
    </div>
  `;
  sectionEl.querySelector('[data-row-retry]')?.addEventListener('click', onRetry);
}

function renderMovieRow(sectionEl, { id, title, note = '', movies = [], emptyMessage = '', isTopTen = false }) {
  if (!sectionEl) return;
  const headingId = `title-${id}`;

  if (!movies.length) {
    sectionEl.innerHTML = `
      <div class="row-header">
        <h2 class="row-title" id="${headingId}">${escapeHtml(title)}</h2>
        ${note ? `<p class="row-note">${escapeHtml(note)}</p>` : ''}
      </div>
      <div class="row-state-wrap">
        <div class="state-panel">
          <p class="state-panel-text">${escapeHtml(emptyMessage || 'No titles available in this list right now.')}</p>
        </div>
      </div>
    `;
    return;
  }

  const displayMovies = isTopTen ? movies.slice(0, 10) : movies;
  state.rowMovies.set(id, displayMovies);

  const cardsHtml = isTopTen
    ? displayMovies.map((movie, idx) => buildTopTenCardHtml(movie, idx + 1)).join('')
    : displayMovies.map((movie) => buildMovieCardHtml(movie)).join('');

  sectionEl.innerHTML = `
    <div class="row-header">
      <h2 class="row-title" id="${headingId}">${escapeHtml(title)}</h2>
      ${note ? `<p class="row-note">${escapeHtml(note)}</p>` : ''}
    </div>
    <div class="row-carousel-wrap">
      <button type="button" class="row-arrow is-left" aria-label="Scroll ${escapeHtml(title)} left" disabled>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m15 18-6-6 6-6"></path>
        </svg>
      </button>
      <div class="row-track" role="region" aria-labelledby="${headingId}">${cardsHtml}</div>
      <button type="button" class="row-arrow is-right" aria-label="Scroll ${escapeHtml(title)} right">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m9 18 6-6-6-6"></path>
        </svg>
      </button>
    </div>
  `;

  const track = sectionEl.querySelector('.row-track');
  const leftBtn = sectionEl.querySelector('.row-arrow.is-left');
  const rightBtn = sectionEl.querySelector('.row-arrow.is-right');

  function updateArrowBounds() {
    if (!track || !leftBtn || !rightBtn) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    leftBtn.disabled = track.scrollLeft <= 8;
    rightBtn.disabled = maxScroll <= 8 || track.scrollLeft >= maxScroll - 8;
  }

  leftBtn?.addEventListener('click', () => {
    const step = Math.max(260, track.clientWidth * 0.78);
    track.scrollBy({ left: -step, behavior: 'smooth' });
  });

  rightBtn?.addEventListener('click', () => {
    const step = Math.max(260, track.clientWidth * 0.78);
    track.scrollBy({ left: step, behavior: 'smooth' });
  });

  track?.addEventListener('scroll', updateArrowBounds, { passive: true });
  window.addEventListener('resize', updateArrowBounds, { passive: true });
  requestAnimationFrame(updateArrowBounds);

  attachCardInteractions(track, displayMovies);
}

/* =========================================================
   Mood Presets & Genre Filter Chips
   ========================================================= */
function renderMoodBar() {
  if (!els.moodBar) return;
  els.moodBar.innerHTML = CONFIG.MOOD_PRESETS.map((preset) => {
    const active = preset.id === state.activeMoodId;
    return `
      <button
        type="button"
        class="mood-btn ${active ? 'is-active' : ''}"
        data-mood-id="${escapeHtml(preset.id)}"
        aria-pressed="${active ? 'true' : 'false'}"
        title="${escapeHtml(preset.description)}"
      >
        ${escapeHtml(preset.label)}
      </button>
    `;
  }).join('');

  els.moodBar.querySelectorAll('.mood-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const moodId = btn.getAttribute('data-mood-id') || 'all';
      state.activeMoodId = moodId;
      state.activeGenreId = null;
      renderMoodBar();
      renderGenreBar();
      applyMoodOrGenreFilter();
    });
  });
}

function renderGenreBar() {
  if (!els.genreBar) return;
  if (!state.genreList.length) {
    els.genreBar.innerHTML = '';
    return;
  }

  const allBtn = `
    <button
      type="button"
      class="genre-chip ${state.activeGenreId === null && state.activeMoodId === 'all' ? 'is-active' : ''}"
      data-genre-id=""
      aria-pressed="${state.activeGenreId === null && state.activeMoodId === 'all' ? 'true' : 'false'}"
    >
      All Genres
    </button>
  `;

  const chips = state.genreList
    .map((genre) => {
      const active = state.activeGenreId === genre.id;
      return `
        <button
          type="button"
          class="genre-chip ${active ? 'is-active' : ''}"
          data-genre-id="${genre.id}"
          aria-pressed="${active ? 'true' : 'false'}"
        >
          ${escapeHtml(genre.name)}
        </button>
      `;
    })
    .join('');

  els.genreBar.innerHTML = allBtn + chips;

  els.genreBar.querySelectorAll('.genre-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const raw = chip.getAttribute('data-genre-id');
      if (!raw) {
        resetDiscoveryFilters();
        return;
      }
      const id = Number(raw);
      state.activeGenreId = state.activeGenreId === id ? null : id;
      state.activeMoodId = 'all';
      renderMoodBar();
      renderGenreBar();
      applyMoodOrGenreFilter();
    });
  });
}

function resetDiscoveryFilters() {
  state.activeMoodId = 'all';
  state.activeGenreId = null;
  renderMoodBar();
  renderGenreBar();
  if (els.filteredResultsSection) {
    els.filteredResultsSection.hidden = true;
    els.filteredResultsSection.innerHTML = '';
  }
  if (!state.searchQuery && els.rowsStack) {
    els.rowsStack.hidden = false;
  }
}

async function applyMoodOrGenreFilter() {
  if (!els.filteredResultsSection) return;

  if (state.activeMoodId === 'all' && state.activeGenreId === null) {
    els.filteredResultsSection.hidden = true;
    els.filteredResultsSection.innerHTML = '';
    if (!state.searchQuery && els.rowsStack) {
      els.rowsStack.hidden = false;
    }
    return;
  }

  if (state.searchQuery) {
    clearSearch();
  }

  const mood = CONFIG.MOOD_PRESETS.find((m) => m.id === state.activeMoodId);
  const genreIds =
    state.activeGenreId !== null
      ? [state.activeGenreId]
      : mood && mood.genres.length > 0
        ? mood.genres
        : [];

  const filterTitle =
    state.activeGenreId !== null
      ? `${state.genreMap.get(state.activeGenreId) || 'Genre'} Picks`
      : `${mood?.label || 'Mood'} Picks`;

  const filterSub =
    state.activeGenreId !== null
      ? 'Top live matches filtered by genre from TMDB.'
      : mood?.description || '';

  els.filteredResultsSection.hidden = false;
  if (els.rowsStack) els.rowsStack.hidden = true;

  const skeletons = Array.from({ length: 10 })
    .map(() => '<div class="skeleton-card" aria-hidden="true"></div>')
    .join('');

  els.filteredResultsSection.innerHTML = `
    <div class="grid-results-header">
      <div>
        <h2 class="grid-results-title">${escapeHtml(filterTitle)}</h2>
        <p class="grid-results-sub">${escapeHtml(filterSub)}</p>
      </div>
      <button type="button" class="btn btn-ghost" id="clearFilterBtn">Clear Filter</button>
    </div>
    <div class="movies-grid">${skeletons}</div>
  `;
  document.getElementById('clearFilterBtn')?.addEventListener('click', resetDiscoveryFilters);

  try {
    const withGenresParam =
      state.activeGenreId !== null ? [state.activeGenreId] : [genreIds.join('|')];
    const data = await discoverMovies({
      withGenres: withGenresParam,
      sortBy: 'popularity.desc',
      page: 1,
    });
    const movies = Array.isArray(data.results) ? data.results : [];

    if (!movies.length) {
      els.filteredResultsSection.innerHTML = `
        <div class="grid-results-header">
          <div>
            <h2 class="grid-results-title">${escapeHtml(filterTitle)}</h2>
          </div>
          <button type="button" class="btn btn-ghost" id="clearFilterEmptyBtn">Clear Filter</button>
        </div>
        <div class="state-panel is-centered">
          <h3 class="state-panel-title">No matching movies found</h3>
          <p class="state-panel-text">Try switching to another genre or mood preset.</p>
        </div>
      `;
      document.getElementById('clearFilterEmptyBtn')?.addEventListener('click', resetDiscoveryFilters);
      return;
    }

    const cardsHtml = movies.map((m) => buildMovieCardHtml(m)).join('');
    els.filteredResultsSection.innerHTML = `
      <div class="grid-results-header">
        <div>
          <h2 class="grid-results-title">${escapeHtml(filterTitle)}</h2>
          <p class="grid-results-sub">${escapeHtml(filterSub)}</p>
        </div>
        <button type="button" class="btn btn-ghost" id="clearFilterDoneBtn">Clear Filter</button>
      </div>
      <div class="movies-grid">${cardsHtml}</div>
    `;
    document.getElementById('clearFilterDoneBtn')?.addEventListener('click', resetDiscoveryFilters);
    attachCardInteractions(els.filteredResultsSection, movies);
  } catch (err) {
    els.filteredResultsSection.innerHTML = `
      <div class="state-panel">
        <h3 class="state-panel-title">Unable to load ${escapeHtml(filterTitle)}</h3>
        <p class="state-panel-text">${escapeHtml(err?.message || 'Error fetching filtered movies.')}</p>
        <div class="state-panel-actions">
          <button type="button" class="btn btn-primary" id="retryFilterBtn">Retry</button>
          <button type="button" class="btn btn-ghost" id="cancelFilterBtn">Reset</button>
        </div>
      </div>
    `;
    document.getElementById('retryFilterBtn')?.addEventListener('click', applyMoodOrGenreFilter);
    document.getElementById('cancelFilterBtn')?.addEventListener('click', resetDiscoveryFilters);
  }
}

/* =========================================================
   Debounced Live Search (/search/movie)
   ========================================================= */
let searchDebounceTimer = null;

function openSearchBox() {
  els.searchControl?.classList.add('is-open');
  els.searchToggleBtn?.setAttribute('aria-expanded', 'true');
  window.setTimeout(() => els.searchInput?.focus(), 60);
}

function closeSearchBoxIfEmpty() {
  if (!els.searchInput?.value.trim()) {
    els.searchControl?.classList.remove('is-open');
    els.searchToggleBtn?.setAttribute('aria-expanded', 'false');
  }
}

function clearSearch() {
  state.searchQuery = '';
  if (searchDebounceTimer) {
    window.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
  if (els.searchInput) els.searchInput.value = '';
  if (els.searchClearBtn) els.searchClearBtn.hidden = true;
  if (state.searchAbortController) {
    state.searchAbortController.abort();
    state.searchAbortController = null;
  }
  if (els.searchResultsSection) {
    els.searchResultsSection.hidden = true;
    els.searchResultsSection.classList.remove('is-search-view');
    els.searchResultsSection.innerHTML = '';
  }
  if (els.featuredHero) els.featuredHero.hidden = false;
  if (els.discoveryToolbar) els.discoveryToolbar.hidden = false;

  const heroIframe = document.getElementById('heroTrailerIframe');
  if (heroIframe && !state.heroPausedByModal && window.scrollY <= 520) {
    sendYouTubeCommand(heroIframe, 'playVideo');
  }

  if (state.activeMoodId !== 'all' || state.activeGenreId !== null) {
    if (els.filteredResultsSection) els.filteredResultsSection.hidden = false;
    if (els.rowsStack) els.rowsStack.hidden = true;
  } else {
    if (els.rowsStack) els.rowsStack.hidden = false;
  }
}

els.searchToggleBtn?.addEventListener('click', () => {
  const isOpen = els.searchControl?.classList.contains('is-open');
  if (!isOpen) {
    openSearchBox();
  } else if (!els.searchInput?.value.trim()) {
    closeSearchBoxIfEmpty();
  } else {
    els.searchInput?.focus();
  }
});

els.searchClearBtn?.addEventListener('click', () => {
  clearSearch();
  els.searchInput?.focus();
});

els.searchInput?.addEventListener('blur', () => {
  window.setTimeout(closeSearchBoxIfEmpty, 120);
});

els.searchInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    clearSearch();
    closeSearchBoxIfEmpty();
    els.searchInput?.blur();
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    const query = els.searchInput.value.trim();
    if (searchDebounceTimer) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    if (query) {
      runLiveSearch(query);
    } else {
      clearSearch();
    }
  }
});

els.searchInput?.addEventListener('input', (e) => {
  const query = e.target.value.trim();
  state.searchQuery = query;
  if (els.searchClearBtn) {
    els.searchClearBtn.hidden = query.length === 0;
  }

  if (searchDebounceTimer) {
    window.clearTimeout(searchDebounceTimer);
  }

  if (!query) {
    clearSearch();
    return;
  }

  searchDebounceTimer = window.setTimeout(() => {
    runLiveSearch(query);
  }, 320);
});

async function runLiveSearch(query) {
  if (!els.searchResultsSection) return;

  if (state.searchAbortController) {
    state.searchAbortController.abort();
  }
  const controller = new AbortController();
  state.searchAbortController = controller;

  const heroIframe = document.getElementById('heroTrailerIframe');
  if (heroIframe) {
    sendYouTubeCommand(heroIframe, 'pauseVideo');
  }

  if (els.featuredHero) els.featuredHero.hidden = true;
  if (els.discoveryToolbar) els.discoveryToolbar.hidden = true;
  if (els.filteredResultsSection) els.filteredResultsSection.hidden = true;
  if (els.rowsStack) els.rowsStack.hidden = true;

  els.searchResultsSection.hidden = false;
  els.searchResultsSection.classList.add('is-search-view');
  window.scrollTo({ top: 0, behavior: 'auto' });

  const skeletons = Array.from({ length: 10 })
    .map(() => '<div class="skeleton-card" aria-hidden="true"></div>')
    .join('');

  els.searchResultsSection.innerHTML = `
    <div class="grid-results-header">
      <div>
        <h2 class="grid-results-title">Searching for "${escapeHtml(query)}"</h2>
      </div>
      <button type="button" class="btn btn-ghost" id="closeSearchResultsBtn">Back to Browse</button>
    </div>
    <div class="movies-grid">${skeletons}</div>
  `;
  document.getElementById('closeSearchResultsBtn')?.addEventListener('click', () => {
    clearSearch();
    closeSearchBoxIfEmpty();
  });

  try {
    const data = await searchMovies(query, controller.signal);
    const movies = Array.isArray(data.results) ? data.results : [];

    if (!movies.length) {
      els.searchResultsSection.innerHTML = `
        <div class="grid-results-header">
          <div>
            <h2 class="grid-results-title">Search Results</h2>
          </div>
          <button type="button" class="btn btn-ghost" id="closeSearchEmptyBtn">Back to Browse</button>
        </div>
        <div class="state-panel is-centered">
          <h3 class="state-panel-title">No movies matched "${escapeHtml(query)}"</h3>
          <p class="state-panel-text">Check the spelling or try a broader title keyword.</p>
        </div>
      `;
      document.getElementById('closeSearchEmptyBtn')?.addEventListener('click', () => {
        clearSearch();
        closeSearchBoxIfEmpty();
      });
      return;
    }

    const cardsHtml = movies.map((m) => buildMovieCardHtml(m)).join('');
    els.searchResultsSection.innerHTML = `
      <div class="grid-results-header">
        <div>
          <h2 class="grid-results-title">Results for "${escapeHtml(query)}"</h2>
          <p class="grid-results-sub tabular-nums">${movies.length} title${movies.length === 1 ? '' : 's'} found</p>
        </div>
        <button type="button" class="btn btn-ghost" id="closeSearchDoneBtn">Back to Browse</button>
      </div>
      <div class="movies-grid">${cardsHtml}</div>
    `;
    document.getElementById('closeSearchDoneBtn')?.addEventListener('click', () => {
      clearSearch();
      closeSearchBoxIfEmpty();
    });
    attachCardInteractions(els.searchResultsSection, movies);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    els.searchResultsSection.innerHTML = `
      <div class="state-panel">
        <h3 class="state-panel-title">Search unavailable</h3>
        <p class="state-panel-text">${escapeHtml(err?.message || 'Could not complete search.')}</p>
        <div class="state-panel-actions">
          <button type="button" class="btn btn-primary" id="retrySearchBtn">Retry Search</button>
          <button type="button" class="btn btn-ghost" id="cancelSearchBtn">Back to Browse</button>
        </div>
      </div>
    `;
    document.getElementById('retrySearchBtn')?.addEventListener('click', () => runLiveSearch(query));
    document.getElementById('cancelSearchBtn')?.addEventListener('click', () => {
      clearSearch();
      closeSearchBoxIfEmpty();
    });
  }
}

/* =========================================================
   Netflix-Style Multiple Recommendation Rows
   ========================================================= */
function renderMyListRow() {
  const section = document.getElementById('row-my-list');
  const myList = getMyList();
  renderMovieRow(section, {
    id: 'my-list',
    title: 'My List',
    note: myList.length ? `${myList.length} saved title${myList.length === 1 ? '' : 's'}` : '',
    movies: myList,
    emptyMessage:
      'Your watchlist is empty. Hover over any movie card and click + to save films and unlock personalized rows.',
  });
}

async function loadRecommendedRow() {
  const section = document.getElementById('row-recommended');
  const topGenres = getTopGenresFromMyList(2);
  const genreNames = topGenres.map((id) => state.genreMap.get(id)).filter(Boolean);
  const note = genreNames.length
    ? `Family & PG-13 picks matched to your My List (${genreNames.join(' & ')})`
    : 'Top-rated PG-13 & family audience favorites';

  renderRowSkeleton(section, 'Recommended For You');
  try {
    const data = await discoverMovies({
      withGenres: topGenres.length ? [topGenres.join('|')] : [],
      sortBy: 'vote_average.desc',
      page: 1,
      certificationCountry: 'US',
      certificationLte: 'PG-13',
    });
    const myListIds = new Set(getMyList().map((m) => m.id));
    const safeResults = (data.results || []).filter((m) => m && m.adult !== true);
    const filtered = safeResults.filter((m) => !myListIds.has(m.id));
    renderMovieRow(section, {
      id: 'recommended',
      title: 'Recommended For You',
      note,
      movies: filtered.length ? filtered : safeResults,
    });
  } catch (err) {
    renderRowError(section, 'Recommended For You', err, loadRecommendedRow);
  }
}

async function loadBecauseRow() {
  const section = document.getElementById('row-because');
  if (!section) return;

  const myList = getMyList();
  const seedMovie = myList[0] || state.featuredMovie || state.trendingMovies[0];
  if (!seedMovie) {
    section.hidden = true;
    return;
  }

  const label = myList[0]
    ? `Because You Added ${seedMovie.title}`
    : `Because You're Exploring ${seedMovie.title}`;

  section.hidden = false;
  renderRowSkeleton(section, label);
  try {
    const data = await getMovieRecommendations(seedMovie.id, 1);
    const results = Array.isArray(data.results) ? data.results : [];
    if (!results.length) {
      section.hidden = true;
      return;
    }
    renderMovieRow(section, {
      id: 'because',
      title: label,
      movies: results,
    });
  } catch {
    section.hidden = true;
  }
}

async function loadStandardRow(sectionId, rowId, title, fetcher, { note = '', isTopTen = false } = {}) {
  const section = document.getElementById(sectionId);
  renderRowSkeleton(section, title);
  try {
    const data = await fetcher();
    const movies = Array.isArray(data.results) ? data.results : [];
    renderMovieRow(section, { id: rowId, title, note, movies, isTopTen });
    return movies;
  } catch (err) {
    renderRowError(section, title, err, () =>
      loadStandardRow(sectionId, rowId, title, fetcher, { note, isTopTen })
    );
    return null;
  }
}

function showGlobalErrorBanner(err) {
  if (!els.globalBanner) return;
  const isKeyIssue =
    err instanceof TMDBError && (err.code === 'MISSING_KEY' || err.code === 'INVALID_KEY');

  els.globalBanner.hidden = false;
  els.globalBanner.innerHTML = `
    <div class="state-panel">
      <h2 class="state-panel-title">${
        isKeyIssue
          ? 'TMDB API Key Required'
          : 'Could not reach TMDB catalog'
      }</h2>
      <p class="state-panel-text">${escapeHtml(err?.message || 'Unable to load live movies.')}</p>
      <div class="state-panel-actions">
        ${isKeyIssue ? '<button type="button" class="btn btn-primary" id="bannerKeyBtn">Enter TMDB Key</button>' : ''}
        <button type="button" class="btn btn-ghost" id="bannerRetryBtn">Retry</button>
      </div>
    </div>
  `;

  document.getElementById('bannerKeyBtn')?.addEventListener('click', () => keyModal?.open());
  document.getElementById('bannerRetryBtn')?.addEventListener('click', loadAllBrowseData);
}

function hideGlobalBanner() {
  if (!els.globalBanner) return;
  els.globalBanner.hidden = true;
  els.globalBanner.innerHTML = '';
}

async function loadAllBrowseData() {
  hideGlobalBanner();
  renderMoodBar();
  renderFeaturedSkeleton();
  renderMyListRow();

  try {
    const genresData = await getGenres();
    state.genreList = genresData.list;
    state.genreMap = genresData.map;
    renderGenreBar();
  } catch (err) {
    showGlobalErrorBanner(err);
  }

  const [nowPlayingMovies, trendingMovies, , , popularMovies] = await Promise.all([
    loadStandardRow(
      'row-now-playing',
      'now-playing',
      'Now Playing',
      () => getNowPlaying(CONFIG.DEFAULT_REGION, 1),
      { note: `Theaters (${CONFIG.DEFAULT_REGION})` }
    ),
    loadStandardRow(
      'row-trending',
      'trending',
      'Trending This Week',
      () => getTrendingWeek(1)
    ),
    loadStandardRow(
      'row-action-thrillers',
      'action-thrillers',
      'High-Octane Action & Thrillers',
      () => discoverMovies({ withGenres: ['28|53'], sortBy: 'popularity.desc', page: 1 })
    ),
    loadStandardRow(
      'row-scifi-mystery',
      'scifi-mystery',
      'Mind-Bending Sci-Fi & Mystery',
      () => discoverMovies({ withGenres: ['878|9648'], sortBy: 'vote_average.desc', page: 1 })
    ),
    loadStandardRow('row-popular', 'popular', 'Popular on CinePulse', () => getPopular(1)),
    loadStandardRow(
      'row-feel-good',
      'feel-good',
      'Feel-Good & Comedy Picks',
      () => discoverMovies({ withGenres: ['35|10751'], sortBy: 'popularity.desc', page: 1 })
    ),
    loadStandardRow('row-top-rated', 'top-rated', 'Critically Acclaimed', () => getTopRated(1)),
    loadStandardRow('row-upcoming', 'upcoming', 'Coming Soon', () => getUpcoming(1)),
    loadRecommendedRow(),
  ]);

  if (trendingMovies && trendingMovies.length) {
    state.trendingMovies = trendingMovies;
    renderMovieRow(document.getElementById('row-top-10'), {
      id: 'top-10',
      title: `Top 10 Movies in ${CONFIG.DEFAULT_REGION} Today`,
      movies: trendingMovies,
      isTopTen: true,
    });
  } else {
    renderMovieRow(document.getElementById('row-top-10'), {
      id: 'top-10',
      title: `Top 10 Movies in ${CONFIG.DEFAULT_REGION} Today`,
      movies: [],
      isTopTen: true,
    });
  }

  state.spotlightPool = buildSpotlightPool(nowPlayingMovies, trendingMovies, popularMovies);
  if (state.spotlightPool.length) {
    await renderFeaturedBanner(state.spotlightPool);
  } else if (nowPlayingMovies && nowPlayingMovies.length) {
    await renderFeaturedBanner(nowPlayingMovies);
  } else {
    await renderFeaturedBanner([]);
  }

  loadBecauseRow();
}

/* =========================================================
   Movie Detail & Autoplaying Trailer Modal
   ========================================================= */
function closeMovieModal() {
  if (!els.movieModal) return;
  els.movieModal.classList.remove('is-open');
  els.movieModal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
  state.activeModalMovieId = null;
  if (els.movieModalBody) {
    els.movieModalBody.innerHTML = '';
  }

  state.heroPausedByModal = false;
  const heroIframe = document.getElementById('heroTrailerIframe');
  if (heroIframe && window.scrollY <= 520) {
    sendYouTubeCommand(heroIframe, 'playVideo');
  }
}

els.movieModalCloseBtn?.addEventListener('click', closeMovieModal);
els.movieModal?.addEventListener('click', (e) => {
  if (e.target === els.movieModal) closeMovieModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && els.movieModal?.classList.contains('is-open')) {
    closeMovieModal();
  }
});

async function openMovieModal(movieId, { autoplayTrailer = true, unmuteOnStart = false } = {}) {
  if (!els.movieModal || !els.movieModalBody) return;

  // Pause background hero trailer so audio/streams never overlap
  state.heroPausedByModal = true;
  const heroIframe = document.getElementById('heroTrailerIframe');
  if (heroIframe) {
    sendYouTubeCommand(heroIframe, 'pauseVideo');
  }

  state.activeModalMovieId = movieId;
  state.modalMuted = !unmuteOnStart;
  els.movieModal.classList.add('is-open');
  els.movieModal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  els.movieModal.scrollTop = 0;

  els.movieModalBody.innerHTML = `
    <div class="movie-modal-hero">
      <div class="movie-modal-hero-scrim"></div>
      <div class="movie-modal-hero-content">
        <div class="movie-modal-hero-left">
          <div class="skeleton-line is-title"></div>
        </div>
      </div>
    </div>
    <div class="movie-modal-details">
      <div class="skeleton-line"></div>
      <div class="skeleton-line"></div>
      <div class="skeleton-line is-short"></div>
    </div>
  `;

  try {
    const { details, credits, videos, similar } = await getMovieFullDetails(movieId);
    if (state.activeModalMovieId !== movieId) return;

    const title = details.title || 'Untitled';
    const backdrop = getBackdropUrl(details.backdrop_path || details.poster_path);
    const match = computeMatchScore(details.vote_average);
    const rating = formatRating(details.vote_average);
    const releaseDate = formatReleaseDate(details.release_date);
    const runtime = formatRuntime(details.runtime);
    const genres = (details.genres || []).map((g) => g.name).filter(Boolean).join(' · ');
    const overview = details.overview || 'No synopsis is available for this title yet.';
    const cast = (credits?.cast || []).slice(0, 8);
    const similarMovies = (similar?.results || []).slice(0, 8);
    const trailer = pickYouTubeTrailer(videos);
    const saved = isInMyList(details.id);

    const shouldAutoplay = Boolean(autoplayTrailer && trailer);
    const originParam =
      window.location.origin && window.location.origin.startsWith('http')
        ? `&origin=${encodeURIComponent(window.location.origin)}`
        : '';

    const heroMarkup = shouldAutoplay
      ? `
        <iframe
          id="modalTrailerIframe"
          class="trailer-embed-frame"
          src="https://www.youtube.com/embed/${encodeURIComponent(trailer.key)}?autoplay=1&mute=${state.modalMuted ? 1 : 0}&rel=0&modestbranding=1&playsinline=1&enablejsapi=1${originParam}"
          title="${escapeHtml(title)} trailer"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowfullscreen
        ></iframe>
        <div class="movie-modal-hero-scrim"></div>
        <div class="movie-modal-hero-content">
          <div class="movie-modal-hero-left">
            <h2 class="movie-modal-title" id="movieModalTitle">${escapeHtml(title)}</h2>
            <div class="movie-modal-actions">
              <button type="button" class="btn btn-secondary" id="modalWatchlistBtn" aria-pressed="${saved ? 'true' : 'false'}">
                ${saved ? '✓ In My List' : '+ My List'}
              </button>
            </div>
          </div>
          <div class="modal-mute-wrap">
            <button type="button" class="hero-mute-btn" id="modalMuteBtn" aria-label="${state.modalMuted ? 'Unmute trailer' : 'Mute trailer'}">
              ${getSpeakerSvg(state.modalMuted)}
            </button>
          </div>
        </div>
      `
      : `
        <img
          src="${escapeHtml(backdrop)}"
          alt="${escapeHtml(title)} backdrop"
          class="movie-modal-backdrop-img"
          referrerpolicy="no-referrer"
          onerror="this.onerror=null;this.src='${CONFIG.FALLBACK_BACKDROP}';"
        />
        <div class="movie-modal-hero-scrim"></div>
        <div class="movie-modal-hero-content">
          <div class="movie-modal-hero-left">
            <h2 class="movie-modal-title" id="movieModalTitle">${escapeHtml(title)}</h2>
            <div class="movie-modal-actions">
              <button type="button" class="btn btn-secondary" id="modalWatchlistBtn" aria-pressed="${saved ? 'true' : 'false'}">
                ${saved ? '✓ In My List' : '+ My List'}
              </button>
            </div>
          </div>
        </div>
      `;

    const castHtml = cast.length
      ? `
        <div>
          <h3 class="modal-section-heading">Top Cast</h3>
          <div class="cast-grid">
            ${cast
              .map((person) => {
                const initials = (person.name || '?')
                  .split(' ')
                  .slice(0, 2)
                  .map((p) => p[0])
                  .join('')
                  .toUpperCase();
                const avatar = person.profile_path
                  ? `<img src="${CONFIG.TMDB_IMAGE_BASE}/w185${person.profile_path}" alt="${escapeHtml(person.name)}" class="cast-avatar" referrerpolicy="no-referrer" />`
                  : `<div class="cast-initials" aria-hidden="true">${escapeHtml(initials)}</div>`;
                return `
                  <div class="cast-card">
                    ${avatar}
                    <div class="cast-info">
                      <p class="cast-name">${escapeHtml(person.name)}</p>
                      <p class="cast-role">${escapeHtml(person.character || 'Cast')}</p>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `
      : '';

    const similarHtml = similarMovies.length
      ? `
        <div>
          <h3 class="modal-section-heading">More Like This</h3>
          <div class="similar-grid">
            ${similarMovies
              .map(
                (sim) => `
                  <button type="button" class="similar-card" data-similar-id="${sim.id}">
                    <img
                      src="${escapeHtml(getPosterUrl(sim.poster_path))}"
                      alt="${escapeHtml(sim.title || 'Similar movie')}"
                      loading="lazy"
                      referrerpolicy="no-referrer"
                      onerror="this.onerror=null;this.src='${CONFIG.FALLBACK_POSTER}';"
                    />
                    <div class="similar-card-body">
                      <p class="similar-card-title">${escapeHtml(sim.title || 'Untitled')}</p>
                      <p class="similar-card-meta tabular-nums">★ ${escapeHtml(formatRating(sim.vote_average))} · ${escapeHtml(formatYear(sim.release_date))}</p>
                    </div>
                  </button>
                `
              )
              .join('')}
          </div>
        </div>
      `
      : '';

    els.movieModalBody.innerHTML = `
      <div class="movie-modal-hero" id="modalHeroMedia">${heroMarkup}</div>
      <div class="movie-modal-details">
        <div class="movie-modal-meta tabular-nums">
          ${match ? `<span class="featured-match">${match}% Match</span><span aria-hidden="true">·</span>` : ''}
          <span class="featured-rating">★ ${escapeHtml(rating)}</span>
          <span aria-hidden="true">·</span>
          <span>${escapeHtml(releaseDate)}</span>
          ${runtime ? `<span aria-hidden="true">·</span><span>${escapeHtml(runtime)}</span>` : ''}
          ${genres ? `<span aria-hidden="true">·</span><span>${escapeHtml(genres)}</span>` : ''}
        </div>
        ${!trailer ? '<p class="trailer-notice">No official YouTube trailer is available on TMDB for this title.</p>' : ''}
        <p class="movie-modal-overview">${escapeHtml(overview)}</p>
        ${castHtml}
        ${similarHtml}
      </div>
    `;

    document.getElementById('modalWatchlistBtn')?.addEventListener('click', () => {
      handleWatchlistToggle(details);
    });

    const modalMuteBtn = document.getElementById('modalMuteBtn');
    modalMuteBtn?.addEventListener('click', () => {
      const iframe = document.getElementById('modalTrailerIframe');
      state.modalMuted = !state.modalMuted;
      sendYouTubeCommand(iframe, state.modalMuted ? 'mute' : 'unMute');
      modalMuteBtn.innerHTML = getSpeakerSvg(state.modalMuted);
      modalMuteBtn.setAttribute('aria-label', state.modalMuted ? 'Unmute trailer' : 'Mute trailer');
    });

    els.movieModalBody.querySelectorAll('[data-similar-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextId = Number(btn.getAttribute('data-similar-id'));
        if (nextId) {
          openMovieModal(nextId, { autoplayTrailer: true, unmuteOnStart: false });
        }
      });
    });
  } catch (err) {
    els.movieModalBody.innerHTML = `
      <div class="movie-modal-details">
        <div class="state-panel">
          <h2 class="state-panel-title" id="movieModalTitle">Unable to load movie details</h2>
          <p class="state-panel-text">${escapeHtml(err?.message || 'Error retrieving movie details from TMDB.')}</p>
          <div class="state-panel-actions">
            <button type="button" class="btn btn-primary" id="modalRetryBtn">Retry</button>
            <button type="button" class="btn btn-ghost" id="modalDismissBtn">Close</button>
          </div>
        </div>
      </div>
    `;
    document.getElementById('modalRetryBtn')?.addEventListener('click', () => {
      openMovieModal(movieId, { autoplayTrailer, unmuteOnStart });
    });
    document.getElementById('modalDismissBtn')?.addEventListener('click', closeMovieModal);
  }
}

/* =========================================================
   Bootstrapping & Deep Link Support (?movie=<id>)
   ========================================================= */
async function initBrowse() {
  await loadAllBrowseData();
  const params = new URLSearchParams(window.location.search);
  const deepMovieId = Number(params.get('movie'));
  if (deepMovieId) {
    openMovieModal(deepMovieId, { autoplayTrailer: true, unmuteOnStart: false });
  }
}

initBrowse();
})(window);
