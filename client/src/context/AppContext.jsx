import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import axios from "axios";
import { useLocation } from "react-router-dom";

export const AppContext = createContext();

const DOCTORS_CACHE_KEY = "labmate:doctors:v1";
const DOCTORS_CACHE_TTL_MS = 5 * 60 * 1000;
const DOCTORS_FETCH_ATTEMPTS = 3;
const DOCTORS_RETRY_DELAYS_MS = [800, 1800];

const wait = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds));

// Keep a previously saved directory available even when the API is waking up.
const readDoctorsCache = () => {
    try {
        const cached = JSON.parse(localStorage.getItem(DOCTORS_CACHE_KEY) || "null");

        if (cached && Array.isArray(cached.doctors) && Number.isFinite(cached.savedAt)) {
            return cached;
        }
    } catch (error) {
        console.warn("Unable to read the local doctors cache:", error);
    }

    return { doctors: [], savedAt: 0 };
};

const isRetryableRequestError = (error) => {
    // No HTTP response usually means a transient network failure or cold start.
    if (!error.response) return true;

    // Retry transient gateway, service-unavailable and server errors only.
    return [502, 503, 504].includes(error.response.status);
};

const AppContextProvider = (props) => {
    const currencySymbol = "₹";
    const backendUrl = (import.meta.env.VITE_BACKEND_URL || "").replace(/\/+$/, "");
    const { pathname } = useLocation();

    const [initialDoctorsCache] = useState(readDoctorsCache);
    const [doctors, setDoctors] = useState(initialDoctorsCache.doctors);
    const doctorsRef = useRef(initialDoctorsCache.doctors);
    const doctorsSavedAtRef = useRef(initialDoctorsCache.savedAt);
    const doctorsRequestRef = useRef(null);

    const [doctorsLoading, setDoctorsLoading] = useState(false);
    const [doctorsError, setDoctorsError] = useState(false);

    const [token, setToken] = useState(localStorage.getItem("token") || "");
    const [userData, setUserData] = useState(false);
    const [showLogin, setShowLogin] = useState(false);

    // Public doctor data is fetched only when needed, cached for five minutes,
    // and shared between components so simultaneous consumers make one request.
    const getDoctosData = useCallback(async ({ force = false } = {}) => {
        const cacheIsFresh =
            doctorsSavedAtRef.current > 0 &&
            Date.now() - doctorsSavedAtRef.current < DOCTORS_CACHE_TTL_MS;

        if (!force && cacheIsFresh) {
            setDoctorsError(false);
            return doctorsRef.current;
        }

        if (doctorsRequestRef.current) {
            return doctorsRequestRef.current;
        }

        setDoctorsError(false);
        // Keep showing cached results while refreshing them in the background.
        if (doctorsRef.current.length === 0) {
            setDoctorsLoading(true);
        }

        const request = (async () => {
            let lastError = null;

            for (let attempt = 1; attempt <= DOCTORS_FETCH_ATTEMPTS; attempt += 1) {
                try {
                    if (!backendUrl) {
                        throw new Error("VITE_BACKEND_URL is not configured in the Vercel project.");
                    }

                    const { data } = await axios.get(
                        `${backendUrl}/api/doctor/list`,
                        { timeout: 15000 }
                    );

                    if (!data?.success || !Array.isArray(data.doctors)) {
                        const responseError = new Error(data?.message || "Doctor list request failed.");
                        responseError.response = { status: 503, data };
                        throw responseError;
                    }

                    const savedAt = Date.now();
                    doctorsRef.current = data.doctors;
                    doctorsSavedAtRef.current = savedAt;
                    setDoctors(data.doctors);

                    try {
                        localStorage.setItem(
                            DOCTORS_CACHE_KEY,
                            JSON.stringify({ doctors: data.doctors, savedAt })
                        );
                    } catch (storageError) {
                        // Browser storage can be disabled or full; the live response still works.
                        console.warn("Unable to save the doctors cache:", storageError);
                    }

                    setDoctorsError(false);
                    return data.doctors;
                } catch (error) {
                    lastError = error;

                    if (
                        attempt === DOCTORS_FETCH_ATTEMPTS ||
                        !isRetryableRequestError(error)
                    ) {
                        break;
                    }

                    console.warn(
                        `Doctor directory request failed (attempt ${attempt}/${DOCTORS_FETCH_ATTEMPTS}); retrying.`,
                        error.message
                    );

                    await wait(DOCTORS_RETRY_DELAYS_MS[attempt - 1] || 1800);
                }
            }

            // Keep stale cached doctors visible. Only show a retry state if no
            // usable copy exists; transient errors should not trigger a toast.
            setDoctorsError(doctorsRef.current.length === 0);
            console.warn(
                "Doctor directory is temporarily unavailable; cached data was retained.",
                lastError?.response?.data?.message || lastError?.message
            );

            return doctorsRef.current;
        })();

        doctorsRequestRef.current = request;

        try {
            return await request;
        } finally {
            if (doctorsRequestRef.current === request) {
                doctorsRequestRef.current = null;
            }
            setDoctorsLoading(false);
        }
    }, [backendUrl]);

    // Only pages that display doctor information should request the public list.
    useEffect(() => {
        const needsDoctors =
            pathname === "/" ||
            pathname === "/doctors" ||
            pathname.startsWith("/doctors/") ||
            pathname.startsWith("/appointment/");

        if (needsDoctors) {
            getDoctosData();
        }
    }, [pathname, getDoctosData]);

    const loadUserProfileData = useCallback(async () => {
        if (!token) return;

        try {
            const { data } = await axios.get(`${backendUrl}/api/user/get-profile`, {
                headers: { token },
            });

            if (data.success) {
                setUserData(data.userData);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            console.error("Failed to load user profile:", error);
            toast.error(error.response?.data?.message || error.message);
        }
    }, [backendUrl, token]);

    // Revalidate an existing session without loading other private feature data.
    useEffect(() => {
        if (token) {
            loadUserProfileData();
        } else {
            setUserData(false);
        }
    }, [token, loadUserProfileData]);

    const value = {
        doctors,
        doctorsLoading,
        doctorsError,
        getDoctosData,
        currencySymbol,
        backendUrl,
        token,
        setToken,
        userData,
        setUserData,
        loadUserProfileData,
        showLogin,
        setShowLogin,
    };

    return (
        <AppContext.Provider value={value}>
            {props.children}
        </AppContext.Provider>
    );
};

export default AppContextProvider;
