// Omakase Tabelog Extension - Background Service Worker
// Performance optimized with persistent 1-day cache

const CACHE_DURATION_MS = 24 * 60 * 60 * 1000; // 1 day
const MAX_PARALLEL_FETCHES = 8;
const FETCH_TIMEOUT_MS = 8000;

// Precompiled regex patterns for better performance
const PATTERNS = {
  restaurantUrl: /href="((?:https:\/\/tabelog\.com)?\/(?:en\/)?([a-z]+)\/A\d+\/A\d+\/(\d+)\/)"/gi,
  name: /<h1[^>]*>([^<]+)</i,
  nameAlt: /itemprop="name"[^>]*>([^<]+)</i,
  nameTitle: /<title>([^<|]+)/i,
  rating: /<[^>]*class="[^"]*rdheader-rating[^"]*"[^>]*>[\s\S]*?(\d\.\d{1,2})/i,
  ratingAlt: /(\d\.\d{1,2})<\/b>\s*<[^>]*>Excellent/i,
  ratingSchema: /"ratingValue":\s*"?(\d\.\d{1,2})/i,
  reviewCount: />(\d{1,4})\s*reviews</i,
  reviewCountSchema: /"reviewCount":\s*"?(\d+)/i,
  reviewCountJp: /(\d{1,4})\s*件/,
  awards: /(?:Award\s+)?(\d{4})\s+(Gold|Silver|Bronze)/gi,
  tabelog100: /Tabelog\s*100|百名店/i,
  tabelog100Year: /(\d{4})[^<]*(?:Tabelog\s*100|百名店)/i,
  cuisine: /Categories?:?\s*<[^>]*>\s*([^<]+)/i,
  cuisineType: /(Sushi|Japanese Cuisine|French|Italian|Kaiseki|Tempura|Yakitori|Ramen|Innovative)/i,
  locationSuffix: /\s*[-–—|].*$/,
  parentheses: /[（(][^）)]*[）)]/g,
  normalize: /[\u0300-\u036f]/g,
  normalizeChars: /[°'"１２３４５６７８９０.·]/g,
  whitespace: /\s+/g,
  wordSplit: /[\s\-]+/
};

// Lookup tables for O(1) access
const CITY_MAP = Object.freeze({
  tokyo: 'Tokyo', kyoto: 'Kyoto', osaka: 'Osaka', fukuoka: 'Fukuoka',
  hokkaido: 'Sapporo', aichi: 'Nagoya', hyogo: 'Kobe', kanagawa: 'Yokohama', nara: 'Nara'
});

const TOKYO_AREAS = new Set([
  'tokyo', 'higashiazabu', 'azabu', 'roppongi', 'ginza', 'shibuya', 'shinjuku',
  'akasaka', 'akabanebashi', 'ebisu', 'meguro', 'ikebukuro', 'ueno', 'nihonbashi',
  'marunouchi', 'aoyama', 'harajuku', 'hibiya', 'yurakucho', 'shinbashi', 'tamachi',
  'hamamatsucho', 'mita', 'minato', 'chiyoda', 'chuo', 'nogizaka', 'nishiazabu',
  'minamiazabu', 'nagatacho', 'akasakamitsuke', 'kojimachi', 'kioicho',
  'suginami', 'asagaya', 'koenji', 'ogikubo', 'nishiogikubo', 'kichijoji',
  'nakano', 'nerima', 'setagaya', 'sangenjaya', 'shimokitazawa'
]);

const CUISINE_ALIASES = Object.freeze({
  japanease: 'japanese', japanesecuisine: 'japanese', kaiseki: 'japanese',
  kappo: 'japanese', washoku: 'japanese', omakase: 'sushi', edomae: 'sushi',
  innovative: 'creative', innovativecuisine: 'creative', creativecuisine: 'creative',
  fusion: 'creative', modern: 'creative', contemporary: 'creative'
});

