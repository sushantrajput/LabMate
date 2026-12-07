import { createHmac, timingSafeEqual } from "node:crypto";
import stripe from "stripe";
import Razorpay from "razorpay";
import appointmentModel from "../models/appointmentModel.js";

let stripeClient;
let razorpayClient;

const getStripe = () => {
    if (!process.env.STRIPE_SECRET_KEY) throw new Error("Stripe is not configured.");
    return stripeClient ||= new stripe(process.env.STRIPE_SECRET_KEY);
};

const getRazorpay = () => {
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
        throw new Error("Razorpay is not configured.");
    }
    return razorpayClient ||= new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
};

const currency = () => (process.env.CURRENCY || "INR").toUpperCase();
const toSubunits = (amount) => Math.round(Number(amount) * 100);
const fail = (res, status, message) => res.status(status).json({ success: false, message });

const isValidRazorpaySignature = (orderId, paymentId, signature) => {
    if (
        typeof orderId !== "string" ||
        typeof paymentId !== "string" ||
        typeof signature !== "string" ||
        !/^[a-f0-9]{64}$/i.test(signature)
    ) return false;

    const expected = createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
        .update(`${orderId}|${paymentId}`)
        .digest();
    const received = Buffer.from(signature, "hex");

    return received.length === expected.length && timingSafeEqual(received, expected);
};

const isValidStripeSession = (session, appointment) =>
    session.status === "complete" &&
    session.payment_status === "paid" &&
    session.metadata?.appointmentId === String(appointment._id) &&
    session.metadata?.userId === String(appointment.userId) &&
    session.client_reference_id === String(appointment.userId) &&
    session.amount_total === toSubunits(appointment.amount) &&
    session.currency === currency().toLowerCase();

const markStripeAppointmentPaid = async (session) => {
    const appointmentId = session.metadata?.appointmentId;
    const userId = session.metadata?.userId;
    if (!appointmentId || !userId) return false;

    const appointment = await appointmentModel.findOne({
        _id: appointmentId,
        userId,
        stripeSessionId: session.id,
    });

    if (!appointment || !isValidStripeSession(session, appointment)) return false;

    if (appointment.payment) {
        return appointment.paymentProvider === "stripe" &&
            appointment.stripeSessionId === session.id;
    }

    const updated = await appointmentModel.findOneAndUpdate(
        { _id: appointment._id, userId, stripeSessionId: session.id, payment: false },
        { $set: { payment: true, paymentProvider: "stripe" } },
        { new: true }
    );

    if (updated) return true;

    const latest = await appointmentModel.findOne({ _id: appointment._id, userId });
    return latest?.payment === true &&
        latest.paymentProvider === "stripe" &&
        latest.stripeSessionId === session.id;
};

const paymentRazorpay = async (req, res) => {
    try {
        const { appointmentId, userId } = req.body;
        const appointment = await appointmentModel.findOne({ _id: appointmentId, userId });

        if (!appointment || appointment.cancelled) return fail(res, 404, "Appointment not found or cancelled.");
        if (appointment.payment) return fail(res, 409, "This appointment has already been paid.");

        const amount = toSubunits(appointment.amount);
        if (!Number.isSafeInteger(amount) || amount <= 0) return fail(res, 400, "Invalid appointment amount.");

        const razorpay = getRazorpay();

        if (appointment.razorpayOrderId) {
            try {
                const existingOrder = await razorpay.orders.fetch(appointment.razorpayOrderId);
                if (["created", "attempted"].includes(existingOrder.status)) {
                    return res.json({ success: true, order: existingOrder });
                }
                if (
                    existingOrder.status === "paid" &&
                    existingOrder.amount_paid === amount &&
                    existingOrder.currency === currency()
                ) {
                    await appointmentModel.findOneAndUpdate(
                        { _id: appointment._id, userId, payment: false },
                        { $set: { payment: true, paymentProvider: "razorpay" } }
                    );
                    return fail(res, 409, "Payment is already received. Refresh your appointments.");
                }
            } catch (error) {
                console.warn("Unable to reuse the previous Razorpay order:", error.message);
            }
        }

        const order = await razorpay.orders.create({
            amount,
            currency: currency(),
            receipt: String(appointment._id),
            notes: { appointmentId: String(appointment._id), userId: String(userId) },
        });

        const saved = await appointmentModel.findOneAndUpdate(
            { _id: appointment._id, userId, payment: false, cancelled: false },
            { $set: { razorpayOrderId: order.id } },
            { new: true }
        );

        if (!saved) return fail(res, 409, "Appointment is no longer available for payment.");
        return res.json({ success: true, order });
    } catch (error) {
        console.error("Razorpay order creation failed:", error.message);
        return fail(res, 502, "Unable to start Razorpay payment. Please try again.");
    }
};

