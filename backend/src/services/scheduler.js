const cron = require('node-cron');
const { runAgent } = require('./agent');

let jobs = [];

/**
 * Start scheduled jobs — 9AM, 12PM, 3PM BRT
 * node-cron uses server TZ; TZ=America/Sao_Paulo must be set in .env / Render env vars
 */
function startScheduler() {
  const schedules = [
    { name: '09:00', cron: '0 9 * * *' },
    { name: '12:00', cron: '0 12 * * *' },
    { name: '15:00', cron: '0 15 * * *' },
  ];

  for (const s of schedules) {
    const job = cron.schedule(s.cron, async () => {
      console.log(`[CRON] Disparando execução agendada das ${s.name}...`);
      const result = await runAgent('scheduled');
      console.log(`[CRON] Resultado: ${JSON.stringify(result)}`);
    }, { timezone: 'America/Sao_Paulo' });

    jobs.push({ ...s, job });
    console.log(`[CRON] Job agendado para ${s.name} (BRT)`);
  }
}

function stopScheduler() {
  jobs.forEach(({ job }) => job.destroy());
  jobs = [];
}

function getNextRuns() {
  const now = new Date();
  const times = [9, 12, 15];
  return times.map(hour => {
    const next = new Date(now);
    next.setHours(hour, 0, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    return next.toISOString();
  });
}

module.exports = { startScheduler, stopScheduler, getNextRuns };