const SUFFIXES = [
  'honten', 'honpo', 'sohonten', 'main store', 'flagship', 'branch', 'ten', 'mise',
  // Location suffixes
  'tokyo', 'ginza', 'shibuya', 'shinjuku', 'roppongi', 'aoyama', 'azabu', 'akasaka',
  'ebisu', 'meguro', 'ikebukuro', 'ueno', 'asagaya', 'kichijoji', 'nakameguro',
  'daikanyama', 'omotesando', 'harajuku', 'shimokitazawa', 'sangenjaya'
];
const PREFIXES = ['nihonryori', 'sushi', 'tempura', 'yakitori', 'kappo', 'kaiseki', 'washoku', 'japanese cuisine'];
const AWARD_PRIORITY = Object.freeze({ gold: 0, silver: 1, bronze: 2, top100: 3 });

// String normalization cache (in-memory, limited size)
const strCache = new Map();
const STR_CACHE_MAX = 150;

// Message handler
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'fetchTabelog') {
    handleFetch(request.query, request.restaurantInfo)
      .then(sendResponse)
      .catch(e => sendResponse({ error: e.message }));
    return true;
  }
});

// Cache functions using chrome.storage.local
async function getCache(key) {
  try {
    const result = await chrome.storage.local.get(key);
    const entry = result[key];
    if (entry && Date.now() - entry.ts < CACHE_DURATION_MS) {
      return entry.data;
    }
    if (entry) chrome.storage.local.remove(key);
  } catch {}
  return null;
}

async function setCache(key, data) {
  try {
    await chrome.storage.local.set({ [key]: { data, ts: Date.now() } });
    // Cleanup old entries periodically (1% chance per write)
    if (Math.random() < 0.01) cleanupCache();
  } catch {}
}

async function cleanupCache() {
  try {
    const all = await chrome.storage.local.get(null);
    const now = Date.now();
    const keysToRemove = [];
    for (const [key, val] of Object.entries(all)) {
      if (val?.ts && now - val.ts > CACHE_DURATION_MS) {
        keysToRemove.push(key);
      }
    }
    if (keysToRemove.length) chrome.storage.local.remove(keysToRemove);
  } catch {}
}

// Main fetch handler
async function handleFetch(query, info) {
  const cacheKey = `tbl_${query}_${info?.city || ''}_${info?.cuisine || ''}`;
  const cached = await getCache(cacheKey);
  if (cached) return cached;

  const searchUrl = `https://tabelog.com/en/rstLst/?SrtT=rt&sw=${encodeURIComponent(query)}`;
  
  const res = await fetch(searchUrl, {
    headers: {
      'Accept': 'text/html,application/xhtml+xml',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept-Language': 'en-US,en;q=0.9'
    }
  });
  
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  
  const html = await res.text();
  const urls = extractUrls(html);
  if (!urls.length) return null;
  
  // Parallel fetch with Promise.all
  const fetches = urls.slice(0, MAX_PARALLEL_FETCHES).map(u => 
    fetchPage(u.url).then(p => p?.name ? { ...p, city: u.city, prefecture: u.pref } : null).catch(() => null)
  );
  
  const candidates = (await Promise.all(fetches)).filter(Boolean);
  if (!candidates.length) return null;
  
  const match = findMatch(candidates, info);
  if (!match) return null;
  
  const result = {
    rating: match.rating,
    name: match.name,
    url: match.url,
    reviewCount: match.reviewCount,
    awards: match.awards || []
  };
  
  await setCache(cacheKey, result);
  return result;
}

