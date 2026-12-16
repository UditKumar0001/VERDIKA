import rateLimit from 'express-rate-limit';

/**
 * Rate Limiting Middleware
 * Protects auth and underwriting endpoints from brute-force / abuse.
 */
export const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // Limit each IP to 100 requests per window
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' }
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // Limit each IP to 20 auth requests per window
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts, please try again later.' }
});

export const ideaUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15, // Prevent bulk video upload flooding from a single client
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many student idea or video uploads. Please wait a few minutes and try again.' }
});
