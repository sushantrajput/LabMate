import express from 'express';
import { loginAdmin, appointmentsAdmin, appointmentCancel, addDoctor, allDoctors, adminDashboard } from '../controllers/adminController.js';
import { changeAvailablity } from '../controllers/doctorController.js';
import authAdmin from '../middleware/authAdmin.js';
import upload from '../middleware/multer.js';
import { databaseMiddleware } from '../config/mongodb.js';

const adminRouter = express.Router();

// Admin login checks configured credentials and signs a token; it does not query MongoDB.
adminRouter.post("/login", loginAdmin);

// Verify the admin token before connecting to MongoDB for admin data/actions.
adminRouter.post("/add-doctor", authAdmin, upload.single('image'), databaseMiddleware, addDoctor);
adminRouter.get("/appointments", authAdmin, databaseMiddleware, appointmentsAdmin);
adminRouter.post("/cancel-appointment", authAdmin, databaseMiddleware, appointmentCancel);
adminRouter.get("/all-doctors", authAdmin, databaseMiddleware, allDoctors);
adminRouter.post("/change-availability", authAdmin, databaseMiddleware, changeAvailablity);
adminRouter.get("/dashboard", authAdmin, databaseMiddleware, adminDashboard);

export default adminRouter;
