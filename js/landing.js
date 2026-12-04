import { CONFIG } from './config.js';
import {
  TMDBError,
  escapeHtml,
  formatRating,
  formatYear,
  getGenres,
  getPosterUrl,
  getTrendingWeek,
  initApiKeyModal,
  initPageTransition,
  isInMyList,
  navigateWithFade,
  toggleMyList,
} from './api.js';

const header = document.getElementById('siteHeader');
const heroCollage = document.getElementById('heroCollage');
const teaserContainer = document.getElementById('teaserContainer');
const footerYear = document.getElementById('footerYear');

if (footerYear) {
  footerYear.textContent = String(new Date().getFullYear());
}

initPageTransition();

/* =========================================================
   Sticky Header Scroll State
   ========================================================= */
function updateHeaderOnScroll() {
  if (!header) return;
  if (window.scrollY > 24) {
    header.classList.add('is-scrolled');
  } else {
    header.classList.remove('is-scrolled');
  }
}
window.addEventListener('scroll', updateHeaderOnScroll, { passive: true });
updateHeaderOnScroll();

/* =========================================================
   Fade Redirect to browse.html
   ========================================================= */
document.querySelectorAll('[data-browse-link]').forEach((el) => {
  el.addEventListener('click', () => {
    navigateWithFade('browse.html');
  });
});

document.querySelectorAll('[data-browse-href]').forEach((el) => {
  el.addEventListener('click', (e) => {
    e.preventDefault();
    navigateWithFade(el.getAttribute('href') || 'browse.html');
  });
});

/* =========================================================
   API Key Modal (fallback on missing/invalid key error)
   ========================================================= */
const keyModal = initApiKeyModal({
  onKeyUpdated: () => {
    loadTrendingTeaser();
  },
});

/* =========================================================
   Live Trending Teaser (6 to 8 Posters from TMDB)
   ========================================================= */
function renderTeaserSkeletons(count = 8) {
  if (!teaserContainer) return;
  const skeletons = Array.from({ length: count })
    .map(() => '<div class="skeleton-card" aria-hidden="true"></div>')
    .join('');
  teaserContainer.innerHTML = `<div class="teaser-grid">${skeletons}</div>`;
}

function renderTeaserError(err) {
  if (!teaserContainer) return;
  const isKeyIssue =
    err instanceof TMDBError && (err.code === 'MISSING_KEY' || err.code === 'INVALID_KEY');
  const title = isKeyIssue
    ? 'Connect your TMDB API key to load live trending posters'
    : 'Unable to load trending movies right now';
  const desc =
    err instanceof TMDBError
      ? err.message
      : 'Something went wrong while contacting TMDB. Retry or inspect js/config.js.';

  teaserContainer.innerHTML = `
    <div class="state-panel">
      <h3 class="state-panel-title">${escapeHtml(title)}</h3>
      <p class="state-panel-text">${escapeHtml(desc)}</p>
      <div class="state-panel-actions">
        <button type="button" class="btn btn-primary" id="teaserOpenKeyModalBtn">Enter TMDB Key</button>
        <button type="button" class="btn btn-ghost" id="teaserRetryBtn">Retry</button>
      </div>
    </div>
  `;

  document.getElementById('teaserOpenKeyModalBtn')?.addEventListener('click', () => {
    keyModal?.open();
  });
  document.getElementById('teaserRetryBtn')?.addEventListener('click', () => {
    loadTrendingTeaser();
  });
}

function renderHeroCollage(movies) {
  if (!heroCollage) return;
  const tiles = movies
    .slice(0, 12)
    .map((movie) => {
      const src = getPosterUrl(movie.poster_path);
      return `<img src="${escapeHtml(src)}" alt="" class="hero-collage-tile" referrerpolicy="no-referrer" />`;
    })
    .join('');
  heroCollage.innerHTML = tiles;
  requestAnimationFrame(() => {
    heroCollage.classList.add('is-loaded');
  });
}

