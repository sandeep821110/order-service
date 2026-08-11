import express from "express";
import {
  createOrder,
  getMyOrders,
  getOrderById,
  cancelOrder,
  updateOrderPayment,
  verifyPurchase,
} from "../controllers/order.controller.js";
import { updateRiderDeliveryStatus } from "../controllers/adminOrder.controller.js";
import { authenticateUser } from "../middleware/auth.middleware.js";
import { allowInternalOrUser, requireInternalToken } from "../middleware/internalAuth.middleware.js";

const router = express.Router();

router.post("/internal/verify-purchase", requireInternalToken, verifyPurchase);
router.post("/internal/:id/rider-status", requireInternalToken, updateRiderDeliveryStatus);

router.post("/", authenticateUser, createOrder);
router.get("/", authenticateUser, getMyOrders);
router.get("/:id", allowInternalOrUser, getOrderById);
router.post("/:id/cancel", authenticateUser, cancelOrder);
router.patch("/:id/payment", allowInternalOrUser, updateOrderPayment);

export default router;
