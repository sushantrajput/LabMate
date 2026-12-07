import axios from 'axios';
import React, { useContext, useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AppContext } from '../context/AppContext';
import { toast } from 'react-toastify';

const Verify = () => {
    const [searchParams] = useSearchParams();
    const sessionId = searchParams.get("session_id");
    const cancelled = searchParams.get("cancelled") === "true";
    const { backendUrl, token } = useContext(AppContext);
    const navigate = useNavigate();
    const verificationStarted = useRef(false);

    useEffect(() => {
        if (verificationStarted.current || !token) return;
        verificationStarted.current = true;

        if (cancelled) {
            toast.info("Payment was cancelled. You can retry from your appointments.");
            navigate("/my-appointments", { replace: true });
            return;
        }

        if (!sessionId) {
            toast.error("No Stripe payment session was provided. Payment has not been marked as successful.");
            navigate("/my-appointments", { replace: true });
            return;
        }

        const verifyStripe = async () => {
            try {
                const { data } = await axios.post(
                    `${backendUrl}/api/user/verifyStripe`,
                    { sessionId },
                    { headers: { token } }
                );
                if (data.success) {
                    toast.success(data.message);
                } else {
                    toast.error(data.message || "Payment could not be verified.");
                }
            } catch (error) {
                toast.error(error.response?.data?.message || "Unable to verify payment. Please retry from your appointments.");
                console.error("Stripe verification request failed:", error);
            } finally {
                navigate("/my-appointments", { replace: true });
            }
        };

        verifyStripe();
    }, [backendUrl, cancelled, navigate, sessionId, token]);

    return (
        <div className='min-h-[60vh] flex items-center justify-center'>
            <div className="w-20 h-20 border-4 border-gray-300 border-t-4 border-t-primary rounded-full animate-spin"></div>
        </div>
    );
};

export default Verify;
