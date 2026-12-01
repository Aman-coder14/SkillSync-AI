// @vitest-environment jsdom
import { StrictMode, type PropsWithChildren } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import App from "../App";
import { AuthProvider } from "../context/AuthContext";
import { VideoInterviewPage } from "./VideoInterviewPage";

const mocks = vi.hoisted(() => ({
    getCurrentUser: vi.fn(),
    createInterview: vi.fn(),
    getNextQuestion: vi.fn(),
    submitInterviewAnswer: vi.fn(),
    getInterviewReport: vi.fn(),
    listJobs: vi.fn(),
    listResumes: vi.fn(),
    startListening: vi.fn(),
    stopListening: vi.fn(),
    clearTranscript: vi.fn(),
    speak: vi.fn(),
    stopSpeech: vi.fn(),
    getUserMedia: vi.fn()
}));

vi.mock("../services/auth", () => ({
    getCurrentUser: mocks.getCurrentUser,
    getAuthErrorMessage: (_error: unknown, fallback: string) => fallback
}));

vi.mock("../services/interviews", () => ({
    createInterview: mocks.createInterview,
    getNextQuestion: mocks.getNextQuestion,
    submitInterviewAnswer: mocks.submitInterviewAnswer,
    getInterviewReport: mocks.getInterviewReport
}));

vi.mock("../services/jobs", () => ({
    listJobs: mocks.listJobs
}));

vi.mock("../services/resumes", () => ({
    listResumes: mocks.listResumes
}));

vi.mock("../hooks/useSpeechRecognition", () => ({
    useSpeechRecognition: () => ({
        supported: true,
        isListening: false,
        transcript: "",
        finalTranscript: "",
        interimTranscript: "",
        error: null,
        startListening: mocks.startListening,
        stopListening: mocks.stopListening,
        clearTranscript: mocks.clearTranscript
    })
}));

vi.mock("../hooks/useTextToSpeech", () => ({
    useTextToSpeech: () => ({
        supported: true,
        isSpeaking: false,
        error: null,
        speak: mocks.speak,
        stop: mocks.stopSpeech
    })
}));

const interviewId = "11111111-1111-4111-8111-111111111111";
const question = {
    id: "22222222-2222-4222-8222-222222222222",
    questionText: "Describe a system you designed.",
    type: "technical" as const,
    topic: "System design",
    difficulty: "intermediate" as const,
    source: "job_requirement",
    objective: "Assess system design experience."
};
const interviewState = {
    currentTopic: "system-design",
    difficulty: "intermediate" as const,
    questionsAsked: 1,
    questionsAnswered: 0,
    progress: 0,
    nextAction: { type: "continue" as const, topicId: "system-design", reason: "Begin." }
};
const resume = {
    id: "33333333-3333-4333-8333-333333333333",
    file_name: "Resume.pdf",
    created_at: "2026-01-01",
    is_parsed: true
};
const job = {
    id: "44444444-4444-4444-8444-444444444444",
    title: "Engineer",
    company: "Example Co",
    description: "Build software.",
    parsed_data: { title: "Engineer" },
    match_data: null,
    match_resume_id: null,
    created_at: "2026-01-01"
};

const tracks = {
    camera: { stop: vi.fn() },
    microphone: { stop: vi.fn() }
};

function TestRouter({ children }: PropsWithChildren) {
    return <MemoryRouter>{children}</MemoryRouter>;
}

function renderPage() {
    return render(<VideoInterviewPage />, { wrapper: TestRouter });
}

function renderProtectedPage() {
    return render(
        <MemoryRouter initialEntries={["/video-interview"]}>
            <AuthProvider><App /></AuthProvider>
        </MemoryRouter>
    );
}

async function startInterview() {
    await screen.findByRole("button", { name: "Start Video Interview" });
    fireEvent.click(screen.getByRole("button", { name: "Start Video Interview" }));
    await screen.findByRole("heading", { name: question.questionText });
}

beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    mocks.getCurrentUser.mockResolvedValue({ id: "user-1", name: "Test", email: "test@example.test" });
    mocks.listJobs.mockResolvedValue([job]);
    mocks.listResumes.mockResolvedValue([resume]);
    mocks.createInterview.mockResolvedValue({
        id: interviewId,
        status: "in_progress",
        interview_state: interviewState
    });
    mocks.getNextQuestion.mockResolvedValue({ question, state: interviewState });
    mocks.submitInterviewAnswer.mockResolvedValue({
        evaluation: {
            score: 80,
            technicalAccuracy: 80,
            relevance: 80,
            depth: 80,
            communication: 80,
            evidence: [],
            strengths: [],
            weaknesses: [],
            missingEvidence: [],
            claimEvidence: [],
            reasoningSummary: "Clear response."
        },
        nextAction: interviewState.nextAction,
        state: { ...interviewState, questionsAnswered: 1, progress: 100 },
        status: "completed"
    });
    tracks.camera.stop.mockClear();
    tracks.microphone.stop.mockClear();
    mocks.getUserMedia.mockImplementation(async (constraints: MediaStreamConstraints) => ({
        getTracks: () => [constraints.video ? tracks.camera : tracks.microphone]
    }));
    Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia: mocks.getUserMedia }
    });
    Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
        configurable: true,
        get() {
            return null;
        },
        set() {}
    });
});

afterEach(() => {
    cleanup();
});

