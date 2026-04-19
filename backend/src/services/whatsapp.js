const axios = require('axios');
const { log } = require('../db/database');

const ZAPI_BASE = `https://api.z-api.io/instances`;

function getZApiUrl(path) {
  const instance = process.env.ZAPI_INSTANCE_ID;
  const token = process.env.ZAPI_TOKEN;
  return `${ZAPI_BASE}/${instance}/token/${token}${path}`;
}

function getHeaders() {
  return {
    'Content-Type': 'application/json',
    'Client-Token': process.env.ZAPI_CLIENT_TOKEN,
  };
}

// ── Connection Status ────────────────────────────────────────

async function getStatus() {
  try {
    const res = await axios.get(getZApiUrl('/status'), { headers: getHeaders() });
    return res.data;
  } catch (e) {
    return { connected: false, error: e.message };
  }
}

// ── Format a single offer message ────────────────────────────

function formatOffer(offer, index) {
  const price = offer.price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const original = offer.original_price
    ? offer.original_price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : null;

  const discountBadge = offer.discount_pct >= 1 ? `🔥 *${offer.discount_pct}% OFF*` : '';

  let msg = '';
  if (index !== undefined) msg += `*Oferta ${index + 1}*\n`;
  msg += `📦 ${offer.title}\n`;
  if (discountBadge) msg += `${discountBadge}\n`;
  if (original && original !== price) msg += `~~${original}~~ → `;
  msg += `*${price}*\n`;
  msg += `🔗 ${offer.affiliate_url || offer.permalink}\n`;

  return msg;
}

// ── Send batch of offers ─────────────────────────────────────

async function sendOffers(runId, offers) {
  const groupId = process.env.ZAPI_GROUP_ID;
  if (!groupId || groupId === 'YOUR_GROUP_OR_CHANNEL_ID_HERE') {
    throw new Error('ZAPI_GROUP_ID não configurado no .env');
  }

  const BATCH_SIZE = 10; // Send 10 offers per message to avoid spam
  const batches = [];
  for (let i = 0; i < offers.length; i += BATCH_SIZE) {
    batches.push(offers.slice(i, i + BATCH_SIZE));
  }

  let totalSent = 0;

  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b];
    const header = b === 0
      ? `🛍️ *MELHORES OFERTAS DO DIA* 🛍️\n${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}\n\n`
      : `\n`;

    const body = batch.map((offer, i) =>
      formatOffer(offer, b * BATCH_SIZE + i)
    ).join('\n---\n\n');

    const footer = b === batches.length - 1
      ? `\n\n💡 _Ofertas selecionadas automaticamente. Preços podem variar._`
      : '';

    const text = header + body + footer;

    try {
      await axios.post(
        getZApiUrl('/send-text'),
        { phone: groupId, message: text },
        { headers: getHeaders() }
      );
      totalSent += batch.length;
      log(runId, 'info', `Batch ${b + 1}/${batches.length} enviado (${batch.length} ofertas)`);

      // Delay between batches to avoid rate limiting
      if (b < batches.length - 1) {
        await sleep(2000);
      }
    } catch (e) {
      log(runId, 'error', `Erro ao enviar batch ${b + 1}: ${e.message}`);
      throw e;
    }
  }

  return totalSent;
}

// ── Send a single offer (for testing) ────────────────────────

async function sendSingleOffer(offer) {
  const groupId = process.env.ZAPI_GROUP_ID;
  const text = formatOffer(offer);
  const res = await axios.post(
    getZApiUrl('/send-text'),
    { phone: groupId, message: text },
    { headers: getHeaders() }
  );
  return res.data;
}

// ── Get QR Code (for first-time setup) ───────────────────────

async function getQrCode() {
  const res = await axios.get(getZApiUrl('/qr-code'), { headers: getHeaders() });
  return res.data;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

module.exports = { getStatus, sendOffers, sendSingleOffer, getQrCode, formatOffer };
