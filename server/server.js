import express from "express";
import cors from "cors";
import "dotenv/config";
import mongoose from "mongoose";
import connectCloudinary from "./config/cloudinary.js";
import { databaseMiddleware } from "./config/mongodb.js";
import userRouter from "./routes/userRoute.js";
import doctorRouter from "./routes/doctorRoute.js";
import adminRouter from "./routes/adminRoute.js";

const app = express();
const port = process.env.PORT || 5000;

app.use(express.json());
app.use(cors());

// Database-backed APIs connect to MongoDB only when a request reaches them.
app.use("/api/user", databaseMiddleware, userRouter);
app.use("/api/doctor", databaseMiddleware, doctorRouter);
app.use("/api/admin", databaseMiddleware, adminRouter);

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
