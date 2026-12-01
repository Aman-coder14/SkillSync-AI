import { describe, expect, it } from "vitest";
import { resolveApiBaseUrl } from "./api-base-url";

describe("resolveApiBaseUrl", () => {
    it("uses the local API in development when no URL is configured", () => {
        expect(resolveApiBaseUrl(undefined, false)).toBe("http://localhost:5000/api");
    });

    it("rejects a missing API URL in production instead of silently using localhost", () => {
        expect(() => resolveApiBaseUrl(undefined, true)).toThrow(/VITE_API_BASE_URL/);
    });

    it("accepts and normalizes the configured production API URL", () => {
        expect(resolveApiBaseUrl("https://skillsync-ai-vaa3.onrender.com/api/", true))
            .toBe("https://skillsync-ai-vaa3.onrender.com/api");
    });

    it("rejects production URLs that omit /api or use an insecure protocol", () => {
        expect(() => resolveApiBaseUrl("https://skillsync-ai-vaa3.onrender.com", true)).toThrow(/ending in \/api/);
        expect(() => resolveApiBaseUrl("http://skillsync-ai-vaa3.onrender.com/api", true)).toThrow(/HTTPS/);
    });

    it("rejects URL credentials and query parameters", () => {
        expect(() => resolveApiBaseUrl("https://user:password@example.test/api", false)).toThrow(/credential-free/);
        expect(() => resolveApiBaseUrl("https://example.test/api?token=hidden", false)).toThrow(/credential-free/);
    });
});
