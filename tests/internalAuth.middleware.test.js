import { jest } from "@jest/globals";

jest.unstable_mockModule("../src/utils/logger.js", () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const { hasInternalToken, requireInternalToken, allowInternalOrUser } = await import("../src/middleware/internalAuth.middleware.js");

describe("internalAuth middleware", () => {
  beforeEach(() => {
    process.env.INTERNAL_API_SECRET = "super-secret";
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("hasInternalToken", () => {
    it("returns true when header matches secret", () => {
      expect(hasInternalToken({ headers: { "x-internal-token": "super-secret" } })).toBe(true);
    });

    it("accepts the alternate header name", () => {
      expect(hasInternalToken({ headers: { "x-internal-api-key": "super-secret" } })).toBe(true);
    });

    it("returns false when header is wrong", () => {
      expect(hasInternalToken({ headers: { "x-internal-token": "nope" } })).toBe(false);
    });

    it("returns false when secret is not configured", () => {
      delete process.env.INTERNAL_API_SECRET;
      expect(hasInternalToken({ headers: { "x-internal-token": "super-secret" } })).toBe(false);
    });
  });

  describe("requireInternalToken", () => {
    it("calls next and flags request as internal", () => {
      const next = jest.fn();
      const req = { headers: { "x-internal-token": "super-secret" } };
      requireInternalToken(req, {}, next);
      expect(req.isInternal).toBe(true);
      expect(next).toHaveBeenCalled();
    });

    it("rejects with 401 when token is invalid", () => {
      const next = jest.fn();
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      requireInternalToken({ headers: {} }, res, next);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe("allowInternalOrUser", () => {
    it("passes through internal requests without auth", () => {
      const next = jest.fn();
      allowInternalOrUser({ headers: { "x-internal-token": "super-secret" } }, {}, next);
      expect(next).toHaveBeenCalled();
    });

    it("falls back to user auth when no internal token", async () => {
      const next = jest.fn();
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      const req = { headers: {}, cookies: {} };
      await allowInternalOrUser(req, res, next);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });
});
