import Order from "../models/order.model.js";
import logger from "../utils/logger.js";
import { resolveItems, deductOrderStock, restoreOrderStock } from "../services/product.service.js";
import { createTrackingForOrder } from "../services/tracking.service.js";
import { fetchWalletBalance, validateCouponCode, markCouponUsed, creditOrderCashback, consumeFreeDeliveryCoupon } from "../services/integrations.service.js";
import { publishEmail } from "../config/rabbitmq.js";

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

const creditCashbackForOrder = async (order, userId) => {
  if (!order || order.walletCashbackCredited) return;
  try {
    const res = await creditOrderCashback(userId, order._id);
    if (res && res.success === false) {
      logger.error("Wallet cashback credit rejected:", res.message);
      return;
    }
    order.walletCashbackCredited = true;
    await order.save();
    logger.info("Wallet cashback credited", { orderId: order._id, userId });
  } catch (err) {
    logger.error("Failed to credit wallet cashback:", err.message);
  }
};

export const createOrder = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { items: rawItems, shippingAddress, addressId, couponCode, couponDiscount, shippingPrice, platformFee, walletDiscount, freeDelivery } = req.body;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      return res.status(400).json({ success: false, error: "At least one item is required" });
    }

    const { items, warnings } = await resolveItems(rawItems);
    const itemsPrice = items.reduce((sum, item) => sum + item.price * item.quantity, 0);

    let safeCouponDiscount = 0;
    if (couponCode) {
      let validated;
      try {
        validated = await validateCouponCode(String(couponCode).trim(), itemsPrice);
      } catch (err) {
        return res.status(400).json({ success: false, error: `Coupon validation failed: ${err.message}` });
      }
      safeCouponDiscount = Number(validated?.discountAmount) || 0;
      if (safeCouponDiscount > itemsPrice) safeCouponDiscount = itemsPrice;
    }

    const safeShipping = Number(shippingPrice) >= 0 ? Math.min(Number(shippingPrice), 500) : 0;
    const safePlatformFee = Number(platformFee) >= 0 ? Math.min(Number(platformFee), 100) : 0;
    let freeDeliveryUsed = false;
    if (freeDelivery === true || freeDelivery === "true") {
      try {
        const fdRes = await consumeFreeDeliveryCoupon(userId);
        if (!fdRes || fdRes.consumed !== true) {
          return res.status(400).json({ success: false, error: "Free delivery coupon not available." });
        }
      } catch (err) {
        logger.error("Free delivery verification failed:", err.message);
        return res.status(400).json({ success: false, error: "Free delivery coupon not available." });
      }
      freeDeliveryUsed = true;
    }
    const totals = {
      itemsPrice,
      shippingPrice: freeDeliveryUsed ? 0 : safeShipping,
      platformFee: safePlatformFee,
      couponDiscount: safeCouponDiscount,
      totalAmount: itemsPrice + (freeDeliveryUsed ? 0 : safeShipping) + safePlatformFee - safeCouponDiscount,
    };

    const rawWalletDiscount = Math.max(Number(walletDiscount) || 0, 0);
    let availableWalletBalance = 0;
    if (rawWalletDiscount > 0) {
      try {
        availableWalletBalance = await fetchWalletBalance(userId);
      } catch (err) {
        logger.error("Wallet balance check failed:", err.message);
        return res.status(503).json({
          success: false,
          error: "Unable to verify wallet balance. Please try again.",
        });
      }
      if (availableWalletBalance <= 0) {
        return res.status(400).json({
          success: false,
          error: "Insufficient wallet balance for this order.",
        });
      }
    }
    const safeWalletDiscount = Math.min(rawWalletDiscount, totals.totalAmount, availableWalletBalance);
    const grandTotal = totals.totalAmount - safeWalletDiscount;

    let stockResult;
    try {
      stockResult = await deductOrderStock(items);
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
    if (stockResult.skipped?.length) {
      warnings.stock.push(...stockResult.skipped.map((s) => `${s.productId}: ${s.reason}`));
    }

    const rawMethod = String(req.body.paymentMethod || "cod").toLowerCase();
    const paymentMethod = PAYMENT_METHODS.includes(rawMethod) ? rawMethod : "cod";

    let order;
    try {
      order = await Order.create({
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
        platformFee: totals.platformFee,
        walletDiscount: safeWalletDiscount,
        freeDeliveryUsed,
        totalAmount: grandTotal,
        amount: grandTotal,
      });
    } catch (err) {
      try {
        await restoreOrderStock(items);
      } catch (restoreErr) {
        logger.error("Failed to restore stock after order creation error:", restoreErr.message);
      }
      throw err;
    }

    logger.info("Order created", { orderId: order._id, orderNumber: order.orderNumber, userId });

    if (couponCode) {
      markCouponUsed(String(couponCode).trim()).catch((err) =>
        logger.error("Failed to mark coupon as used:", err.message)
      );
    }

    createTrackingForOrder(order).catch((err) =>
      logger.error("Failed to create tracking for order:", err.message)
    );

    const customerEmail = req.user?.email || order.shippingAddress?.email;
    if (customerEmail) {
      publishEmail({
        type: "order-confirmation",
        email: customerEmail,
        name: order.shippingAddress?.fullName || "",
        order: {
          orderNumber: order.orderNumber,
          createdAt: order.createdAt,
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          items: order.items,
          totalAmount: order.totalAmount,
          shippingAddress: order.shippingAddress,
        },
      }).catch((err) =>
        logger.error("Failed to queue order confirmation email:", err.message)
      );
    }

    if (paymentMethod === "cod") {
      creditCashbackForOrder(order, userId);
    }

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

    const isAdmin = req.user?.role === "admin";
    const query = isAdmin ? {} : { userId };
    const orders = await Order.find(query).sort({ createdAt: -1 });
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
    const isAdmin = req.user?.role === "admin";
    if (!req.isInternal && !isAdmin) {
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

    try {
      await restoreOrderStock(order.items);
    } catch (restoreErr) {
      logger.error("Failed to restore stock on order cancel:", restoreErr.message);
    }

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

export const verifyPurchase = async (req, res) => {
  try {
    const { userId, productId } = req.body;
    if (!userId || !productId) {
      return res.status(400).json({ success: false, error: "userId and productId are required" });
    }

    const query = {
      userId,
      "items.productId": productId,
      orderStatus: "DELIVERED",
    };

    const order = await Order.findOne(query).sort({ createdAt: -1 }).select("_id orderStatus");

    if (!order) {
      return res.status(200).json({
        success: true,
        data: { purchased: false, delivered: false, orderId: null },
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        purchased: true,
        delivered: order.orderStatus === "DELIVERED",
        orderId: order._id,
      },
    });
  } catch (err) {
    logger.error("Verify purchase error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

export const updateOrderPayment = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = getUserId(req);
    const isAdmin = req.user?.role === "admin";
    const isInternal = !!req.isInternal;

    const query = { _id: id };
    if (!isInternal && !isAdmin) {
      if (!userId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }
      query.userId = userId;
    }

    const order = await Order.findOne(query);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    const { paymentStatus, paymentMethod, paymentId, razorpayOrderId, razorpaySignature, payuTxnid, payuHash, payuMihpayid } = req.body;

    if (paymentStatus != null) {
      const normalized = String(paymentStatus).toUpperCase();
      if (!PAYMENT_STATUS.includes(normalized)) {
        return res.status(400).json({ success: false, error: "Invalid paymentStatus" });
      }
      if (normalized === "PAID" && !isInternal && !isAdmin) {
        return res.status(403).json({
          success: false,
          error: "Payment status can only be marked paid by the payment service",
          code: "PAYMENT_VERIFICATION_REQUIRED",
        });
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

    if (order.paymentStatus === "PAID" && order.paymentMethod !== "cod") {
      creditCashbackForOrder(order, order.userId);
    }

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
