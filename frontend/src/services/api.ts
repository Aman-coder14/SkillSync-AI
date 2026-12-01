import axios from "axios";
import { getStoredToken } from "./token";
import { resolveApiBaseUrl } from "./api-base-url";

const api = axios.create({
    baseURL: resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL, import.meta.env.PROD)
});

api.interceptors.request.use((config) => {
    const token = getStoredToken();
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
});

export default api;
