export type CodingLanguage = "cpp" | "java" | "python";
export type CodingDifficulty = "introductory" | "intermediate" | "advanced";
export type CodingInterviewStatus = "in_progress" | "completed" | "cancelled";
export type CodingSubmissionStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type CodingExecutionJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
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
export type CodingTestCaseVisibility = "sample" | "hidden";
export type CodingInterviewErrorCategory =
    | "validation"
    | "authorization"
    | "compilation_runtime"
    | "resource_limit"
    | "infrastructure";
export type CodingDifficultyDirection = "up" | "down";
export type CodingExecutionPolicyStatus = "provisional" | "calibrated";

export interface CodingExecutionPolicy {
    status: CodingExecutionPolicyStatus;
    perTestCaseTimeoutMs: number;
    perTestCaseCpuTimeMs: number;
    memoryLimitMb: number;
    processLimit: number;
    outputLimitBytes: number;
    maxQueueDepthPerUser: number;
    runRequestsPerMinute: number;
    submitRequestsPerMinute: number;
}

export interface CodingLanguageRuntime {
    language: CodingLanguage;
    displayName: "C++" | "Java" | "Python";
    compilerVersion: string | null;
    runtimeVersion: string;
    versionStatus: "provisional" | "confirmed";
}

export type CodingLanguageRuntimeConfiguration = Record<CodingLanguage, CodingLanguageRuntime>;

export interface CodingProblem {
    id: string;
    title: string;
    prompt: string;
    constraints: string[];
    topics: string[];
    difficulty: CodingDifficulty;
    supportedLanguages: CodingLanguage[];
    starterCode: Partial<Record<CodingLanguage, string>>;
    timeComplexityGuidance?: string;
    spaceComplexityGuidance?: string;
    version: number;
    active: boolean;
}

export interface CodingTestCaseMetadata {
    id: string;
    visibility: CodingTestCaseVisibility;
    displayName: string | null;
    points: number;
}

export interface CodingPlannedProblem {
    problemId: string;
    topic: string;
    difficulty: CodingDifficulty;
    sequence: number;
    required: boolean;
}

export interface CodingInterviewPlan {
    plannedProblems: CodingPlannedProblem[];
}

export interface CodingInterview {
    id: string;
    userId: string;
    status: CodingInterviewStatus;
    topic: string;
    startingDifficulty: CodingDifficulty;
    currentDifficulty: CodingDifficulty;
    currentProblemId: string | null;
    plan: CodingInterviewPlan;
    startedAt: string;
    completedAt: string | null;
}

export interface CodingTestResult {
    testCaseId: string | null;
    visibility: CodingTestCaseVisibility;
    passed: boolean;
    executionTimeMs: number | null;
    memoryUsedMb: number | null;
    outcome: CodingExecutionOutcome | null;
    runtimeOutput?: string | null;
}

export interface CodingExecutionResult {
    outcome: CodingExecutionOutcome;
    tests: CodingTestResult[];
    passedTestCount: number;
    totalTestCount: number;
    executionTimeMs: number | null;
    memoryUsedMb: number | null;
    compilerOutput?: string | null;
}

export interface CodingSubmissionTestSummary {
    passedTestCount: number;
    totalTestCount: number;
    hiddenTestCount: number | null;
    hiddenPassedTestCount: number | null;
}

export interface CodingSubmissionHistoryItem {
    id: string;
    problemId: string;
    problemTitle: string | null;
    operation: CodingExecutionOperation;
    language: CodingLanguage;
    attemptNumber: number;
    status: CodingSubmissionStatus;
    executionOutcome: CodingExecutionOutcome | null;
    testSummary: CodingSubmissionTestSummary | null;
    aiEvaluation: CodingEvaluation | null;
    createdAt: string;
    completedAt: string | null;
}

export interface CodingSubmissionHistory {
    interviewId: string;
    submissions: CodingSubmissionHistoryItem[];
    pagination: {
        limit: number;
        offset: number;
        total: number;
        hasMore: boolean;
    };
}

