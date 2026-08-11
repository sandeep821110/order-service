import Order from "../models/order.model.js";
import logger from "../utils/logger.js";
import { restoreOrderStock } from "../services/product.service.js";

const TTL_MINUTES = parseInt(process.env.ORDER_PENDING_TTL_MINUTES || "5", 10);
const CLEANUP_INTERVAL_MINUTES = parseInt(process.env.ORDER_CLEANUP_INTERVAL_MINUTES || "1", 10);

export const cleanupPendingOrders = async () => {
  const cutoff = new Date(Date.now() - TTL_MINUTES * 60 * 1000);
  const query = {
    paymentMethod: { $in: ["razorpay", "payu"] },
    paymentStatus: "PENDING",
    orderStatus: { $in: ["PLACED", "PENDING_PAYMENT"] },
    createdAt: { $lt: cutoff },
  };

  const pendingOrders = await Order.find(query).select("items");

  for (const order of pendingOrders) {
    try {
      await restoreOrderStock(order.items);
    } catch (err) {
      logger.error(`Failed to restore stock for order ${order._id}:`, err.message);
    }
  }

  const result = await Order.deleteMany(query);
  if (result.deletedCount > 0) {
    logger.info(
      `Auto-deleted ${result.deletedCount} pending online-payment order(s) older than ${TTL_MINUTES} minute(s)`
    );
  }
  return result.deletedCount;
};

export const startPendingOrderCleanup = () => {
  if (TTL_MINUTES <= 0 || CLEANUP_INTERVAL_MINUTES <= 0) {
    logger.warn("Pending order cleanup disabled (TTL/interval must be greater than 0)");
    return null;
  }
  const intervalMs = CLEANUP_INTERVAL_MINUTES * 60 * 1000;

  cleanupPendingOrders().catch((err) => {
    logger.error("Pending order cleanup error:", err.message);
  });

  const timer = setInterval(() => {
    cleanupPendingOrders().catch((err) => {
      logger.error("Pending order cleanup error:", err.message);
    });
  }, intervalMs);

  timer.unref();
  logger.info(
    `Pending order cleanup started (TTL=${TTL_MINUTES} minute(s), interval=${CLEANUP_INTERVAL_MINUTES} minute(s))`
  );
  return timer;
};
