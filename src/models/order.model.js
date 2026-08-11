import mongoose from "mongoose";

const orderItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true },
    image: [{ type: String }],
    size: { type: String, default: null },
    quantity: { type: Number, required: true, min: 1, default: 1 },
    price: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    orderNumber: { type: String, unique: true, index: true },
    orderId: { type: String, unique: true, sparse: true, index: true },
    items: { type: [orderItemSchema], default: [] },
    shippingAddress: { type: mongoose.Schema.Types.Mixed, default: {} },
    addressId: { type: String, default: null },
    paymentMethod: {
      type: String,
      enum: ["cod", "razorpay", "payu"],
      default: "cod",
    },
    paymentStatus: {
      type: String,
      enum: ["PENDING", "PAID", "FAILED", "REFUNDED"],
      default: "PENDING",
    },
    orderStatus: {
      type: String,
      enum: [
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
      ],
      default: "PLACED",
    },
    status: { type: String, default: "PLACED" },
    deliveredAt: { type: Date, default: null },
    itemsPrice: { type: Number, default: 0 },
    shippingPrice: { type: Number, default: 0 },
    platformFee: { type: Number, default: 0 },
    couponCode: { type: String, default: null },
    couponDiscount: { type: Number, default: 0 },
    walletDiscount: { type: Number, default: 0 },
    freeDeliveryUsed: { type: Boolean, default: false },
    walletCashbackCredited: { type: Boolean, default: false },
    totalAmount: { type: Number, default: 0 },
    amount: { type: Number, default: 0 },
    razorpayOrderId: { type: String, default: null },
    razorpaySignature: { type: String, default: null },
    paymentId: { type: String, default: null },
    payuTxnid: { type: String, default: null },
    payuHash: { type: String, default: null },
    payuMihpayid: { type: String, default: null },
    cancellation: {
      reason: { type: String, default: null },
      reasonText: { type: String, default: null },
      cancelledBy: {
        type: String,
        default: null,
        validate: {
          validator: (v) => v == null || ["user", "admin", "system"].includes(v),
          message: (props) => `${props.value} is not a valid cancelledBy value`,
        },
      },
      at: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

orderSchema.pre("validate", function (next) {
  if (!this.orderNumber) {
    this.orderNumber = `CM${Date.now()}${Math.floor(100 + Math.random() * 900)}`;
  }
  if (!this.orderId) {
    this.orderId = this.orderNumber;
  }
  if (this.totalAmount != null && (this.amount == null || this.amount === 0)) {
    this.amount = this.totalAmount;
  }
  next();
});

export default mongoose.model("Order", orderSchema);
