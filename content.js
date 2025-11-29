// Omakase Tabelog Extension - Content Script
// Performance optimized

(function() {
  'use strict';
  
  if (window._omakaseTabelogInit) return;
  window._omakaseTabelogInit = true;

  // Precompiled patterns
  const TITLE_RE = /^(.+?)(?:'s Reservation|の予約| - OMAKASE|- OMAKASE)/i;
  const CLEAN_NAME_RE = /\s*['']s\s*Reservation.*$|\s*-\s*OMAKASE.*$|\s*\|.*$|\s*\([^)]+\)\s*$/gi;
  const JP_RE = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF]+/;
  const PREFIX_RE = /^(nihonryori|sushi|tempura|yakitori|kappo|kaiseki|washoku)[\s\-]*/i;

  // Lookup arrays
  const CITIES = ['Tokyo', 'Kyoto', 'Osaka', 'Fukuoka', 'Sapporo', 'Nagoya', 'Kobe', 'Yokohama', 'Hiroshima', 'Nara'];
  const CUISINES = ['Sushi', 'Japanese', 'Kaiseki', 'Tempura', 'Yakitori', 'Ramen', 'Teppanyaki', 'Yakiniku', 'French', 'Italian', 'Innovative', 'Creative'];
  const AWARD_LABELS = { gold: 'GOLD', silver: 'SILVER', bronze: 'BRONZE', top100: 'TOP 100' };

  async function init() {
    // Wait for h1 with timeout
    const h1 = await waitFor('h1', 2000);
    if (!h1) return;
    
    // Brief delay for dynamic content
    await delay(200);
    
    const info = extractInfo();
    if (!info.name) return;
    
    const container = createContainer();
    showLoading(container);
    
    try {
      const data = await fetchRating(info);
      if (data?.rating) {
        showRating(container, data);
      } else {
        showNotFound(container, info.name);
      }
    } catch {
      showError(container);
    }
  }

  function extractInfo() {
    const info = { name: null, nameJapanese: null, city: null, cuisine: null };
    
    // Get name from title (fastest)
    const titleMatch = document.title.match(TITLE_RE);
    if (titleMatch) {
      info.name = titleMatch[1].trim();
    } else {
      // Fallback to h1
      const h1 = document.querySelector('h1');
      if (h1) info.name = h1.textContent.trim().split('\n')[0].trim();
    }
    
    if (!info.name) return info;
    
    // Clean name
    info.name = info.name.replace(CLEAN_NAME_RE, '').trim();
    
    // Extract Japanese name
    const jpMatch = info.name.match(JP_RE);
    if (jpMatch) info.nameJapanese = jpMatch[0];
    
    // Get city and cuisine from page text (single DOM access)
    const text = document.body.innerText;
    for (const c of CITIES) { if (text.includes(c)) { info.city = c; break; } }
    for (const c of CUISINES) { if (text.includes(c)) { info.cuisine = c; break; } }
    
    return info;
  }

  function simplifyName(name) {
    const match = name.match(PREFIX_RE);
    if (match) {
      const rest = name.slice(match[0].length).trim();
      if (rest.length >= 2) return rest.charAt(0).toUpperCase() + rest.slice(1).toLowerCase();
    }
    return null;
  }

  // Location suffixes to strip from search queries
  const LOCATION_SUFFIXES = /\s+(asagaya|ginza|shibuya|shinjuku|roppongi|aoyama|azabu|akasaka|ebisu|meguro|ikebukuro|ueno|kichijoji|nakameguro|daikanyama|omotesando|harajuku|shimokitazawa|sangenjaya|tokyo|kyoto|osaka|nishiazabu|higashiazabu|nogizaka|roppongi|hiroo)$/i;

  function stripLocationSuffix(name) {
    return name.replace(LOCATION_SUFFIXES, '').trim();
  }

  async function fetchRating(info) {
    const queries = [];
    
    // Try name without location suffix first (most likely to match)
    const nameWithoutLocation = stripLocationSuffix(info.name);
    if (nameWithoutLocation !== info.name) {
      queries.push(nameWithoutLocation);
    }
    
    queries.push(info.name);
    
    const simplified = simplifyName(info.name);
    if (simplified) queries.push(simplified);
    
    if (info.city) queries.push(`${info.name} ${info.city}`);
    
    if (info.nameJapanese && info.nameJapanese !== info.name) {
      queries.push(info.nameJapanese);
    }
    
    // Deduplicate
    const unique = [...new Set(queries.filter(q => q?.length > 1))];
    
    for (const q of unique) {
      try {
        const result = await sendRequest(q, info);
        if (result?.rating) return result;
      } catch {}
    }
    
    return null;
  }

  function sendRequest(query, info) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout')), 15000);
      
      chrome.runtime.sendMessage({
        action: 'fetchTabelog',
        query,
        restaurantInfo: { name: info.name, city: info.city, cuisine: info.cuisine }
      }, res => {
        clearTimeout(timer);
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else if (res?.error) reject(new Error(res.error));
        else resolve(res);
      });
    });
  }

  function waitFor(sel, ms) {
    return new Promise(resolve => {
      const el = document.querySelector(sel);
      if (el) return resolve(el);
      
      const timer = setTimeout(() => { obs.disconnect(); resolve(null); }, ms);
      const obs = new MutationObserver(() => {
        const el = document.querySelector(sel);
        if (el) { clearTimeout(timer); obs.disconnect(); resolve(el); }
      });
      obs.observe(document.body, { childList: true, subtree: true });
    });
  }

  function delay(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  function createContainer() {
    const old = document.querySelector('.tabelog-rating-container');
    if (old) old.remove();
    
    const container = document.createElement('div');
    container.className = 'tabelog-rating-container';
    
    const h1 = document.querySelector('h1');
    if (h1?.parentNode) {
      const wrap = document.createElement('div');
      wrap.className = 'tabelog-wrapper';
      h1.parentNode.insertBefore(wrap, h1.nextSibling);
      wrap.appendChild(container);
    } else {
      document.body.insertBefore(container, document.body.firstChild);
    }
    
    return container;
  }

  function showLoading(el) {
    el.innerHTML = `<div class="tabelog-rating-content tabelog-loading">
      <div class="tabelog-logo"><span class="tabelog-logo-text">tabelog</span></div>
      <div class="tabelog-spinner"></div>
      <span class="tabelog-loading-text">Loading...</span>
    </div>`;
  }

  function showRating(el, data) {
    const stars = getStars(data.rating);
    const reviews = data.reviewCount ? `<span class="tabelog-review-count">${data.reviewCount} reviews</span>` : '';
    const award = data.awards?.length ? createAward(data.awards[0]) : '';
    const cls = data.rating >= 4 ? 'rating-exceptional' : data.rating >= 3.5 ? 'rating-excellent' : data.rating >= 3 ? 'rating-good' : 'rating-average';
    
    el.innerHTML = `<a href="${data.url}" target="_blank" rel="noopener" class="tabelog-rating-content tabelog-rating-link ${cls}">
      <div class="tabelog-logo"><span class="tabelog-logo-text">tabelog</span></div>
      <div class="tabelog-rating">
        <span class="tabelog-rating-value">${data.rating.toFixed(2)}</span>
        <span class="tabelog-stars">${stars}</span>
        ${reviews}
      </div>
      <div class="tabelog-info"><span class="tabelog-restaurant-name">${data.name}</span></div>
      ${award}
      <span class="tabelog-link-icon">↗</span>
    </a>`;
  }

  function showNotFound(el, name) {
    const url = `https://tabelog.com/en/rstLst/?SrtT=rt&sw=${encodeURIComponent(name)}`;
    el.innerHTML = `<div class="tabelog-rating-content tabelog-not-found">
      <div class="tabelog-logo"><span class="tabelog-logo-text">tabelog</span></div>
      <span class="tabelog-not-found-text">Rating not found</span>
      <a href="${url}" target="_blank" rel="noopener" class="tabelog-search-link">Search on Tabelog ↗</a>
    </div>`;
  }

  function showError(el) {
    el.innerHTML = `<div class="tabelog-rating-content tabelog-error">
      <div class="tabelog-logo"><span class="tabelog-logo-text">tabelog</span></div>
      <span class="tabelog-error-text">Error loading</span>
    </div>`;
  }

  function getStars(rating) {
    const full = Math.floor(rating);
    const half = rating - full >= 0.25 && rating - full < 0.75;
    const empty = 5 - full - (half ? 1 : 0);
    return '★'.repeat(full) + (half ? '<span class="half-star">★</span>' : '') + `<span class="empty-star">${'☆'.repeat(empty)}</span>`;
  }

  function createAward(award) {
    return `<div class="tabelog-award tabelog-award-${award.type}">
      <span class="tabelog-award-year">${award.year}</span>
      <span class="tabelog-award-type">${AWARD_LABELS[award.type] || award.type.toUpperCase()}</span>
    </div>`;
  }

  // Start
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
