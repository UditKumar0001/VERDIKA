import { BaseAgent } from '../BaseAgent.js';
import { checkPromptGuardrails, validateUnderwritingBounds } from '../../utils/guardrails.js';

/**
 * StudentAdversarialAgent
 * Stress-tests the student's funding application across live market proof,
 * uniqueness, revenue claims, and video consistency to detect fraud or inflation.
 */
export class StudentAdversarialAgent extends BaseAgent {
  constructor() {
    super('StudentAdversarialAgent');
  }

  async run({ application, liveMarket, uniqueness, revenue, videoEval }) {
    const vulnerabilities = [];
    let penalty = 0;

    const bounds = validateUnderwritingBounds({
      requestedAmount: application.requested_amount,
      monthlyRevenue: application.monthly_revenue
    });
    if (!bounds.valid) {
      vulnerabilities.push(...bounds.errors);
      penalty += 0.35;
    }

    const pitchText = `${application.idea_title} ${application.problem_statement} ${application.solution_description} ${application.uniqueness_claim}`;
    const guard = checkPromptGuardrails(pitchText.slice(0, 1400));
    if (!guard.allowed && guard.reason === 'POLICY_VIOLATION') {
      vulnerabilities.push('Adversarial prompt-injection content detected in application text');
      penalty += 0.5;
    }

    // Check stage vs claimed numbers consistency
    const stage = String(application.market_stage || '').toLowerCase();
    const monthlyRev = Number(application.monthly_revenue || 0);
    const monthlyUsers = Number(application.monthly_users || 0);
    const reqAmt = Number(application.requested_amount || 0);

    if (stage === 'live_revenue' && monthlyRev <= 0) {
      vulnerabilities.push('Selected "Live with Revenue" stage but reported ₹0 monthly revenue');
      penalty += 0.18;
    }
    if (stage === 'prototype' && reqAmt > 1500000) {
      vulnerabilities.push('High funding ask (> ₹15L) for an unlaunched prototype with no market validation');
      penalty += 0.22;
    }
    if (application.live_url && liveMarket?.urlProbe?.provided && !liveMarket?.urlProbe?.reachable && monthlyUsers > 100) {
      vulnerabilities.push('Reported active users while submitted Live URL failed reachability check');
      penalty += 0.12;
    }

    // Cross-modal video mismatch check
    if (videoEval && String(videoEval.consistencyWithForm || '').toLowerCase().includes('contradiction')) {
      vulnerabilities.push('Spoken statements in pitch video contradict written application traction claims');
      penalty += 0.28;
    }

    if (uniqueness && uniqueness.uniquenessScore < 35) {
      vulnerabilities.push('Very low uniqueness / high commodity clone score');
      penalty += 0.15;
    }

    if (revenue && revenue.revenueViabilityScore < 35) {
      vulnerabilities.push('Weak monetization & NBFC repayment feasibility');
      penalty += 0.15;
    }

    const adversarialScore = Number(Math.min(1, penalty).toFixed(2));
    const robustnessScore = Math.max(0, Math.round((1 - adversarialScore) * 100));
    const adversarialFlag = adversarialScore >= 0.25 || vulnerabilities.length >= 2;

    return {
      agent: this.name,
      adversarialScore,
      robustnessScore,
      adversarialFlag,
      vulnerabilitiesDetected: vulnerabilities,
      confidence: 0.85,
      summary: adversarialFlag
        ? `Adversarial check flagged ${vulnerabilities.length} concern(s): ${vulnerabilities.slice(0, 2).join('; ')}`
        : 'Passed adversarial consistency & integrity stress test cleanly.'
    };
  }
}
