import { authenticateUser } from "./auth.middleware.js";
import logger from "../utils/logger.js";

const safeEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  return a.length === b.length && a.split("").every((ch, i) => ch === b[i]);
};

export const hasInternalToken = (req) => {
  const expected = (process.env.INTERNAL_API_SECRET || "").trim();
  if (!expected) {
    logger.warn("INTERNAL_API_SECRET not configured — internal token checks disabled");
    return false;
  }
  const supplied = req.headers["x-internal-token"] || req.headers["x-internal-api-key"] || "";
  return safeEqual(String(supplied), expected);
};

export const requireInternalToken = (req, res, next) => {
  if (hasInternalToken(req)) {
    req.isInternal = true;
    return next();
  }
  return res.status(401).json({ success: false, error: "Invalid internal token", code: "INVALID_INTERNAL_TOKEN" });
};

export const allowInternalOrUser = (req, res, next) => {
  if (hasInternalToken(req)) {
    req.isInternal = true;
    return next();
  }
  return requireInternalTokenOrUserAuth(req, res, next);
};

function requireInternalTokenOrUserAuth(req, res, next) {
  if (req.headers.authorization?.startsWith("Bearer ") || req.cookies?.authToken) {
    return authenticateUser(req, res, next);
  }
  return res.status(401).json({ success: false, error: "Authentication required", code: "NO_TOKEN" });
}