const verifyRazorpay = async (req, res) => {
    try {
        const {
            razorpay_order_id: orderId,
            razorpay_payment_id: paymentId,
            razorpay_signature: signature,
            userId,
        } = req.body;

        if (!orderId || !paymentId || !signature) {
            return fail(res, 400, "Missing Razorpay payment verification details.");
        }

        const appointment = await appointmentModel.findOne({ userId, razorpayOrderId: orderId });
        if (!appointment) return fail(res, 404, "Payment order not found for this account.");

        if (!isValidRazorpaySignature(appointment.razorpayOrderId, paymentId, signature)) {
            return fail(res, 400, "Razorpay payment signature is invalid.");
        }

        const payment = await getRazorpay().payments.fetch(paymentId);
        if (
            payment.order_id !== appointment.razorpayOrderId ||
            payment.status !== "captured" ||
            payment.amount !== toSubunits(appointment.amount) ||
            payment.currency !== currency()
        ) {
            return fail(res, 409, "Razorpay has not confirmed the expected captured payment.");
        }

        if (appointment.payment) {
            const samePayment = appointment.paymentProvider === "razorpay" &&
                appointment.razorpayPaymentId === paymentId;
            return samePayment
                ? res.json({ success: true, message: "Payment already verified." })
                : fail(res, 409, "This appointment has already been paid through another transaction.");
        }

        const updated = await appointmentModel.findOneAndUpdate(
            { _id: appointment._id, userId, razorpayOrderId: orderId, payment: false },
            {
                $set: {
                    payment: true,
                    paymentProvider: "razorpay",
                    razorpayPaymentId: paymentId,
                },
            },
            { new: true }
        );

        if (!updated) {
            const latest = await appointmentModel.findById(appointment._id);
            if (
                latest?.payment &&
                latest.paymentProvider === "razorpay" &&
                latest.razorpayPaymentId === paymentId
            ) return res.json({ success: true, message: "Payment already verified." });

            return fail(res, 409, "Appointment payment state changed. Refresh and try again.");
        }

        return res.json({ success: true, message: "Payment Successful" });
    } catch (error) {
        console.error("Razorpay payment verification failed:", error.message);
        return fail(res, 502, "Unable to verify Razorpay payment. Please try again.");
    }
};

