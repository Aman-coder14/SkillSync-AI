// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InterviewReportResponse } from "../services/interviews";
import { InterviewReportPage } from "./InterviewReportPage";

const mocks = vi.hoisted(() => ({
    getInterviewReport: vi.fn()
}));

vi.mock("../services/interviews", () => ({
    getInterviewReport: mocks.getInterviewReport
}));

const interviewId = "11111111-1111-4111-8111-111111111111";

function createReport(overrides: Partial<InterviewReportResponse> = {}): InterviewReportResponse {
    return {
        interview: { id: interviewId, status: "completed", completed_at: "2026-11-05T12:00:00.000Z" },
        report: {
            overallScore: 84,
            overallSummary: "Strong practical experience.",
            topicPerformance: [{
                topic: "System design",
                score: 84,
                strengths: ["Clear trade-off analysis."],
                weaknesses: ["Could quantify scale."]
            }],
            strengths: ["Explains decisions clearly."],
            weaknesses: ["Add more metrics."],
            evidence: ["Described production ownership."],
            claimVerification: [{
                claim: "Led a migration",
                status: "supported",
                evidence: "Explained migration planning and rollout."
            }],
            recommendations: ["Include measurable outcomes."],
            finalVerdict: "Strong fit."
        },
        plan: {
            summary: "Assess engineering readiness.",
            objectives: [],
            topics: []
        },
        state: {
            currentTopic: null,
            difficulty: "intermediate",
            questionsAsked: 1,
            questionsAnswered: 1,
            progress: 100,
            nextAction: { type: "continue", topicId: null, reason: "Completed." }
        },
        performance: {
            overallScore: 84,
            dimensions: { technicalAccuracy: 84, relevance: 84, depth: 84, communication: 84 },
            answeredQuestions: 1,
            totalQuestions: 1
        },
        topicAssessments: [],
        questionEvaluations: [],
        ...overrides
    };
}

function apiError(status: number, message: string): Error {
    return Object.assign(new Error(message), {
        isAxiosError: true,
        response: { status, data: { error: message } }
    });
}

function renderReportPage() {
    return render(
        <MemoryRouter initialEntries={[`/interviews/${interviewId}/report`]}>
            <Routes>
                <Route path="/interviews/:id/report" element={<InterviewReportPage />} />
            </Routes>
        </MemoryRouter>
    );
}

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(cleanup);

describe("InterviewReportPage", () => {
    it("renders a completed report using the existing report response format", async () => {
        mocks.getInterviewReport.mockResolvedValue(createReport());

        renderReportPage();

        expect(await screen.findByText("Strong fit.")).toBeTruthy();
        expect(screen.getByText("System design")).toBeTruthy();
        expect(screen.getByText("Explains decisions clearly.")).toBeTruthy();
        expect(screen.getByText("Led a migration")).toBeTruthy();
        expect(screen.getByText(`Completed ${new Date("2026-11-05T12:00:00.000Z").toLocaleString()}`)).toBeTruthy();
        expect(mocks.getInterviewReport).toHaveBeenCalledWith(interviewId);
    });

    it("explains that incomplete interviews do not have a final report", async () => {
        mocks.getInterviewReport.mockRejectedValue(apiError(409, "Interview is not complete yet"));

        renderReportPage();

        expect(await screen.findByRole("heading", { name: "Interview incomplete" })).toBeTruthy();
        expect(screen.getByText(/Finish all planned topics before viewing its final report/)).toBeTruthy();
        expect(screen.queryByText("Strong fit.")).toBeNull();
    });

    it("shows a retry action after report API failure and loads the report on retry", async () => {
        mocks.getInterviewReport
            .mockRejectedValueOnce(apiError(503, "Report generation unavailable"))
            .mockResolvedValueOnce(createReport());

        renderReportPage();

        expect(await screen.findByRole("heading", { name: "Report unavailable" })).toBeTruthy();
        screen.getByRole("button", { name: "Try again" }).click();

        expect(await screen.findByText("Strong fit.")).toBeTruthy();
        expect(mocks.getInterviewReport).toHaveBeenCalledTimes(2);
    });

    it("denies reports rejected by the authenticated ownership check", async () => {
        mocks.getInterviewReport.mockRejectedValue(apiError(403, "Forbidden"));

        renderReportPage();

        expect(await screen.findByRole("heading", { name: "Access denied" })).toBeTruthy();
        expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
        expect(screen.queryByText("Strong fit.")).toBeNull();
    });

    it("renders explicit empty states for a valid report without topic findings", async () => {
        const report = createReport();
        report.report.topicPerformance = [];
        report.report.strengths = [];

        mocks.getInterviewReport.mockResolvedValue(report);
        renderReportPage();

        await waitFor(() => expect(screen.getByText("No topic performance was included in this report.")).toBeTruthy());
        expect(screen.getByText("No strengths were recorded.")).toBeTruthy();
    });
});
