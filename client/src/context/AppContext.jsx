import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import axios from "axios";
import { useLocation } from "react-router-dom";

export const AppContext = createContext();

const DOCTORS_CACHE_KEY = "labmate:doctors:v1";
const DOCTORS_CACHE_TTL_MS = 5 * 60 * 1000;

// The doctor directory is public, so cache it locally to avoid waking the API
// on every page refresh. Stale data can render immediately while a refresh runs.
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

const AppContextProvider = (props) => {
    const currencySymbol = "₹";
    const backendUrl = import.meta.env.VITE_BACKEND_URL;
    const { pathname } = useLocation();

    const [initialDoctorsCache] = useState(readDoctorsCache);
    const [doctors, setDoctors] = useState(initialDoctorsCache.doctors);
    const doctorsRef = useRef(initialDoctorsCache.doctors);
    const doctorsSavedAtRef = useRef(initialDoctorsCache.savedAt);
    const doctorsRequestRef = useRef(null);

    const [token, setToken] = useState(localStorage.getItem("token") || "");
    const [userData, setUserData] = useState(false);
    const [showLogin, setShowLogin] = useState(false);

    // Fetch public doctor data only when the cache is stale or a refresh is forced.
    const getDoctosData = useCallback(async ({ force = false } = {}) => {
        const cacheIsFresh =
            doctorsSavedAtRef.current > 0 &&
            Date.now() - doctorsSavedAtRef.current < DOCTORS_CACHE_TTL_MS;

        if (!force && cacheIsFresh) {
            return doctorsRef.current;
        }

        // Avoid duplicate requests when components ask for the list together.
        if (doctorsRequestRef.current) {
            return doctorsRequestRef.current;
        }

        const request = (async () => {
            try {
                const { data } = await axios.get(backendUrl + "/api/doctor/list");

                if (data.success && Array.isArray(data.doctors)) {
                    const savedAt = Date.now();

                    doctorsRef.current = data.doctors;
                    doctorsSavedAtRef.current = savedAt;
                    setDoctors(data.doctors);

                    try {
                        localStorage.setItem(
                            DOCTORS_CACHE_KEY,
                            JSON.stringify({ doctors: data.doctors, savedAt })
                        );
                    } catch (error) {
                        // The app still works when browser storage is unavailable/full.
                        console.warn("Unable to save the doctors cache:", error);
                    }

                    return data.doctors;
                }

                toast.error(data.message || "Unable to load doctors");
                return doctorsRef.current;
            } catch (error) {
                console.error("Failed to load doctors:", error);
                toast.error(error.response?.data?.message || error.message);
                // Keep displaying the last cached list if the API is temporarily unavailable.
                return doctorsRef.current;
            }
        })();

        doctorsRequestRef.current = request;

        try {
            return await request;
        } finally {
            if (doctorsRequestRef.current === request) {
                doctorsRequestRef.current = null;
            }
        }
    }, [backendUrl]);

    // Fetch the public doctor directory only on pages that actually display it.
    // Other pages (About, Contact, Profile, Appointments, etc.) do not wake the API.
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
            const { data } = await axios.get(backendUrl + "/api/user/get-profile", {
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

    // A saved token is revalidated by requesting the user's profile.
    useEffect(() => {
        if (token) {
            loadUserProfileData();
        } else {
            setUserData(false);
        }
    }, [token, loadUserProfileData]);

    const value = {
        doctors,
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
