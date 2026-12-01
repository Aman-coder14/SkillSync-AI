// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { AuthProvider, useAuth } from "./AuthContext";
import type { AuthUser } from "../services/auth";
import { getCurrentUser } from "../services/auth";

vi.mock("../services/auth", () => ({
    getCurrentUser: vi.fn(),
    loginUser: vi.fn(),
    registerUser: vi.fn(),
    getAuthErrorMessage: (_error: unknown, fallback: string) => fallback
}));

const user: AuthUser = {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Test User",
    email: "test@example.com"
};

function AuthStatusProbe() {
    const { user: currentUser, status, logout } = useAuth();
    return (
        <div>
            <span>{`${status}:${currentUser?.email ?? ""}`}</span>
            <button type="button" onClick={logout}>Sign out</button>
        </div>
    );
}

describe("authentication session", () => {
    afterEach(cleanup);

    beforeEach(() => {
        window.sessionStorage.clear();
        vi.clearAllMocks();
    });

    it("restores the authenticated user and clears the token on logout", async () => {
        window.sessionStorage.setItem("skillsync.authToken", "test-token");
        vi.mocked(getCurrentUser).mockResolvedValue(user);

        render(
            <AuthProvider>
                <AuthStatusProbe />
            </AuthProvider>
        );

        expect(await screen.findByText("authenticated:test@example.com")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

        await waitFor(() => {
            expect(screen.getByText("unauthenticated:")).toBeTruthy();
            expect(window.sessionStorage.getItem("skillsync.authToken")).toBeNull();
        });
    });

    it("redirects unauthenticated users away from protected routes", async () => {
        render(
            <AuthProvider>
                <MemoryRouter initialEntries={["/dashboard"]}>
                    <App />
                </MemoryRouter>
            </AuthProvider>
        );

        expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
    });
});
