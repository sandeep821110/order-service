import mongoose from "mongoose";

const refundSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    orderNumber: { type: String, default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    amount: { type: Number, default: 0 },
    reason: { type: String, default: null },
    reasonText: { type: String, default: null },
    notes: { type: String, default: null },
    status: {
      type: String,
      enum: ["PENDING", "APPROVED", "PROCESSED", "REJECTED"],
      default: "PENDING",
      index: true,
    },
    paymentMethod: { type: String, default: null },
    gatewayRef: { type: String, default: null },
    processedAt: { type: Date, default: null },
    processedBy: { type: String, default: null },
  },
  { timestamps: true }
);

refundSchema.index({ orderId: 1, status: 1 });

export default mongoose.model("Refund", refundSchema);
