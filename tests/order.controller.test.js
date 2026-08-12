import { jest } from "@jest/globals";

const mockOrder = {
  create: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
  findById: jest.fn(),
};

jest.unstable_mockModule("../src/models/order.model.js", () => ({
  default: mockOrder,
}));

jest.unstable_mockModule("../src/utils/logger.js", () => ({
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.unstable_mockModule("../src/services/product.service.js", () => ({
  resolveItems: jest.fn(),
  computeTotals: jest.fn(),
  deductOrderStock: jest.fn(),
  restoreOrderStock: jest.fn(),
}));

jest.unstable_mockModule("../src/services/integrations.service.js", () => ({
  fetchWalletBalance: jest.fn(),
  validateCouponCode: jest.fn(),
  markCouponUsed: jest.fn(),
  creditOrderCashback: jest.fn(),
  consumeFreeDeliveryCoupon: jest.fn(),
}));

jest.unstable_mockModule("../src/config/rabbitmq.js", () => ({
  publishEvent: jest.fn(),
  publishEmail: jest.fn(),
}));

const {
  createOrder,
  getMyOrders,
  getOrderById,
  cancelOrder,
  updateOrderPayment,
} = await import("../src/controllers/order.controller.js");
const { resolveItems, computeTotals, deductOrderStock, restoreOrderStock } = await import("../src/services/product.service.js");
const { fetchWalletBalance, validateCouponCode, consumeFreeDeliveryCoupon } = await import("../src/services/integrations.service.js");
const { publishEmail } = await import("../src/config/rabbitmq.js");

describe("order controller", () => {
  let req, res;

  beforeEach(() => {
    jest.clearAllMocks();
    req = {
      user: { id: "user123", _id: "user123" },
      body: {},
      params: {},
      isInternal: false,
    };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
  });

  const orderDoc = (overrides = {}) => ({
    _id: "ord1",
    userId: "user123",
    orderNumber: "OM123",
    items: [{ productId: "p1", name: "Tee", image: [], size: "M", quantity: 2, price: 500 }],
    orderStatus: "PLACED",
    status: "PLACED",
    paymentMethod: "cod",
    paymentStatus: "PENDING",
    itemsPrice: 1000,
    totalAmount: 1000,
    amount: 1000,
    save: jest.fn().mockResolvedValue(true),
    ...overrides,
  });

  describe("createOrder", () => {
    it("returns 401 when user is missing", async () => {
      req.user = null;
      req.userId = null;
      await createOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ success: false, error: "Unauthorized" });
    });

    it("returns 400 when items are missing", async () => {
      req.body = {};
      await createOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ success: false, error: "At least one item is required" });
    });

    it("creates an order with server-computed totals", async () => {
      const items = [{ productId: "p1", name: "Tee", quantity: 2, price: 500 }];
      resolveItems.mockResolvedValue({ items, warnings: { stock: [] } });
      deductOrderStock.mockResolvedValue({ skipped: [], resolved: items });
      computeTotals.mockReturnValue({ itemsPrice: 1000, shippingPrice: 0, couponDiscount: 0, totalAmount: 1000 });
      mockOrder.create.mockResolvedValue(orderDoc());
      req.body = { items, paymentMethod: "COD" };

      await createOrder(req, res);

      expect(mockOrder.create).toHaveBeenCalledWith(expect.objectContaining({
        userId: "user123",
        paymentMethod: "cod",
        orderStatus: "PLACED",
        totalAmount: 1000,
      }));
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, warnings: { stock: [] } }));
    });

    it("queues an order-confirmation email for the user on success", async () => {
      const items = [{ productId: "p1", name: "Tee", quantity: 2, price: 500 }];
      resolveItems.mockResolvedValue({ items, warnings: { stock: [] } });
      deductOrderStock.mockResolvedValue({ skipped: [], resolved: items });
      mockOrder.create.mockResolvedValue(orderDoc({
        shippingAddress: { email: "user@example.com", fullName: "Jane Doe" },
        createdAt: new Date("2026-01-01T00:00:00Z"),
      }));
      req.user = { id: "user123", _id: "user123", email: "user@example.com" };
      req.body = { items, paymentMethod: "COD" };

      await createOrder(req, res);

      expect(publishEmail).toHaveBeenCalledWith(expect.objectContaining({
        type: "order-confirmation",
        email: "user@example.com",
        name: "Jane Doe",
        order: expect.objectContaining({
          orderNumber: "OM123",
          paymentMethod: "cod",
          paymentStatus: "PENDING",
          items: expect.arrayContaining([
            expect.objectContaining({ productId: "p1", name: "Tee", quantity: 2, price: 500 }),
          ]),
        }),
      }));
    });

    it("skips email when no user email is available", async () => {
      const items = [{ productId: "p1", name: "Tee", quantity: 2, price: 500 }];
      resolveItems.mockResolvedValue({ items, warnings: { stock: [] } });
      deductOrderStock.mockResolvedValue({ skipped: [], resolved: items });
      mockOrder.create.mockResolvedValue(orderDoc());
      req.user = { id: "user123", _id: "user123" };
      req.body = { items, paymentMethod: "COD" };

      await createOrder(req, res);

      expect(publishEmail).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it("verifies and consumes a free delivery coupon, zeroing shipping", async () => {
      const items = [{ productId: "p1", name: "Tee", quantity: 2, price: 500 }];
      resolveItems.mockResolvedValue({ items, warnings: { stock: [] } });
      deductOrderStock.mockResolvedValue({ skipped: [], resolved: items });
      consumeFreeDeliveryCoupon.mockResolvedValue({ consumed: true });
      mockOrder.create.mockResolvedValue(orderDoc());
      req.body = { items, paymentMethod: "COD", shippingPrice: 50, freeDelivery: true };

      await createOrder(req, res);

      expect(consumeFreeDeliveryCoupon).toHaveBeenCalledWith("user123");
      expect(mockOrder.create).toHaveBeenCalledWith(expect.objectContaining({
        shippingPrice: 0,
        freeDeliveryUsed: true,
      }));
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it("rejects the order when no active free delivery coupon exists", async () => {
      const items = [{ productId: "p1", name: "Tee", quantity: 2, price: 500 }];
      resolveItems.mockResolvedValue({ items, warnings: { stock: [] } });
      consumeFreeDeliveryCoupon.mockResolvedValue({ consumed: false });
      req.body = { items, paymentMethod: "COD", freeDelivery: true };

      await createOrder(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        error: "Free delivery coupon not available.",
      }));
      expect(mockOrder.create).not.toHaveBeenCalled();
    });

    it("rejects the order when free delivery verification fails", async () => {
      const items = [{ productId: "p1", name: "Tee", quantity: 2, price: 500 }];
      resolveItems.mockResolvedValue({ items, warnings: { stock: [] } });
      consumeFreeDeliveryCoupon.mockRejectedValue(new Error("wallet down"));
      req.body = { items, paymentMethod: "COD", freeDelivery: true };

      await createOrder(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        error: "Free delivery coupon not available.",
      }));
    });

    it("caps wallet discount to verified wallet balance", async () => {
      const items = [{ productId: "p1", name: "Tee", quantity: 2, price: 500 }];
      resolveItems.mockResolvedValue({ items, warnings: { stock: [] } });
      deductOrderStock.mockResolvedValue({ skipped: [], resolved: items });
      fetchWalletBalance.mockResolvedValue(200);
      mockOrder.create.mockResolvedValue(orderDoc());
      req.body = { items, paymentMethod: "COD", walletDiscount: 9999 };

      await createOrder(req, res);

      expect(mockOrder.create).toHaveBeenCalledWith(expect.objectContaining({
        walletDiscount: 200,
        totalAmount: 800,
        amount: 800,
      }));
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it("returns 500 and error message on failure", async () => {
      resolveItems.mockResolvedValue({ items: [], warnings: { stock: [] } });
      deductOrderStock.mockResolvedValue({ skipped: [], resolved: [] });
      restoreOrderStock.mockResolvedValue({ skipped: [], restored: [] });
      computeTotals.mockReturnValue({ itemsPrice: 0, shippingPrice: 0, couponDiscount: 0, totalAmount: 0 });
      mockOrder.create.mockRejectedValue(new Error("DB error"));
      req.body = { items: [{ productId: "p1", quantity: 1 }] };

      await createOrder(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ success: false, error: "DB error" });
    });
  });

  describe("getMyOrders", () => {
    it("returns 401 when user is missing", async () => {
      req.user = null;
      req.userId = null;
      await getMyOrders(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it("returns the user's orders sorted desc", async () => {
      mockOrder.find.mockReturnValue({ sort: jest.fn().mockResolvedValue([orderDoc()]) });
      await getMyOrders(req, res);
      expect(mockOrder.find).toHaveBeenCalledWith({ userId: "user123" });
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, orders: [expect.objectContaining({ _id: "ord1" })] }));
    });

    it("handles errors gracefully", async () => {
      mockOrder.find.mockReturnValue({ sort: jest.fn().mockRejectedValue(new Error("DB error")) });
      await getMyOrders(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ success: false, error: "DB error" });
    });
  });

  describe("getOrderById", () => {
    it("returns 404 when order is not found", async () => {
      mockOrder.findOne.mockResolvedValue(null);
      req.params = { id: "ord1" };
      await getOrderById(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ success: false, error: "Order not found" });
    });

    it("filters by userId for non-internal requests", async () => {
      mockOrder.findOne.mockResolvedValue(orderDoc());
      req.params = { id: "ord1" };
      await getOrderById(req, res);
      expect(mockOrder.findOne).toHaveBeenCalledWith({ _id: "ord1", userId: "user123" });
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("skips ownership filter for internal requests", async () => {
      req.isInternal = true;
      mockOrder.findOne.mockResolvedValue(orderDoc());
      req.params = { id: "ord1" };
      await getOrderById(req, res);
      expect(mockOrder.findOne).toHaveBeenCalledWith({ _id: "ord1" });
    });

    it("handles errors gracefully", async () => {
      mockOrder.findOne.mockRejectedValue(new Error("DB error"));
      req.params = { id: "ord1" };
      await getOrderById(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe("cancelOrder", () => {
    it("returns 404 when order is not found", async () => {
      mockOrder.findOne.mockResolvedValue(null);
      req.params = { id: "ord1" };
      await cancelOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it("cancels an order in PLACED state", async () => {
      const doc = orderDoc();
      mockOrder.findOne.mockResolvedValue(doc);
      req.params = { id: "ord1" };
      await cancelOrder(req, res);
      expect(doc.orderStatus).toBe("CANCELLED");
      expect(doc.save).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, message: "Order cancelled successfully" }));
    });

    it("rejects cancellation after delivery", async () => {
      mockOrder.findOne.mockResolvedValue(orderDoc({ orderStatus: "DELIVERED" }));
      req.params = { id: "ord1" };
      await cancelOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });
  });

  describe("updateOrderPayment", () => {
    it("returns 404 when order is not found", async () => {
      mockOrder.findOne.mockResolvedValue(null);
      req.params = { id: "ord1" };
      await updateOrderPayment(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it("rejects a non-internal user marking an order paid", async () => {
      const doc = orderDoc();
      mockOrder.findOne.mockResolvedValue(doc);
      req.params = { id: "ord1" };
      req.body = {
        paymentStatus: "PAID",
        paymentMethod: "razorpay",
        razorpayOrderId: "rp_order_123",
        razorpaySignature: "sig_123",
      };
      await updateOrderPayment(req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(doc.paymentStatus).toBe("PENDING");
    });

    it("filters by userId for non-internal requests", async () => {
      mockOrder.findOne.mockResolvedValue(null);
      req.params = { id: "ord1" };
      req.body = { paymentStatus: "FAILED" };
      await updateOrderPayment(req, res);
      expect(mockOrder.findOne).toHaveBeenCalledWith({ _id: "ord1", userId: "user123" });
    });

    it("allows the payment service (internal) to mark order paid", async () => {
      const doc = orderDoc();
      mockOrder.findOne.mockResolvedValue(doc);
      req.isInternal = true;
      req.params = { id: "ord1" };
      req.body = {
        paymentStatus: "PAID",
        paymentMethod: "razorpay",
        razorpayOrderId: "rp_order_123",
        razorpaySignature: "sig_123",
      };
      await updateOrderPayment(req, res);
      expect(doc.paymentStatus).toBe("PAID");
      expect(doc.razorpayOrderId).toBe("rp_order_123");
      expect(doc.orderStatus).toBe("CONFIRMED");
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: true,
        order: expect.objectContaining({ razorpayOrderId: "rp_order_123" }),
      }));
    });

    it("rejects invalid paymentStatus", async () => {
      mockOrder.findOne.mockResolvedValue(orderDoc());
      req.params = { id: "ord1" };
      req.body = { paymentStatus: "NOPE" };
      await updateOrderPayment(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ success: false, error: "Invalid paymentStatus" });
    });
  });
});
