import { GoogleGenerativeAI } from '@google/generative-ai';
import { logger } from '../utils/logger.js';
import { checkPromptGuardrails, enforceOutputGuardrails } from '../utils/guardrails.js';

const STUDENT_EVAL_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];

export function getGeminiApiKey() {
  const raw = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (!raw || raw.startsWith('your_') || raw.includes('<paste')) return null;
  return raw;
}

/**
 * Extracts clean JSON from a Gemini markdown/text completion.
 */
export function extractJsonObject(rawText = '') {
  if (!rawText || typeof rawText !== 'string') return null;
  const safeText = enforceOutputGuardrails(rawText);
  const fenced = safeText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : safeText;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Runs a guarded JSON generation request across Gemini models with graceful fallback.
 * @param {string|Array} promptOrParts - Text prompt or Gemini multimodal parts array
 * @returns {Promise<{ parsed: Object|null, modelUsed: string|null, error: string|null }>}
 */
export async function generateStructuredGeminiJson(promptOrParts) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return { parsed: null, modelUsed: null, error: 'GEMINI_API_KEY unavailable' };
  }

  if (typeof promptOrParts === 'string') {
    const guard = checkPromptGuardrails(promptOrParts);
    if (!guard.allowed && guard.reason === 'POLICY_VIOLATION') {
      return { parsed: null, modelUsed: null, error: 'Blocked by prompt guardrail' };
    }
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  let lastError = 'Unknown Gemini error';

  for (const modelName of STUDENT_EVAL_MODELS) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.generateContent(promptOrParts);
      const raw = result?.response?.text?.() || '';
      const parsed = extractJsonObject(raw);
      if (parsed) {
        return { parsed, modelUsed: modelName, error: null };
      }
      lastError = 'Non-JSON model response';
    } catch (err) {
      lastError = err?.message || 'Gemini invocation error';
      logger.warn(`[GeminiStudentHelper] ${modelName} failed: ${lastError}`);
    }
  }

  return { parsed: null, modelUsed: null, error: lastError };
}