// Fetch individual restaurant page
async function fetchPage(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  
  try {
    const res = await fetch(url, {
      headers: { 'Accept': 'text/html', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    
    const html = await res.text();
    return parsePage(html, url);
  } catch {
    clearTimeout(timer);
    return null;
  }
}

// Parse restaurant page HTML
function parsePage(html, url) {
  // Extract name
  const nameMatch = html.match(PATTERNS.name) || html.match(PATTERNS.nameAlt) || html.match(PATTERNS.nameTitle);
  if (!nameMatch) return null;
  
  const name = nameMatch[1].trim().replace(PATTERNS.locationSuffix, '').replace(PATTERNS.parentheses, '').trim();
  if (!name) return null;
  
  // Extract rating
  let rating = null;
  const ratingMatch = html.match(PATTERNS.rating) || html.match(PATTERNS.ratingAlt) || html.match(PATTERNS.ratingSchema);
  if (ratingMatch) {
    const val = parseFloat(ratingMatch[1]);
    if (val >= 2.5 && val <= 5.0) rating = val;
  }
  
  // Extract review count
  let reviewCount = null;
  const revMatch = html.match(PATTERNS.reviewCount) || html.match(PATTERNS.reviewCountSchema) || html.match(PATTERNS.reviewCountJp);
  if (revMatch) {
    const cnt = parseInt(revMatch[1], 10);
    if (cnt > 0 && cnt < 100000) reviewCount = cnt;
  }
  
  // Extract awards (single pass with matchAll)
  let awards = [];
  const awardMap = { gold: 0, silver: 0, bronze: 0 };
  
  for (const m of html.matchAll(PATTERNS.awards)) {
    const yr = parseInt(m[1]);
    const type = m[2].toLowerCase();
    if (yr >= 2015 && yr <= 2030 && yr > awardMap[type]) {
      awardMap[type] = yr;
    }
  }
  
  for (const [type, yr] of Object.entries(awardMap)) {
    if (yr) awards.push({ type, year: yr.toString() });
  }
  
  // Keep only best award from most recent year
  if (awards.length > 1) {
    const maxYr = Math.max(...awards.map(a => +a.year));
    awards = awards.filter(a => +a.year === maxYr);
    awards.sort((a, b) => AWARD_PRIORITY[a.type] - AWARD_PRIORITY[b.type]);
    awards = [awards[0]];
  }
  
  // Check Tabelog 100
  if (!awards.length && PATTERNS.tabelog100.test(html)) {
    const yrMatch = html.match(PATTERNS.tabelog100Year);
    if (yrMatch && +yrMatch[1] >= 2020) {
      awards = [{ type: 'top100', year: yrMatch[1] }];
    }
  }
  
  // Extract cuisine
  let cuisine = null;
  const cuisMatch = html.match(PATTERNS.cuisine) || html.match(PATTERNS.cuisineType);
  if (cuisMatch) cuisine = cuisMatch[1].trim();
  
  return { name, rating, reviewCount, awards, cuisine, url };
}

// Extract restaurant URLs from search results
function extractUrls(html) {
  const urls = [];
  const seen = new Set();
  
  let m;
  PATTERNS.restaurantUrl.lastIndex = 0;
  while ((m = PATTERNS.restaurantUrl.exec(html)) !== null) {
    const [, rawUrl, pref, id] = m;
    if (seen.has(id)) continue;
    if (rawUrl.includes('/dtl') || rawUrl.includes('/menu') || rawUrl.includes('/table')) continue;
    
    seen.add(id);
    const url = rawUrl.startsWith('http') ? rawUrl : 'https://tabelog.com' + rawUrl;
    urls.push({ url, city: CITY_MAP[pref] || pref, pref });
  }
  
  return urls;
}

// String normalization with caching
function normalize(str) {
  if (!str) return '';
  let cached = strCache.get(str);
  if (cached !== undefined) return cached;
  
  const result = str.toLowerCase()
    .normalize('NFD')
    .replace(PATTERNS.normalize, '')
    .replace(PATTERNS.normalizeChars, '')
    .replace(PATTERNS.whitespace, ' ')
    .trim();
  
  if (strCache.size >= STR_CACHE_MAX) {
    strCache.delete(strCache.keys().next().value);
  }
  strCache.set(str, result);
  return result;
}

// Remove common suffixes/prefixes
function stripAffixes(str) {
  let s = str.toLowerCase();
  for (const suf of SUFFIXES) {
    if (s.endsWith(suf)) s = s.slice(0, -suf.length).trim();
  }
  for (const pre of PREFIXES) {
    if (s.startsWith(pre)) {
      const rest = s.slice(pre.length).replace(/^[\s\-]+/, '');
      if (rest.length >= 2) return rest;
    }
  }
  return s;
}

// Romanization normalization
function normalizeRoman(s) {
  return s.replace(/zaki/g, 'saki').replace(/dzu/g, 'zu')
    .replace(/ou/g, 'o').replace(/oo/g, 'o')
    .replace(/aa/g, 'a').replace(/ii/g, 'i').replace(/uu/g, 'u');
}

// Calculate name similarity
function nameSimilarity(n1, n2) {
  if (!n1 || !n2) return 0;
  
  // Strip location suffixes
  const s1 = normalize(n1.replace(/\s*\([^)]+\)\s*$/, ''));
  const s2 = normalize(n2.replace(/\s*\([^)]+\)\s*$/, ''));
  
  if (s1 === s2) return 1.0;
  if (normalizeRoman(s1) === normalizeRoman(s2)) return 0.98;
  
  const a1 = stripAffixes(s1), a2 = stripAffixes(s2);
  if (a1 === a2 && a1.length > 2) return 0.98;
  if (normalizeRoman(a1) === normalizeRoman(a2) && a1.length > 2) return 0.97;
  
  // Short names require exact match
  if (Math.min(s1.length, s2.length) <= 4) return 0;
  
  const w1 = s1.split(PATTERNS.wordSplit).filter(w => w.length >= 2);
  const w2 = s2.split(PATTERNS.wordSplit).filter(w => w.length >= 2);
  const w1a = a1.split(PATTERNS.wordSplit).filter(w => w.length >= 2);
  const w2a = a2.split(PATTERNS.wordSplit).filter(w => w.length >= 2);
  
  // Count word matches
  const set2 = new Set(w2);
  let matches = w1.filter(w => set2.has(w)).length;
  
  const set2a = new Set(w2a);
  matches = Math.max(matches, w1a.filter(w => set2a.has(w)).length);
  
  if (matches === w1.length && w1.length > 0) return 0.95;
  if (matches === w2.length && w2.length > 0) return 0.95;
  
  if (w1a.length && w2a.length) {
    if (w1a.every(w => set2a.has(w)) || w2a.every(w => new Set(w1a).has(w))) return 0.92;
  }
  
  if (w1.length && w2.length && w1[0] === w2[0]) {
    return (w1.length > 1 && w2.length > 1) ? 0.5 : 0.85;
  }
  
  if (matches > 0) return 0.5 + (matches / Math.max(w1.length, w2.length) * 0.35);
  
  if (a1.startsWith(a2) || a2.startsWith(a1)) {
    if (Math.min(a1.length, a2.length) / Math.max(a1.length, a2.length) > 0.6) return 0.7;
  }
  
  return 0;
}

// Check if city is in Tokyo area
function isTokyoArea(city) {
  if (!city) return false;
  const lower = city.toLowerCase();
  if (TOKYO_AREAS.has(lower)) return true;
  for (const area of TOKYO_AREAS) {
    if (lower.includes(area)) return true;
  }
  return false;
}

// Find best matching candidate
function findMatch(candidates, target) {
  if (!candidates.length) return null;
  if (!target?.name) return candidates[0];
  
  let best = null, bestScore = -1;
  
  for (const c of candidates) {
    if (!c.name) continue;
    
    const sim = nameSimilarity(c.name, target.name);
    
    // Perfect match - return immediately
    if (sim >= 0.98) return c;
    
    let score = sim * 0.6;
    
    // City matching
    if (target.city && c.city) {
      const tc = target.city.toLowerCase(), cc = c.city.toLowerCase();
      if (cc === tc) score += 0.25;
      else if (isTokyoArea(target.city) && isTokyoArea(c.city)) score += 0.15;
      else score -= 0.6;
    }
    
    // Cuisine matching
    if (target.cuisine && c.cuisine) {
      const tc = (target.cuisine.toLowerCase().replace(/[^a-z]/g, ''));
      const cc = (c.cuisine.toLowerCase().replace(/[^a-z]/g, ''));
      const nt = CUISINE_ALIASES[tc] || tc;
      const nc = CUISINE_ALIASES[cc] || cc;
      if (nc.includes(nt) || nt.includes(nc) || nc === nt) score += 0.15;
    }
    
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  
  return bestScore >= 0.6 ? best : null;
}
