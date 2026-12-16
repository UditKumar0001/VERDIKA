import { BaseAgent } from '../BaseAgent.js';
import { generateStructuredGeminiJson } from '../../services/geminiStudentHelper.js';
import { checkPromptGuardrails } from '../../utils/guardrails.js';

/**
 * UniquenessAndCompetitorAgent
 * Evaluates originality, differentiation against existing market alternatives,
 * and defensibility of the student's startup idea.
 */
export class UniquenessAndCompetitorAgent extends BaseAgent {
  constructor() {
    super('UniquenessAndCompetitorAgent');
  }

  runHeuristicEvaluation(input) {
    const title = String(input.idea_title || '').trim();
    const problem = String(input.problem_statement || '').trim();
    const solution = String(input.solution_description || '').trim();
    const unique = String(input.uniqueness_claim || '').trim();
    const combined = `${title} ${problem} ${solution} ${unique}`.toLowerCase();

    const words = combined.split(/\s+/).filter((w) => w.length > 3);
    const uniqueRatio = words.length > 0 ? new Set(words).size / words.length : 0;

    let score = 48;
    const strengths = [];
    const weaknesses = [];

    if (unique.length >= 80) {
      score += 14;
      strengths.push('Detailed differentiation articulated against existing tools');
    } else if (unique.length < 30) {
      score -= 10;
      weaknesses.push('Uniqueness explanation is too brief to assess competitive moat');
    }

    if (solution.length >= 100 && problem.length >= 80) {
      score += 12;
      strengths.push('Clear problem-to-solution architectural alignment');
    }

    const innovationTerms = ['patent', 'ai', 'automation', 'vernacular', 'iot', 'offline', 'api', 'b2b', 'hyperlocal', 'campus', 'workflow', 'analytics', 'hardware', 'supply chain', 'compliance'];
    const hits = innovationTerms.filter((t) => combined.includes(t));
    if (hits.length >= 2) {
      score += Math.min(16, hits.length * 4);
      strengths.push(`Distinctive execution levers identified (${hits.slice(0, 4).join(', ')})`);
    }

    if (uniqueRatio < 0.45 && words.length > 15) {
      score -= 15;
      weaknesses.push('High repetition in pitch narrative');
    }

    const genericClones = ['todo app', 'clone', 'dropshipping', 'simple calculator', 'copy of'];
    if (genericClones.some((g) => combined.includes(g))) {
      score -= 22;
      weaknesses.push('Resembles commoditized / easily replicated market template');
    }

    score = Math.max(15, Math.min(95, Math.round(score)));
    const isUnique = score >= 58;

    return {
      agent: this.name,
      evaluationMode: 'deterministic_heuristic',
      isUnique,
      uniquenessScore: score,
      marketComparison: isUnique
        ? 'Shows differentiated niche focus relative to generic consumer alternatives; NBFC should verify IP/distribution moat.'
        : 'High overlap with crowded existing solutions without a clear competitive edge.',
      strengths: strengths.length ? strengths : ['Clear initial concept statement'],
      weaknesses: weaknesses.length ? weaknesses : ['Requires deeper competitor benchmarking during NBFC interview'],
      confidence: 0.74,
      summary: `Uniqueness scored ${score}/100 via structured novelty evaluation.`
    };
  }

  async run(input) {
    const safePitch = [
      input.idea_title,
      input.idea_category,
      input.problem_statement,
      input.solution_description,
      input.uniqueness_claim
    ].join(' ');

    const guard = checkPromptGuardrails(safePitch.slice(0, 1400));
    if (!guard.allowed && guard.reason === 'POLICY_VIOLATION') {
      return {
        agent: this.name,
        evaluationMode: 'guardrail_blocked',
        isUnique: false,
        uniquenessScore: 0,
        marketComparison: 'Blocked due to unsafe instruction text in submission.',
        strengths: [],
        weaknesses: ['Prompt policy violation detected in text fields'],
        confidence: 0.99,
        summary: 'Blocked unsafe pitch text.'
      };
    }

    const prompt = `You are a Venture & NBFC Innovation Evaluator assessing whether a student's startup idea is genuinely unique in the Indian & global market.
Write ALL JSON output fields strictly in clear institutional English even if the applicant wrote in Hindi, Marathi, Tamil, Telugu, or another language.
Evaluate strictly using the JSON schema below. Respond with JSON ONLY.

Idea Title: ${input.idea_title}
Category: ${input.idea_category || 'General'}
Problem: ${input.problem_statement}
Solution: ${input.solution_description}
Founder's Uniqueness Claim: ${input.uniqueness_claim}
Revenue Model: ${input.revenue_model}
Reported Live URL: ${input.live_url || 'None'}

JSON Schema:
{
  "uniquenessScore": <number 0-100>,
  "isUnique": <boolean>,
  "marketComparison": "<2 sentences naming likely competitor categories and how this differs>",
  "strengths": ["<point 1>", "<point 2>"],
  "weaknesses": ["<risk or overlap 1>", "<risk 2>"],
  "summary": "<1-sentence verdict>"
}`;

    const aiRes = await generateStructuredGeminiJson(prompt);
    if (aiRes.parsed && typeof aiRes.parsed.uniquenessScore === 'number') {
      const score = Math.max(0, Math.min(100, Math.round(aiRes.parsed.uniquenessScore)));
      return {
        agent: this.name,
        evaluationMode: aiRes.modelUsed,
        isUnique: typeof aiRes.parsed.isUnique === 'boolean' ? aiRes.parsed.isUnique : score >= 58,
        uniquenessScore: score,
        marketComparison: String(aiRes.parsed.marketComparison || ''),
        strengths: Array.isArray(aiRes.parsed.strengths) ? aiRes.parsed.strengths.slice(0, 4) : [],
        weaknesses: Array.isArray(aiRes.parsed.weaknesses) ? aiRes.parsed.weaknesses.slice(0, 4) : [],
        confidence: 0.87,
        summary: String(aiRes.parsed.summary || `AI Uniqueness score ${score}/100`)
      };
    }

    return this.runHeuristicEvaluation(input);
  }
}
