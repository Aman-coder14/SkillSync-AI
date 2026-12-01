const assert = require("node:assert/strict");
const test = require("node:test");
const {
    CODING_EXECUTION_POLICY,
    CODING_IDEMPOTENCY_POLICY,
    CODING_LANGUAGE_RUNTIMES,
    CODING_PROBLEMS_PER_SESSION,
    CODING_SOURCE_RETENTION_POLICY,
    CODING_TEST_CASE_POLICY,
    calculateCodingInterviewProgress,
    configureCodingExecutionPolicy,
    getCodingLanguageRuntime,
    isCodingInterviewErrorCategory,
    isCodingInterviewComplete,
    isValidCodingIdempotencyKey,
    nextCodingDifficulty,
    validateCodingExecutionPolicy,
    validateCodingLanguageRuntimeConfiguration
} = require("../dist/services/coding-interview.policy.js");
const { determineCodingProgression } = require("../dist/services/coding-interview.policy.js");

function interview() {
    return {
        id: "interview-1",
        userId: "user-1",
        status: "in_progress",
        topic: "arrays",
        startingDifficulty: "intermediate",
        currentDifficulty: "intermediate",
        currentProblemId: null,
        plan: {
            plannedProblems: Array.from({ length: CODING_PROBLEMS_PER_SESSION }, (_, index) => ({
                problemId: `problem-${index + 1}`,
                topic: "arrays",
                difficulty: "intermediate",
                sequence: index + 1,
                required: true
            }))
        },
        startedAt: "2026-11-05T00:00:00.000Z",
        completedAt: null
    };
}

function submission(problemId, outcome = "wrong_answer", status = "completed") {
    return {
        id: `submission-${problemId}`,
        codingInterviewId: "interview-1",
        problemId,
        attemptNumber: 1,
        language: "python",
        sourceCode: "print('candidate code')",
        status,
        executionResult: status === "cancelled" ? null : {
            outcome,
            tests: [{ testCaseId: null, visibility: "hidden", passed: outcome === "accepted", executionTimeMs: 1, memoryUsedMb: 1, outcome }],
            passedTestCount: outcome === "accepted" ? 1 : 0,
            totalTestCount: 1,
            executionTimeMs: 1,
            memoryUsedMb: 1,
            stdout: null,
            stderr: null
        },
        evaluation: null,
        createdAt: "2026-11-05T00:00:00.000Z",
        completedAt: "2026-11-05T00:00:01.000Z",
        sourceCodeRetainUntil: null
    };
}