function renderTeaserMovies(movies, genreMap) {
  if (!teaserContainer) return;
  if (!movies.length) {
    teaserContainer.innerHTML = `
      <div class="state-panel is-centered">
        <h3 class="state-panel-title">No trending films found</h3>
        <p class="state-panel-text">TMDB returned an empty trending feed. Try retrying in a moment.</p>
        <div class="state-panel-actions">
          <button type="button" class="btn btn-ghost" id="teaserEmptyRetryBtn">Retry</button>
        </div>
      </div>
    `;
    document.getElementById('teaserEmptyRetryBtn')?.addEventListener('click', loadTrendingTeaser);
    return;
  }

  const slice = movies.slice(0, 8);
  const cardsHtml = slice
    .map((movie) => {
      const title = movie.title || 'Untitled';
      const poster = getPosterUrl(movie.poster_path);
      const rating = formatRating(movie.vote_average);
      const year = formatYear(movie.release_date);
      const genres = (movie.genre_ids || [])
        .map((id) => genreMap.get(id))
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
              <button type="button" class="btn-icon btn-icon-play" data-action="open" aria-label="Explore ${escapeHtml(title)}">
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
            </div>
            <h3 class="movie-card-title">${escapeHtml(title)}</h3>
            <div class="movie-card-meta tabular-nums">
              <span class="movie-card-rating">★ ${escapeHtml(rating)}</span>
              <span aria-hidden="true">·</span>
              <span>${escapeHtml(year)}</span>
            </div>
            ${genres ? `<p class="movie-card-genres">${escapeHtml(genres)}</p>` : ''}
          </div>
        </article>
      `;
    })
    .join('');

  teaserContainer.innerHTML = `<div class="teaser-grid">${cardsHtml}</div>`;

  const movieLookup = new Map(slice.map((m) => [m.id, m]));

  teaserContainer.querySelectorAll('.movie-card').forEach((card) => {
    const movieId = Number(card.getAttribute('data-movie-id'));
    const movie = movieLookup.get(movieId);

    card.addEventListener('click', (e) => {
      const watchBtn = e.target.closest('[data-action="watchlist"]');
      if (watchBtn && movie) {
        e.stopPropagation();
        const result = toggleMyList(movie);
        watchBtn.classList.toggle('is-saved', result.added);
        watchBtn.setAttribute('aria-pressed', result.added ? 'true' : 'false');
        watchBtn.setAttribute(
          'aria-label',
          result.added ? 'Remove from My List' : 'Add to My List'
        );
        const svg = watchBtn.querySelector('svg');
        if (svg) {
          svg.innerHTML = result.added
            ? '<path d="M20 6 9 17l-5-5"></path>'
            : '<path d="M12 5v14"></path><path d="M5 12h14"></path>';
        }
        return;
      }

      navigateWithFade(`browse.html?movie=${movieId}`);
    });

    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        navigateWithFade(`browse.html?movie=${movieId}`);
      }
    });
  });
}

async function loadTrendingTeaser() {
  renderTeaserSkeletons(8);
  try {
    const [genresData, trendingData] = await Promise.all([
      getGenres(),
      getTrendingWeek(1),
    ]);
    const results = Array.isArray(trendingData.results) ? trendingData.results : [];
    renderHeroCollage(results);
    renderTeaserMovies(results, genresData.map);
  } catch (err) {
    renderTeaserError(err);
  }
}

/* =========================================================
   FAQ Accordion
   ========================================================= */
function initFaqAccordion() {
  const accordion = document.getElementById('faqAccordion');
  if (!accordion) return;

  const items = accordion.querySelectorAll('.faq-item');
  items.forEach((item) => {
    const trigger = item.querySelector('.faq-trigger');
    const panel = item.querySelector('.faq-panel');
    if (!trigger || !panel) return;

    trigger.addEventListener('click', () => {
      const isOpen = trigger.getAttribute('aria-expanded') === 'true';

      items.forEach((other) => {
        const otherTrigger = other.querySelector('.faq-trigger');
        const otherPanel = other.querySelector('.faq-panel');
        if (other !== item && otherTrigger && otherPanel) {
          other.classList.remove('is-open');
          otherTrigger.setAttribute('aria-expanded', 'false');
          otherPanel.hidden = true;
        }
      });

      item.classList.toggle('is-open', !isOpen);
      trigger.setAttribute('aria-expanded', String(!isOpen));
      panel.hidden = isOpen;
    });
  });
}

initFaqAccordion();
loadTrendingTeaser();