describe("VideoInterviewPage lifecycle", () => {
    it("leaves session initialization and loads options with the expected API response shapes", async () => {
        window.sessionStorage.setItem("skillsync.authToken", "test-token");

        renderProtectedPage();

        await screen.findByRole("button", { name: "Start Video Interview" });
        expect(mocks.getCurrentUser).toHaveBeenCalledTimes(1);
        expect(mocks.listResumes).toHaveBeenCalledTimes(1);
        expect(mocks.listJobs).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("option", { name: "Resume.pdf" })).toBeTruthy();
        expect(screen.getByRole("option", { name: "Engineer · Example Co" })).toBeTruthy();
    });

    it("restores the pending question from the saved interview ID without creating a duplicate", async () => {
        window.sessionStorage.setItem("skillsync.videoInterviewId", interviewId);

        render(<StrictMode><MemoryRouter><VideoInterviewPage /></MemoryRouter></StrictMode>);

        await screen.findByRole("heading", { name: question.questionText });
        expect(mocks.getNextQuestion).toHaveBeenCalledTimes(1);
        expect(mocks.getNextQuestion).toHaveBeenCalledWith(interviewId);
        expect(mocks.createInterview).not.toHaveBeenCalled();
        expect(window.sessionStorage.getItem("skillsync.videoInterviewId")).toBe(interviewId);
    });

    it("pauses and resumes without losing the answer draft or creating another question", async () => {
        renderPage();
        await startInterview();

        const answer = screen.getByRole("textbox", { name: "Live transcript and answer" });
        fireEvent.change(answer, { target: { value: "The service used a sharded data store." } });
        fireEvent.click(screen.getByRole("button", { name: "Start listening" }));
        fireEvent.click(screen.getByRole("button", { name: "Pause interview" }));
        expect(screen.getByText("Interview paused")).toBeTruthy();
        expect(mocks.stopListening).toHaveBeenCalled();
        expect(mocks.stopSpeech).toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", { name: "Resume interview" }));
        await waitFor(() => expect(screen.getByText("Interview active")).toBeTruthy());
        expect((screen.getByRole("textbox", { name: "Live transcript and answer" }) as HTMLTextAreaElement).value).toBe("The service used a sharded data store.");
        expect(mocks.createInterview).toHaveBeenCalledTimes(1);
        expect(mocks.getNextQuestion).toHaveBeenCalledTimes(1);
    });

    it("honors end cancellation and stops media and speech services only after confirmation", async () => {
        renderPage();
        await startInterview();
        mocks.stopListening.mockClear();
        mocks.stopSpeech.mockClear();
        fireEvent.click(screen.getByRole("button", { name: "Turn microphone on" }));
        await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledWith({ audio: true }));

        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        fireEvent.click(screen.getByRole("button", { name: "End interview" }));
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(screen.getByText("Interview active")).toBeTruthy();
        expect(window.sessionStorage.getItem("skillsync.videoInterviewId")).toBe(interviewId);
        expect(tracks.camera.stop).not.toHaveBeenCalled();
        expect(tracks.microphone.stop).not.toHaveBeenCalled();

        confirm.mockReturnValue(true);
        fireEvent.click(screen.getByRole("button", { name: "End interview" }));
        expect(screen.getByText("Interview ended")).toBeTruthy();
        expect(window.sessionStorage.getItem("skillsync.videoInterviewId")).toBeNull();
        expect(tracks.camera.stop).toHaveBeenCalledTimes(1);
        expect(tracks.microphone.stop).toHaveBeenCalledTimes(1);
        expect(mocks.stopListening).toHaveBeenCalled();
        expect(mocks.stopSpeech).toHaveBeenCalled();
    });

    it("stops camera, microphone, recognition, and synthesis when unmounted", async () => {
        const view = renderPage();
        await startInterview();
        fireEvent.click(screen.getByRole("button", { name: "Turn microphone on" }));
        await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledWith({ audio: true }));
        mocks.stopListening.mockClear();
        mocks.stopSpeech.mockClear();

        view.unmount();

        expect(tracks.camera.stop).toHaveBeenCalledTimes(1);
        expect(tracks.microphone.stop).toHaveBeenCalledTimes(1);
        expect(mocks.stopListening).toHaveBeenCalledTimes(1);
        expect(mocks.stopSpeech).toHaveBeenCalledTimes(1);
    });

    it("prevents duplicate interview creation and question generation", async () => {
        renderPage();
        await screen.findByRole("button", { name: "Start Video Interview" });

        const start = screen.getByRole("button", { name: "Start Video Interview" });
        fireEvent.click(start);
        fireEvent.click(start);

        await screen.findByRole("heading", { name: question.questionText });
        expect(mocks.createInterview).toHaveBeenCalledTimes(1);
        expect(mocks.getNextQuestion).toHaveBeenCalledTimes(1);
    });

    it("offers the existing report page only after answer submission confirms completion", async () => {
        window.sessionStorage.setItem("skillsync.authToken", "test-token");
        mocks.getInterviewReport.mockResolvedValue({
            interview: { id: interviewId, status: "completed", completed_at: "2026-11-05T12:00:00.000Z" },
            report: {
                overallScore: 80,
                overallSummary: "Strong practical experience.",
                topicPerformance: [],
                strengths: [],
                weaknesses: [],
                evidence: [],
                claimVerification: [],
                recommendations: [],
                finalVerdict: "Strong fit."
            },
            plan: { summary: "Plan", objectives: [], topics: [] },
            state: interviewState,
            performance: {
                overallScore: 80,
                dimensions: { technicalAccuracy: 80, relevance: 80, depth: 80, communication: 80 },
                answeredQuestions: 1,
                totalQuestions: 1
            },
            topicAssessments: [],
            questionEvaluations: []
        });
        renderProtectedPage();
        await startInterview();
        fireEvent.change(screen.getByRole("textbox", { name: "Live transcript and answer" }), {
            target: { value: "The service used a sharded data store." }
        });
        fireEvent.click(screen.getByRole("button", { name: "Submit answer" }));

        const reportLink = await screen.findByRole("link", { name: "View final report" });
        expect(reportLink.getAttribute("href")).toBe(`/interviews/${interviewId}/report`);
        expect(screen.getByText("The backend confirmed completion. Your final report is available below.")).toBeTruthy();
        expect(mocks.submitInterviewAnswer).toHaveBeenCalledTimes(1);
        expect(mocks.getNextQuestion).toHaveBeenCalledTimes(1);

        fireEvent.click(reportLink);
        expect(await screen.findByText("Strong fit.")).toBeTruthy();
        expect(mocks.getInterviewReport).toHaveBeenCalledWith(interviewId);
    });
});
