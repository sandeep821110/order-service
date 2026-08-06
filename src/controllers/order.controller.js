import Order from "../models/order.model.js";
import logger from "../utils/logger.js";
import { resolveItems, computeTotals } from "../services/product.service.js";

const PAYMENT_METHODS = ["cod", "razorpay", "payu"];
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
const PAYMENT_STATUS = ["PENDING", "PAID", "FAILED", "REFUNDED"];

const getUserId = (req) => req.user?.id || req.user?._id || req.userId;

export const createOrder = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { items: rawItems, shippingAddress, addressId, couponCode, couponDiscount } = req.body;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      return res.status(400).json({ success: false, error: "At least one item is required" });
    }

    const { items, warnings } = await resolveItems(rawItems);
    const totals = computeTotals(items, { couponDiscount });

    const rawMethod = String(req.body.paymentMethod || "cod").toLowerCase();
    const paymentMethod = PAYMENT_METHODS.includes(rawMethod) ? rawMethod : "cod";

    const order = await Order.create({
      userId,
      items,
      shippingAddress: shippingAddress || {},
      addressId: addressId || null,
      paymentMethod,
      paymentStatus: paymentMethod === "cod" ? "PENDING" : "PENDING",
      orderStatus: "PLACED",
      status: "PLACED",
      couponCode: couponCode || null,
      couponDiscount: totals.couponDiscount,
      itemsPrice: totals.itemsPrice,
      shippingPrice: totals.shippingPrice,
      totalAmount: totals.totalAmount,
      amount: totals.totalAmount,
    });

    logger.info("Order created", { orderId: order._id, orderNumber: order.orderNumber, userId });
    return res.status(201).json({
      success: true,
      data: order,
      message: "Order created successfully",
      warnings,
    });
  } catch (err) {
    logger.error("Create order error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const getMyOrders = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const orders = await Order.find({ userId }).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, orders });
  } catch (err) {
    logger.error("List orders error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const getOrderById = async (req, res) => {
  try {
    const userId = getUserId(req);
    const { id } = req.params;

    const query = { _id: id };
    if (!req.isInternal) {
      if (!userId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }
      query.userId = userId;
    }

    const order = await Order.findOne(query);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }
    return res.status(200).json({ success: true, data: order, message: "Order fetched successfully" });
  } catch (err) {
    logger.error("Get order error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const cancelOrder = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { id } = req.params;
    const order = await Order.findOne({ _id: id, userId });
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    if (!["PLACED", "PENDING_PAYMENT", "CONFIRMED"].includes(order.orderStatus)) {
      return res.status(400).json({
        success: false,
        error: `Order cannot be cancelled in ${order.orderStatus} state`,
      });
    }

    order.orderStatus = "CANCELLED";
    order.status = "CANCELLED";
    await order.save();

    logger.info("Order cancelled", { orderId: order._id, userId });
    return res.status(200).json({
      success: true,
      data: order,
      message: "Order cancelled successfully",
    });
  } catch (err) {
    logger.error("Cancel order error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const updateOrderPayment = async (req, res) => {
  try {
    const { id } = req.params;
    const order = await Order.findById(id);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    const { paymentStatus, paymentMethod, paymentId, razorpayOrderId, razorpaySignature, payuTxnid, payuHash, payuMihpayid } = req.body;

    if (paymentStatus != null) {
      const normalized = String(paymentStatus).toUpperCase();
      if (!PAYMENT_STATUS.includes(normalized)) {
        return res.status(400).json({ success: false, error: "Invalid paymentStatus" });
      }
      order.paymentStatus = normalized;
    }

    if (paymentMethod != null) {
      const normalized = String(paymentMethod).toLowerCase();
      if (PAYMENT_METHODS.includes(normalized)) {
        order.paymentMethod = normalized;
      }
    }

    if (paymentId != null) order.paymentId = paymentId;
    if (razorpayOrderId != null) order.razorpayOrderId = razorpayOrderId;
    if (razorpaySignature != null) order.razorpaySignature = razorpaySignature;
    if (payuTxnid != null) order.payuTxnid = payuTxnid;
    if (payuHash != null) order.payuHash = payuHash;
    if (payuMihpayid != null) order.payuMihpayid = payuMihpayid;

    if (order.paymentStatus === "PAID" && ["PLACED", "PENDING_PAYMENT", "CONFIRMED"].includes(order.orderStatus)) {
      order.orderStatus = "CONFIRMED";
      order.status = "CONFIRMED";
    }

    await order.save();

    logger.info("Order payment updated", { orderId: order._id, paymentStatus: order.paymentStatus });
    return res.status(200).json({
      success: true,
      data: order,
      order,
      message: "Order payment updated successfully",
    });
  } catch (err) {
    logger.error("Update order payment error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};
