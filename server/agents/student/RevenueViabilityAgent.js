import { BaseAgent } from '../BaseAgent.js';
import { generateStructuredGeminiJson } from '../../services/geminiStudentHelper.js';

/**
 * RevenueViabilityAgent
 * Evaluates income generation capability, unit economics plausibility,
 * and debt serviceability against the requested NBFC funding.
 */
export class RevenueViabilityAgent extends BaseAgent {
  constructor() {
    super('RevenueViabilityAgent');
  }

  calculateMonthlyEmi(principal, months, annualRatePct = 14) {
    const P = Math.max(0, Number(principal || 0));
    const n = Math.max(1, Number(months || 24));
    const r = annualRatePct / 12 / 100;
    if (P === 0) return 0;
    return Math.round((P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
  }

  async run(input) {
    const requestedAmount = Math.max(0, Number(input.requested_amount || 0));
    const tenureMonths = Math.max(3, Number(input.tenure_months || 24));
    const monthlyRevenue = Math.max(0, Number(input.monthly_revenue || 0));
    const monthlyUsers = Math.max(0, Number(input.monthly_users || 0));
    const estimatedMonthlyEmi = this.calculateMonthlyEmi(requestedAmount, tenureMonths, 14);
    const estimatedAnnualRunRate = monthlyRevenue * 12;
    const revenueCoverageRatio = estimatedMonthlyEmi > 0 ? Number((monthlyRevenue / estimatedMonthlyEmi).toFixed(2)) : 0;
    const annualRoiPct = requestedAmount > 0 ? Math.round((estimatedAnnualRunRate / requestedAmount) * 100) : 0;
    const estimatedPaybackMonths = monthlyRevenue > 0 ? Math.round(requestedAmount / monthlyRevenue) : null;

    // Baseline financial viability score
    let baseScore = 40;
    const concerns = [];

    const revText = `${input.revenue_model || ''} ${input.use_of_funds || ''}`.toLowerCase();
    const monetizationSignals = ['subscription', 'saas', 'commission', 'margin', 'b2b', 'licensing', 'fee', 'recurring', 'enterprise', 'transaction'];
    const hits = monetizationSignals.filter((k) => revText.includes(k));
    baseScore += Math.min(18, hits.length * 5);

    if (revenueCoverageRatio >= 1.5) {
      baseScore += 30;
    } else if (revenueCoverageRatio >= 0.8) {
      baseScore += 20;
    } else if (monthlyRevenue > 0) {
      baseScore += 10;
      concerns.push('Current monthly revenue covers less than 80% of projected monthly NBFC installment');
    } else {
      concerns.push('Zero current monthly revenue — repayment relies on future customer conversion');
    }

    if (requestedAmount > 1500000 && monthlyRevenue < 25000) {
      baseScore -= 15;
      concerns.push('High funding ask (> ₹15L) relative to current cashflow');
    }

    if (String(input.use_of_funds || '').trim().length >= 30) {
      baseScore += 8;
    } else {
      concerns.push('Use-of-funds capital allocation breakdown is minimal');
    }

    baseScore = Math.max(15, Math.min(95, Math.round(baseScore)));

    const prompt = `You are an NBFC Credit & Revenue Viability Agent evaluating whether a student venture can realistically generate income and repay an NBFC facility.
Write ALL JSON output strings in clear institutional English, even if the student wrote any input in Hindi, Marathi, Tamil, Telugu, or another regional language.
Respond strictly with JSON ONLY.

Idea: ${input.idea_title}
Revenue Model: ${input.revenue_model}
Use of Funds: ${input.use_of_funds || 'Not detailed'}
Market Stage: ${input.market_stage}
Monthly Active Users: ${monthlyUsers}
Current Monthly Revenue: INR ${monthlyRevenue}
Requested NBFC Funding: INR ${requestedAmount} over ${tenureMonths} months (Est. EMI INR ${estimatedMonthlyEmi}/mo)

JSON Schema:
{
  "revenueViabilityScore": <number 0-100>,
  "incomePotential": "<High | Moderate | Low>",
  "rationale": "<2 sentences analyzing pricing, cashflow generation ability, and repayment feasibility>",
  "concerns": ["<concern 1>", "<concern 2>"]
}`;

    const aiRes = await generateStructuredGeminiJson(prompt);
    let finalScore = baseScore;
    let incomePotential = finalScore >= 72 ? 'High' : finalScore >= 52 ? 'Moderate' : 'Low';
    let rationale = `Projected annual revenue run-rate is ₹${estimatedAnnualRunRate.toLocaleString('en-IN')} against estimated EMI of ₹${estimatedMonthlyEmi.toLocaleString('en-IN')}/mo (${revenueCoverageRatio}x gross coverage).`;
    let finalConcerns = concerns;

    if (aiRes.parsed && typeof aiRes.parsed.revenueViabilityScore === 'number') {
      // Blend deterministic debt coverage with Gemini unit-economics assessment
      const aiScore = Math.max(0, Math.min(100, Math.round(aiRes.parsed.revenueViabilityScore)));
      finalScore = Math.round(baseScore * 0.45 + aiScore * 0.55);
      incomePotential = aiRes.parsed.incomePotential || (finalScore >= 72 ? 'High' : finalScore >= 52 ? 'Moderate' : 'Low');
      rationale = String(aiRes.parsed.rationale || rationale);
      if (Array.isArray(aiRes.parsed.concerns) && aiRes.parsed.concerns.length > 0) {
        finalConcerns = [...new Set([...concerns, ...aiRes.parsed.concerns])].slice(0, 4);
      }
    }

    return {
      agent: this.name,
      revenueViabilityScore: finalScore,
      incomePotential,
      estimatedMonthlyEmi,
      estimatedAnnualRunRate,
      revenueCoverageRatio,
      annualRoiPct,
      estimatedPaybackMonths,
      roiSummary: estimatedPaybackMonths
        ? `Projected ${annualRoiPct}% annualized gross revenue return (~${estimatedPaybackMonths} months gross payback on requested capital).`
        : 'Pre-revenue stage: payback & ROI timeline depends on achieving initial paying customer conversions.',
      rationale,
      concerns: finalConcerns,
      confidence: aiRes.parsed ? 0.86 : 0.76
    };
  }
}
