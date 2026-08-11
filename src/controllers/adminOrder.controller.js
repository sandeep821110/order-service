import Order from "../models/order.model.js";
import Refund from "../models/refund.model.js";
import logger from "../utils/logger.js";
import { restoreOrderStock } from "../services/product.service.js";

const ORDER_STATUS = [
  "PLACED",
  "PENDING_PAYMENT",
  "CONFIRMED",
  "PROCESSING",
  "PACKED",
  "SHIPPED",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
  "RETURNED",
];

const STATUS_ALIASES = {
  PENDING: "PENDING_PAYMENT",
  PAID: "CONFIRMED",
  FAILED: "PENDING_PAYMENT",
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toPageNumber = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const isCancellable = (orderStatus) =>
  ["PLACED", "PENDING_PAYMENT", "CONFIRMED", "PROCESSING", "PACKED"].includes(orderStatus);

export const getOrderStats = async (req, res) => {
  try {
    const [totalOrders, revenueAgg, delivered, cancelled, shipped, pending, returned] = await Promise.all([
      Order.countDocuments({}),
      Order.aggregate([
        { $match: { orderStatus: { $nin: ["CANCELLED", "RETURNED"] } } },
        { $group: { _id: null, total: { $sum: { $ifNull: ["$totalAmount", 0] } } } },
      ]),
      Order.countDocuments({ orderStatus: "DELIVERED" }),
      Order.countDocuments({ orderStatus: "CANCELLED" }),
      Order.countDocuments({ orderStatus: { $in: ["SHIPPED", "OUT_FOR_DELIVERY"] } }),
      Order.countDocuments({ orderStatus: { $in: ["PLACED", "PENDING_PAYMENT", "CONFIRMED", "PROCESSING", "PACKED"] } }),
      Order.countDocuments({ orderStatus: "RETURNED" }),
    ]);

    const totalRevenue = revenueAgg.length > 0 ? revenueAgg[0].total : 0;

    return res.status(200).json({
      success: true,
      data: {
        totalOrders,
        totalRevenue,
        placedorders: pending,
        pendingorders: pending,
        shippedorders: shipped,
        deliveredorders: delivered,
        cancelledorders: cancelled,
        returnedorders: returned,
        placedOrders: pending,
        pendingOrders: pending,
        shippedOrders: shipped,
        deliveredOrders: delivered,
        cancelledOrders: cancelled,
        returnedOrders: returned,
      },
    });
  } catch (err) {
    logger.error("Get order stats error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const adminGetOrders = async (req, res) => {
  try {
    const page = toPageNumber(req.query.page, 1);
    const limit = Math.min(toPageNumber(req.query.limit, 50), 100);
    const skip = (page - 1) * limit;

    const query = {};
    if (req.query.search) {
      const rx = new RegExp(escapeRegex(req.query.search), "i");
      query.$or = [{ orderNumber: rx }, { orderId: rx }, { "items.name": rx }];
    }
    if (req.query.status) {
      const raw = String(req.query.status).toUpperCase();
      query.orderStatus = STATUS_ALIASES[raw] || raw;
    }

    const [orders, total] = await Promise.all([
      Order.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Order.countDocuments(query),
    ]);

    return res.status(200).json({
      success: true,
      orders,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
    });
  } catch (err) {
    logger.error("Admin list orders error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const adminGetOrderById = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }
    return res.status(200).json({ success: true, data: order });
  } catch (err) {
    logger.error("Admin get order error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const adminGetOrderByNumber = async (req, res) => {
  try {
    const rx = new RegExp(escapeRegex(req.params.orderNumber), "i");
    const order = await Order.findOne({ orderNumber: rx }).sort({ createdAt: -1 });
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }
    return res.status(200).json({ success: true, data: order });
  } catch (err) {
    logger.error("Admin get order by number error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const adminUpdateStatus = async (req, res) => {
  try {
    const raw = String(req.body.status || "").toUpperCase();
    const orderStatus = STATUS_ALIASES[raw] || raw;
    if (!ORDER_STATUS.includes(orderStatus)) {
      return res.status(400).json({ success: false, error: "Invalid status" });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    order.orderStatus = orderStatus;
    order.status = raw;

    if (raw === "PAID") order.paymentStatus = "PAID";
    if (raw === "FAILED") order.paymentStatus = "FAILED";

    await order.save();

    logger.info("Admin updated order status", { orderId: order._id, orderStatus });
    return res.status(200).json({ success: true, data: order, message: "Order status updated" });
  } catch (err) {
    logger.error("Admin update order status error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const updateRiderDeliveryStatus = async (req, res) => {
  try {
    const riderStatusMap = {
      picked_up: "SHIPPED",
      out_for_delivery: "OUT_FOR_DELIVERY",
      delivered: "DELIVERED",
    };
    const orderStatus = riderStatusMap[String(req.body.status || "").toLowerCase()];
    if (!orderStatus) {
      return res.status(400).json({ success: false, error: "Invalid rider status" });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    order.orderStatus = orderStatus;
    order.status = orderStatus;
    if (orderStatus === "DELIVERED") {
      order.deliveredAt = new Date();
    }
    await order.save();

    logger.info("Order status updated by rider", { orderId: order._id, orderStatus });
    return res.status(200).json({
      success: true,
      data: { _id: order._id, orderStatus: order.orderStatus },
    });
  } catch (err) {
    logger.error("Rider update order status error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const adminCancelOrder = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    if (!isCancellable(order.orderStatus)) {
      return res.status(400).json({
        success: false,
        error: `Order cannot be cancelled in ${order.orderStatus} state`,
      });
    }

    order.orderStatus = "CANCELLED";
    order.status = "CANCELLED";
    order.cancellation = {
      reason: req.body.reason || null,
      reasonText: req.body.reasonText || null,
      cancelledBy: "admin",
      at: new Date(),
    };

    await order.save();

    try {
      await restoreOrderStock(order.items);
    } catch (restoreErr) {
      logger.error("Failed to restore stock on admin cancel:", restoreErr.message);
    }

    if (order.paymentMethod && order.paymentMethod !== "cod" && order.paymentStatus === "PAID") {
      const existing = await Refund.findOne({ orderId: order._id });
      if (!existing) {
        await Refund.create({
          orderId: order._id,
          orderNumber: order.orderNumber,
          userId: order.userId,
          amount: order.totalAmount || order.amount || 0,
          reason: req.body.reason || null,
          reasonText: req.body.reasonText || null,
          status: "PENDING",
          paymentMethod: order.paymentMethod,
          gatewayRef: order.paymentId || order.razorpayOrderId || null,
        });
      }
    }

    logger.info("Admin cancelled order", { orderId: order._id });
    return res.status(200).json({ success: true, data: order, message: "Order cancelled successfully" });
  } catch (err) {
    logger.error("Admin cancel order error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const adminDeleteOrder = async (req, res) => {
  try {
    const order = await Order.findByIdAndDelete(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }
    try {
      await restoreOrderStock(order.items);
    } catch (restoreErr) {
      logger.error("Failed to restore stock on admin delete:", restoreErr.message);
    }
    logger.info("Admin deleted order", { orderId: order._id });
    return res.status(200).json({ success: true, message: "Order deleted successfully" });
  } catch (err) {
    logger.error("Admin delete order error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const getPayments = async (req, res) => {
  try {
    const limit = Math.min(toPageNumber(req.query.limit, 20), 100);
    const skip = toPageNumber(req.query.skip, 0);

    const query = { paymentMethod: { $ne: "cod" } };
    if (req.query.paymentStatus) {
      query.paymentStatus = String(req.query.paymentStatus).toUpperCase();
    }

    const [orders, statsAgg, totalAgg] = await Promise.all([
      Order.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Order.aggregate([
        { $match: query },
        { $group: { _id: "$paymentStatus", count: { $sum: 1 }, amount: { $sum: { $ifNull: ["$totalAmount", 0] } } } },
      ]),
      Order.aggregate([
        { $match: query },
        { $group: { _id: null, count: { $sum: 1 }, totalAmount: { $sum: { $ifNull: ["$totalAmount", 0] } } } },
      ]),
    ]);

    const stats = { paid: { count: 0, amount: 0 }, pending: { count: 0, amount: 0 }, failed: { count: 0, amount: 0 }, refunded: { count: 0, amount: 0 } };
    for (const row of statsAgg) {
      const key = String(row._id || "PENDING").toLowerCase();
      if (stats[key]) {
        stats[key] = { count: row.count, amount: row.amount };
      }
    }

    const totals = totalAgg.length > 0
      ? { count: totalAgg[0].count, totalAmount: totalAgg[0].totalAmount }
      : { count: 0, totalAmount: 0 };

    return res.status(200).json({ success: true, data: orders, stats, totals });
  } catch (err) {
    logger.error("Admin list payments error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const adminGetRefunds = async (req, res) => {
  try {
    const query = {};
    if (req.query.status) {
      query.status = String(req.query.status).toUpperCase();
    }
    const refunds = await Refund.find(query).sort({ createdAt: -1 }).limit(200);
    return res.status(200).json({ success: true, data: refunds });
  } catch (err) {
    logger.error("Admin list refunds error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const adminGetRefundStats = async (req, res) => {
  try {
    const [total, pending, byStatus] = await Promise.all([
      Refund.countDocuments({}),
      Refund.countDocuments({ status: "PENDING" }),
      Refund.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    ]);
    return res.status(200).json({ success: true, data: { total, pending, byStatus } });
  } catch (err) {
    logger.error("Admin refund stats error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const adminProcessRefund = async (req, res) => {
  try {
    const { action } = req.body;
    const validActions = ["APPROVED", "PROCESSED", "REJECTED"];
    if (!action || !validActions.includes(String(action).toUpperCase())) {
      return res.status(400).json({ success: false, error: "Invalid refund action" });
    }

    const refund = await Refund.findById(req.params.refundId);
    if (!refund) {
      return res.status(404).json({ success: false, error: "Refund not found" });
    }

    const nextStatus = String(action).toUpperCase();
    refund.status = nextStatus;
    if (nextStatus === "PROCESSED" || nextStatus === "REJECTED") {
      refund.processedAt = new Date();
      refund.processedBy = req.user?.id || req.user?._id || null;
    }

    await refund.save();

    if (nextStatus === "PROCESSED") {
      const order = await Order.findById(refund.orderId);
      if (order) {
        order.paymentStatus = "REFUNDED";
        await order.save();
      }
    }

    logger.info("Admin processed refund", { refundId: refund._id, status: nextStatus });
    return res.status(200).json({ success: true, data: refund, message: `Refund ${nextStatus.toLowerCase()}` });
  } catch (err) {
    logger.error("Admin process refund error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};
