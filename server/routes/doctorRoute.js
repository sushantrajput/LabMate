import express from 'express';
import { loginDoctor, appointmentsDoctor, appointmentCancel, doctorList, changeAvailablity, appointmentComplete, doctorDashboard, doctorProfile, updateDoctorProfile } from '../controllers/doctorController.js';
import authDoctor from '../middleware/authDoctor.js';
import { databaseMiddleware } from '../config/mongodb.js';

const doctorRouter = express.Router();

// Public doctor listing remains available before login.
doctorRouter.post("/login", databaseMiddleware, loginDoctor);
doctorRouter.get("/list", databaseMiddleware, doctorList);

// Verify doctor credentials before connecting for protected operations.
doctorRouter.post("/cancel-appointment", authDoctor, databaseMiddleware, appointmentCancel);
doctorRouter.get("/appointments", authDoctor, databaseMiddleware, appointmentsDoctor);
doctorRouter.post("/change-availability", authDoctor, databaseMiddleware, changeAvailablity);
doctorRouter.post("/complete-appointment", authDoctor, databaseMiddleware, appointmentComplete);
doctorRouter.get("/dashboard", authDoctor, databaseMiddleware, doctorDashboard);
doctorRouter.get("/profile", authDoctor, databaseMiddleware, doctorProfile);
doctorRouter.post("/update-profile", authDoctor, databaseMiddleware, updateDoctorProfile);

export default doctorRouter;
