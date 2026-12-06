/**
 * CinePulse Configuration
 *
 * Replace TMDB_API_KEY below with your own TMDB v3 API key (or v4 Read Access Token),
 * or leave the placeholder and enter your key via the setup modal if prompted.
 */
(function (global) {
  'use strict';

  const CP = (global.CinePulse = global.CinePulse || {});

  const CONFIG = {
    TMDB_API_KEY: 'YOUR_TMDB_API_KEY_HERE',
    TMDB_BASE_URL: 'https://api.themoviedb.org/3',
    TMDB_IMAGE_BASE: 'https://image.tmdb.org/t/p',
    POSTER_SIZE: 'w500',
    BACKDROP_SIZE: 'original',
    DEFAULT_REGION: 'IN',
    FALLBACK_POSTER: './assets/poster-fallback.svg',
    FALLBACK_BACKDROP: './assets/backdrop-fallback.svg',
    STORAGE_KEYS: {
      MY_LIST: 'cinepulse_my_list',
      TMDB_KEY: 'cinepulse_tmdb_api_key',
    },
    MOOD_PRESETS: [
      {
        id: 'all',
        label: 'All Moods',
        genres: [],
        description: 'Every live release, trending pick, and tailored suggestion.',
      },
      {
        id: 'feel-good',
        label: 'Feel-Good',
        genres: [35, 10751, 10402],
        description: 'Warm comedies, uplifting stories, and easy evening watches.',
      },
      {
        id: 'adrenaline',
        label: 'Adrenaline',
        genres: [28, 12, 53],
        description: 'High-stakes action, sharp pacing, and edge-of-your-seat tension.',
      },
      {
        id: 'mind-bending',
        label: 'Mind-Bending',
        genres: [878, 9648],
        description: 'Cerebral sci-fi, layered mysteries, and twist-driven cinema.',
      },
      {
        id: 'heartfelt',
        label: 'Heartfelt',
        genres: [18, 10749],
        description: 'Character-rich dramas and intimate human stories.',
      },
      {
        id: 'late-night',
        label: 'Late-Night Thrills',
        genres: [27, 80, 53],
        description: 'Atmospheric crime, suspense, and dark after-hours picks.',
      },
    ],
  };

  let memoryApiKey = '';

  function isPlaceholderKey(key) {
    if (!key || typeof key !== 'string') return true;
    const trimmed = key.trim();
    return trimmed === '' || trimmed === 'YOUR_TMDB_API_KEY_HERE';
  }

  function getStoredApiKey() {
    try {
      return localStorage.getItem(CONFIG.STORAGE_KEYS.TMDB_KEY) || memoryApiKey;
    } catch {
      return memoryApiKey;
    }
  }

  function setStoredApiKey(key) {
    memoryApiKey = key.trim();
    try {
      localStorage.setItem(CONFIG.STORAGE_KEYS.TMDB_KEY, memoryApiKey);
    } catch {
      // Ignore storage errors on restricted file:// contexts
    }
  }

  function clearStoredApiKey() {
    memoryApiKey = '';
    try {
      localStorage.removeItem(CONFIG.STORAGE_KEYS.TMDB_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  function getActiveApiKey() {
    const stored = getStoredApiKey();
    if (!isPlaceholderKey(stored)) {
      return stored.trim();
    }
    if (!isPlaceholderKey(CONFIG.TMDB_API_KEY)) {
      return CONFIG.TMDB_API_KEY.trim();
    }
    return '';
  }

  CP.CONFIG = CONFIG;
  CP.isPlaceholderKey = isPlaceholderKey;
  CP.getStoredApiKey = getStoredApiKey;
  CP.setStoredApiKey = setStoredApiKey;
  CP.clearStoredApiKey = clearStoredApiKey;
  CP.getActiveApiKey = getActiveApiKey;
})(window);
