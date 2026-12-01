const assert = require("node:assert/strict");
const test = require("node:test");
const {
    CodingExecutionServiceError,
    createCodingExecutionService
} = require("../dist/services/coding-execution.service.js");
const { CodeExecutionProviderError } = require("../dist/services/code-execution-provider.js");
const { evaluateCodingSubmission } = require("../dist/services/coding-evaluation.service.js");
const { MockCodeExecutionProvider } = require("./support/mock-code-execution.provider.cjs");

const userId = "33333333-3333-4333-8333-333333333333";
const otherUserId = "44444444-4444-4444-8444-444444444444";
const interviewId = "11111111-1111-4111-8111-111111111111";
const problemId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const sampleCase = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    input: "1 1\n",
    expected_output: "2\n",
    is_hidden: false,
    display_name: "Sample one",
    sequence_number: 1
};
const hiddenCase = {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    input: "secret input\n",
    expected_output: "secret output\n",
    is_hidden: true,
    display_name: "Hidden one",
    sequence_number: 2
};

function createDatabase() {
    const interview = {
        id: interviewId,
        user_id: userId,
        status: "in_progress",
        language: "python",
        current_difficulty: "introductory",
        current_problem_id: problemId,
        progress: {},
        session_plan: [
            { problemId, topic: "arrays", difficulty: "introductory", sequence: 1, required: true },
            { problemId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", topic: "arrays", difficulty: "intermediate", sequence: 2, required: true },
            { problemId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", topic: "arrays", difficulty: "advanced", sequence: 3, required: true }
        ]
    };
    const cases = [sampleCase, hiddenCase];
    const submissions = [];
    const jobs = [];
    const queries = [];
    let id = 0;
    const now = "2026-11-05T00:00:00.000Z";

    async function query(sql, values = []) {
        queries.push({ sql, values });
        if (sql.includes("FROM coding_execution_jobs AS j") && sql.includes("JOIN coding_submissions AS s")) {
            const job = jobs.find((item) => item.id === values[0] &&
                item.coding_interview_id === values[1] && item.user_id === values[2]);
            const submission = job && submissions.find((item) => item.id === job.submission_id);
            return {
                rows: job && submission ? [{
                    id: job.id,
                    coding_interview_id: job.coding_interview_id,
                    submission_id: job.submission_id,
                    user_id: job.user_id,
                    operation: submission.operation,
                    job_status: job.status,
                    submission_status: submission.status,
                    provider_submission_references: job.provider_submission_references,
                    safe_execution_summary: job.safe_execution_summary,
                    created_at: job.created_at,
                    started_at: job.started_at,
                    completed_at: job.completed_at
                }] : []
            };
        }
        if (sql.includes("SELECT DISTINCT ON (problem_id)")) {
            const rows = submissions
                .filter((item) => item.coding_interview_id === values[0] && item.user_id === values[1] &&
                    item.operation === "submit" && item.execution_outcome &&
                    item.execution_outcome !== "infrastructure_error")
                .sort((left, right) => right.attempt_number - left.attempt_number)
                .filter((item, index, list) => list.findIndex((candidate) =>
                    candidate.problem_id === item.problem_id
                ) === index)
                .map((item) => ({
                    problem_id: item.problem_id,
                    execution_outcome: item.execution_outcome,
                    test_summary: item.test_summary
                }));
            return { rows };
        }
        if (sql.includes("COUNT(*)") && sql.includes("coding_execution_jobs")) {
            return { rows: [{ count: String(jobs.filter((item) =>
                item.coding_interview_id === values[0] && item.user_id === values[1] &&
                ["queued", "running"].includes(item.status)
            ).length) }] };
        }
        if (sql.includes("UPDATE coding_interviews")) {
            interview.progress = JSON.parse(values[2]);
            interview.current_difficulty = values[3];
            interview.current_problem_id = values[4];
            interview.status = values[5];
            return { rows: [] };
        }
        if (sql.includes("FROM coding_test_cases") && sql.includes("id = ANY")) {
            return { rows: cases.filter((item) => values[0].includes(item.id)) };
        }
        if (sql.includes("UPDATE coding_execution_jobs") &&
            sql.includes("provider_submission_references =")) {
            const job = jobs.find((item) => item.id === values[0] &&
                item.user_id === values[2] && item.coding_interview_id === values[3]);
            if (job) job.provider_submission_references = JSON.parse(values[1]);
            return { rows: [] };
        }
        if (sql.includes("UPDATE coding_execution_jobs") && sql.includes("SET status = CASE")) {
            const job = jobs.find((item) => item.id === values[0] &&
                item.user_id === values[2] && item.coding_interview_id === values[3]);
            if (!job || !["queued", "running"].includes(job.status)) return { rows: [] };
            if (job.status !== "running" && values[1] === "running") job.status = "running";
            return {
                rows: [{
                    id: job.id,
                    coding_interview_id: job.coding_interview_id,
                    submission_id: job.submission_id,
                    user_id: job.user_id,
                    job_status: job.status,
                    provider_submission_references: job.provider_submission_references,
                    safe_execution_summary: job.safe_execution_summary,
                    created_at: job.created_at,
                    started_at: job.started_at,
                    completed_at: job.completed_at
                }]
            };
        }
        if (sql.includes("UPDATE coding_execution_jobs") && sql.includes("SET status = $2, safe_execution_summary")) {
            const job = jobs.find((item) => item.id === values[0] &&
                item.user_id === values[5] && item.coding_interview_id === values[6]);
            if (!job || !["queued", "running"].includes(job.status)) return { rows: [] };
            job.status = values[1];
            job.safe_execution_summary = JSON.parse(values[2]);
            job.completed_at = values[4];
            const submission = submissions.find((item) => item.id === job.submission_id);
            return {
                rows: [{
                    id: job.id,
                    coding_interview_id: job.coding_interview_id,
                    submission_id: job.submission_id,
                    user_id: job.user_id,
                    operation: submission.operation,
                    job_status: job.status,
                    provider_submission_references: job.provider_submission_references,
                    safe_execution_summary: job.safe_execution_summary,
                    created_at: job.created_at,
                    started_at: job.started_at,
                    completed_at: job.completed_at
                }]
            };
        }
        return { rows: [] };
    }

    async function clientQuery(sql, values = []) {
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK" || sql.includes("pg_advisory_xact_lock")) {
            return { rows: [] };
        }
        if (sql.includes("SELECT id, status, current_difficulty, session_plan")) {
            return { rows: interview.user_id === values[1] && interview.id === values[0] ? [interview] : [] };
        }
        if (sql.includes("FROM coding_interviews")) {
            return { rows: interview.user_id === values[1] && interview.id === values[0] ? [interview] : [] };
        }
        if (sql.includes("FROM coding_submissions AS s") && sql.includes("JOIN coding_problems")) {
            const submission = submissions.find((item) =>
                item.id === values[0] && item.user_id === values[1] && item.coding_interview_id === values[2]
            );
            return {
                rows: submission ? [{
                    id: submission.id,
                    operation: submission.operation,
                    source_code: submission.source_code,
                    language: submission.language,
                    execution_outcome: submission.execution_outcome,
                    test_summary: submission.test_summary,
                    ai_evaluation: submission.ai_evaluation ?? null,
                    problem_title: "Pair Sum",
                    problem_description: "Return indices of two values whose sum matches the target.",
                    problem_constraints: ["2 <= n <= 100"],
                    problem_topic: "arrays",
                    problem_difficulty: "introductory"
                }] : []
            };
        }
        if (sql.includes("FROM coding_submissions AS s")) {
            const submission = submissions.find((item) =>
                item.user_id === values[0] && item.coding_interview_id === values[1] &&
                item.operation === values[2] && item.idempotency_key === values[3]
            );
            const job = submission && jobs.find((item) => item.submission_id === submission.id);
            return {
                rows: submission && job ? [{
                    id: submission.id,
                    request_fingerprint: submission.payload_fingerprint,
                    job_id: job.id,
                    job_status: job.status,
                    safe_execution_summary: job.safe_execution_summary
                }] : []
            };
        }
        if (sql.includes("FROM coding_execution_jobs AS j") && sql.includes("WHERE j.id = $1")) {
            const job = jobs.find((item) => item.id === values[0] && item.user_id === values[1] &&
                item.coding_interview_id === values[2]);
            const submission = job && submissions.find((item) => item.id === job.submission_id);
            return {
                rows: job && submission ? [{
                    id: job.id,
                    coding_interview_id: job.coding_interview_id,
                    submission_id: job.submission_id,
                    operation: submission.operation,
                    job_status: job.status,
                    submission_status: submission.status,
                    provider_submission_references: job.provider_submission_references,
                    safe_execution_summary: job.safe_execution_summary,
                    created_at: job.created_at,
                    started_at: job.started_at,
                    completed_at: job.completed_at
                }] : []
            };
        }
        if (sql.includes("FROM coding_problems")) {
            return { rows: [{ id: problemId, supported_languages: ["python", "cpp", "java"] }] };
        }
        if (sql.includes("COUNT(*)") && sql.includes("coding_execution_jobs")) {
            return { rows: [{ count: String(jobs.filter((item) =>
                item.user_id === values[0] && ["queued", "running"].includes(item.status)
            ).length) }] };
        }
        if (sql.includes("COUNT(*)") && sql.includes("coding_submissions")) {
            return { rows: [{ count: String(submissions.filter((item) =>
                item.user_id === values[0] && item.operation === values[1]
            ).length) }] };
        }
        if (sql.includes("FROM coding_test_cases")) {
            return {
                rows: cases.filter((item) => item.problem_id === undefined &&
                    (values[1] === true || !item.is_hidden))
            };
        }
        if (sql.includes("SELECT DISTINCT ON (problem_id)")) {
            const rows = submissions
                .filter((item) => item.coding_interview_id === values[0] && item.user_id === values[1] &&
                    item.operation === "submit" && item.execution_outcome &&
                    item.execution_outcome !== "infrastructure_error")
                .sort((left, right) => right.attempt_number - left.attempt_number)
                .filter((item, index, list) => list.findIndex((candidate) =>
                    candidate.problem_id === item.problem_id
                ) === index)
                .map((item) => ({
                    problem_id: item.problem_id,
                    execution_outcome: item.execution_outcome,
                    test_summary: item.test_summary
                }));
            return { rows };
        }
        if (sql.includes("COUNT(*)") && sql.includes("coding_execution_jobs")) {
            return { rows: [{ count: String(jobs.filter((item) =>
                item.coding_interview_id === values[0] && item.user_id === values[1] &&
                ["queued", "running"].includes(item.status)
            ).length) }] };
        }
        if (sql.includes("UPDATE coding_interviews")) {
            interview.progress = JSON.parse(values[2]);
            interview.current_difficulty = values[3];
            interview.current_problem_id = values[4];
            interview.status = values[5];
            return { rows: [] };
        }
        if (sql.includes("MAX(attempt_number)")) {
            return { rows: [{ attempt_number: submissions.filter((item) =>
                item.coding_interview_id === values[0] && item.problem_id === values[1] &&
                item.operation === values[2]
            ).length + 1 }] };
        }
        if (sql.includes("INSERT INTO coding_submissions")) {
            const submission = {
                id: `submission-${++id}`,
                coding_interview_id: values[0],
                problem_id: values[1],
                user_id: values[2],
                operation: values[3],
                source_code: values[4],
                language: values[5],
                status: "queued",
                attempt_number: values[6],
                idempotency_key: values[7],
                payload_fingerprint: values[8]
            };
            submissions.push(submission);
            return { rows: [{ id: submission.id }] };
        }
        if (sql.includes("INSERT INTO coding_execution_jobs")) {
            const job = {
                id: jobs.length === 0
                    ? "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
                    : "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
                coding_interview_id: values[0],
                submission_id: values[1],
                user_id: values[2],
                operation: submissions.find((item) => item.id === values[1]).operation,
                status: "queued",
                provider_submission_references: [],
                safe_execution_summary: null,
                created_at: now,
                started_at: null,
                completed_at: null
            };
            jobs.push(job);
            return { rows: [{ id: job.id, created_at: job.created_at }] };
        }
        if (sql.includes("UPDATE coding_execution_jobs")) {
            const job = jobs.find((item) => item.id === values[0]);
            if (job && sql.includes("status = 'failed'")) {
                job.status = "failed";
                job.safe_execution_summary = JSON.parse(values[1]);
                job.completed_at = values[2];
            } else if (job && sql.includes("provider_submission_references =")) {
                job.provider_submission_references = JSON.parse(values[1]);
            } else if (job && sql.includes("status = CASE")) {
                if (job.status !== "running" && values[1] === "running") job.status = "running";
                return {
                    rows: [{
                        id: job.id,
                        coding_interview_id: job.coding_interview_id,
                        submission_id: job.submission_id,
                        job_status: job.status,
                        provider_submission_references: job.provider_submission_references,
                        safe_execution_summary: job.safe_execution_summary,
                        created_at: job.created_at,
                        started_at: job.started_at,
                        completed_at: job.completed_at
                    }]
                };
            } else if (job && sql.includes("status = $2")) {
                job.status = values[1];
                job.safe_execution_summary = JSON.parse(values[2]);
                job.completed_at = values[5];
            }
            if (job && sql.includes("status = $2") && sql.includes("RETURNING id, coding_interview_id")) {
                const submission = submissions.find((item) => item.id === job.submission_id);
                return {
                    rows: [{
                        id: job.id,
                        coding_interview_id: job.coding_interview_id,
                        submission_id: job.submission_id,
                        user_id: job.user_id,
                        operation: submission.operation,
                        job_status: job.status,
                        provider_submission_references: job.provider_submission_references,
                        safe_execution_summary: job.safe_execution_summary,
                        created_at: job.created_at,
                        started_at: job.started_at,
                        completed_at: job.completed_at
                    }]
                };
            }
            return { rows: [] };
        }
        if (sql.includes("UPDATE coding_submissions")) {
            const submission = submissions.find((item) => item.id === values[0]);
            if (submission) {
                if (sql.includes("SET ai_evaluation")) {
                    if (!submission.ai_evaluation) submission.ai_evaluation = JSON.parse(values[3]);
                    return { rows: [{ ai_evaluation: submission.ai_evaluation }] };
                }
                if (sql.includes("status = 'failed'")) {
                    submission.status = "failed";
                    submission.execution_outcome = "infrastructure_error";
                    submission.completed_at = values[2];
                } else if (!sql.includes("execution_outcome")) {
                    submission.status = values[1];
                } else {
                    submission.status = values[1];
                    submission.execution_outcome = values[2];
                    submission.test_summary = JSON.parse(values[3]);
                    submission.completed_at = values[4];
                }
            }
            return { rows: [] };
        }
        throw new Error(`Unexpected SQL in mock database: ${sql}`);
    }

    return {
        interviews: [interview],
        submissions,
        jobs,
        queries,
        async query(sql, values) {
            return query(sql, values);
        },
        async connect() {
            return {
                query: clientQuery,
                release() {}
            };
        }
    };
}

function createInput(overrides = {}) {
    return {
        userId,
        interviewId,
        problemId,
        operation: "run",
        language: "python",
        sourceCode: "print('candidate')",
        idempotencyKey: "execution-key-0001",
        ...overrides
    };
}

test("successful Run execution stays asynchronous and duplicate retries do not create another provider batch", async () => {
    const database = createDatabase();
    const provider = new MockCodeExecutionProvider([{
        state: "completed",
        outcome: "accepted",
        stdout: "2\n",
        executionTimeMs: 8,
        memoryUsedMb: 3
    }]);
    const service = createCodingExecutionService(provider, database);

    const created = await service.createExecution(createInput());
    assert.equal(created.job.status, "queued");
    assert.equal("provider_submission_references" in created.job, false);
    assert.equal(provider.submissions.length, 1);
    assert.equal(provider.submissions[0].length, 1);
    assert.equal(provider.submissions[0][0].limits.enableNetwork, false);
    assert.equal(provider.submissions[0][0].limits.memoryLimitKb, 256 * 1024);
    assert.equal(provider.submissions[0][0].stdin, sampleCase.input);

    const retried = await service.createExecution(createInput());
    assert.equal(retried.reused, true);
    assert.equal(retried.job.id, created.job.id);
    assert.equal(provider.submissions.length, 1);

    const completed = await service.getExecution({
        userId,
        interviewId,
        jobId: created.job.id
    });
    assert.equal(completed.status, "completed");
    assert.equal(completed.result.outcome, "accepted");
    assert.equal(completed.result.passedTestCount, 1);
    assert.equal(JSON.stringify(completed).includes("mock-token"), false);
    assert.equal(JSON.stringify(completed).includes(sampleCase.input), false);
    assert.equal(JSON.stringify(completed).includes("source_code"), false);
});

test("compiler diagnostics are sanitized and runtime output is truncated to a safe bound", async () => {
    const database = createDatabase();
    const provider = new MockCodeExecutionProvider([{
        state: "completed",
        outcome: "accepted",
        stdout: `answer\nAPI_KEY=private-secret\n/home/runner/internal/build.cpp:7\n${"x".repeat(6000)}`,
        stderr: "https://provider.internal/trace\nat Main.main(Main.java:1)\nsafe warning",
        compilerOutput: "warning: safe diagnostic\n/home/runner/compiler/internal.cpp:3\nTOKEN=provider-secret"
    }]);
    const service = createCodingExecutionService(provider, database);
    const created = await service.createExecution(createInput());
    const completed = await service.getExecution({ userId, interviewId, jobId: created.job.id });
    const serialized = JSON.stringify(completed);
    const runtimeOutput = completed.result.tests[0].runtimeOutput;
    assert.equal(completed.result.compilerOutput, "warning: safe diagnostic");
    assert.equal(runtimeOutput.includes("answer"), true);
    assert.equal(Buffer.byteLength(runtimeOutput, "utf8") <= 4096, true);
    assert.equal(serialized.includes("private-secret"), false);
    assert.equal(serialized.includes("provider-secret"), false);
    assert.equal(serialized.includes("/home/runner"), false);
    assert.equal(serialized.includes("provider.internal"), false);
    assert.equal(serialized.includes("Main.main"), false);
});

test("reusing an execution idempotency key with a different payload is rejected", async () => {
    const database = createDatabase();
    const provider = new MockCodeExecutionProvider();
    const service = createCodingExecutionService(provider, database);
    await service.createExecution(createInput());
    await assert.rejects(
        service.createExecution(createInput({ sourceCode: "different code" })),
        (error) => error instanceof CodingExecutionServiceError && error.statusCode === 409
    );
    assert.equal(provider.submissions.length, 1);
});

test("Submit runs hidden cases but returns only aggregate-safe results", async () => {
    const database = createDatabase();
    const evaluationOutput = {
        summary: "Evaluated the code.",
        problemSolvingApproach: "Use a map.",
        algorithmExplanation: "Check complements.",
        timeComplexity: "O(n).",
        spaceComplexity: "O(n).",
        codeQuality: "Readable.",
        optimizationSuggestions: ["Name variables clearly."],
        alternativeApproaches: ["Sort and scan."],
        conceptualWeaknesses: ["Explain the map lookup."],
        interviewerFeedback: "Discuss the trade-offs.",
        suggestedFollowUpTopic: "Hashing"
    };
    let evaluationCalls = 0;
    let evaluatorInput;
    const provider = new MockCodeExecutionProvider([
        { state: "completed", outcome: "accepted", stdout: "2\n", executionTimeMs: 4, memoryUsedMb: 2 },
        { state: "completed", outcome: "accepted", stdout: "secret output\n", executionTimeMs: 5, memoryUsedMb: 2 }
    ]);
    const service = createCodingExecutionService(provider, database, undefined, async (input) => {
        evaluationCalls += 1;
        evaluatorInput = input;
        return evaluateCodingSubmission(input, async () => evaluationOutput);
    });
    const created = await service.createExecution(createInput({
        operation: "submit",
        idempotencyKey: "execution-key-0002"
    }));
    assert.equal(provider.submissions[0].length, 2);
    assert.equal(provider.submissions[0][1].stdin, hiddenCase.input);
    const completed = await service.getExecution({ userId, interviewId, jobId: created.job.id });
    assert.equal(completed.result.passedTestCount, 2);
    assert.equal(completed.result.hiddenTestCount, 1);
    assert.equal(completed.result.hiddenPassedTestCount, 1);
    assert.deepEqual(completed.result.tests.map((item) => item.visibility), ["sample"]);
    assert.equal(JSON.stringify(completed).includes(hiddenCase.input), false);
    assert.equal(JSON.stringify(completed).includes(hiddenCase.expected_output), false);
    assert.equal(JSON.stringify(completed).includes(hiddenCase.display_name), false);
    assert.equal(JSON.stringify(completed).includes('"visibility":"hidden"'), false);
    assert.equal(JSON.stringify(completed).includes("source_code"), false);
    assert.equal(completed.evaluationStatus, "available");
    assert.equal(completed.evaluation.verifiedExecutionOutcome, "accepted");
    assert.equal(evaluatorInput.execution.outcome, "accepted");
    assert.equal(JSON.stringify(evaluatorInput).includes(hiddenCase.input), false);
    assert.equal(JSON.stringify(evaluatorInput).includes(hiddenCase.expected_output), false);
    assert.equal(evaluationCalls, 1);

    const retriedPoll = await service.getExecution({ userId, interviewId, jobId: created.job.id });
    assert.equal(retriedPoll.evaluationStatus, "available");
    assert.equal(evaluationCalls, 1);
    assert.equal(database.interviews[0].progress.terminalProblemCount, 1);
    assert.equal(database.interviews[0].current_problem_id, "dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    assert.equal(database.interviews[0].current_difficulty, "intermediate");
});

test("AI evaluation failure does not alter deterministic result and can be retried", async () => {
    const database = createDatabase();
    const provider = new MockCodeExecutionProvider([
        { state: "completed", outcome: "accepted", stdout: "2\n", executionTimeMs: 4, memoryUsedMb: 2 },
        { state: "completed", outcome: "accepted", stdout: "secret output\n", executionTimeMs: 5, memoryUsedMb: 2 }
    ]);
    let evaluationCalls = 0;
    const service = createCodingExecutionService(provider, database, undefined, async (input) => {
        evaluationCalls += 1;
        if (evaluationCalls === 1) throw new Error("provider unavailable");
        return evaluateCodingSubmission(input, async () => ({
            summary: "Reviewed.",
            problemSolvingApproach: "Use a map.",
            algorithmExplanation: "Check complements.",
            timeComplexity: "O(n).",
            spaceComplexity: "O(n).",
            codeQuality: "Readable.",
            optimizationSuggestions: [],
            alternativeApproaches: [],
            conceptualWeaknesses: [],
            interviewerFeedback: "Explain the trade-off.",
            suggestedFollowUpTopic: "Hashing"
        }));
    });

    const created = await service.createExecution(createInput({
        operation: "submit",
        idempotencyKey: "evaluation-retry-001"
    }));
    const first = await service.getExecution({ userId, interviewId, jobId: created.job.id });
    assert.equal(first.status, "completed");
    assert.equal(first.result.outcome, "accepted");
    assert.equal(first.evaluation, null);
    assert.equal(first.evaluationStatus, "unavailable");

    const retry = await service.getExecution({ userId, interviewId, jobId: created.job.id });
    assert.equal(retry.status, "completed");
    assert.equal(retry.result.outcome, "accepted");
    assert.equal(retry.evaluationStatus, "available");
    assert.equal(evaluationCalls, 2);
});

test("compilation errors, runtime errors, timeouts, memory and output limits remain deterministic outcomes", async (t) => {
    const scenarios = [
        ["compilation_error", { outcome: "compilation_error", stdout: null }],
        ["runtime_error", { outcome: "runtime_error", stdout: null }],
        ["time_limit_exceeded", { outcome: "time_limit_exceeded", stdout: null }],
        ["memory_limit_exceeded", { outcome: "memory_limit_exceeded", stdout: null, memoryUsedMb: 257 }],
        ["output_limit_exceeded", { outcome: "accepted", stdout: "x".repeat(1_048_577) }]
    ];

    for (const [outcome, providerResult] of scenarios) {
        await t.test(outcome, async () => {
            const database = createDatabase();
            const provider = new MockCodeExecutionProvider([{
                state: "completed",
                executionTimeMs: 1,
                memoryUsedMb: 1,
                ...providerResult
            }]);
            const service = createCodingExecutionService(provider, database);
            const created = await service.createExecution(createInput({ idempotencyKey: `execution-key-${outcome}` }));
            const completed = await service.getExecution({ userId, interviewId, jobId: created.job.id });
            assert.equal(completed.result.outcome, outcome);
        });
    }
});

test("provider submit timeout produces a terminal safe failure without source or provider details", async () => {
    const database = createDatabase();
    const provider = new MockCodeExecutionProvider();
    provider.submitError = new CodeExecutionProviderError("private provider error", true, "timeout");
    const service = createCodingExecutionService(provider, database);

    await assert.rejects(
        service.createExecution(createInput()),
        (error) => error instanceof CodingExecutionServiceError &&
            error.statusCode === 503 && typeof error.executionJobId === "string" &&
            !error.message.includes("private")
    );
    assert.equal(database.jobs[0].status, "failed");
    assert.equal(database.submissions[0].execution_outcome, "infrastructure_error");
    assert.equal(JSON.stringify(database.jobs[0]).includes("candidate"), false);
});

test("provider read retries are bounded and unavailable jobs remain recoverable", async (t) => {
    await t.test("retries a transient status read and succeeds", async () => {
        const database = createDatabase();
        const provider = new MockCodeExecutionProvider([{
            state: "completed",
            outcome: "accepted",
            stdout: "2\n",
            executionTimeMs: 1,
            memoryUsedMb: 1
        }]);
        const service = createCodingExecutionService(provider, database);
        const created = await service.createExecution(createInput());
        provider.getError = new CodeExecutionProviderError("provider down", true);
        setTimeout(() => { provider.getError = null; }, 5);
        const result = await service.getExecution({ userId, interviewId, jobId: created.job.id });
        assert.equal(result.status, "completed");
        assert.equal(provider.getBatchCalls, 2);
    });

    await t.test("does not mutate the job after bounded provider failure", async () => {
        const database = createDatabase();
        const provider = new MockCodeExecutionProvider();
        const service = createCodingExecutionService(provider, database);
        const created = await service.createExecution(createInput());
        provider.getError = new CodeExecutionProviderError("provider down", true);
        await assert.rejects(
            service.getExecution({ userId, interviewId, jobId: created.job.id }),
            (error) => error instanceof CodingExecutionServiceError && error.statusCode === 503
        );
        assert.equal(provider.getBatchCalls, 3);
        assert.equal(database.jobs[0].status, "queued");
    });
});

test("execution job lookup scopes by user and interview and hides unknown jobs", async () => {
    const database = createDatabase();
    const provider = new MockCodeExecutionProvider();
    const service = createCodingExecutionService(provider, database);
    await assert.rejects(
        service.getExecution({
            userId: otherUserId,
            interviewId,
            jobId: "99999999-9999-4999-8999-999999999999"
        }),
        (error) => error instanceof CodingExecutionServiceError && error.statusCode === 404
    );
    const scopedQuery = database.queries.find((entry) => entry.sql.includes("FROM coding_execution_jobs AS j"));
    assert.match(scopedQuery.sql, /j\.id = \$1 AND j\.coding_interview_id = \$2 AND j\.user_id = \$3/);
    assert.deepEqual(scopedQuery.values, [
        "99999999-9999-4999-8999-999999999999",
        interviewId,
        otherUserId
    ]);
});

test("queued and processing provider states remain nonterminal", async () => {
    const database = createDatabase();
    const provider = new MockCodeExecutionProvider([{
        state: "queued",
        outcome: null,
        stdout: null,
        executionTimeMs: null,
        memoryUsedMb: null
    }]);
    const service = createCodingExecutionService(provider, database);
    const created = await service.createExecution(createInput());
    const queued = await service.getExecution({ userId, interviewId, jobId: created.job.id });
    assert.equal(queued.status, "queued");

    provider.results[0].state = "processing";
    const processing = await service.getExecution({ userId, interviewId, jobId: created.job.id });
    assert.equal(processing.status, "running");
});
