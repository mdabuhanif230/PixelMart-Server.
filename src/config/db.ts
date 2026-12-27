import mongoose from "mongoose";
import { env } from "./env";
import { Product } from "../models/product.model";

const RETRY_DELAY_MS = 15_000;

let connected = false;
let disconnecting = false;
let listenersRegistered = false;
let connectionAttempt: Promise<boolean> | null = null;
let retryTimer: NodeJS.Timeout | null = null;

function clearRetryTimer() {
  if (!retryTimer) return;
  clearTimeout(retryTimer);
  retryTimer = null;
}

function scheduleReconnect() {
  if (retryTimer || disconnecting) return;

  retryTimer = setTimeout(() => {
    retryTimer = null;
    void connectDB();
  }, RETRY_DELAY_MS);
  retryTimer.unref();
}

function registerConnectionListeners() {
  if (listenersRegistered) return;
  listenersRegistered = true;

  mongoose.connection.on("disconnected", () => {
    connected = false;
    if (disconnecting || retryTimer) return;
    console.error(`[db] MongoDB disconnected; retrying in ${RETRY_DELAY_MS / 1000}s`);
    scheduleReconnect();
  });
}

/** Safe one-time backfill for documents created before effectivePrice existed. */
export async function backfillEffectivePrice() {
  try {
    const result = await Product.updateMany(
      { effectivePrice: { $exists: false } },
      [{ $set: { effectivePrice: { $ifNull: ["$discountPrice", "$price"] } } }]
    );
    if (result.modifiedCount) {
      console.log(`[db] Backfilled effectivePrice on ${result.modifiedCount} product(s)`);
    }
  } catch (error) {
    // Never fail boot because of a backfill (e.g. degraded permissions/connection).
    console.warn("[db] effectivePrice backfill skipped:", error instanceof Error ? error.message : String(error));
  }
}

export async function connectDB(): Promise<boolean> {
  if (connected && mongoose.connection.readyState === 1) return true;
  if (connectionAttempt) return connectionAttempt;
  if (mongoose.connection.readyState === 1) {
    connected = true;
    clearRetryTimer();
    console.log(`[db] MongoDB connection restored: ${mongoose.connection.name}`);
    return true;
  }

  mongoose.set("strictQuery", true);
  // Fail fast instead of buffering every query for 10s when the DB is down.
  mongoose.set("bufferCommands", false);
  registerConnectionListeners();

  connectionAttempt = (async () => {
    try {
      await mongoose.connect(env.mongodbUri, { autoIndex: true, serverSelectionTimeoutMS: 8000 });
      connected = true;
      clearRetryTimer();
      console.log(`[db] MongoDB connected: ${mongoose.connection.name}`);
      await backfillEffectivePrice();
      return true;
    } catch (error) {
      connected = false;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[db] MongoDB connection failed: ${message}`);
      console.warn("[db] API will run in degraded mode; database operations may fail.");
      scheduleReconnect();
      return false;
    } finally {
      connectionAttempt = null;
    }
  })();

  return connectionAttempt;
}

export async function disconnectDB(): Promise<void> {
  disconnecting = true;
  clearRetryTimer();
  try {
    await mongoose.disconnect();
  } finally {
    connected = false;
    disconnecting = false;
  }
}

export function getDB() {
  return mongoose.connection;
}
