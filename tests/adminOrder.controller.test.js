import { jest } from "@jest/globals";

const mockOrder = {
  find: jest.fn(),
  findOne: jest.fn(),
  findById: jest.fn(),
  findByIdAndDelete: jest.fn(),
  countDocuments: jest.fn(),
  aggregate: jest.fn(),
};

const mockRefund = {
  create: jest.fn(),
  find: jest.fn(),
  findById: jest.fn(),
  findOne: jest.fn(),
  countDocuments: jest.fn(),
  aggregate: jest.fn(),
};

jest.unstable_mockModule("../src/models/order.model.js", () => ({
  default: mockOrder,
}));

jest.unstable_mockModule("../src/models/refund.model.js", () => ({
  default: mockRefund,
}));

jest.unstable_mockModule("../src/utils/logger.js", () => ({
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

const {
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
} = await import("../src/controllers/adminOrder.controller.js");

describe("admin order controller", () => {
  let req, res;

  beforeEach(() => {
    jest.clearAllMocks();
    req = {
      user: { id: "admin1", _id: "admin1", role: "admin" },
      params: {},
      query: {},
      body: {},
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
    orderStatus: "PLACED",
    status: "PLACED",
    paymentStatus: "PENDING",
    totalAmount: 1000,
    cancellation: null,
    save: jest.fn().mockResolvedValue(true),
    ...overrides,
  });

  describe("getOrderStats", () => {
    it("returns computed stats with the keys the admin UI reads", async () => {
      mockOrder.countDocuments.mockResolvedValue(10);
      mockOrder.aggregate.mockResolvedValue([{ total: 5000 }]);

      await getOrderStats(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            totalOrders: 10,
            totalRevenue: 5000,
            placedorders: expect.any(Number),
            cancelledorders: expect.any(Number),
            shippedorders: expect.any(Number),
            deliveredorders: expect.any(Number),
          }),
        })
      );
    });

    it("defaults revenue to 0 when no orders", async () => {
      mockOrder.countDocuments.mockResolvedValue(0);
      mockOrder.aggregate.mockResolvedValue([]);

      await getOrderStats(req, res);

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({ totalOrders: 0, totalRevenue: 0 }),
        })
      );
    });

    it("handles errors gracefully", async () => {
      mockOrder.countDocuments.mockRejectedValue(new Error("DB error"));
      await getOrderStats(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ success: false, error: "DB error" });
    });
  });

  describe("adminGetOrders", () => {
    it("lists all orders with pagination", async () => {
      mockOrder.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({
          skip: jest.fn().mockReturnValue({
            limit: jest.fn().mockResolvedValue([orderDoc()]),
          }),
        }),
      });
      mockOrder.countDocuments.mockResolvedValue(1);

      await adminGetOrders(req, res);

      expect(mockOrder.find).toHaveBeenCalledWith({});
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          orders: [expect.objectContaining({ _id: "ord1" })],
          pagination: expect.objectContaining({ page: 1, total: 1, totalPages: 1 }),
        })
      );
    });

    it("filters by status and search", async () => {
      mockOrder.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({
          skip: jest.fn().mockReturnValue({
            limit: jest.fn().mockResolvedValue([]),
          }),
        }),
      });
      mockOrder.countDocuments.mockResolvedValue(0);
      req.query = { status: "delivered", search: "OM12" };

      await adminGetOrders(req, res);

      expect(mockOrder.find).toHaveBeenCalledWith(
        expect.objectContaining({
          orderStatus: "DELIVERED",
          $or: expect.any(Array),
        })
      );
    });

    it("handles errors gracefully", async () => {
      mockOrder.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({
          skip: jest.fn().mockReturnValue({
            limit: jest.fn().mockRejectedValue(new Error("DB error")),
          }),
        }),
      });
      await adminGetOrders(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe("adminGetOrderById", () => {
    it("returns 404 when order is not found", async () => {
      mockOrder.findById.mockResolvedValue(null);
      req.params = { id: "ord1" };
      await adminGetOrderById(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it("returns the order regardless of owner", async () => {
      mockOrder.findById.mockResolvedValue(orderDoc());
      req.params = { id: "ord1" };
      await adminGetOrderById(req, res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  describe("adminGetOrderByNumber", () => {
    it("finds order by orderNumber", async () => {
      mockOrder.findOne.mockReturnValue({ sort: jest.fn().mockResolvedValue(orderDoc()) });
      req.params = { orderNumber: "OM123" };
      await adminGetOrderByNumber(req, res);
      expect(mockOrder.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ orderNumber: expect.any(RegExp) })
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("returns 404 when not found", async () => {
      mockOrder.findOne.mockReturnValue({ sort: jest.fn().mockResolvedValue(null) });
      req.params = { orderNumber: "OM999" };
      await adminGetOrderByNumber(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe("adminUpdateStatus", () => {
    it("rejects invalid status", async () => {
      req.params = { id: "ord1" };
      req.body = { status: "NOPE" };
      await adminUpdateStatus(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ success: false, error: "Invalid status" });
    });

    it("updates status and maps PAID to CONFIRMED + paymentStatus PAID", async () => {
      const doc = orderDoc();
      mockOrder.findById.mockResolvedValue(doc);
      req.params = { id: "ord1" };
      req.body = { status: "PAID" };
      await adminUpdateStatus(req, res);
      expect(doc.orderStatus).toBe("CONFIRMED");
      expect(doc.paymentStatus).toBe("PAID");
      expect(doc.save).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("returns 404 when order not found", async () => {
      mockOrder.findById.mockResolvedValue(null);
      req.params = { id: "ord1" };
      req.body = { status: "SHIPPED" };
      await adminUpdateStatus(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe("adminCancelOrder", () => {
    it("cancels a cancellable order and records reason", async () => {
      const doc = orderDoc();
      mockOrder.findById.mockResolvedValue(doc);
      req.params = { id: "ord1" };
      req.body = { reason: "OUT_OF_STOCK", reasonText: "Out of stock" };
      await adminCancelOrder(req, res);
      expect(doc.orderStatus).toBe("CANCELLED");
      expect(doc.cancellation).toEqual(
        expect.objectContaining({
          reason: "OUT_OF_STOCK",
          cancelledBy: "admin",
          at: expect.any(Date),
        })
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("rejects cancellation after delivery", async () => {
      mockOrder.findById.mockResolvedValue(orderDoc({ orderStatus: "DELIVERED" }));
      req.params = { id: "ord1" };
      await adminCancelOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    it("creates a pending refund when cancelling an online paid order", async () => {
      const doc = orderDoc({ paymentMethod: "razorpay", paymentStatus: "PAID", totalAmount: 1000 });
      mockOrder.findById.mockResolvedValue(doc);
      mockRefund.findOne.mockResolvedValue(null);
      mockRefund.create.mockResolvedValue({ _id: "rf1" });
      req.params = { id: "ord1" };
      req.body = { reason: "OUT_OF_STOCK" };
      await adminCancelOrder(req, res);
      expect(mockRefund.create).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: "ord1",
          status: "PENDING",
          amount: 1000,
          paymentMethod: "razorpay",
        })
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("does not create a refund for COD orders", async () => {
      mockOrder.findById.mockResolvedValue(orderDoc({ paymentMethod: "cod", paymentStatus: "PAID" }));
      req.params = { id: "ord1" };
      await adminCancelOrder(req, res);
      expect(mockRefund.create).not.toHaveBeenCalled();
    });
  });

  describe("adminDeleteOrder", () => {
    it("deletes the order", async () => {
      mockOrder.findByIdAndDelete.mockResolvedValue(orderDoc());
      req.params = { id: "ord1" };
      await adminDeleteOrder(req, res);
      expect(mockOrder.findByIdAndDelete).toHaveBeenCalledWith("ord1");
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it("returns 404 when order not found", async () => {
      mockOrder.findByIdAndDelete.mockResolvedValue(null);
      req.params = { id: "ord1" };
      await adminDeleteOrder(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe("getPayments", () => {
    it("returns online payments with stats and totals", async () => {
      mockOrder.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({
          skip: jest.fn().mockReturnValue({
            limit: jest.fn().mockResolvedValue([orderDoc({ paymentMethod: "razorpay", paymentStatus: "PAID" })]),
          }),
        }),
      });
      mockOrder.aggregate
        .mockResolvedValueOnce([{ _id: "PAID", count: 1, amount: 1000 }])
        .mockResolvedValueOnce([{ _id: null, count: 1, totalAmount: 1000 }]);

      await getPayments(req, res);

      expect(mockOrder.find).toHaveBeenCalledWith({ paymentMethod: { $ne: "cod" } });
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: [expect.objectContaining({ paymentMethod: "razorpay" })],
          stats: expect.objectContaining({ paid: { count: 1, amount: 1000 } }),
          totals: expect.objectContaining({ count: 1, totalAmount: 1000 }),
        })
      );
    });

    it("filters by paymentStatus", async () => {
      mockOrder.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({
          skip: jest.fn().mockReturnValue({ limit: jest.fn().mockResolvedValue([]) }),
        }),
      });
      mockOrder.aggregate.mockResolvedValue([]);
      req.query = { paymentStatus: "PAID" };
      await getPayments(req, res);
      expect(mockOrder.find).toHaveBeenCalledWith(
        expect.objectContaining({ paymentStatus: "PAID", paymentMethod: { $ne: "cod" } })
      );
    });
  });

  describe("adminGetRefunds", () => {
    it("lists refunds optionally filtered by status", async () => {
      mockRefund.find.mockReturnValue({ sort: jest.fn().mockReturnValue({ limit: jest.fn().mockResolvedValue([]) }) });
      req.query = { status: "PENDING" };
      await adminGetRefunds(req, res);
      expect(mockRefund.find).toHaveBeenCalledWith({ status: "PENDING" });
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("handles errors gracefully", async () => {
      mockRefund.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({ limit: jest.fn().mockRejectedValue(new Error("DB error")) }),
      });
      await adminGetRefunds(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe("adminGetRefundStats", () => {
    it("returns total, pending and byStatus breakdown", async () => {
      mockRefund.countDocuments.mockResolvedValue(5);
      mockRefund.aggregate.mockResolvedValue([{ _id: "PENDING", count: 2 }]);
      await adminGetRefundStats(req, res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            total: 5,
            pending: 5,
            byStatus: expect.arrayContaining([expect.objectContaining({ _id: "PENDING", count: 2 })]),
          }),
        })
      );
    });
  });

  describe("adminProcessRefund", () => {
    it("rejects an invalid action", async () => {
      req.params = { refundId: "rf1" };
      req.body = { action: "NOPE" };
      await adminProcessRefund(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ success: false, error: "Invalid refund action" });
    });

    it("returns 404 when refund not found", async () => {
      mockRefund.findById.mockResolvedValue(null);
      req.params = { refundId: "rf1" };
      req.body = { action: "APPROVED" };
      await adminProcessRefund(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it("marks the order refunded when processed", async () => {
      const refund = {
        _id: "rf1",
        orderId: "ord1",
        status: "APPROVED",
        save: jest.fn().mockResolvedValue(true),
      };
      const order = orderDoc({ paymentStatus: "PAID" });
      mockRefund.findById.mockResolvedValue(refund);
      mockOrder.findById.mockResolvedValue(order);
      req.params = { refundId: "rf1" };
      req.body = { action: "PROCESSED" };
      await adminProcessRefund(req, res);

      expect(refund.status).toBe("PROCESSED");
      expect(refund.processedAt).toBeInstanceOf(Date);
      expect(order.paymentStatus).toBe("REFUNDED");
      expect(order.save).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
    });
  });
});
