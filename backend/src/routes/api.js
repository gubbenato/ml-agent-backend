const express = require('express');
const router = express.Router();
const { runAgent, getIsRunning } = require('../services/agent');
const { getAuthUrl, exchangeCode, isAuthenticated } = require('../services/mercadolivre');
const { getStatus, getQrCode } = require('../services/whatsapp');
const { queries } = require('../db/database');
const { getNextRuns } = require('../services/scheduler');

// ── Auth middleware for sensitive endpoints ──────────────────
function requireSecret(req, res, next) {
  const secret = req.headers['x-api-secret'] || req.query.secret;
  if (!process.env.API_SECRET || secret === process.env.API_SECRET) {
    return next();
  }
  res.status(401).json({ error: 'Unauthorized' });
}

// ── Health ───────────────────────────────────────────────────
router.get('/health', (req, res) => {
  res.json({
    ok: true,
    timestamp: new Date().toISOString(),
    authenticated: isAuthenticated(),
    agentRunning: getIsRunning(),
  });
});

// ── Status dashboard data ────────────────────────────────────
router.get('/status', async (req, res) => {
  try {
    const whatsappStatus = await getStatus();
    const runs = queries.getRuns.all();
    const todayOffers = queries.getTodaySentOffers.all();
    const nextRuns = getNextRuns();
    const lastRun = runs[0] || null;

    res.json({
      agent: {
        running: getIsRunning(),
        authenticated: isAuthenticated(),
      },
      whatsapp: whatsappStatus,
      stats: {
        todayOffersSent: todayOffers.length,
        totalRuns: runs.length,
        lastRun,
        nextRuns,
      },
      recentRuns: runs.slice(0, 10),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Manual trigger ───────────────────────────────────────────
router.post('/run', requireSecret, async (req, res) => {
  if (getIsRunning()) {
    return res.status(409).json({ error: 'O agente já está em execução.' });
  }

  // Start async — respond immediately
  res.json({ started: true, message: 'Execução manual iniciada.' });

  // Run in background
  runAgent('manual').catch(console.error);
});

// ── Runs history ─────────────────────────────────────────────
router.get('/runs', (req, res) => {
  const runs = queries.getRuns.all();
  res.json(runs);
});

router.get('/runs/:id/logs', (req, res) => {
  const logs = queries.getLogsByRun.all(req.params.id);
  res.json(logs);
});

// ── Offers ───────────────────────────────────────────────────
router.get('/offers', (req, res) => {
  const offers = queries.getRecentOffers.all();
  res.json(offers);
});

router.get('/offers/today', (req, res) => {
  const offers = queries.getTodaySentOffers.all();
  res.json(offers);
});

// ── ML OAuth ─────────────────────────────────────────────────
router.get('/auth/url', async (req, res) => {
  try {
    const url = await getAuthUrl();
    res.json({ url });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/auth/callback', async (req, res) => {
  const { code } = req.query;
  if (!code) return res.status(400).json({ error: 'Código ausente' });

  try {
    await exchangeCode(code);
    res.send(`
      <html><body style="font-family:sans-serif;text-align:center;padding:60px">
        <h2>✅ Autenticado com sucesso!</h2>
        <p>Você pode fechar esta janela e voltar ao painel.</p>
        <script>setTimeout(()=>window.close(),3000)</script>
      </body></html>
    `);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/auth/status', (req, res) => {
  res.json({ authenticated: isAuthenticated() });
});

// ── WhatsApp ─────────────────────────────────────────────────
router.get('/whatsapp/status', async (req, res) => {
  const status = await getStatus();
  res.json(status);
});

router.get('/whatsapp/qrcode', requireSecret, async (req, res) => {
  try {
    const qr = await getQrCode();
    res.json(qr);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
