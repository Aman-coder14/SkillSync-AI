const LOCAL_FRONTEND_ORIGIN = "http://localhost:5173";

export function getAllowedFrontendOrigins(
    configuredFrontendUrl: string | undefined,
    isProduction = false
): Set<string> {
    const origin = configuredFrontendUrl?.trim() || (isProduction ? "" : LOCAL_FRONTEND_ORIGIN);
    if (!origin) {
        throw new Error("FRONTEND_URL must be configured in production");
    }

    let frontendUrl: URL;
    try {
        frontendUrl = new URL(origin);
    } catch {
        throw new Error("FRONTEND_URL must be a valid origin");
    }

    if (
        !["http:", "https:"].includes(frontendUrl.protocol) ||
        frontendUrl.username ||
        frontendUrl.password ||
        frontendUrl.pathname !== "/" ||
        frontendUrl.search ||
        frontendUrl.hash
    ) {
        throw new Error("FRONTEND_URL must be a valid origin");
    }

    const allowedOrigins = new Set([frontendUrl.origin]);
    if (frontendUrl.hostname === "localhost" || frontendUrl.hostname === "127.0.0.1") {
        for (const hostname of ["localhost", "127.0.0.1"]) {
            const localUrl = new URL(frontendUrl);
            localUrl.hostname = hostname;
            allowedOrigins.add(localUrl.origin);
        }
    }

    return allowedOrigins;
}
