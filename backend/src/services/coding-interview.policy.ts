import type {
    CodingDifficulty,
    CodingDifficultyDirection,
    CodingExecutionPolicy,
    CodingExecutionPolicyStatus,
    CodingInterviewError,
    CodingInterview,
    CodingInterviewProgress,
    CodingLanguage,
    CodingLanguageRuntime,
    CodingLanguageRuntimeConfiguration,
    CodingSubmission,
    CodingExecutionJob,
    CodingExecutionOutcome,
    CodingInterviewPlan,
    CodingProgressionDecision
} from "../types/coding-interview";

export const CODING_PROBLEMS_PER_SESSION = 3;
export const CODING_SOURCE_CODE_MAX_BYTES = 65_536;
export const CODING_TEST_CASES_PER_EXECUTION_MAX = 20;
export const CODING_PROVIDER_POLL_RETRIES = 2;
export const CODING_PROVIDER_POLL_RETRY_DELAY_MS = 100;

export const CODING_LANGUAGE_RUNTIMES: CodingLanguageRuntimeConfiguration = {
    cpp: {
        language: "cpp",
        displayName: "C++",
        compilerVersion: "GCC 14.1.0",
        runtimeVersion: "GCC 14.1.0",
        versionStatus: "confirmed"
    },
    java: {
        language: "java",
        displayName: "Java",
        compilerVersion: "OpenJDK 17.0.6",
        runtimeVersion: "OpenJDK 17.0.6",
        versionStatus: "confirmed"
    },
    python: {
        language: "python",
        displayName: "Python",
        compilerVersion: null,
        runtimeVersion: "CPython 3.13.2",
        versionStatus: "confirmed"
    }
};

export const CODING_EXECUTION_POLICY: Readonly<CodingExecutionPolicy> = Object.freeze({
    status: "provisional",
    perTestCaseTimeoutMs: 2_000,
    perTestCaseCpuTimeMs: 2_000,
    memoryLimitMb: 256,
    processLimit: 32,
    outputLimitBytes: 1_048_576,
    maxQueueDepthPerUser: 5,
    runRequestsPerMinute: 5,
    submitRequestsPerMinute: 3
});

export const CODING_TEST_CASE_POLICY = Object.freeze({
    runVisibility: ["sample"] as const,
    submitVisibility: ["sample", "hidden"] as const,
    hiddenInputsAvailableToFrontend: false,
    hiddenExpectedOutputsAvailableToFrontend: false,
    hiddenTestDetailsAvailableToAi: false
});

export const CODING_SOURCE_RETENTION_POLICY = Object.freeze({
    completedInterviewRetentionDays: 90,
    supportsEarlierUserRequestedDeletion: true,
    sourceCodeInApplicationLogs: false,
    backupDeletionMaxDays: 30,
    backupDeletionImplemented: false,
    backupDeletionRequirement: "Deleted source code must expire from or be purged from backups within 30 days; this is a requirement, not an implemented mechanism."
});

export const CODING_IDEMPOTENCY_POLICY = Object.freeze({
    keyMinimumLength: 16,
    keyMaximumLength: 128,
    scope: "authenticated user, coding interview, operation, and idempotency key",
    requestFingerprint: "Hash the canonical operation payload, including language and exact source code; never log source code or the fingerprint input.",
    sameKeySamePayload: "return the original job and result without creating another job",
    sameKeyDifferentPayload: "reject with an idempotency conflict",
    retryTransportFailuresWithSameKey: true
});

export interface CodingExecutionPolicyOverrides extends Partial<Omit<CodingExecutionPolicy, "status">> {
    status?: CodingExecutionPolicyStatus;
}

export function validateCodingLanguageRuntimeConfiguration(value: unknown): string[] {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return ["Language runtime configuration must be an object."];
    }

    const configuration = value as Partial<CodingLanguageRuntimeConfiguration>;
    const errors: string[] = [];
    const expectedDisplayNames = { cpp: "C++", java: "Java", python: "Python" } as const;
    for (const language of ["cpp", "java", "python"] as const) {
        const runtime = configuration[language];
        if (!runtime || runtime.language !== language ||
            runtime.displayName !== expectedDisplayNames[language] ||
            typeof runtime.runtimeVersion !== "string" || !runtime.runtimeVersion.trim() ||
            !(runtime.compilerVersion === null ||
                (typeof runtime.compilerVersion === "string" && runtime.compilerVersion.trim().length > 0)) ||
            (language !== "python" && typeof runtime.compilerVersion !== "string") ||
            (runtime.versionStatus !== "provisional" && runtime.versionStatus !== "confirmed")) {
            errors.push(`Runtime configuration for ${language} is invalid.`);
        }
    }
    return errors;
}

export function validateCodingExecutionPolicy(value: unknown): string[] {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return ["Execution policy must be an object."];
    }

    const policy = value as Partial<CodingExecutionPolicy>;
    const errors: string[] = [];
    if (policy.status !== "provisional" && policy.status !== "calibrated") {
        errors.push("Execution policy status must be provisional or calibrated.");
    }
    for (const field of [
        "perTestCaseTimeoutMs",
        "perTestCaseCpuTimeMs",
        "memoryLimitMb",
        "processLimit",
        "outputLimitBytes",
        "maxQueueDepthPerUser",
        "runRequestsPerMinute",
        "submitRequestsPerMinute"
    ] as const) {
        if (!Number.isSafeInteger(policy[field]) || (policy[field] ?? 0) <= 0) {
            errors.push(`${field} must be a positive safe integer.`);
        }
    }
    return errors;
}

