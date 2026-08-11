import dotenv from "dotenv";
dotenv.config();
import app from "./src/app.js";
import { connectDB } from "./src/config/db.js";
import { connectRabbitMQ, closeRabbitMQ } from "./src/config/rabbitmq.js";
import "./src/config/redis.js";
import logger from "./src/utils/logger.js";
import { startPendingOrderCleanup } from "./src/jobs/cleanupPendingOrders.js";

const PORT = process.env.PORT || 7000;
const REQUIRED_ENV = ["MONGO_URI"];

const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
if (missing.length > 0) {
  logger.error(`Missing required environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

async function shutdown(signal) {
  logger.info(`${signal} received, shutting down gracefully...`);
  await closeRabbitMQ();
  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled rejection:", reason);
  process.exit(1);
});

let server;

async function start() {
  try {
    await connectDB();

    try {
      await connectRabbitMQ();
    } catch (err) {
      logger.error("RabbitMQ connection failed:", err.message);
    }

    server = app.listen(PORT, () => {
      logger.info(`Order Service running on port ${PORT}`);
    });

    startPendingOrderCleanup();
  } catch (error) {
    logger.error("Failed to start server:", error);
    process.exit(1);
  }
}

start();
