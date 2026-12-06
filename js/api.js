(function (global) {
  'use strict';

  const CP = (global.CinePulse = global.CinePulse || {});
  const {
    CONFIG,
    clearStoredApiKey,
    getActiveApiKey,
    setStoredApiKey,
  } = CP;

  class TMDBError extends Error {
    constructor(message, code = 'API_ERROR', status = 0) {
      super(message);
      this.name = 'TMDBError';
      this.code = code;
      this.status = status;
    }
  }

  let cachedGenres = null;
  let memoryMyList = [];

  function isBearerToken(key) {
    return key.includes('.') && key.length > 45;
  }

  async function tmdbFetch(endpoint, params = {}, options = {}) {
    const apiKey = options.overrideKey || getActiveApiKey();
    if (!apiKey) {
      throw new TMDBError(
        'A TMDB API key is required to load live movies, posters, and trailers.',
        'MISSING_KEY',
        401
      );
    }

    const url = new URL(`${CONFIG.TMDB_BASE_URL}${endpoint}`);
    const headers = {
      Accept: 'application/json',
    };

    if (isBearerToken(apiKey)) {
      headers.Authorization = `Bearer ${apiKey}`;
    } else {
      url.searchParams.set('api_key', apiKey);
    }

    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    });

    let response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        headers,
        signal: options.signal,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw err;
      }
      throw new TMDBError(
        'Unable to reach TMDB. Check your connection and try again.',
        'NETWORK_ERROR',
        0
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new TMDBError(
        'The configured TMDB API key was rejected. Enter a valid TMDB v3 key or Read Access Token.',
        'INVALID_KEY',
        response.status
      );
    }

    if (!response.ok) {
      throw new TMDBError(
        `TMDB returned an unexpected error (${response.status}).`,
        'HTTP_ERROR',
        response.status
      );
    }

    return response.json();
  }

  async function getGenres(options = {}) {
    if (cachedGenres && !options.force) {
      return cachedGenres;
    }
    const data = await tmdbFetch('/genre/movie/list', { language: 'en-US' }, options);
    const list = Array.isArray(data.genres) ? data.genres : [];
    const map = new Map();
    list.forEach((g) => map.set(g.id, g.name));
    cachedGenres = { list, map };
    return cachedGenres;
  }

  async function getNowPlaying(region = CONFIG.DEFAULT_REGION, page = 1) {
    return tmdbFetch('/movie/now_playing', { region, page, language: 'en-US' });
  }

  async function getTrendingWeek(page = 1) {
    return tmdbFetch('/trending/movie/week', { page, language: 'en-US' });
  }

  async function getPopular(page = 1) {
    return tmdbFetch('/movie/popular', { page, language: 'en-US' });
  }

  async function getTopRated(page = 1) {
    return tmdbFetch('/movie/top_rated', { page, language: 'en-US' });
  }

  async function getUpcoming(page = 1) {
    return tmdbFetch('/movie/upcoming', { page, language: 'en-US' });
  }

  async function discoverMovies({
    withGenres = [],
    sortBy = 'popularity.desc',
    page = 1,
    certificationCountry = '',
    certificationLte = '',
  } = {}) {
    const params = {
      sort_by: sortBy,
      include_adult: false,
      'vote_count.gte': 50,
      page,
      language: 'en-US',
    };
    if (withGenres.length > 0) {
      params.with_genres = withGenres.join(',');
    }
    if (certificationCountry) {
      params.certification_country = certificationCountry;
    }
    if (certificationLte) {
      params['certification.lte'] = certificationLte;
    }
    return tmdbFetch('/discover/movie', params);
  }

  async function searchMovies(query, signal) {
    return tmdbFetch(
      '/search/movie',
      { query, include_adult: false, language: 'en-US', page: 1 },
      { signal }
    );
  }

  async function getMovieVideos(movieId) {
    return tmdbFetch(`/movie/${movieId}/videos`, { language: 'en-US' });
  }

  async function getMovieRecommendations(movieId, page = 1) {
    return tmdbFetch(`/movie/${movieId}/recommendations`, { language: 'en-US', page });
  }

  async function getMovieFullDetails(movieId) {
    const [details, credits, videos, similar] = await Promise.all([
      tmdbFetch(`/movie/${movieId}`, { language: 'en-US' }),
      tmdbFetch(`/movie/${movieId}/credits`, { language: 'en-US' }),
      tmdbFetch(`/movie/${movieId}/videos`, { language: 'en-US' }),
      tmdbFetch(`/movie/${movieId}/similar`, { language: 'en-US', page: 1 }),
    ]);
    return { details, credits, videos, similar };
  }

  function getPosterUrl(posterPath) {
    if (!posterPath) return CONFIG.FALLBACK_POSTER;
    return `${CONFIG.TMDB_IMAGE_BASE}/${CONFIG.POSTER_SIZE}${posterPath}`;
  }

  function getBackdropUrl(backdropPath) {
    if (!backdropPath) return CONFIG.FALLBACK_BACKDROP;
    return `${CONFIG.TMDB_IMAGE_BASE}/${CONFIG.BACKDROP_SIZE}${backdropPath}`;
  }

  function formatYear(dateStr) {
    if (!dateStr) return 'TBA';
    return dateStr.slice(0, 4) || 'TBA';
  }

  function formatReleaseDate(dateStr) {
    if (!dateStr) return 'Release date TBA';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return dateStr;
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  function formatRuntime(minutes) {
    if (!minutes || typeof minutes !== 'number') return '';
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  }

  function formatRating(voteAverage) {
    if (typeof voteAverage !== 'number' || voteAverage <= 0) return 'NR';
    return voteAverage.toFixed(1);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getMyList() {
    try {
      const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.MY_LIST);
      if (!raw) return memoryMyList;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : memoryMyList;
    } catch {
      return memoryMyList;
    }
  }

  function saveMyList(list) {
    memoryMyList = list;
    try {
      localStorage.setItem(CONFIG.STORAGE_KEYS.MY_LIST, JSON.stringify(list));
    } catch {
      // Ignore storage limits
    }
  }

  function isInMyList(movieId) {
    return getMyList().some((m) => m.id === movieId);
  }

  function normalizeMovieSummary(movie) {
    const genreIds = Array.isArray(movie.genre_ids)
      ? movie.genre_ids
      : Array.isArray(movie.genres)
        ? movie.genres.map((g) => g.id)
        : [];

    return {
      id: movie.id,
      title: movie.title || movie.name || 'Untitled',
      poster_path: movie.poster_path || null,
      backdrop_path: movie.backdrop_path || null,
      vote_average: typeof movie.vote_average === 'number' ? movie.vote_average : 0,
      release_date: movie.release_date || '',
      overview: movie.overview || '',
      genre_ids: genreIds,
    };
  }

  function toggleMyList(movie) {
    const list = getMyList();
    const exists = list.some((item) => item.id === movie.id);
    const next = exists
      ? list.filter((item) => item.id !== movie.id)
      : [normalizeMovieSummary(movie), ...list];
    saveMyList(next);
    return { added: !exists, list: next };
  }

  function getTopGenresFromMyList(limit = 3) {
    const list = getMyList();
    if (list.length === 0) return [];
    const counts = new Map();
    list.forEach((movie) => {
      (movie.genre_ids || []).forEach((gid) => {
        counts.set(gid, (counts.get(gid) || 0) + 1);
      });
    });
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([gid]) => gid);
  }

  function initPageTransition() {
    document.body.classList.add('page-ready');

    window.addEventListener('pageshow', (event) => {
      if (event.persisted) {
        document.body.classList.remove('page-leaving');
        document.body.classList.add('page-ready');
      }
    });
  }

  function navigateWithFade(targetUrl) {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      window.location.href = targetUrl;
      return;
    }
    document.body.classList.add('page-leaving');
    window.setTimeout(() => {
      window.location.href = targetUrl;
    }, 240);
  }

  function initApiKeyModal({ onKeyUpdated } = {}) {
    const backdrop = document.getElementById('apiKeyModal');
    if (!backdrop) return null;

    const form = document.getElementById('apiKeyForm');
    const input = document.getElementById('apiKeyInput');
    const statusEl = document.getElementById('apiKeyStatus');
    const closeBtn = document.getElementById('apiKeyCloseBtn');
    const clearBtn = document.getElementById('apiKeyClearBtn');
    const saveBtn = document.getElementById('apiKeySaveBtn');

    function open() {
      if (input) {
        input.value = getActiveApiKey();
      }
      if (statusEl) {
        statusEl.textContent = '';
        statusEl.className = 'key-modal-status';
      }
      backdrop.classList.add('is-open');
      backdrop.setAttribute('aria-hidden', 'false');
      document.body.classList.add('modal-open');
      window.setTimeout(() => input?.focus(), 60);
    }

    function close() {
      backdrop.classList.remove('is-open');
      backdrop.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('modal-open');
    }

    closeBtn?.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && backdrop.classList.contains('is-open')) {
        close();
      }
    });

    clearBtn?.addEventListener('click', () => {
      clearStoredApiKey();
      if (input) input.value = '';
      if (statusEl) {
        statusEl.textContent = 'Saved key cleared. Using js/config.js.';
        statusEl.className = 'key-modal-status';
      }
      cachedGenres = null;
      if (typeof onKeyUpdated === 'function') {
        onKeyUpdated('');
      }
    });

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const candidate = (input?.value || '').trim();
      if (!candidate || candidate === 'YOUR_TMDB_API_KEY_HERE') {
        if (statusEl) {
          statusEl.textContent = 'Please paste a valid TMDB v3 API key or Read Access Token.';
          statusEl.className = 'key-modal-status is-error';
        }
        return;
      }

      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Verifying...';
      }
      if (statusEl) {
        statusEl.textContent = 'Verifying key with TMDB...';
        statusEl.className = 'key-modal-status';
      }

      try {
        await getGenres({ overrideKey: candidate, force: true });
        setStoredApiKey(candidate);
        if (statusEl) {
          statusEl.textContent = 'TMDB key verified and saved.';
          statusEl.className = 'key-modal-status is-success';
        }
        window.setTimeout(() => {
          close();
          if (typeof onKeyUpdated === 'function') {
            onKeyUpdated(candidate);
          }
        }, 350);
      } catch (err) {
        if (statusEl) {
          statusEl.textContent =
            err instanceof TMDBError
              ? err.message
              : 'Could not verify the TMDB key. Check your network and try again.';
          statusEl.className = 'key-modal-status is-error';
        }
      } finally {
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save & Load Movies';
        }
      }
    });

    return { open, close };
  }

  Object.assign(CP, {
    TMDBError,
    tmdbFetch,
    getGenres,
    getNowPlaying,
    getTrendingWeek,
    getPopular,
    getTopRated,
    getUpcoming,
    discoverMovies,
    searchMovies,
    getMovieVideos,
    getMovieRecommendations,
    getMovieFullDetails,
    getPosterUrl,
    getBackdropUrl,
    formatYear,
    formatReleaseDate,
    formatRuntime,
    formatRating,
    escapeHtml,
    getMyList,
    saveMyList,
    isInMyList,
    toggleMyList,
    getTopGenresFromMyList,
    initPageTransition,
    navigateWithFade,
    initApiKeyModal,
  });
})(window);
