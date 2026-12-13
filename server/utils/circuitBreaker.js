/**
 * Circuit Breaker Pattern (CLOSED -> OPEN -> HALF_OPEN)
 * Prevents cascading failures when external APIs (Gemini, Razorpay, SMTP) degrade.
 */
export class CircuitBreaker {
  constructor(name, { failureThreshold = 5, resetTimeoutMs = 30_000 } = {}) {
    this.name = name;
    this.failureThreshold = failureThreshold;
    this.resetTimeoutMs = resetTimeoutMs;
    this.state = 'CLOSED';
    this.failures = 0;
    this.nextAttemptAt = 0;
  }

  async execute(fn, fallbackFn) {
    const now = Date.now();
    if (this.state === 'OPEN') {
      if (now < this.nextAttemptAt) {
        return typeof fallbackFn === 'function' ? fallbackFn(new Error(`Circuit ${this.name} OPEN`)) : null;
      }
      this.state = 'HALF_OPEN';
    }

    try {
      const result = await fn();
      this.failures = 0;
      this.state = 'CLOSED';
      return result;
    } catch (err) {
      this.failures += 1;
      if (this.failures >= this.failureThreshold || this.state === 'HALF_OPEN') {
        this.state = 'OPEN';
        this.nextAttemptAt = now + this.resetTimeoutMs;
      }
      if (typeof fallbackFn === 'function') return fallbackFn(err);
      throw err;
    }
  }

  status() {
    return { name: this.name, state: this.state, failures: this.failures };
  }
}
