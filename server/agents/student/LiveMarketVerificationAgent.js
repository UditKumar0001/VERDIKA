import { BaseAgent } from '../BaseAgent.js';
import { isSafePublicUrl } from '../../utils/validators.js';
import { logger } from '../../utils/logger.js';

/**
 * LiveMarketVerificationAgent
 * Checks whether the student's idea is already working in the market by auditing:
 * 1) Live product/demo URL reachability & metadata
 * 2) Reported market stage, active users, and monthly revenue
 * 3) Uploaded traction/deck evidence
 */
export class LiveMarketVerificationAgent extends BaseAgent {
  constructor() {
    super('LiveMarketVerificationAgent');
  }

  async probeLiveUrl(rawUrl) {
    const safety = isSafePublicUrl(rawUrl);
    if (!safety.valid) {
      return {
        provided: Boolean(rawUrl),
        validUrl: false,
        reachable: false,
        httpStatus: null,
        title: null,
        reason: safety.reason
      };
    }

    try {
      const res = await fetch(safety.url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(4500),
        headers: {
          'User-Agent': 'VerdikaIdeaVerifier/1.0 (+https://verdika.vercel.app)'
        }
      });

      const contentType = res.headers.get('content-type') || '';
      let pageTitle = null;
      let hasAppSignals = false;

      if (contentType.includes('text/html')) {
        const html = (await res.text()).slice(0, 24000);
        const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 120) : null;
        hasAppSignals = /<(main|section|form|button|app|script)/i.test(html) && html.length > 350;
      }

      return {
        provided: true,
        validUrl: true,
        url: safety.url,
        reachable: res.status >= 200 && res.status < 400,
        httpStatus: res.status,
        title: pageTitle,
        hasAppSignals,
        reason: res.ok ? 'Live web product responded cleanly' : `Responded with HTTP ${res.status}`
      };
    } catch (err) {
      logger.warn(`[LiveMarketVerificationAgent] Probe notice for ${safety.url}: ${err.message}`);
      return {
        provided: true,
        validUrl: true,
        url: safety.url,
        reachable: false,
        httpStatus: null,
        title: null,
        hasAppSignals: false,
        reason: `Could not reach URL during automated check (${err.message})`
      };
    }
  }

  async run(input) {
    const stage = String(input.market_stage || 'mvp_live').toLowerCase();
    const monthlyUsers = Math.max(0, Number(input.monthly_users || 0));
    const monthlyRevenue = Math.max(0, Number(input.monthly_revenue || 0));
    const hasTractionProof = Boolean(input.traction_proof_path || (input.traction_proof_text && input.traction_proof_text.length > 20));
    const hasPitchDeck = Boolean(input.pitch_deck_path || (input.pitch_deck_text && input.pitch_deck_text.length > 40));

    let urlProbe = { provided: false, validUrl: false, reachable: false, httpStatus: null, title: null, reason: 'No live URL provided' };
    if (input.live_url && String(input.live_url).trim()) {
      urlProbe = await this.probeLiveUrl(String(input.live_url).trim());
    }

    let score = 20;
    const flags = [];
    const signals = [];

    if (stage === 'live_revenue') {
      score += 28;
      signals.push('Reported active market revenue stage');
    } else if (stage === 'live_users') {
      score += 22;
      signals.push('Reported live users in market');
    } else if (stage === 'mvp_live') {
      score += 15;
      signals.push('Working MVP / pilot reported');
    } else {
      score += 5;
      flags.push('Idea is still at early prototype / pre-launch stage');
    }

    if (monthlyUsers >= 500) {
      score += 18;
      signals.push(`${monthlyUsers.toLocaleString()} monthly active users reported`);
    } else if (monthlyUsers >= 50) {
      score += 12;
      signals.push(`${monthlyUsers} monthly active users reported`);
    } else if (monthlyUsers > 0) {
      score += 6;
      signals.push(`${monthlyUsers} initial pilot users reported`);
    } else if (stage === 'live_users' || stage === 'live_revenue') {
      flags.push('Claimed live traction stage without active user count');
    }

    if (monthlyRevenue >= 50000) {
      score += 18;
      signals.push(`₹${monthlyRevenue.toLocaleString('en-IN')}/mo current market revenue`);
    } else if (monthlyRevenue > 0) {
      score += 10;
      signals.push(`₹${monthlyRevenue.toLocaleString('en-IN')}/mo early revenue verified in submission`);
    }

    if (urlProbe.provided) {
      if (urlProbe.reachable) {
        score += 16;
        signals.push(`Live URL verified reachable (HTTP ${urlProbe.httpStatus}${urlProbe.title ? ` — "${urlProbe.title}"` : ''})`);
      } else {
        flags.push(`Live URL check failed/unreachable: ${urlProbe.reason}`);
      }
    } else if (stage !== 'prototype') {
      flags.push('No live website, app, or repository URL provided to verify active deployment');
    }

    if (hasTractionProof || hasPitchDeck) {
      score += 8;
      signals.push('Supporting deck or traction proof document attached');
    }

    score = Math.max(0, Math.min(100, Math.round(score)));
    const isWorkingInMarket =
      (stage !== 'prototype' && (urlProbe.reachable || monthlyRevenue > 0 || monthlyUsers >= 10 || hasTractionProof)) ||
      score >= 60;

    return {
      agent: this.name,
      isWorkingInMarket,
      marketStage: stage,
      liveScore: score,
      urlProbe,
      signals,
      flags,
      confidence: urlProbe.reachable || hasTractionProof ? 0.88 : 0.72,
      evidenceSummary: isWorkingInMarket
        ? `Market presence verified (${signals.slice(0, 3).join('; ')}).`
        : `Insufficient verified live market proof (${flags[0] || 'Pre-revenue or unverified link'}).`
    };
  }
}
