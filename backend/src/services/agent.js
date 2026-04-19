const { queries, log } = require('../db/database');
const { fetchTrendingDeals, getAffiliateLink, isAuthenticated } = require('./mercadolivre');
const { sendOffers } = require('./whatsapp');

let isRunning = false;

/**
 * Main agent run — fetches deals, filters, deduplicates, gets affiliate links, sends to WhatsApp.
 * @param {string} trigger - 'scheduled' | 'manual'
 * @returns {object} run result
 */
async function runAgent(trigger = 'scheduled') {
  if (isRunning) {
    return { success: false, message: 'O agente já está em execução. Aguarde o término.' };
  }

  if (!isAuthenticated()) {
    return { success: false, message: 'Não autenticado no Mercado Livre. Acesse /api/auth/url primeiro.' };
  }

  isRunning = true;
  const runResult = queries.startRun.run(trigger);
  const runId = runResult.lastInsertRowid;

  try {
    log(runId, 'info', `=== AGENTE INICIADO (${trigger}) ===`);

    const offersPerRun = parseInt(process.env.OFFERS_PER_RUN || '100');
    const minDiscount = parseInt(process.env.MIN_DISCOUNT_PERCENT || '15');

    // 1. Fetch trending deals
    const allDeals = await fetchTrendingDeals(runId, minDiscount);

    if (allDeals.length === 0) {
      log(runId, 'warn', 'Nenhuma oferta encontrada com os filtros atuais.');
      queries.finishRun.run('completed', 0, null, runId);
      isRunning = false;
      return { success: true, runId, offersSent: 0, message: 'Nenhuma oferta encontrada.' };
    }

    // 2. Filter out offers already sent today
    const todaySent = new Set(
      queries.getTodaySentOffers.all().map(o => o.item_id)
    );

    const freshDeals = allDeals.filter(deal => !todaySent.has(deal.item_id));
    log(runId, 'info', `Após deduplicação: ${freshDeals.length} novas ofertas (${todaySent.size} já enviadas hoje)`);

    if (freshDeals.length === 0) {
      log(runId, 'warn', 'Todas as ofertas já foram enviadas hoje.');
      queries.finishRun.run('completed', 0, null, runId);
      isRunning = false;
      return { success: true, runId, offersSent: 0, message: 'Todas as ofertas do dia já foram enviadas.' };
    }

    // 3. Take top N by discount
    const selected = freshDeals.slice(0, offersPerRun);
    log(runId, 'info', `Selecionadas ${selected.length} ofertas para envio`);

    // 4. Get affiliate links for each offer
    log(runId, 'info', 'Gerando links de afiliado...');
    const offersWithLinks = [];
    for (const offer of selected) {
      const affiliateUrl = await getAffiliateLink(runId, offer);
      offersWithLinks.push({ ...offer, affiliate_url: affiliateUrl });
    }

    // 5. Send to WhatsApp
    log(runId, 'info', 'Enviando para WhatsApp...');
    const totalSent = await sendOffers(runId, offersWithLinks);

    // 6. Record sent offers in DB
    for (const offer of offersWithLinks) {
      queries.insertSentOffer.run({
        item_id: offer.item_id,
        title: offer.title,
        price: offer.price,
        original_price: offer.original_price,
        discount_pct: offer.discount_pct,
        affiliate_url: offer.affiliate_url,
        category_id: offer.category_id,
        run_id: runId,
      });
    }

    queries.finishRun.run('success', totalSent, null, runId);
    log(runId, 'info', `=== AGENTE CONCLUÍDO: ${totalSent} ofertas enviadas ===`);

    isRunning = false;
    return { success: true, runId, offersSent: totalSent };

  } catch (err) {
    log(runId, 'error', `Erro crítico: ${err.message}`);
    queries.finishRun.run('error', 0, err.message, runId);
    isRunning = false;
    return { success: false, runId, error: err.message };
  }
}

function getIsRunning() {
  return isRunning;
}

module.exports = { runAgent, getIsRunning };
