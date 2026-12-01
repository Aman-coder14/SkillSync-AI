// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
    CodingInterviewSession,
    CodingProblemOption
} from "../services/codingInterviews";
import { CodingInterviewPage } from "./CodingInterviewPage";

const mocks = vi.hoisted(() => ({
    listCodingProblems: vi.fn(),
    createCodingInterview: vi.fn(),
    getCodingInterview: vi.fn(),
    logout: vi.fn()
}));

vi.mock("../services/codingInterviews", () => ({
    listCodingProblems: mocks.listCodingProblems,
    createCodingInterview: mocks.createCodingInterview,
    getCodingInterview: mocks.getCodingInterview
}));

vi.mock("../context/AuthContext", () => ({
    useAuth: () => ({
        user: { id: "user-1", name: "Candidate", email: "candidate@example.test" },
        logout: mocks.logout
    })
}));

vi.mock("../services/auth", () => ({
    getAuthErrorMessage: (error: unknown, fallback: string) =>
        error instanceof Error ? error.message : fallback
}));

const problems: CodingProblemOption[] = [
    {
        id: "problem-1",
        title: "Array Pair",
        description: "Find a pair in a list.",
        constraints: ["At least one value."],
        topic: "arrays",
        difficulty: "introductory",
        supportedLanguages: ["cpp", "java", "python"],
        starterCode: {},
        version: 1
    },
    {
        id: "problem-2",
        title: "Graph Walk",
        description: "Visit graph nodes.",
        constraints: ["A finite graph."],
        topic: "graphs",
        difficulty: "intermediate",
        supportedLanguages: ["cpp", "java", "python"],
        starterCode: {},
        version: 1
    }
];

const session: CodingInterviewSession = {
    id: "session-1",
    status: "in_progress",
    topic: "arrays",
    startingDifficulty: "introductory",
    currentDifficulty: "introductory",
    language: "python",
    plan: {
        plannedProblems: [
            { problemId: "problem-1", topic: "arrays", difficulty: "introductory", sequence: 1, required: true },
            { problemId: "problem-2", topic: "graphs", difficulty: "intermediate", sequence: 2, required: true },
            { problemId: "problem-3", topic: "arrays", difficulty: "intermediate", sequence: 3, required: true }
        ]
    },
    progress: {
        requiredProblemCount: 3,
        terminalProblemCount: 0,
        passedProblemCount: 0,
        percentage: 0
    },
    currentProblem: null,
    completedAt: null
};

function renderPage() {
    return render(
        <MemoryRouter initialEntries={["/coding-interview"]}>
            <Routes>
                <Route path="/coding-interview" element={<CodingInterviewPage />} />
                <Route path="/coding-interview/:id" element={<p>Coding workspace ready</p>} />
            </Routes>
        </MemoryRouter>
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.listCodingProblems.mockResolvedValue(problems);
});

afterEach(cleanup);

describe("CodingInterviewPage", () => {
    it("loads available problems and presents the setup controls", async () => {
        renderPage();

        expect(await screen.findByRole("heading", { name: "Set up your coding interview" })).toBeTruthy();
        expect(mocks.listCodingProblems).toHaveBeenCalledOnce();
        expect(screen.getByLabelText("Topic")).toBeTruthy();
        expect(screen.getByLabelText("Starting difficulty")).toBeTruthy();
        expect(screen.getByRole("group", { name: "Programming language" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Start Coding Interview" })).toBeTruthy();
    });

    it("shows loading state while the problem bank request is pending", async () => {
        let resolveProblems!: (items: CodingProblemOption[]) => void;
        mocks.listCodingProblems.mockReturnValue(new Promise<CodingProblemOption[]>((resolve) => {
            resolveProblems = resolve;
        }));
        renderPage();

        expect(screen.getByRole("status").textContent).toContain("Loading available topics");
        resolveProblems(problems);
        expect(await screen.findByLabelText("Topic")).toBeTruthy();
    });

    it("handles an empty problem bank", async () => {
        mocks.listCodingProblems.mockResolvedValue([]);
        renderPage();

        expect(await screen.findByRole("heading", { name: "Problem bank is being prepared" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    });

    it("creates an interview with the selected settings and an idempotency key", async () => {
        mocks.createCodingInterview.mockResolvedValue({ interview: session, reused: false });
        renderPage();

        await screen.findByLabelText("Topic");
        fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "graphs" } });
        fireEvent.change(screen.getByLabelText("Starting difficulty"), { target: { value: "intermediate" } });
        fireEvent.click(screen.getByLabelText("C++"));
        fireEvent.click(screen.getByRole("button", { name: "Start Coding Interview" }));

        expect(await screen.findByText("Coding workspace ready")).toBeTruthy();
        expect(mocks.createCodingInterview).toHaveBeenCalledWith(
            { topic: "graphs", difficulty: "intermediate", language: "cpp" },
            expect.stringMatching(/^[a-f0-9]{48}$/)
        );
    });

    it("requires a valid problem selection before allowing session creation", async () => {
        mocks.listCodingProblems.mockResolvedValue([]);
        renderPage();

        await screen.findByRole("heading", { name: "Problem bank is being prepared" });
        expect(screen.queryByRole("button", { name: "Start Coding Interview" })).toBeNull();
        expect(mocks.createCodingInterview).not.toHaveBeenCalled();
    });

    it("supports loading retry after an API error", async () => {
        mocks.listCodingProblems
            .mockRejectedValueOnce(new Error("Problem service unavailable"))
            .mockResolvedValueOnce(problems);
        renderPage();

        expect(await screen.findByText("Problem service unavailable")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Retry loading topics" }));
        expect(await screen.findByLabelText("Topic")).toBeTruthy();
        expect(mocks.listCodingProblems).toHaveBeenCalledTimes(2);
    });

    it("reuses the same idempotency key when retrying a failed creation", async () => {
        mocks.createCodingInterview
            .mockRejectedValueOnce(new Error("Request timed out"))
            .mockResolvedValueOnce({ interview: session, reused: true });
        renderPage();

        await screen.findByLabelText("Topic");
        fireEvent.click(screen.getByRole("button", { name: "Start Coding Interview" }));
        expect(await screen.findByText("Request timed out")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Retry start request" }));

        expect(await screen.findByText("Coding workspace ready")).toBeTruthy();
        const firstKey = mocks.createCodingInterview.mock.calls[0][1];
        const retryKey = mocks.createCodingInterview.mock.calls[1][1];
        expect(retryKey).toBe(firstKey);
    });

    it("uses a new key after settings change following a failed request", async () => {
        mocks.createCodingInterview
            .mockRejectedValueOnce(new Error("Request timed out"))
            .mockResolvedValueOnce({ interview: session, reused: false });
        renderPage();

        await screen.findByLabelText("Topic");
        fireEvent.click(screen.getByRole("button", { name: "Start Coding Interview" }));
        await screen.findByText("Request timed out");
        fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "graphs" } });
        fireEvent.click(screen.getByRole("button", { name: "Start Coding Interview" }));
        expect(await screen.findByText("Coding workspace ready")).toBeTruthy();

        await waitFor(() => expect(mocks.createCodingInterview).toHaveBeenCalledTimes(2));
        expect(mocks.createCodingInterview.mock.calls[1][1]).not.toBe(mocks.createCodingInterview.mock.calls[0][1]);
    });
});
