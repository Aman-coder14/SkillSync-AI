const LOCAL_API_BASE_URL = "http://localhost:5000/api";

export function resolveApiBaseUrl(configuredBaseUrl: string | undefined, isProduction: boolean): string {
    const value = configuredBaseUrl?.trim();
    if (!value) {
        if (isProduction) {
            throw new Error("VITE_API_BASE_URL must be configured for production.");
        }
        return LOCAL_API_BASE_URL;
    }

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new Error("VITE_API_BASE_URL must be an absolute URL ending in /api.");
    }

    const path = url.pathname.replace(/\/+$/, "");
    if (
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        path !== "/api" ||
        (isProduction && url.protocol !== "https:")
    ) {
        throw new Error("VITE_API_BASE_URL must be a credential-free HTTPS URL ending in /api in production.");
    }

    return `${url.origin}${path}`;
}
