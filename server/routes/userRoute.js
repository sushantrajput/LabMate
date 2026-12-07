import express from 'express';
import { loginUser, registerUser, getProfile, updateProfile, bookAppointment, listAppointment, cancelAppointment, paymentRazorpay, verifyRazorpay, paymentStripe, verifyStripe } from '../controllers/userController.js';
import upload from '../middleware/multer.js';
import authUser from '../middleware/authUser.js';
import { databaseMiddleware } from '../config/mongodb.js';

const userRouter = express.Router();

// Authentication endpoints need the database to look up or create accounts.
userRouter.post("/register", databaseMiddleware, registerUser);
userRouter.post("/login", databaseMiddleware, loginUser);

// Verify the token before opening a database connection for protected features.
userRouter.get("/get-profile", authUser, databaseMiddleware, getProfile);
userRouter.post("/update-profile", upload.single('image'), authUser, databaseMiddleware, updateProfile);
userRouter.post("/book-appointment", authUser, databaseMiddleware, bookAppointment);
userRouter.get("/appointments", authUser, databaseMiddleware, listAppointment);
userRouter.post("/cancel-appointment", authUser, databaseMiddleware, cancelAppointment);
userRouter.post("/payment-razorpay", authUser, databaseMiddleware, paymentRazorpay);
userRouter.post("/verifyRazorpay", authUser, databaseMiddleware, verifyRazorpay);
userRouter.post("/payment-stripe", authUser, databaseMiddleware, paymentStripe);
userRouter.post("/verifyStripe", authUser, databaseMiddleware, verifyStripe);

export default userRouter;
