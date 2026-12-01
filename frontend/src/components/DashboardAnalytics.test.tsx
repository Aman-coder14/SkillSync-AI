// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardAnalytics } from "../services/dashboard";
import { DashboardAnalytics as DashboardAnalyticsView } from "./DashboardAnalytics";

const mocks = vi.hoisted(() => ({ getDashboardAnalytics: vi.fn() }));

vi.mock("../services/dashboard", () => ({
    getDashboardAnalytics: mocks.getDashboardAnalytics
}));

vi.mock("../services/auth", () => ({
    getAuthErrorMessage: (error: unknown, fallback: string) =>
        error instanceof Error ? error.message : fallback
}));

const emptyAnalytics: DashboardAnalytics = {
    range: "30d",
    generatedAt: "2026-07-14T12:00:00.000Z",
    resume: { total: 0, parsed: 0, latestProfile: null },
    jobs: {
        total: 0, analyzed: 0, matched: 0, averageCompatibility: null,
        currentMatches: [], compatibilityHistoryAvailable: false
    },
    interviews: {
        total: 0, completed: 0, inProgress: 0, averageScore: null,
        dimensions: { technicalAccuracy: null, relevance: null, depth: null, communication: null },
        trend: [], topics: [], recent: []
    },
    coding: {
        sessions: 0, completedSessions: 0, submissionAttempts: 0, problemsAttempted: 0,
        problemsSolved: 0, accuracy: null, passedTests: 0, totalTests: 0, trend: [], topics: []
    },
    codeReviews: {
        total: 0, bugFindings: 0, securityFindings: 0, performanceFindings: 0,
        severity: { low: 0, medium: 0, high: 0, critical: 0 }, recent: []
    },
    activities: []
};

function renderDashboard() {
    return render(
        <MemoryRouter>
            <DashboardAnalyticsView />
        </MemoryRouter>
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDashboardAnalytics.mockResolvedValue(emptyAnalytics);
});

afterEach(cleanup);

describe("DashboardAnalytics", () => {
    it("shows loading state before analytics load", () => {
        mocks.getDashboardAnalytics.mockReturnValue(new Promise(() => {}));
        renderDashboard();
        expect(screen.getByRole("status").textContent).toContain("Loading your saved progress");
    });

    it("renders explicit empty states without inventing metrics", async () => {
        renderDashboard();
        expect(await screen.findByText("Your resume, interviews and practice activity will appear here.")).toBeTruthy();
        expect(screen.getByText("0 / 0")).toBeTruthy();
        expect(screen.getByText("Historical compatibility trends are unavailable because only each job’s latest match is persisted.")).toBeTruthy();
        expect(screen.getAllByText("More completed activity is needed to show a trend.")).toHaveLength(2);
    });

    it("surfaces API errors and retries on request", async () => {
        mocks.getDashboardAnalytics.mockRejectedValueOnce(new Error("Request unavailable"));
        renderDashboard();

        expect(await screen.findByRole("alert")).toBeTruthy();
        expect(screen.getByText("Request unavailable")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await waitFor(() => expect(mocks.getDashboardAnalytics).toHaveBeenCalledTimes(2));
    });

    it("reloads analytics when the period changes", async () => {
        renderDashboard();
        await screen.findByRole("heading", { name: "Progress & analytics" });

        fireEvent.change(screen.getByLabelText("Analytics period"), { target: { value: "7d" } });
        await waitFor(() => expect(mocks.getDashboardAnalytics).toHaveBeenLastCalledWith("7d"));
    });
});