export interface CodingInterviewReport {
    interviewId: string;
    status: CodingInterviewStatus;
    completionStatus: "incomplete" | "completed" | "cancelled";
    topic: string;
    startingDifficulty: CodingDifficulty;
    currentDifficulty: CodingDifficulty;
    startedAt: string;
    completedAt: string | null;
    plannedProblemCount: number;
    attemptedProblemCount: number;
    completedProblemCount: number;
    totalSubmissionAttempts: number;
    totalExecutionRequests: number;
    acceptedSubmissionCount: number;
    rejectedSubmissionCount: number;
    languagesUsed: CodingLanguage[];
    verifiedExecutionMetrics: {
        summarizedSubmitCount: number;
        passedTestCount: number | null;
        totalTestCount: number | null;
    };
    problemResults: Array<{
        problemId: string;
        problemTitle: string | null;
        topic: string;
        difficulty: CodingDifficulty;
        executionRequestCount: number;
        submissionAttemptCount: number;
        completed: boolean;
        latestOutcome: CodingExecutionOutcome | null;
        verifiedExecutionMetrics: {
            passedTestCount: number | null;
            totalTestCount: number | null;
        };
        aiAssessment: CodingEvaluation | null;
    }>;
    aiAssessment: {
        timeComplexityFeedback: Array<{ problemId: string; feedback: string }>;
        spaceComplexityFeedback: Array<{ problemId: string; feedback: string }>;
        codeQualityFeedback: Array<{ problemId: string; feedback: string }>;
        optimizationSuggestions: string[];
        strengths: null;
        weaknesses: string[];
        recommendedDsaTopics: string[];
        aiInterviewerSummary: string | null;
    };
}

export interface CodingComplexityAnalysis {
    time: string;
    space: string;
    explanation: string;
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
    executionSummary: {
        passedTestCount: number;
        totalTestCount: number;
    };
    caveats: string[];
    generatedAt: string;
}

export interface CodingProgressionDecision {
    currentDifficulty: CodingDifficulty;
    currentProblemId: string | null;
    status: CodingInterviewStatus;
    completedAt: string | null;
    progress: CodingInterviewProgress;
}

export interface CodingSubmission {
    id: string;
    codingInterviewId: string;
    problemId: string;
    attemptNumber: number;
    language: CodingLanguage;
    sourceCode: string;
    status: CodingSubmissionStatus;
    executionResult: CodingExecutionResult | null;
    evaluation: CodingEvaluation | null;
    createdAt: string;
    completedAt: string | null;
    sourceCodeRetainUntil: string | null;
}

export interface CodingExecutionJob {
    id: string;
    codingInterviewId: string;
    submissionId: string;
    operation: CodingExecutionOperation;
    status: CodingExecutionJobStatus;
    attemptCount: number;
    idempotencyKey: string;
    requestFingerprint: string;
    result: CodingExecutionResult | null;
    error: CodingInterviewError | null;
    createdAt: string;
    startedAt: string | null;
    completedAt: string | null;
}

export type CodeExecutionProviderState = "queued" | "processing" | "completed" | "failed" | "timeout" | "unavailable";

export interface CodeExecutionLimits {
    cpuTimeLimitSeconds: number;
    wallTimeLimitSeconds: number;
    memoryLimitKb: number;
    processLimit: number;
    maxFileSizeKb: number;
    enableNetwork: false;
}

export interface CodeExecutionProviderSubmission {
    language: CodingLanguage;
    sourceCode: string;
    stdin: string;
    limits: CodeExecutionLimits;
}

export interface CodeExecutionProviderReference {
    reference: string;
}

export interface CodeExecutionProviderResult {
    state: CodeExecutionProviderState;
    outcome: CodingExecutionOutcome | null;
    stdout: string | null;
    stderr?: string | null;
    compilerOutput?: string | null;
    executionTimeMs: number | null;
    memoryUsedMb: number | null;
}

export interface CodeExecutionProvider {
    submitBatch(
        submissions: CodeExecutionProviderSubmission[]
    ): Promise<CodeExecutionProviderReference[]>;
    getBatch(references: string[], maxOutputBytes?: number): Promise<CodeExecutionProviderResult[]>;
}

export interface CodingRunRequest {
    idempotencyKey: string;
    language: CodingLanguage;
    sourceCode: string;
}

export interface CodingSubmitRequest extends CodingRunRequest {}

export interface CodingIdempotencyRecord {
    userId: string;
    codingInterviewId: string;
    operation: CodingExecutionOperation;
    idempotencyKey: string;
    requestFingerprint: string;
    executionJobId: string;
}

export interface CodingInterviewProgress {
    requiredProblemCount: number;
    terminalProblemCount: number;
    passedProblemCount: number;
    percentage: number;
    allHiddenTestsPassed: boolean | null;
}

export interface CodingInterviewError {
    category: CodingInterviewErrorCategory;
    code: string;
    message: string;
    retryable: boolean;
    requestId?: string;
}
