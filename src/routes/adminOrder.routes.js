import express from "express";
import {
  getOrderStats,
  adminGetOrders,
  adminGetOrderById,
  adminGetOrderByNumber,
  adminUpdateStatus,
  adminCancelOrder,
  adminDeleteOrder,
  getPayments,
  adminGetRefunds,
  adminGetRefundStats,
  adminProcessRefund,
} from "../controllers/adminOrder.controller.js";
import { authenticateUser, authorizeAdmin } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(authenticateUser, authorizeAdmin);

router.get("/stats", getOrderStats);
router.get("/payments", getPayments);
router.get("/refunds/list", adminGetRefunds);
router.get("/refunds/stats", adminGetRefundStats);
router.patch("/refunds/:refundId/process", adminProcessRefund);
router.get("/by-number/:orderNumber", adminGetOrderByNumber);
router.get("/", adminGetOrders);
router.get("/:id", adminGetOrderById);
router.put("/:id", adminUpdateStatus);
router.patch("/:id/cancel", adminCancelOrder);
router.delete("/:id", adminDeleteOrder);

export default router;
