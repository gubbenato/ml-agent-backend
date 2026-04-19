const axios = require('axios');
const { queries, log } = require('../db/database');

const ML_BASE = 'https://api.mercadolibre.com';
const ML_AUTH = 'https://auth.mercadolivre.com.br';

// ── Auth ─────────────────────────────────────────────────────

async function getAuthUrl() {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.ML_APP_ID,
    redirect_uri: process.env.ML_REDIRECT_URI,
  });
  return `${ML_AUTH}/authorization?${params}`;
}

async function exchangeCode(code) {
  const res = await axios.post(`${ML_BASE}/oauth/token`, {
    grant_type: 'authorization_code',
    client_id: process.env.ML_APP_ID,
    client_secret: process.env.ML_CLIENT_SECRET,
    code,
    redirect_uri: process.env.ML_REDIRECT_URI,
  });
  saveToken(res.data);
  return res.data;
}

async function refreshAccessToken() {
  const stored = queries.getToken.get();
  if (!stored || !stored.refresh_token) throw new Error('No refresh token stored');

  const res = await axios.post(`${ML_BASE}/oauth/token`, {
    grant_type: 'refresh_token',
    client_id: process.env.ML_APP_ID,
    client_secret: process.env.ML_CLIENT_SECRET,
    refresh_token: stored.refresh_token,
  });
  saveToken(res.data);
  return res.data.access_token;
}

function saveToken(data) {
  const expiresAt = new Date(Date.now() + data.expires_in * 1000).toISOString();
  queries.saveToken.run({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: expiresAt,
    user_id: String(data.user_id),
  });
}

async function getValidToken() {
  const stored = queries.getToken.get();
  if (!stored) throw new Error('NOT_AUTHENTICATED');

  const expiresAt = new Date(stored.expires_at);
  const now = new Date();
  // Refresh if within 5 min of expiry
  if (expiresAt - now < 5 * 60 * 1000) {
    return await refreshAccessToken();
  }
  return stored.access_token;
}

function isAuthenticated() {
  const stored = queries.getToken.get();
  return !!stored && !!stored.access_token;
}

// ── API Client ───────────────────────────────────────────────

async function mlGet(url, params = {}) {
  const token = await getValidToken();
  const res = await axios.get(url.startsWith('http') ? url : `${ML_BASE}${url}`, {
    params,
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.data;
}

// ── Trending Deals ───────────────────────────────────────────

const BRAZIL_SITE = 'MLB';

// Categories with good deals in Brazil
const DEAL_CATEGORIES = [
  'MLB1051', // Celulares e Smartphones
  'MLB1648', // Computação
  'MLB1000', // Eletrônicos
  'MLB1144', // Eletrodomésticos
  'MLB1246', // TV e Vídeo
  'MLB1574', // Câmeras e Acessórios
  'MLB1039', // Ferramentas
  'MLB1276', // Esportes e Fitness
  'MLB1168', // Videogames
  'MLB1499', // Beleza e Cuidado Pessoal
];

async function fetchTrendingDeals(runId, minDiscount = 15) {
  log(runId, 'info', 'Buscando ofertas em destaque no Mercado Livre...');

  const allOffers = [];
  const seenIds = new Set();

  // 1. Fetch from ML Deals / Promotions endpoint
  try {
    const dealsRes = await mlGet(`/sites/${BRAZIL_SITE}/search`, {
      sort: 'price_discount_ratio',
      promotions_filters: 'deal,discounts',
      limit: 50,
    });
    for (const item of dealsRes.results || []) {
      if (!seenIds.has(item.id) && getDiscount(item) >= minDiscount) {
        allOffers.push(normalizeItem(item));
        seenIds.add(item.id);
      }
    }
    log(runId, 'info', `Endpoint de promoções: ${allOffers.length} ofertas`);
  } catch (e) {
    log(runId, 'warn', `Endpoint de promoções falhou: ${e.message}`);
  }

  // 2. Fetch from each category with discount filter
  for (const catId of DEAL_CATEGORIES) {
    if (allOffers.length >= 300) break;
    try {
      const catRes = await mlGet(`/sites/${BRAZIL_SITE}/search`, {
        category: catId,
        sort: 'price_discount_ratio',
        promotions_filters: 'discounts',
        limit: 50,
      });
      for (const item of (catRes.results || [])) {
        const discount = getDiscount(item);
        if (!seenIds.has(item.id) && discount >= minDiscount) {
          allOffers.push(normalizeItem(item));
          seenIds.add(item.id);
        }
      }
    } catch (e) {
      log(runId, 'warn', `Categoria ${catId} falhou: ${e.message}`);
    }
  }

  // 3. Sort by discount descending and return top N
  allOffers.sort((a, b) => b.discount_pct - a.discount_pct);

  log(runId, 'info', `Total de ofertas únicas encontradas: ${allOffers.length}`);
  return allOffers;
}

function getDiscount(item) {
  if (item.original_price && item.price && item.original_price > item.price) {
    return Math.round(((item.original_price - item.price) / item.original_price) * 100);
  }
  return 0;
}

function normalizeItem(item) {
  return {
    item_id: item.id,
    title: item.title,
    price: item.price,
    original_price: item.original_price || item.price,
    discount_pct: getDiscount(item),
    thumbnail: item.thumbnail,
    permalink: item.permalink,
    category_id: item.category_id,
    seller_id: item.seller ? item.seller.id : null,
    condition: item.condition,
  };
}

// ── Affiliate Links ──────────────────────────────────────────

async function getAffiliateLink(runId, item) {
  const affiliateId = process.env.ML_AFFILIATE_ID;

  if (!affiliateId || affiliateId === 'YOUR_AFFILIATE_ID_HERE') {
    // Return the regular permalink if no affiliate ID configured
    return item.permalink;
  }

  try {
    // ML Affiliate link format
    // Using the productUrl parameter of the affiliates API
    const token = await getValidToken();
    const res = await axios.post(
      `${ML_BASE}/affiliates/links`,
      { url: item.permalink },
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        params: { affiliate_id: affiliateId },
      }
    );
    return res.data.short_url || res.data.url || item.permalink;
  } catch (e) {
    // Fallback: construct affiliate URL manually
    try {
      const encoded = encodeURIComponent(item.permalink);
      return `https://mercadolivre.com/sec/affiliate?affiliate_id=${affiliateId}&url=${encoded}`;
    } catch {
      log(runId, 'warn', `Link afiliado falhou para ${item.item_id}, usando link normal`);
      return item.permalink;
    }
  }
}

module.exports = {
  getAuthUrl,
  exchangeCode,
  getValidToken,
  isAuthenticated,
  fetchTrendingDeals,
  getAffiliateLink,
};
