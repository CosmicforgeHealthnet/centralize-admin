const rateLimit = require("express-rate-limit");

// General API rate limiter
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500,
  message: {
    success: false,
    message: "Too many requests, please try again later",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Strict limiter for auth routes — prevent brute force
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  message: {
    success: false,
    message: "Too many login attempts, please try again in 15 minutes",
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true, // only count failed requests
});

// Very strict limiter for password reset
const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3,
  message: { success: false, message: "Too many password reset attempts" },
  standardHeaders: true,
  legacyHeaders: false,
});

// Signed-in HQ traffic is limited per account, not per shared office address.
const hqLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `hq:${req.adminUser.id}`,
  handler: (_req, _res, next) => next(require("../hq/request-errors").hqError("RATE_LIMITED")),
});

module.exports = { globalLimiter, authLimiter, passwordResetLimiter, hqLimiter };
