import { createClient } from "redis";
import logger from "../utils/logger.js";

let client;
let redisAvailable = false;

try {
  client = createClient({
    url: process.env.REDIS_URL,
  });

  client.on("connect", () => {
    redisAvailable = true;
    logger.info("Redis connected");
  });
  client.on("ready", () => {
    redisAvailable = true;
    logger.info("Redis ready");
  });
  client.on("error", (err) => {
    redisAvailable = false;
    logger.error("Redis Error", err);
  });
  client.on("end", () => {
    redisAvailable = false;
  });

  await client.connect();
} catch (err) {
  logger.error("Redis connection failed, running without cache");
  redisAvailable = false;
  client = {
    get: async () => null,
    setEx: async () => {},
    del: async () => {},
    connect: async () => {},
    on: () => {},
  };
}

export const isRedisAvailable = () => redisAvailable;

export const getRedisStatus = () => ({
  connected: redisAvailable,
  available: redisAvailable,
  status: redisAvailable ? "ready" : "disconnected",
});

export const checkRedisHealth = async () => {
  if (!redisAvailable) {
    return { status: "unhealthy", message: "Redis not connected", connected: false };
  }
  try {
    const pong = await Promise.race([
      client.ping(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Ping timeout")), 3000)
      ),
    ]);
    return { status: "healthy", message: pong, connected: true };
  } catch (error) {
    return { status: "unhealthy", message: error.message, connected: false };
  }
};

export default client;
