import express from "express";
import {
  createOrder,
  getMyOrders,
  getOrderById,
  cancelOrder,
  updateOrderPayment,
} from "../controllers/order.controller.js";
import { authenticateUser } from "../middleware/auth.middleware.js";
import { allowInternalOrUser } from "../middleware/internalAuth.middleware.js";

const router = express.Router();

router.post("/", authenticateUser, createOrder);
router.get("/", authenticateUser, getMyOrders);
router.get("/:id", allowInternalOrUser, getOrderById);
router.post("/:id/cancel", authenticateUser, cancelOrder);
router.patch("/:id/payment", allowInternalOrUser, updateOrderPayment);

export default router;
