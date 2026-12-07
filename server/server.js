import express from "express";
import cors from "cors";
import "dotenv/config";
import mongoose from "mongoose";
import connectCloudinary from "./config/cloudinary.js";
import userRouter from "./routes/userRoute.js";
import doctorRouter from "./routes/doctorRoute.js";
import adminRouter from "./routes/adminRoute.js";
import { stripeWebhook } from "./controllers/paymentController.js";
import { databaseMiddleware } from "./config/mongodb.js";

const app = express();
const port = process.env.PORT || 5000;

app.use(cors());

// Stripe requires the unparsed request body to verify webhook signatures.
// Keep this route before express.json().
app.post(
  "/api/webhooks/stripe",
  express.raw({ type: "application/json" }),
  databaseMiddleware,
  stripeWebhook
);

app.use(express.json());

// Database-backed APIs connect to MongoDB only when a request reaches them.
app.use("/api/user", userRouter);
app.use("/api/doctor", doctorRouter);
app.use("/api/admin", adminRouter);

app.get("/", (req, res) => {
  res.send("API Working");
});

// Health checks must not open a MongoDB connection.
app.get("/health", (req, res) => {
  res.json({
    status: "OK",
    db: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
    uptime: process.uptime(),
  });
});

const startServer = async () => {
  try {
    // This only configures the Cloudinary SDK; it does not make an API request.
    await connectCloudinary();

    app.listen(port, () => {
      console.log(`🚀 Server started on PORT:${port}`);
    });
  } catch (error) {
    console.error("❌ Failed to start server:", error.message);
    process.exit(1);
  }
};

startServer();

process.on("unhandledRejection", (error) => {
  console.error("Unhandled Rejection:", error.message);
  process.exit(1);
});