test("central execution policy exposes provisional limits and validates configurable overrides", () => {
    assert.deepEqual(CODING_EXECUTION_POLICY, {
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
    assert.deepEqual(validateCodingExecutionPolicy(CODING_EXECUTION_POLICY), []);
    assert.deepEqual(validateCodingExecutionPolicy({ ...CODING_EXECUTION_POLICY, processLimit: 0 }), [
        "processLimit must be a positive safe integer."
    ]);
    assert.equal(configureCodingExecutionPolicy({ processLimit: 64 }).processLimit, 64);
    assert.throws(() => configureCodingExecutionPolicy({ memoryLimitMb: -1 }), /memoryLimitMb/);
});

test("language runtimes match the pinned Judge0 IDs and can be overridden centrally", () => {
    assert.deepEqual(validateCodingLanguageRuntimeConfiguration(CODING_LANGUAGE_RUNTIMES), []);
    assert.equal(getCodingLanguageRuntime("cpp").compilerVersion, "GCC 14.1.0");
    assert.equal(getCodingLanguageRuntime("java").compilerVersion, "OpenJDK 17.0.6");
    assert.equal(getCodingLanguageRuntime("java").versionStatus, "confirmed");
    assert.equal(getCodingLanguageRuntime("python").compilerVersion, null);
    const customized = {
        ...CODING_LANGUAGE_RUNTIMES,
        python: { ...CODING_LANGUAGE_RUNTIMES.python, runtimeVersion: "CPython 3.14.0", versionStatus: "confirmed" }
    };
    assert.equal(getCodingLanguageRuntime("python", customized).runtimeVersion, "CPython 3.14.0");
    assert.deepEqual(validateCodingLanguageRuntimeConfiguration(customized), []);
    assert.deepEqual(validateCodingLanguageRuntimeConfiguration({
        ...CODING_LANGUAGE_RUNTIMES,
        python: { ...CODING_LANGUAGE_RUNTIMES.python, runtimeVersion: "" }
    }), ["Runtime configuration for python is invalid."]);
});

test("idempotency contract requires bounded keys and defines same-payload reuse", () => {
    assert.equal(isValidCodingIdempotencyKey("run-request-012345"), true);
    assert.equal(isValidCodingIdempotencyKey("short"), false);
    assert.equal(isValidCodingIdempotencyKey("request key with spaces"), false);
    assert.equal(isValidCodingIdempotencyKey("x".repeat(129)), false);
    assert.match(CODING_IDEMPOTENCY_POLICY.sameKeySamePayload, /without creating another job/);
    assert.match(CODING_IDEMPOTENCY_POLICY.sameKeyDifferentPayload, /conflict/);
    assert.match(CODING_IDEMPOTENCY_POLICY.requestFingerprint, /exact source code/);
});

test("Run uses sample cases while Submit includes hidden cases without exposing their data", () => {
    assert.deepEqual(CODING_TEST_CASE_POLICY.runVisibility, ["sample"]);
    assert.deepEqual(CODING_TEST_CASE_POLICY.submitVisibility, ["sample", "hidden"]);
    assert.equal(CODING_TEST_CASE_POLICY.hiddenInputsAvailableToFrontend, false);
    assert.equal(CODING_TEST_CASE_POLICY.hiddenExpectedOutputsAvailableToFrontend, false);
    assert.equal(CODING_TEST_CASE_POLICY.hiddenTestDetailsAvailableToAi, false);
});

test("structured error categories separate validation, authorization, execution, limits, and infrastructure", () => {
    for (const category of ["validation", "authorization", "compilation_runtime", "resource_limit", "infrastructure"]) {
        assert.equal(isCodingInterviewErrorCategory(category), true);
    }
    assert.equal(isCodingInterviewErrorCategory("unknown"), false);
});

test("difficulty progression is bounded at introductory and advanced levels", () => {
    assert.equal(nextCodingDifficulty("introductory", "down"), "introductory");
    assert.equal(nextCodingDifficulty("intermediate", "up"), "advanced");
    assert.equal(nextCodingDifficulty("advanced", "up"), "advanced");
});

test("completion requires a terminal result per required problem and no pending jobs, not passing tests", () => {
    const session = interview();
    const completedAttempts = session.plan.plannedProblems.map((problem) => submission(problem.problemId));
    const pendingJob = {
        id: "job-1",
        codingInterviewId: session.id,
        submissionId: "submission-problem-1",
        operation: "submit",
        status: "queued"
    };

    assert.equal(isCodingInterviewComplete(session, completedAttempts, [pendingJob]), false);
    assert.equal(isCodingInterviewComplete(session, completedAttempts.slice(0, 2), []), false);
    assert.equal(isCodingInterviewComplete(session, completedAttempts, []), true);

    const progress = calculateCodingInterviewProgress(session, completedAttempts);
    assert.equal(progress.percentage, 100);
    assert.equal(progress.terminalProblemCount, CODING_PROBLEMS_PER_SESSION);
    assert.equal(progress.passedProblemCount, 0);
    assert.equal(progress.allHiddenTestsPassed, false);
});

test("source retention policy distinguishes requirements from implemented backup deletion", () => {
    assert.equal(CODING_SOURCE_RETENTION_POLICY.completedInterviewRetentionDays, 90);
    assert.equal(CODING_SOURCE_RETENTION_POLICY.supportsEarlierUserRequestedDeletion, true);
    assert.equal(CODING_SOURCE_RETENTION_POLICY.sourceCodeInApplicationLogs, false);
    assert.equal(CODING_SOURCE_RETENTION_POLICY.backupDeletionImplemented, false);
    assert.match(CODING_SOURCE_RETENTION_POLICY.backupDeletionRequirement, /requirement, not an implemented mechanism/);
});

test("coding progression changes bounded difficulty from verified Submit outcomes only", () => {
    const plan = interview().plan;
    const firstProblem = plan.plannedProblems[0];
    const accepted = determineCodingProgression({
        plan,
        currentDifficulty: "intermediate",
        terminalSubmissions: [{
            problemId: firstProblem.problemId,
            difficulty: firstProblem.difficulty,
            outcome: "accepted"
        }],
        pendingJobCount: 0,
        progress: {
            requiredProblemCount: 3,
            terminalProblemCount: 1,
            passedProblemCount: 1,
            percentage: 33,
            allHiddenTestsPassed: null
        },
        now: "2026-11-05T00:00:00.000Z"
    });
    assert.equal(accepted.currentDifficulty, "advanced");
    assert.equal(accepted.currentProblemId, "problem-2");
    assert.equal(accepted.status, "in_progress");

    const rejected = determineCodingProgression({
        plan,
        currentDifficulty: "advanced",
        terminalSubmissions: [{
            problemId: firstProblem.problemId,
            difficulty: firstProblem.difficulty,
            outcome: "wrong_answer"
        }],
        pendingJobCount: 0,
        progress: {
            requiredProblemCount: 3,
            terminalProblemCount: 1,
            passedProblemCount: 0,
            percentage: 33,
            allHiddenTestsPassed: false
        }
    });
    assert.equal(rejected.currentDifficulty, "introductory");
    assert.equal(rejected.currentProblemId, "problem-2");

    const floor = determineCodingProgression({
        plan,
        currentDifficulty: "introductory",
        terminalSubmissions: [{
            problemId: firstProblem.problemId,
            difficulty: firstProblem.difficulty,
            outcome: "runtime_error"
        }],
        pendingJobCount: 0,
        progress: {
            requiredProblemCount: 3,
            terminalProblemCount: 1,
            passedProblemCount: 0,
            percentage: 33,
            allHiddenTestsPassed: false
        }
    });
    assert.equal(floor.currentDifficulty, "introductory");
});

test("coding session completion requires three terminal outcomes and no pending jobs", () => {
    const plan = interview().plan;
    const terminalSubmissions = plan.plannedProblems.map((problem) => ({
        problemId: problem.problemId,
        difficulty: problem.difficulty,
        outcome: "wrong_answer"
    }));
    const progress = {
        requiredProblemCount: 3,
        terminalProblemCount: 3,
        passedProblemCount: 0,
        percentage: 100,
        allHiddenTestsPassed: false
    };
    const completed = determineCodingProgression({
        plan,
        currentDifficulty: "intermediate",
        terminalSubmissions,
        pendingJobCount: 0,
        progress,
        now: "2026-11-05T00:00:00.000Z"
    });
    assert.equal(completed.status, "completed");
    assert.equal(completed.currentProblemId, null);
    assert.equal(completed.completedAt, "2026-11-05T00:00:00.000Z");
    assert.equal(completed.progress.passedProblemCount, 0);

    const stillActive = determineCodingProgression({
        plan,
        currentDifficulty: "intermediate",
        terminalSubmissions,
        pendingJobCount: 1,
        progress
    });
    assert.equal(stillActive.status, "in_progress");
});
