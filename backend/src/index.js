require('dotenv').config();
const express = require('express');
const cors = require('cors');
const apiRoutes = require('./routes/api');
const { startScheduler } = require('./services/scheduler');

const app = express();
const PORT = process.env.PORT || 3000;

// ── CORS — allow GitHub Pages frontend ──────────────────────
const allowedOrigins = [
  process.env.FRONTEND_URL,
  'http://localhost:3001',
  'http://127.0.0.1:5500', // Live Server for local dev
].filter(Boolean);

app.use(cors({
  origin: (origin, cb) => {
    // Allow requests with no origin (curl, Postman, same-origin)
    if (!origin || allowedOrigins.some(o => origin.startsWith(o))) {
      return cb(null, true);
    }
    cb(new Error(`CORS: origem não permitida: ${origin}`));
  },
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type', 'x-api-secret'],
}));

app.use(express.json());

// ── Routes ───────────────────────────────────────────────────
app.use('/api', apiRoutes);

// ── Root ─────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    name: 'ML WhatsApp Agent',
    version: '1.0.0',
    docs: '/api/health',
  });
});

// ── Start ─────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`🚀 Servidor rodando na porta ${PORT}`);
  console.log(`📅 Iniciando agendador de tarefas...`);
  startScheduler();
  console.log(`✅ Pronto! Execuções agendadas para 09:00, 12:00 e 15:00 (BRT)`);
});
