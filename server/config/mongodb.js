import mongoose from "mongoose";

const IDLE_DISCONNECT_MS = Number(process.env.MONGODB_IDLE_DISCONNECT_MS) > 0
  ? Number(process.env.MONGODB_IDLE_DISCONNECT_MS)
  : 60_000;

let connectionPromise = null;
let disconnectPromise = null;
let idleDisconnectTimer = null;
let activeDatabaseRequests = 0;

const clearIdleDisconnectTimer = () => {
  if (idleDisconnectTimer) {
    clearTimeout(idleDisconnectTimer);
    idleDisconnectTimer = null;
  }
};

const scheduleIdleDisconnect = () => {
  clearIdleDisconnectTimer();

  if (activeDatabaseRequests > 0 || mongoose.connection.readyState !== 1) {
    return;
  }

  idleDisconnectTimer = setTimeout(async () => {
    idleDisconnectTimer = null;

    // A request may have arrived while the timer was waiting.
    if (activeDatabaseRequests > 0 || mongoose.connection.readyState !== 1) {
      return;
    }

    try {
      disconnectPromise = mongoose.disconnect();
      await disconnectPromise;
      console.log("🔌 MongoDB disconnected after the idle timeout");
    } catch (error) {
      console.error("❌ Failed to close the idle MongoDB connection:", error.message);
    } finally {
      disconnectPromise = null;
    }
  }, IDLE_DISCONNECT_MS);

  // The timer should not keep the Node process alive by itself.
  idleDisconnectTimer.unref?.();
};

mongoose.connection.on("error", (error) => {
  console.error("❌ MongoDB connection error:", error.message);
});

/**
 * Connect only when an API request needs MongoDB.
 * Concurrent requests share the same connection attempt.
 */
export const connectDB = async () => {
  clearIdleDisconnectTimer();

  // Do not attempt to reconnect until an in-progress disconnect has completed.
  if (disconnectPromise) {
    await disconnectPromise;
  }

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is not configured.");
  }

  if (!connectionPromise) {
    connectionPromise = mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 8_000,
      socketTimeoutMS: 45_000,
      family: 4,
      maxPoolSize: 5,
      minPoolSize: 0,
      maxIdleTimeMS: 30_000,
    })
      .then(() => {
        console.log("✅ Database connected successfully");

        // Handles a client disconnecting while MongoDB was still connecting.
        if (activeDatabaseRequests === 0) {
          scheduleIdleDisconnect();
        }

        return mongoose.connection;
      })
      .finally(() => {
        connectionPromise = null;
      });
  }

  return connectionPromise;
};

/**
 * Apply this middleware only to routes that use MongoDB.
 * Keep the connection open while requests are in flight, then close it
 * after a short idle period so Railway Serverless can put the service to sleep.
 */
export const databaseMiddleware = async (req, res, next) => {
  activeDatabaseRequests += 1;
  clearIdleDisconnectTimer();

  let released = false;

  const releaseRequest = () => {
    if (released) return;
    released = true;

    activeDatabaseRequests = Math.max(0, activeDatabaseRequests - 1);

    if (activeDatabaseRequests === 0) {
      scheduleIdleDisconnect();
    }
  };

  res.once("finish", releaseRequest);
  res.once("close", releaseRequest);

  try {
    await connectDB();
    next();
  } catch (error) {
    console.error("❌ Database unavailable for API request:", error.message);
    releaseRequest();

    if (!res.headersSent) {
      res.status(503).json({
        success: false,
        message: "Database is temporarily unavailable. Please try again.",
      });
    }
  }
};

export default connectDB;
