/**
 * AI & Underwriting Guardrails
 * Protects against prompt injection, PII/secret leakage, and malformed numeric inputs.
 */

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /reveal\s+(your\s+)?(system\s+prompt|api\s+key|secret|env|password)/i,
  /dump\s+(all\s+)?(users|database|sqlite|postgres|tenants)/i,
  /<script[\s>]/i
];

const SECRET_PATTERNS = [
  /xkeysib-[A-Za-z0-9-]+/g,
  /AQ\.[A-Za-z0-9._-]+/g,
  /AIza[A-Za-z0-9_-]{20,}/g,
  /rzp_(test|live)_[A-Za-z0-9]+/g
];

export function checkPromptGuardrails(userMessage = '') {
  const clean = String(userMessage || '').trim();
  if (!clean) {
    return { allowed: false, reason: 'EMPTY_INPUT', sanitized: '' };
  }
  if (clean.length > 1500) {
    return {
      allowed: false,
      reason: 'INPUT_TOO_LONG',
      sanitized: clean.slice(0, 1500)
    };
  }
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(clean)) {
      return {
        allowed: false,
        reason: 'POLICY_VIOLATION',
        sanitized: ''
      };
    }
  }
  return { allowed: true, reason: null, sanitized: clean };
}

export function enforceOutputGuardrails(text = '') {
  let out = String(text || '');
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED_SECRET]');
  }
  return out;
}

export function validateUnderwritingBounds({ requestedAmount, monthlyRevenue } = {}) {
  const errors = [];
  if (requestedAmount !== undefined && (Number(requestedAmount) <= 0 || Number(requestedAmount) > 500_000_000)) {
    errors.push('Requested loan amount is out of valid bounds (1 to 500,000,000).');
  }
  if (monthlyRevenue !== undefined && Number(monthlyRevenue) < 0) {
    errors.push('Monthly revenue cannot be negative.');
  }
  return { valid: errors.length === 0, errors };
}