const paymentStripe = async (req, res) => {
    try {
        const { appointmentId, userId } = req.body;
        const appointment = await appointmentModel.findOne({ _id: appointmentId, userId });

        if (!appointment || appointment.cancelled) return fail(res, 404, "Appointment not found or cancelled.");
        if (appointment.payment) return fail(res, 409, "This appointment has already been paid.");

        const requestOrigin = req.get("origin");
        const configuredOrigins = process.env.FRONTEND_URLS ||
            "https://lab-mate-amber.vercel.app,https://lab-mate-sushants-projects-18701aca.vercel.app,https://lab-mate-git-main-sushants-projects-18701aca.vercel.app";
        const allowedOrigins = configuredOrigins.split(",").map((value) => value.trim().replace(/\/$/, ""));

        if (!requestOrigin || !allowedOrigins.includes(requestOrigin.replace(/\/$/, ""))) {
            return fail(res, 403, "This frontend is not allowed to start a payment.");
        }

        const stripeApi = getStripe();

        if (appointment.stripeSessionId) {
            try {
                const existing = await stripeApi.checkout.sessions.retrieve(appointment.stripeSessionId);
                if (existing.status === "open" && existing.url) {
                    return res.json({ success: true, session_url: existing.url });
                }
                if (existing.status === "complete" && existing.payment_status === "paid") {
                    await markStripeAppointmentPaid(existing);
                    return fail(res, 409, "Payment is already received. Refresh your appointments.");
                }
            } catch (error) {
                console.warn("Unable to reuse the previous Stripe session:", error.message);
            }
        }

        const amount = toSubunits(appointment.amount);
        if (!Number.isSafeInteger(amount) || amount <= 0) return fail(res, 400, "Invalid appointment amount.");

        const session = await stripeApi.checkout.sessions.create({
            success_url: `${requestOrigin}/verify?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${requestOrigin}/verify?cancelled=true`,
            client_reference_id: String(userId),
            metadata: {
                appointmentId: String(appointment._id),
                userId: String(userId),
            },
            payment_intent_data: {
                metadata: {
                    appointmentId: String(appointment._id),
                    userId: String(userId),
                },
            },
            line_items: [{
                price_data: {
                    currency: currency().toLowerCase(),
                    product_data: { name: "Appointment Fees" },
                    unit_amount: amount,
                },
                quantity: 1,
            }],
            mode: "payment",
        });

        const saved = await appointmentModel.findOneAndUpdate(
            { _id: appointment._id, userId, payment: false, cancelled: false },
            { $set: { stripeSessionId: session.id } },
            { new: true }
        );

        if (!saved) {
            if (session.status === "open") await stripeApi.checkout.sessions.expire(session.id);
            return fail(res, 409, "Appointment is no longer available for payment.");
        }

        return res.json({ success: true, session_url: session.url });
    } catch (error) {
        console.error("Stripe Checkout creation failed:", error.message);
        return fail(res, 502, "Unable to start Stripe payment. Please try again.");
    }
};

const verifyStripe = async (req, res) => {
    try {
        const { sessionId, userId } = req.body;
        if (typeof sessionId !== "string" || !sessionId.startsWith("cs_")) {
            return fail(res, 400, "A valid Stripe Checkout Session ID is required.");
        }

        const appointment = await appointmentModel.findOne({ userId, stripeSessionId: sessionId });
        if (!appointment) return fail(res, 404, "Stripe session not found for this account.");

        const session = await getStripe().checkout.sessions.retrieve(sessionId);
        if (!isValidStripeSession(session, appointment)) {
            return fail(res, 409, "Stripe has not confirmed this appointment payment.");
        }

        if (!await markStripeAppointmentPaid(session)) {
            return fail(res, 409, "Payment could not be matched to this appointment.");
        }

        return res.json({ success: true, message: "Payment Successful" });
    } catch (error) {
        console.error("Stripe payment verification failed:", error.message);
        return fail(res, 502, "Unable to verify Stripe payment. Please try again.");
    }
};

const stripeWebhook = async (req, res) => {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
        return res.status(503).json({ received: false, message: "Stripe webhook is not configured." });
    }

    let event;
    try {
        event = getStripe().webhooks.constructEvent(
            req.body,
            req.headers["stripe-signature"],
            webhookSecret
        );
    } catch (error) {
        console.error("Invalid Stripe webhook signature:", error.message);
        return res.status(400).json({ received: false });
    }

    if (
        event.type !== "checkout.session.completed" &&
        event.type !== "checkout.session.async_payment_succeeded"
    ) return res.json({ received: true });

    try {
        const session = event.data.object;
        if (session.payment_status === "paid") {
            const verified = await markStripeAppointmentPaid(session);
            if (!verified) {
                console.error("Stripe webhook did not match a pending LabMate appointment:", session.id);
            }
        }
        return res.json({ received: true });
    } catch (error) {
        console.error("Stripe webhook processing failed:", error.message);
        return res.status(500).json({ received: false });
    }
};

export { paymentRazorpay, verifyRazorpay, paymentStripe, verifyStripe, stripeWebhook };
