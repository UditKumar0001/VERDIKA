import { LiveMarketVerificationAgent } from '../agents/student/LiveMarketVerificationAgent.js';
import { UniquenessAndCompetitorAgent } from '../agents/student/UniquenessAndCompetitorAgent.js';
import { RevenueViabilityAgent } from '../agents/student/RevenueViabilityAgent.js';
import { PitchVideoEvaluationAgent } from '../agents/student/PitchVideoEvaluationAgent.js';
import { StudentAdversarialAgent } from '../agents/student/StudentAdversarialAgent.js';
import { logger } from '../utils/logger.js';

/**
 * StudentIdeaPipeline Service
 * Orchestrates 5 specialized AI agents to verify whether a student's venture idea:
 * 1) Is genuinely working in the market / live MVP
 * 2) Is unique vs existing competitors
 * 3) Can realistically generate income & service NBFC funding
 * 4) Passes pitch video demo/consistency audit
 * 5) Passes adversarial integrity checks before private dispatch to the chosen NBFC
 */
export class StudentIdeaPipeline {
  constructor() {
    this.liveMarketAgent = new LiveMarketVerificationAgent();
    this.uniquenessAgent = new UniquenessAndCompetitorAgent();
    this.revenueAgent = new RevenueViabilityAgent();
    this.pitchVideoAgent = new PitchVideoEvaluationAgent();
    this.adversarialAgent = new StudentAdversarialAgent();
    this.maxConcurrent = 4;
    this.activeCount = 0;
    this.waitQueue = [];
  }

  getConcurrencyStats() {
    return {
      maxConcurrent: this.maxConcurrent,
      activeEvaluations: this.activeCount,
      queuedEvaluations: this.waitQueue.length
    };
  }

  async withConcurrencySlot(taskFn) {
    if (this.activeCount >= this.maxConcurrent) {
      await new Promise((resolve) => this.waitQueue.push(resolve));
    }
    this.activeCount += 1;
    try {
      return await taskFn();
    } finally {
      this.activeCount -= 1;
      const next = this.waitQueue.shift();
      if (next) next();
    }
  }

  async execute(ideaInput) {
    return this.withConcurrencySlot(() => this.runEvaluationInternal(ideaInput));
  }

  async runEvaluationInternal(ideaInput) {
    const startTime = Date.now();
    const agentTrace = [];

    const runStep = async (agent, payload, formatter) => {
      const t0 = Date.now();
      const output = await agent.run(payload);
      const executionTimeMs = Date.now() - t0;
      const confidenceScore = Number(output?.confidence ?? 0.8);
      agentTrace.push({
        agentName: agent.name,
        executionTimeMs,
        confidenceScore,
        summary: formatter ? formatter(output) : `${agent.name} completed`,
        outputSnapshot: output
      });
      return output;
    };

    const liveMarket = await runStep(
      this.liveMarketAgent,
      ideaInput,
      (out) => out.evidenceSummary || `Live Market Score: ${out.liveScore}/100`
    );

    const uniqueness = await runStep(
      this.uniquenessAgent,
      ideaInput,
      (out) => out.summary || `Uniqueness Score: ${out.uniquenessScore}/100`
    );

    const revenue = await runStep(
      this.revenueAgent,
      ideaInput,
      (out) => `Income potential ${out.incomePotential} (${out.revenueViabilityScore}/100, est. EMI ₹${Number(out.estimatedMonthlyEmi || 0).toLocaleString('en-IN')}/mo)`
    );

    const videoEval = await runStep(
      this.pitchVideoAgent,
      ideaInput,
      (out) => out.transcriptSummary || `Pitch video status: ${out.analysisMode}`
    );

    const adversarial = await runStep(
      this.adversarialAgent,
      { application: ideaInput, liveMarket, uniqueness, revenue, videoEval },
      (out) => out.summary
    );

    // Weighted composite innovation & credit-readiness score
    const weightedRaw =
      liveMarket.liveScore * 0.28 +
      uniqueness.uniquenessScore * 0.27 +
      revenue.revenueViabilityScore * 0.25 +
      (videoEval.videoViabilityScore ?? 60) * 0.20;

    const penaltyPoints = Math.round((adversarial.adversarialScore || 0) * 25);
    const overallScore = Math.max(0, Math.min(100, Math.round(weightedRaw - penaltyPoints)));

    let aiDecision = 'verified_for_nbfc';
    let status = 'sent_to_nbfc';
    let aiSummary = '';

    const hasCriticalAdversarialReject =
      adversarial.adversarialScore >= 0.45 ||
      (uniqueness.uniquenessScore < 35 && revenue.revenueViabilityScore < 40 && !liveMarket.isWorkingInMarket);

    if (hasCriticalAdversarialReject || overallScore < 38) {
      aiDecision = 'rejected_by_ai';
      status = 'ai_rejected';
      aiSummary = `AI Verification did not forward this pitch to the NBFC (Score ${overallScore}/100). Key reasons: ${
        adversarial.vulnerabilitiesDetected?.length
          ? adversarial.vulnerabilitiesDetected.join('; ')
          : 'Insufficient uniqueness, income viability, or working market proof.'
      }`;
    } else if (overallScore >= 62 && liveMarket.isWorkingInMarket && uniqueness.isUnique && !adversarial.adversarialFlag) {
      aiDecision = 'verified_for_nbfc';
      status = 'sent_to_nbfc';
      aiSummary = `Verified by AI Agents (Score ${overallScore}/100): Working market traction confirmed, unique positioning validated, and income model viable. Privately forwarded to NBFC underwriting desk.`;
    } else {
      aiDecision = 'needs_nbfc_review';
      status = 'sent_to_nbfc';
      aiSummary = `AI Pre-Screened & Sent to NBFC (Score ${overallScore}/100): Promising venture forwarded for confidential NBFC human & video review.${
        adversarial.vulnerabilitiesDetected?.length
          ? ` Notes: ${adversarial.vulnerabilitiesDetected.slice(0, 2).join('; ')}`
          : ''
      }`;
    }

    const totalMs = Date.now() - startTime;
    logger.info(`[StudentIdeaPipeline] Evaluated "${ideaInput.idea_title}" in ${totalMs}ms -> ${aiDecision} (${overallScore}/100)`);

    return {
      live_market_result: liveMarket,
      uniqueness_result: uniqueness,
      revenue_result: revenue,
      video_eval_result: videoEval,
      adversarial_result: adversarial,
      agent_trace: agentTrace,
      overall_ai_score: overallScore,
      ai_decision: aiDecision,
      ai_summary: aiSummary,
      status
    };
  }
}

export const studentIdeaPipeline = new StudentIdeaPipeline();
