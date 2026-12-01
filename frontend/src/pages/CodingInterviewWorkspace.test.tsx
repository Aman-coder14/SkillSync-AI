// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CodingExecutionJob, CodingInterviewSession, CodingProblemOption } from "../services/codingInterviews";
import { CodingInterviewWorkspace } from "./CodingInterviewWorkspace";

const mocks = vi.hoisted(() => ({
    getCodingInterview: vi.fn(),
    getCodingExecutionJob: vi.fn(),
    createCodingExecution: vi.fn(),
    logout: vi.fn()
}));

vi.mock("../services/codingInterviews", () => ({
    getCodingInterview: mocks.getCodingInterview,
    getCodingExecutionJob: mocks.getCodingExecutionJob,
    createCodingExecution: mocks.createCodingExecution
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

vi.mock("../monacoSetup", () => ({}));

vi.mock("@monaco-editor/react", async () => {
    const React = await import("react");
    return {
        default: (props: {
            language: string;
            value: string;
            onChange?: (value: string) => void;
        }) => React.createElement("textarea", {
            "aria-label": "Source code editor",
            "data-editor-language": props.language,
            value: props.value,
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => props.onChange?.(event.target.value)
        })
    };
});

const problem: CodingProblemOption = {
    id: "problem-1",
    title: "Pair Sum Indices",
    description: "Print the zero-based indices of a pair of values that sum to the target.",
    constraints: ["2 <= n <= 100000", "Values are signed integers."],
    topic: "arrays",
    difficulty: "introductory",
    supportedLanguages: ["cpp", "java", "python"],
    starterCode: {
        cpp: "#include <iostream>\nint main() {}",
        java: "public class Main { public static void main(String[] args) {} }",
        python: "def solve():\n    pass"
    },
    examples: [{
        name: "Pair in the middle",
        input: "4 9\n2 7 11 15",
        output: "0 1"
    }],
    version: 1
};

const session: CodingInterviewSession = {
    id: "session-1",
    status: "in_progress",
    topic: "arrays",
    startingDifficulty: "introductory",
    currentDifficulty: "introductory",
    language: "python",
    plan: {
        plannedProblems: [
            { problemId: problem.id, topic: problem.topic, difficulty: problem.difficulty, sequence: 1, required: true, problem },
            { problemId: "problem-2", topic: "arrays", difficulty: "intermediate", sequence: 2, required: true },
            { problemId: "problem-3", topic: "graphs", difficulty: "intermediate", sequence: 3, required: true }
        ]
    },
    progress: {
        requiredProblemCount: 3,
        terminalProblemCount: 1,
        passedProblemCount: 1,
        percentage: 33
    },
    currentProblem: problem,
    completedAt: null
};

function executionJob(overrides: Partial<CodingExecutionJob> = {}): CodingExecutionJob {
    return {
        id: "job-1",
        operation: "run",
        status: "completed",
        result: {
            outcome: "accepted",
            totalTestCount: 2,
            passedTestCount: 2,
            hiddenTestCount: 0,
            hiddenPassedTestCount: 0,
            executionTimeMs: 18,
            memoryUsedMb: 3.5,
            tests: [
                { visibility: "sample", displayName: "Pair in the middle", passed: true, outcome: "accepted", executionTimeMs: 8, memoryUsedMb: 3 },
                { visibility: "sample", displayName: "Repeated value", passed: true, outcome: "accepted", executionTimeMs: 10, memoryUsedMb: 3.5 }
            ]
        },
        createdAt: "2026-11-05T12:00:00.000Z",
        startedAt: "2026-11-05T12:00:01.000Z",
        completedAt: "2026-11-05T12:00:02.000Z",
        evaluation: null,
        evaluationStatus: "not_applicable",
        ...overrides
    };
}

function submittedJob(overrides: Partial<CodingExecutionJob> = {}): CodingExecutionJob {
    return executionJob({
        operation: "submit",
        result: {
            outcome: "wrong_answer",
            totalTestCount: 4,
            passedTestCount: 3,
            hiddenTestCount: 2,
            hiddenPassedTestCount: 1,
            executionTimeMs: 42,
            memoryUsedMb: 6,
            tests: [
                { visibility: "sample", displayName: "Pair in the middle", passed: true, outcome: "accepted", executionTimeMs: 8, memoryUsedMb: 3 },
                { visibility: "sample", displayName: "Repeated value", passed: true, outcome: "accepted", executionTimeMs: 10, memoryUsedMb: 3.5 }
            ]
        },
        evaluationStatus: "unavailable",
        ...overrides
    });
}

function evaluation() {
    return {
        summary: "The approach is clear but misses an edge case.",
        problemSolvingApproach: "A lookup map is used.",
        algorithmExplanation: "Visit each value and look for its complement.",
        timeComplexity: "O(n) expected.",
        spaceComplexity: "O(n).",
        codeQuality: "Readable structure.",
        suggestions: ["Handle repeated values carefully."],
        alternativeApproaches: ["Sort and use two pointers."],
        conceptualWeaknesses: ["Consider duplicate pair ordering."],
        interviewerFeedback: "Explain the invariant.",
        suggestedFollowUpTopic: "Hash tables",
        verifiedExecutionOutcome: "wrong_answer" as const,
        executionSummary: { passedTestCount: 3, totalTestCount: 4 },
        caveats: [],
        generatedAt: "2026-11-05T12:00:00.000Z"
    };
}

function renderWorkspace() {
    return render(
        <MemoryRouter initialEntries={["/coding-interview/session-1"]}>
            <Routes>
                <Route path="/coding-interview/:id" element={<CodingInterviewWorkspace interviewId="session-1" />} />
            </Routes>
        </MemoryRouter>
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    globalThis.localStorage.clear();
    mocks.getCodingInterview.mockResolvedValue(session);
    mocks.getCodingExecutionJob.mockResolvedValue(executionJob());
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("CodingInterviewWorkspace", () => {
    it("restores the requested session and renders current problem details and progress", async () => {
        const rendered = renderWorkspace();

        expect(await screen.findByRole("heading", { name: "Pair Sum Indices" })).toBeTruthy();
        expect(mocks.getCodingInterview).toHaveBeenCalledWith("session-1");
        expect(screen.getByText(problem.description)).toBeTruthy();
        expect(screen.getByText("2 <= n <= 100000")).toBeTruthy();
        expect(screen.getByRole("progressbar", { name: "Session progress" }).getAttribute("value")).toBe("33");
        expect(screen.getByText("Pair in the middle")).toBeTruthy();
        const examples = rendered.container.querySelectorAll("pre");
        expect(examples[0].textContent).toBe("4 9\n2 7 11 15");
        expect(examples[1].textContent).toBe("0 1");
    });

    it("loads the session language mode and starter code", async () => {
        renderWorkspace();

        const editor = await screen.findByRole("textbox", { name: "Source code editor" });
        expect(editor.getAttribute("data-editor-language")).toBe("python");
        expect((editor as HTMLTextAreaElement).value).toBe(problem.starterCode.python);
    });

    it("states when public problem metadata has no sample examples", async () => {
        mocks.getCodingInterview.mockResolvedValue({
            ...session,
            currentProblem: { ...problem, examples: undefined },
            plan: {
                plannedProblems: [
                    { ...session.plan.plannedProblems[0], problem: { ...problem, examples: undefined } }
                ]
            }
        });
        renderWorkspace();

        expect(await screen.findByText(/Sample examples are not included in the available public problem metadata/)).toBeTruthy();
    });

    it("uses the language pinned to the coding session and loads its starter code", async () => {
        renderWorkspace();
        const editor = await screen.findByRole("textbox", { name: "Source code editor" });
        expect(editor.getAttribute("data-editor-language")).toBe("python");
        expect((editor as HTMLTextAreaElement).value).toBe(problem.starterCode.python);
        expect(screen.getByLabelText("Session language Python")).toBeTruthy();
    });

    it("preserves the current draft when switching workspace panels", async () => {
        renderWorkspace();
        const editor = await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.change(editor, { target: { value: "print('draft preserved')" } });
        fireEvent.click(screen.getByRole("tab", { name: "Submissions" }));

        expect((screen.getByRole("textbox", { name: "Source code editor" }) as HTMLTextAreaElement).value)
            .toBe("print('draft preserved')");
        expect(screen.getByRole("tabpanel").textContent).toContain("No Submit requests have been tracked");
        fireEvent.click(screen.getByRole("tab", { name: "Results" }));
        expect((screen.getByRole("textbox", { name: "Source code editor" }) as HTMLTextAreaElement).value)
            .toBe("print('draft preserved')");
    });

    it("shows a loading state while restoring a session", async () => {
        let resolveSession!: (value: CodingInterviewSession) => void;
        mocks.getCodingInterview.mockReturnValue(new Promise<CodingInterviewSession>((resolve) => {
            resolveSession = resolve;
        }));
        renderWorkspace();

        expect(screen.getByRole("status").textContent).toContain("Restoring your coding interview");
        resolveSession(session);
        expect(await screen.findByRole("heading", { name: "Pair Sum Indices" })).toBeTruthy();
    });

    it("shows session errors and allows retry", async () => {
        mocks.getCodingInterview
            .mockRejectedValueOnce(new Error("Coding interview not found"))
            .mockResolvedValueOnce(session);
        renderWorkspace();

        expect(await screen.findByText("Coding interview not found")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Retry loading session" }));
        expect(await screen.findByRole("heading", { name: "Pair Sum Indices" })).toBeTruthy();
        expect(mocks.getCodingInterview).toHaveBeenCalledTimes(2);
    });

    it("confirms before resetting code to its starter template", async () => {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        renderWorkspace();
        const editor = await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.change(editor, { target: { value: "changed draft" } });
        fireEvent.click(screen.getByRole("button", { name: "Reset" }));

        expect(window.confirm).toHaveBeenCalledOnce();
        expect((screen.getByRole("textbox", { name: "Source code editor" }) as HTMLTextAreaElement).value)
            .toBe(problem.starterCode.python);
    });

    it("shows an empty state when session metadata has no problem", async () => {
        mocks.getCodingInterview.mockResolvedValue({
            ...session,
            currentProblem: null,
            plan: { plannedProblems: [] }
        });
        renderWorkspace();

        expect(await screen.findByRole("heading", { name: "No problem is available for this session" })).toBeTruthy();
    });

    it("runs sample cases using an idempotency key and shows verified results", async () => {
        mocks.createCodingExecution.mockResolvedValue({ job: executionJob(), reused: false });
        renderWorkspace();
        await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.change(screen.getByRole("textbox", { name: "Source code editor" }), {
            target: { value: "print('candidate code')" }
        });
        fireEvent.click(screen.getByRole("button", { name: "Run" }));

        expect(await screen.findByText("2 / 2")).toBeTruthy();
        expect(mocks.createCodingExecution).toHaveBeenCalledWith(expect.objectContaining({
            interviewId: "session-1",
            problemId: problem.id,
            operation: "run",
            language: "python",
            sourceCode: "print('candidate code')",
            idempotencyKey: expect.stringMatching(/^[a-f0-9]{48}$/)
        }));
        expect(screen.getByText("Pair in the middle")).toBeTruthy();
    });

    it("submits all cases but only displays hidden-test aggregates", async () => {
        mocks.createCodingExecution.mockResolvedValue({ job: submittedJob(), reused: false });
        renderWorkspace();
        await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.click(screen.getByRole("button", { name: "Submit" }));
        expect(await screen.findByText("AI evaluation is temporarily unavailable. The verified execution result remains unchanged.")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: /^Results$/ }));

        expect(await screen.findByText("1 passed of 2")).toBeTruthy();
        expect(screen.getByText("Hidden inputs, expected outputs, and per-case details are not shown.")).toBeTruthy();
        expect(screen.queryByText("secret hidden input")).toBeNull();
        expect(mocks.createCodingExecution).toHaveBeenCalledWith(expect.objectContaining({
            operation: "submit",
            idempotencyKey: expect.stringMatching(/^[a-f0-9]{48}$/)
        }));
    });

    it("reuses the same idempotency key after a network error", async () => {
        mocks.createCodingExecution
            .mockRejectedValueOnce(new Error("Connection lost"))
            .mockResolvedValueOnce({ job: executionJob(), reused: true });
        renderWorkspace();
        await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.click(screen.getByRole("button", { name: "Run" }));
        expect(await screen.findByText("Connection lost")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Retry same request" }));
        expect(await screen.findByText("2 / 2")).toBeTruthy();

        expect(mocks.createCodingExecution.mock.calls[1][0].idempotencyKey)
            .toBe(mocks.createCodingExecution.mock.calls[0][0].idempotencyKey);
    });

    it("uses a new key for an intentional retry after an infrastructure failure", async () => {
        mocks.createCodingExecution
            .mockResolvedValueOnce({
                job: executionJob({
                    result: {
                        outcome: "infrastructure_error",
                        totalTestCount: 0,
                        passedTestCount: 0,
                        hiddenTestCount: 0,
                        hiddenPassedTestCount: 0,
                        executionTimeMs: 0,
                        memoryUsedMb: null,
                        tests: []
                    }
                }),
                reused: false
            })
            .mockResolvedValueOnce({ job: executionJob({ id: "job-2" }), reused: false });
        renderWorkspace();
        await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.click(screen.getByRole("button", { name: "Run" }));
        expect(await screen.findByText("Infrastructure error")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: /^Results$/ }));
        fireEvent.click(screen.getByRole("button", { name: "Retry execution" }));
        expect(await screen.findByText("2 / 2")).toBeTruthy();

        expect(mocks.createCodingExecution.mock.calls[1][0].idempotencyKey)
            .not.toBe(mocks.createCodingExecution.mock.calls[0][0].idempotencyKey);
    });

    it("prevents duplicate execution clicks while a request is being created", async () => {
        let resolveExecution!: (value: { job: CodingExecutionJob; reused: boolean }) => void;
        mocks.createCodingExecution.mockReturnValue(new Promise((resolve) => {
            resolveExecution = resolve;
        }));
        renderWorkspace();
        await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.click(screen.getByRole("button", { name: "Run" }));
        fireEvent.click(screen.getByRole("button", { name: "Queueing…" }));

        expect(mocks.createCodingExecution).toHaveBeenCalledOnce();
        resolveExecution({ job: executionJob({ status: "queued", result: null }), reused: false });
        expect(await screen.findByText("Queued for execution")).toBeTruthy();
    });

    it("shows AI feedback as advisory without replacing verified results", async () => {
        mocks.createCodingExecution.mockResolvedValue({
            job: submittedJob({
                result: { ...submittedJob().result!, outcome: "accepted", passedTestCount: 4 },
                evaluation: { ...evaluation(), verifiedExecutionOutcome: "wrong_answer" },
                evaluationStatus: "available"
            }),
            reused: false
        });
        renderWorkspace();
        await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.click(screen.getByRole("button", { name: "Submit" }));

        expect(await screen.findByText("AI-generated advisory")).toBeTruthy();
        expect(screen.getByText(/Verified outcome: Accepted/)).toBeTruthy();
        expect(screen.getByText("The approach is clear but misses an edge case.")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: /^Results$/ }));
        expect(screen.getAllByText("Accepted").length).toBeGreaterThan(0);
    });

    it("allows retrying unavailable AI evaluation through the existing job endpoint", async () => {
        mocks.createCodingExecution.mockResolvedValue({ job: submittedJob(), reused: false });
        mocks.getCodingExecutionJob.mockResolvedValue(submittedJob({
            evaluation: evaluation(),
            evaluationStatus: "available"
        }));
        renderWorkspace();
        await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.click(screen.getByRole("button", { name: "Submit" }));
        expect(await screen.findByRole("button", { name: "Retry AI evaluation" })).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Retry AI evaluation" }));
        expect(await screen.findByText("The approach is clear but misses an edge case.")).toBeTruthy();
        expect(mocks.getCodingExecutionJob).toHaveBeenCalledWith("session-1", "job-1");
    });

    it("restores tracked execution jobs after a workspace reload", async () => {
        globalThis.localStorage.setItem(
            "coding-interview-jobs:session-1",
            JSON.stringify([{ jobId: "job-restored", problemId: problem.id }])
        );
        mocks.getCodingExecutionJob.mockResolvedValue(executionJob({
            id: "job-restored",
            status: "running",
            result: null
        }));
        renderWorkspace();

        await screen.findByRole("textbox", { name: "Source code editor" });
        fireEvent.click(screen.getByRole("button", { name: /^Results$/ }));
        expect(await screen.findByText("Running test cases")).toBeTruthy();
        expect(mocks.getCodingExecutionJob).toHaveBeenCalledWith("session-1", "job-restored");
    });

    it("polls queued jobs and refreshes problem progression from the backend", async () => {
        const nextProblem: CodingProblemOption = {
            ...problem,
            id: "problem-2",
            title: "First Occurrence Search",
            topic: "binary_search",
            difficulty: "intermediate"
        };
        mocks.createCodingExecution.mockResolvedValue({
            job: executionJob({ status: "running", result: null }),
            reused: false
        });
        mocks.getCodingExecutionJob.mockResolvedValue(executionJob({
            status: "completed",
            result: {
                outcome: "accepted",
                totalTestCount: 2,
                passedTestCount: 2,
                hiddenTestCount: 0,
                hiddenPassedTestCount: 0,
                executionTimeMs: 18,
                memoryUsedMb: 3.5,
                tests: []
            }
        }));
        mocks.getCodingInterview
            .mockResolvedValueOnce(session)
            .mockResolvedValueOnce({
                ...session,
                currentProblem: nextProblem,
                currentDifficulty: "intermediate",
                progress: { ...session.progress, terminalProblemCount: 2, percentage: 67 }
            });

        vi.useFakeTimers();
        renderWorkspace();
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        fireEvent.click(screen.getByRole("button", { name: "Run" }));
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(screen.getByText("Running test cases")).toBeTruthy();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(mocks.getCodingExecutionJob).toHaveBeenCalledWith("session-1", "job-1");
        fireEvent.click(screen.getByRole("button", { name: "Problem" }));
        expect(screen.getByRole("heading", { name: "First Occurrence Search" })).toBeTruthy();
        expect(screen.getByRole("progressbar", { name: "Session progress" }).getAttribute("value")).toBe("67");
    });

    it("renders backend-confirmed progress and completion without client-side decisions", async () => {
        mocks.getCodingInterview.mockResolvedValue({
            ...session,
            status: "completed",
            completedAt: "2026-11-05T12:00:00.000Z",
            progress: { ...session.progress, terminalProblemCount: 3, percentage: 100 }
        });
        renderWorkspace();

        expect(await screen.findByText("Coding interview completed")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Progress" }));
        expect(screen.getByText("Backend session status").parentElement?.textContent).toContain("completed");
        expect(screen.getByText("Completed problems").parentElement?.textContent).toContain("3");
    });
});
