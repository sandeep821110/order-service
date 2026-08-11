import axios from "axios";

const getWalletUrl = () => (process.env.WALLET_SERVICE_URL || "http://localhost:6000").trim().replace(/\/+$/, "");
const getCouponUrl = () => (process.env.COUPON_SERVICE_URL || "http://localhost:8000").trim().replace(/\/+$/, "");
const getInternalToken = () => (process.env.INTERNAL_API_SECRET || "").trim();

const internalHeaders = () => ({
  "Content-Type": "application/json",
  "x-internal-token": getInternalToken(),
});

export const fetchWalletBalance = async (userId) => {
  const token = getInternalToken();
  if (!token) {
    throw new Error("INTERNAL_API_SECRET not configured - wallet verification disabled");
  }
  const res = await axios.get(`${getWalletUrl()}/api/wallet/internal/balance/${userId}`, {
    headers: internalHeaders(),
    timeout: 5000,
  });
  return Number(res.data?.data?.balance) || 0;
};

export const validateCouponCode = async (code, orderAmount) => {
  const token = getInternalToken();
  if (!token) {
    throw new Error("INTERNAL_API_SECRET not configured - coupon validation disabled");
  }
  const res = await axios.post(
    `${getCouponUrl()}/api/coupons/internal/validate`,
    { code, orderAmount },
    { headers: internalHeaders(), timeout: 5000 }
  );
  return res.data?.data;
};

export const markCouponUsed = async (code) => {
  const token = getInternalToken();
  if (!token) return null;
  try {
    const res = await axios.post(
      `${getCouponUrl()}/api/coupons/internal/mark-used`,
      { code },
      { headers: internalHeaders(), timeout: 5000 }
    );
    return res.data;
  } catch (err) {
    if (err.response) {
      throw new Error(err.response.data?.message || `Coupon mark-used failed (${err.response.status})`);
    }
    throw new Error("Coupon service unavailable");
  }
};

export const creditOrderCashback = async (userId, orderId) => {
  const token = getInternalToken();
  if (!token) return null;
  const res = await axios.post(
    `${getWalletUrl()}/api/wallet/credit-order`,
    { userId, orderId },
    { headers: internalHeaders(), timeout: 5000 }
  );
  return res.data;
};

export const consumeFreeDeliveryCoupon = async (userId) => {
  const token = getInternalToken();
  if (!token) {
    throw new Error("INTERNAL_API_SECRET not configured - free delivery verification disabled");
  }
  const res = await axios.post(
    `${getWalletUrl()}/api/wallet/internal/consume-free-delivery`,
    { userId },
    { headers: internalHeaders(), timeout: 5000 }
  );
  return res.data?.data;
};
