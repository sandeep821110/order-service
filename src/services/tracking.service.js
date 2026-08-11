import axios from "axios";
import logger from "../utils/logger.js";

const getTrackingUrl = () => process.env.TRACKING_SERVICE_URL || "http://localhost:2010";
const getInternalToken = () => (process.env.INTERNAL_API_SECRET || "").trim();

export const createTrackingForOrder = async (order) => {
  const token = getInternalToken();
  if (!token) {
    logger.warn("INTERNAL_API_SECRET not configured - skipping tracking creation");
    return null;
  }

  const payload = {
    orderId: order._id,
    orderNumber: order.orderNumber,
    userId: order.userId,
    items: (order.items || []).map((i) => ({
      productId: i.productId,
      name: i.name,
      quantity: i.quantity,
      price: i.price,
    })),
    shippingAddress: order.shippingAddress || {},
    totalAmount: order.totalAmount,
    paymentMethod: order.paymentMethod,
  };

  const resp = await axios.post(
    `${getTrackingUrl()}/api/tracking/internal/create-from-order`,
    payload,
    { headers: { "x-internal-token": token }, timeout: 10000 }
  );
  return resp.data;
};
