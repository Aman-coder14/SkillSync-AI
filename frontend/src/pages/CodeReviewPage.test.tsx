// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CodeReviewRecord } from "../services/codeReviews";
import {
    CodeReviewDetailPage,
    CodeReviewHistoryPage,
    CodeReviewWorkspacePage
} from "./CodeReviewPage";

const mocks = vi.hoisted(() => ({
    createCodeReview: vi.fn(),
    deleteCodeReview: vi.fn(),
    getCodeReview: vi.fn(),
    getCodeReviewHistory: vi.fn(),
    logout: vi.fn()
}));

vi.mock("../services/codeReviews", () => ({
    createCodeReview: mocks.createCodeReview,
    deleteCodeReview: mocks.deleteCodeReview,
    getCodeReview: mocks.getCodeReview,
    getCodeReviewHistory: mocks.getCodeReviewHistory
}));

vi.mock("../context/AuthContext", () => ({
    useAuth: () => ({ logout: mocks.logout })
}));

vi.mock("../monacoSetup", () => ({}));
vi.mock("@monaco-editor/react", () => ({
    default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) =>
        <textarea aria-label="Source code" value={value} onChange={(event) => onChange(event.target.value)} />
}));

const reviewRecord: CodeReviewRecord = {
    id: "11111111-1111-4111-8111-111111111111",
    language: "typescript",
    reviewMode: "security",
    createdAt: "2026-11-05T12:00:00.000Z",
    review: {
        summary: "Review identifies a potential boundary condition.",
        bugs: [{
            title: "Off-by-one boundary",
            description: "The loop does not visit the final item.",
            severity: "medium",
            line: 4,
            suggestedFix: "Include the last valid index.",
            improvedSnippet: null
        }],
        securityVulnerabilities: [],
        performanceImprovements: [],
        complexity: { time: "O(n)", space: "O(1)", explanation: "One pass and constant auxiliary storage." },
        codeQuality: ["Prefer a descriptive identifier."],
        maintainability: ["Extract input validation if it grows."],
        improvedCode: null,
        advisoryNotice: "AI-generated code review is advisory only; findings may be incomplete or incorrect and are not a guarantee of security."
    }
};

function renderAt(path: string) {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/code-review" element={<CodeReviewWorkspacePage />} />
                <Route path="/code-review/history" element={<CodeReviewHistoryPage />} />
                <Route path="/code-review/:id" element={<CodeReviewDetailPage />} />
            </Routes>
        </MemoryRouter>
    );
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe("Code review workspace", () => {
    it("submits code with the selected language and review mode", async () => {
        mocks.createCodeReview.mockResolvedValue(reviewRecord);
        renderAt("/code-review");
        fireEvent.change(screen.getByLabelText("Source code"), { target: { value: "function run() { return 1; }" } });
        fireEvent.change(screen.getByLabelText("Review mode"), { target: { value: "security" } });
        fireEvent.click(screen.getByRole("button", { name: "Review code" }));

        await waitFor(() => expect(mocks.createCodeReview).toHaveBeenCalledWith({
            language: "typescript",
            reviewMode: "security",
            sourceCode: "function run() { return 1; }"
        }));
    });

    it("keeps the editor draft visible and offers a retry after an API failure", async () => {
        mocks.createCodeReview.mockRejectedValue({
            isAxiosError: true,
            response: { data: { error: "AI is unavailable" } }
        });
        renderAt("/code-review");
        fireEvent.change(screen.getByLabelText("Source code"), { target: { value: "const retryable = true;" } });
        fireEvent.click(screen.getByRole("button", { name: "Review code" }));

        expect((await screen.findByRole("alert")).textContent).toContain("AI is unavailable");
        expect((screen.getByLabelText("Source code") as HTMLTextAreaElement).value).toBe("const retryable = true;");
    });

    it("loads a supported source file into the editor and selects its language", async () => {
        renderAt("/code-review");
        const file = new File(["print('safe')"], "main.py", { type: "text/x-python" });
        Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue("print('safe')") });
        fireEvent.change(screen.getByLabelText("Upload source file"), { target: { files: [file] } });

        expect(await screen.findByText("Loaded: main.py")).toBeTruthy();
        expect((screen.getByLabelText("Source code") as HTMLTextAreaElement).value).toBe("print('safe')");
        expect((screen.getByLabelText("Language") as HTMLSelectElement).value).toBe("python");
    });
});

describe("Code review history and detail", () => {
    it("renders an explicit empty history state", async () => {
        mocks.getCodeReviewHistory.mockResolvedValue({
            reviews: [],
            pagination: { limit: 20, offset: 0, total: 0, hasMore: false }
        });
        renderAt("/code-review/history");

        expect(await screen.findByRole("heading", { name: "No reviews yet" })).toBeTruthy();
        expect(mocks.getCodeReviewHistory).toHaveBeenCalledWith(20, 0);
    });

    it("deletes a saved review only after confirmation and refreshes the list", async () => {
        mocks.getCodeReviewHistory
            .mockResolvedValueOnce({
                reviews: [reviewRecord],
                pagination: { limit: 20, offset: 0, total: 1, hasMore: false }
            })
            .mockResolvedValueOnce({
                reviews: [],
                pagination: { limit: 20, offset: 0, total: 0, hasMore: false }
            });
        mocks.deleteCodeReview.mockResolvedValue(undefined);
        vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
        renderAt("/code-review/history");

        fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
        await waitFor(() => expect(mocks.deleteCodeReview).toHaveBeenCalledWith(reviewRecord.id));
        expect(await screen.findByRole("heading", { name: "No reviews yet" })).toBeTruthy();
    });

    it("renders persisted findings and clearly labels them as advisory", async () => {
        mocks.getCodeReview.mockResolvedValue(reviewRecord);
        renderAt(`/code-review/${reviewRecord.id}`);

        expect(await screen.findByText("Review identifies a potential boundary condition.")).toBeTruthy();
        expect(screen.getByText(/AI-generated advisory/)).toBeTruthy();
        expect(screen.getByText("Off-by-one boundary")).toBeTruthy();
        expect(screen.getByText(/not a guarantee/)).toBeTruthy();
        expect(mocks.getCodeReview).toHaveBeenCalledWith(reviewRecord.id);
    });

    it("offers a retry when a saved review cannot be loaded", async () => {
        mocks.getCodeReview
            .mockRejectedValueOnce({ isAxiosError: true, response: { data: { error: "Review is unavailable" } } })
            .mockResolvedValueOnce(reviewRecord);
        renderAt(`/code-review/${reviewRecord.id}`);

        expect(await screen.findByRole("heading", { name: "Review unavailable" })).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByText("Review identifies a potential boundary condition.")).toBeTruthy();
        expect(mocks.getCodeReview).toHaveBeenCalledTimes(2);
    });
});
