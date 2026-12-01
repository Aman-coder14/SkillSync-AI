import api from "./api";

export type CodingTopicDifficulty = "introductory" | "intermediate" | "advanced";
export type CodingLanguage = "cpp" | "java" | "python";
export type CodingExecutionOperation = "run" | "submit";
export type CodingExecutionOutcome =
    | "accepted"
    | "wrong_answer"
    | "compilation_error"
    | "runtime_error"
    | "time_limit_exceeded"
    | "memory_limit_exceeded"
    | "output_limit_exceeded"
    | "infrastructure_error";

export interface CodingProblemOption {
    id: string;
    title: string;
    description: string;
    constraints: string[];
    topic: string;
    difficulty: CodingTopicDifficulty;
    supportedLanguages: CodingLanguage[];
    starterCode: Partial<Record<CodingLanguage, string>>;
    examples?: CodingProblemExample[];
    version: number;
}

export interface CodingProblemExample {
    name: string | null;
    input: string;
    output: string;
}

export interface CodingPlannedProblem {
    problemId: string;
    topic: string;
    difficulty: CodingTopicDifficulty;
    sequence: number;
    required: boolean;
    problem?: CodingProblemOption | null;
}

export interface CodingInterviewSetup {
    topic: string;
    difficulty: CodingTopicDifficulty;
    language: CodingLanguage;
}

export interface CodingInterviewSession {
    id: string;
    status: string;
    topic: string;
    startingDifficulty: CodingTopicDifficulty;
    currentDifficulty: CodingTopicDifficulty;
    language: CodingLanguage;
    plan: {
        plannedProblems: CodingPlannedProblem[];
    };
    progress: {
        requiredProblemCount: number;
        terminalProblemCount: number;
        passedProblemCount: number;
        percentage: number;
    };
    currentProblem: CodingProblemOption | null;
    completedAt: string | null;
}

export interface CodingExecutionTestResult {
    visibility: "sample" | "hidden";
    displayName: string | null;
    passed: boolean;
    outcome: CodingExecutionOutcome;
    executionTimeMs: number | null;
    memoryUsedMb: number | null;
}

export interface CodingExecutionResult {
    outcome: CodingExecutionOutcome;
    totalTestCount: number;
    passedTestCount: number;
    hiddenTestCount: number;
    hiddenPassedTestCount: number;
    executionTimeMs: number | null;
    memoryUsedMb: number | null;
    tests: CodingExecutionTestResult[];
}

export interface CodingEvaluation {
    summary: string;
    problemSolvingApproach: string;
    algorithmExplanation: string;
    timeComplexity: string;
    spaceComplexity: string;
    codeQuality: string;
    suggestions: string[];
    alternativeApproaches: string[];
    conceptualWeaknesses: string[];
    interviewerFeedback: string;
    suggestedFollowUpTopic: string;
    verifiedExecutionOutcome: CodingExecutionOutcome;
    executionSummary: { passedTestCount: number; totalTestCount: number };
    caveats: string[];
    generatedAt: string;
}

export interface CodingExecutionJob {
    id: string;
    operation: CodingExecutionOperation;
    status: "queued" | "running" | "completed" | "failed" | "cancelled";
    result: CodingExecutionResult | null;
    createdAt: string;
    startedAt: string | null;
    completedAt: string | null;
    evaluation: CodingEvaluation | null;
    evaluationStatus: "available" | "unavailable" | "not_applicable";
}

export async function listCodingProblems(): Promise<CodingProblemOption[]> {
    const response = await api.get<{ problems: CodingProblemOption[] }>("/coding/problems");
    return response.data.problems;
}

export async function createCodingInterview(
    input: CodingInterviewSetup,
    idempotencyKey: string
): Promise<{ interview: CodingInterviewSession; reused: boolean }> {
    const response = await api.post<{ interview: CodingInterviewSession; reused: boolean }>(
        "/coding/interviews",
        input,
        { headers: { "Idempotency-Key": idempotencyKey } }
    );
    return response.data;
}

export async function getCodingInterview(interviewId: string): Promise<CodingInterviewSession> {
    const response = await api.get<{ interview: CodingInterviewSession }>(
        `/coding/interviews/${encodeURIComponent(interviewId)}`
    );
    return response.data.interview;
}

export async function createCodingExecution(
    input: {
        interviewId: string;
        problemId: string;
        operation: CodingExecutionOperation;
        sourceCode: string;
        language: CodingLanguage;
        idempotencyKey: string;
    }
): Promise<{ job: CodingExecutionJob; reused: boolean }> {
    const response = await api.post<{ job: CodingExecutionJob; reused: boolean }>(
        `/coding/interviews/${encodeURIComponent(input.interviewId)}/problems/${encodeURIComponent(input.problemId)}/${input.operation}`,
        { sourceCode: input.sourceCode, language: input.language },
        { headers: { "Idempotency-Key": input.idempotencyKey } }
    );
    return response.data;
}

export async function getCodingExecutionJob(
    interviewId: string,
    jobId: string
): Promise<CodingExecutionJob> {
    const response = await api.get<{ job: CodingExecutionJob }>(
        `/coding/interviews/${encodeURIComponent(interviewId)}/execution-jobs/${encodeURIComponent(jobId)}`
    );
    return response.data.job;
}