export function configureCodingExecutionPolicy(
    overrides: CodingExecutionPolicyOverrides = {},
    base: CodingExecutionPolicy = CODING_EXECUTION_POLICY
): CodingExecutionPolicy {
    const policy: CodingExecutionPolicy = { ...base, ...overrides };
    const errors = validateCodingExecutionPolicy(policy);
    if (errors.length) throw new TypeError(errors.join(" "));
    return policy;
}

export function getCodingLanguageRuntime(
    language: CodingLanguage,
    configuration: CodingLanguageRuntimeConfiguration = CODING_LANGUAGE_RUNTIMES
): CodingLanguageRuntime {
    return configuration[language];
}

export function isValidCodingIdempotencyKey(value: unknown): value is string {
    return typeof value === "string" &&
        value.length >= CODING_IDEMPOTENCY_POLICY.keyMinimumLength &&
        value.length <= CODING_IDEMPOTENCY_POLICY.keyMaximumLength &&
        !/\s/.test(value);
}

export function isCodingInterviewErrorCategory(value: unknown): value is CodingInterviewError["category"] {
    return value === "validation" ||
        value === "authorization" ||
        value === "compilation_runtime" ||
        value === "resource_limit" ||
        value === "infrastructure";
}

const difficultyLevels: readonly CodingDifficulty[] = ["introductory", "intermediate", "advanced"];

export function nextCodingDifficulty(
    current: CodingDifficulty,
    direction: CodingDifficultyDirection
): CodingDifficulty {
    const index = difficultyLevels.indexOf(current);
    const nextIndex = index + (direction === "up" ? 1 : -1);
    return difficultyLevels[Math.max(0, Math.min(difficultyLevels.length - 1, nextIndex))];
}

function isTerminalResult(submission: CodingSubmission): boolean {
    return (submission.status === "completed" || submission.status === "failed") &&
        submission.executionResult !== null;
}

export function calculateCodingInterviewProgress(
    interview: CodingInterview,
    submissions: CodingSubmission[]
): CodingInterviewProgress {
    const requiredProblems = interview.plan.plannedProblems.filter((problem) => problem.required);
    const terminalSubmissions = requiredProblems.map((problem) =>
        submissions
            .filter((submission) =>
                submission.codingInterviewId === interview.id &&
                submission.problemId === problem.problemId &&
                isTerminalResult(submission)
            )
            .sort((left, right) => right.attemptNumber - left.attemptNumber)[0]
    );
    const terminalProblemCount = terminalSubmissions.filter(Boolean).length;
    const passedProblemCount = terminalSubmissions.filter((submission) =>
        submission?.executionResult?.outcome === "accepted"
    ).length;
    const hiddenResults = terminalSubmissions.flatMap((submission) =>
        submission?.executionResult?.tests.filter((test) => test.visibility === "hidden") ?? []
    );

    return {
        requiredProblemCount: requiredProblems.length,
        terminalProblemCount,
        passedProblemCount,
        percentage: requiredProblems.length
            ? Math.round((terminalProblemCount / requiredProblems.length) * 100)
            : 0,
        allHiddenTestsPassed: hiddenResults.length ? hiddenResults.every((test) => test.passed) : null
    };
}

export function isCodingInterviewComplete(
    interview: CodingInterview,
    submissions: CodingSubmission[],
    jobs: CodingExecutionJob[]
): boolean {
    if (interview.status === "cancelled" || interview.plan.plannedProblems.length !== CODING_PROBLEMS_PER_SESSION) {
        return false;
    }
    const progress = calculateCodingInterviewProgress(interview, submissions);
    const hasPendingJob = jobs.some((job) =>
        job.codingInterviewId === interview.id &&
        (job.status === "queued" || job.status === "running")
    );
    return !hasPendingJob &&
        progress.requiredProblemCount === CODING_PROBLEMS_PER_SESSION &&
        progress.terminalProblemCount === progress.requiredProblemCount;
}

export function determineCodingProgression(input: {
    plan: CodingInterviewPlan;
    currentDifficulty: CodingDifficulty;
    terminalSubmissions: Array<{
        problemId: string;
        difficulty: CodingDifficulty;
        outcome: CodingExecutionOutcome;
    }>;
    pendingJobCount: number;
    progress: CodingInterviewProgress;
    now?: string;
}): CodingProgressionDecision {
    const outcomesByProblem = new Map(
        input.terminalSubmissions.map((submission) => [submission.problemId, submission])
    );
    const requiredProblems = input.plan.plannedProblems
        .filter((problem) => problem.required)
        .sort((left, right) => left.sequence - right.sequence);
    const nextProblem = requiredProblems.find((problem) => !outcomesByProblem.has(problem.problemId));
    const lastTerminal = [...input.terminalSubmissions]
        .sort((left, right) => {
            const leftSequence = input.plan.plannedProblems.find((problem) => problem.problemId === left.problemId)?.sequence ?? 0;
            const rightSequence = input.plan.plannedProblems.find((problem) => problem.problemId === right.problemId)?.sequence ?? 0;
            return rightSequence - leftSequence;
        })[0];
    const completed = requiredProblems.length === CODING_PROBLEMS_PER_SESSION &&
        !nextProblem &&
        input.terminalSubmissions.length >= CODING_PROBLEMS_PER_SESSION &&
        input.pendingJobCount === 0;
    const direction: CodingDifficultyDirection | null = lastTerminal
        ? lastTerminal.outcome === "accepted"
            ? "up"
            : lastTerminal.outcome === "infrastructure_error"
                ? null
                : "down"
        : null;

    return {
        currentDifficulty: nextProblem && direction
            ? nextCodingDifficulty(lastTerminal.difficulty, direction)
            : input.currentDifficulty,
        currentProblemId: completed ? null : nextProblem?.problemId ?? null,
        status: completed ? "completed" : "in_progress",
        completedAt: completed ? input.now ?? new Date().toISOString() : null,
        progress: input.progress
    };
}
