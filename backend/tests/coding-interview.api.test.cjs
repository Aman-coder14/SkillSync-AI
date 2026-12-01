const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const jwt = require("jsonwebtoken");
const pool = require("../dist/config/database.js").default;
const codingRoutes = require("../dist/routes/coding-interview.routes.js").default;

const userId = "33333333-3333-4333-8333-333333333333";
const interviewId = "11111111-1111-4111-8111-111111111111";
const problemIds = [
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
];
const originalSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = "coding-api-test-secret";

function problem(id, topic, difficulty, title) {
    return {
        id,
        title,
        description: `Original ${title} statement.`,
        constraints: ["1 <= n <= 100"],
        topic,
        difficulty,
        supported_languages: ["cpp", "java", "python"],
        starter_code: { python: "def solve():\n    pass" },
        time_complexity_guidance: null,
        space_complexity_guidance: null,
        version: 1
    };
}

const bank = [
    problem(problemIds[0], "arrays", "introductory", "Pair Sum"),
    problem(problemIds[1], "binary_search", "intermediate", "First Match"),
    problem(problemIds[2], "graphs", "advanced", "Reachable Nodes")
];

function interviewRow(plan = [
    { problemId: problemIds[0], topic: "arrays", difficulty: "introductory", sequence: 1, required: true },
    { problemId: problemIds[1], topic: "binary_search", difficulty: "intermediate", sequence: 2, required: true },
    { problemId: problemIds[2], topic: "graphs", difficulty: "advanced", sequence: 3, required: true }
]) {
    return {
        id: interviewId,
        status: "in_progress",
        selected_topic: "arrays",
        starting_difficulty: "introductory",
        current_difficulty: "introductory",
        language: "python",
        session_plan: plan,
        progress: {
            requiredProblemCount: 3,
            terminalProblemCount: 0,
            passedProblemCount: 0,
            percentage: 0,
            allHiddenTestsPassed: null
        },
        current_problem_id: problemIds[0],
        started_at: "2026-11-05T00:00:00.000Z",
        completed_at: null
    };
}

async function withServer(t) {
    const app = express();
    app.use(express.json());
    app.use("/api/coding", codingRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
    return `http://127.0.0.1:${server.address().port}/api/coding`;
}

function token(subject = userId) {
    return jwt.sign({}, process.env.JWT_SECRET, { subject, algorithm: "HS256" });
}

function authHeaders(subject = userId) {
    return { authorization: `Bearer ${token(subject)}` };
}

function restorePool(t) {
    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    t.after(() => {
        pool.query = originalQuery;
        pool.connect = originalConnect;
    });
}

function setSessionCreationDatabase(t, availableProblems = bank) {
    const interviews = new Map();
    let lockTail = Promise.resolve();
    let insertCount = 0;
    pool.connect = async () => {
        let releaseLock;
        return {
            async query(sql, values = []) {
                if (sql === "BEGIN") return { rows: [] };
                if (sql.includes("pg_advisory_xact_lock")) {
                    const previousLock = lockTail;
                    lockTail = new Promise((resolve) => { releaseLock = resolve; });
                    await previousLock;
                    return { rows: [] };
                }
                if (sql.includes("FROM coding_interviews") && sql.includes("creation_idempotency_key")) {
                    const existing = interviews.get(`${values[0]}:${values[1]}`);
                    return { rows: existing ? [existing] : [] };
                }
                if (sql.includes("INSERT INTO coding_interviews")) {
                    insertCount += 1;
                    const row = {
                        ...interviewRow(JSON.parse(values[4])),
                        id: insertCount === 1 ? interviewId : "22222222-2222-4222-8222-222222222222",
                        creation_request_fingerprint: values[7]
                    };
                    interviews.set(`${values[0]}:${values[6]}`, row);
                    return { rows: [row] };
                }
                if (sql.includes("FROM coding_problem_public_metadata")) {
                    if (sql.includes("WHERE id = $1")) {
                        return { rows: availableProblems.filter((problem) => problem.id === values[0]) };
                    }
                    return { rows: availableProblems };
                }
                if (sql === "COMMIT" || sql === "ROLLBACK") {
                    releaseLock?.();
                    releaseLock = undefined;
                    return { rows: [] };
                }
                return { rows: [] };
            },
            release() {
                releaseLock?.();
            }
        };
    };
    return {
        count: () => insertCount,
        interviews
    };
}

async function postInterview(base, key, payload = {
    topic: "arrays",
    difficulty: "introductory",
    language: "python"
}) {
    return fetch(`${base}/interviews`, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify(payload)
    });
}

test("coding endpoints require a valid authenticated user", async (t) => {
    const base = await withServer(t);
    const response = await fetch(`${base}/problems`);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Authentication required" });

    const executionResponse = await fetch(
        `${base}/interviews/${interviewId}/execution-jobs/${interviewId}`
    );
    assert.equal(executionResponse.status, 401);
    const historyResponse = await fetch(`${base}/interviews/${interviewId}/submissions`);
    const reportResponse = await fetch(`${base}/interviews/${interviewId}/report`);
    assert.equal(historyResponse.status, 401);
    assert.equal(reportResponse.status, 401);
});

test("problem listing validates filters and returns public metadata only", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    let query;
    pool.query = async (sql, values) => {
        query = { sql, values };
        return { rows: [bank[0]] };
    };

    const response = await fetch(`${base}/problems?topic=arrays&difficulty=introductory`, {
        headers: authHeaders()
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(query.values, ["arrays", "introductory"]);
    assert.match(query.sql, /coding_problem_public_metadata/);
    assert.doesNotMatch(query.sql, /coding_test_cases|expected_output|is_hidden/);
    assert.deepEqual(body.problems[0], {
        id: problemIds[0],
        title: "Pair Sum",
        description: "Original Pair Sum statement.",
        constraints: ["1 <= n <= 100"],
        topic: "arrays",
        difficulty: "introductory",
        supportedLanguages: ["cpp", "java", "python"],
        starterCode: { python: "def solve():\n    pass" },
        timeComplexityGuidance: null,
        spaceComplexityGuidance: null,
        version: 1
    });
    assert.equal(JSON.stringify(body).includes("expected_output"), false);
});

test("invalid problem filters are rejected before database access", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    let queried = false;
    pool.query = async () => {
        queried = true;
        return { rows: [] };
    };
    const response = await fetch(`${base}/problems?difficulty=impossible`, { headers: authHeaders() });
    assert.equal(response.status, 400);
    assert.equal(queried, false);
});

test("session creation uses an owner-scoped transaction and assigns three eligible problems", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    const database = setSessionCreationDatabase(t);
    const response = await postInterview(base, "creation-key-000001");
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.reused, false);
    assert.deepEqual(body.interview.plan.plannedProblems.map((item) => item.problemId), problemIds);
    assert.deepEqual(body.interview.currentProblem, {
        id: problemIds[0],
        title: "Pair Sum",
        description: "Original Pair Sum statement.",
        constraints: ["1 <= n <= 100"],
        topic: "arrays",
        difficulty: "introductory",
        supportedLanguages: ["cpp", "java", "python"],
        starterCode: { python: "def solve():\n    pass" },
        timeComplexityGuidance: null,
        spaceComplexityGuidance: null,
        version: 1
    });
    assert.equal(database.count(), 1);
    assert.equal([...database.interviews.values()][0].creation_request_fingerprint.length, 64);
});

test("retrying the same creation request reuses the original session", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    const database = setSessionCreationDatabase(t);
    const first = await postInterview(base, "creation-key-000002");
    const firstBody = await first.json();
    const retry = await postInterview(base, "creation-key-000002");
    const retryBody = await retry.json();
    assert.equal(first.status, 201);
    assert.equal(retry.status, 200);
    assert.equal(retryBody.reused, true);
    assert.equal(retryBody.interview.id, firstBody.interview.id);
    assert.equal(database.count(), 1);
});

test("identical settings with a new idempotency key create a new interview", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    const database = setSessionCreationDatabase(t);
    const first = await postInterview(base, "creation-key-000003");
    const second = await postInterview(base, "creation-key-000004");
    const firstBody = await first.json();
    const secondBody = await second.json();
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(firstBody.reused, false);
    assert.equal(secondBody.reused, false);
    assert.notEqual(firstBody.interview.id, secondBody.interview.id);
    assert.equal(database.count(), 2);
});

test("concurrent duplicate creation requests produce one session", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    const database = setSessionCreationDatabase(t);
    const responses = await Promise.all([
        postInterview(base, "creation-key-000005"),
        postInterview(base, "creation-key-000005")
    ]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
    assert.equal(database.count(), 1);
    assert.equal(bodies[0].interview.id, bodies[1].interview.id);
});

test("creation idempotency key cannot be reused with a different payload", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    setSessionCreationDatabase(t);
    await postInterview(base, "creation-key-000006");
    const response = await postInterview(base, "creation-key-000006", {
        topic: "graphs",
        difficulty: "advanced",
        language: "cpp"
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
        error: "Idempotency key was already used with different interview settings."
    });
});

test("session creation rejects requests without an idempotency key", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    let connected = false;
    pool.connect = async () => {
        connected = true;
        throw new Error("database should not be reached");
    };
    const response = await fetch(`${base}/interviews`, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        body: JSON.stringify({ topic: "arrays", difficulty: "introductory", language: "python" })
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "A valid Idempotency-Key header is required." });
    assert.equal(connected, false);
});

test("session creation rejects invalid input and insufficient eligible problem banks", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    let connected = false;
    pool.connect = async () => {
        connected = true;
        throw new Error("should not connect");
    };
    const invalid = await fetch(`${base}/interviews`, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json", "Idempotency-Key": "creation-key-000007" },
        body: JSON.stringify({ userId, topic: "arrays", difficulty: "introductory", language: "python" })
    });
    assert.equal(invalid.status, 400);
    assert.equal(connected, false);

    setSessionCreationDatabase(t, [bank[0]]);
    const insufficient = await postInterview(base, "creation-key-000008");
    assert.equal(insufficient.status, 409);
    assert.deepEqual(await insufficient.json(), {
        error: "Not enough active coding problems are available for this topic and language."
    });
});

test("session listing scopes rows to the authenticated owner and exposes no test data", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    let query;
    pool.query = async (sql, values) => {
        query = { sql, values };
        return {
            rows: [{
                ...interviewRow(),
                current_problem_title: bank[0].title,
                current_problem_description: bank[0].description,
                current_problem_constraints: bank[0].constraints,
                current_problem_topic: bank[0].topic,
                current_problem_difficulty: bank[0].difficulty,
                current_problem_supported_languages: bank[0].supported_languages,
                current_problem_starter_code: bank[0].starter_code,
                current_problem_time_complexity_guidance: null,
                current_problem_space_complexity_guidance: null,
                current_problem_version: 1
            }]
        };
    };
    const response = await fetch(`${base}/interviews/`, { headers: authHeaders() });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(query.values, [userId]);
    assert.match(query.sql, /WHERE ci\.user_id = \$1/);
    assert.match(query.sql, /coding_problem_public_metadata/);
    assert.doesNotMatch(query.sql, /coding_test_cases|expected_output|is_hidden/);
    assert.equal(body.interviews.length, 1);
    assert.equal(body.interviews[0].currentProblem.id, problemIds[0]);
    assert.equal(JSON.stringify(body).includes("expected_output"), false);
});

test("individual session retrieval returns progress, current and planned public problem metadata", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    const queries = [];
    pool.query = async (sql, values) => {
        queries.push({ sql, values });
        if (sql.includes("FROM coding_interviews")) return { rows: [interviewRow()] };
        return { rows: bank };
    };

    const response = await fetch(`${base}/interviews/${interviewId}`, { headers: authHeaders() });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(queries[0].values, [interviewId, userId]);
    assert.match(queries[0].sql, /WHERE id = \$1 AND user_id = \$2/);
    assert.deepEqual(body.interview.progress, interviewRow().progress);
    assert.equal(body.interview.currentProblem.id, problemIds[0]);
    assert.deepEqual(body.interview.plan.plannedProblems.map((planned) => planned.problem.id), problemIds);
    assert.ok(queries.every((query) => !/coding_test_cases|expected_output|is_hidden|source_code/i.test(query.sql)));
    assert.equal(JSON.stringify(body).includes("source_code"), false);
    assert.equal(JSON.stringify(body).includes("expected_output"), false);
});

test("individual session retrieval rejects cross-user and unknown session IDs uniformly", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    let ownerQuery;
    pool.query = async (sql, values) => {
        ownerQuery = { sql, values };
        return { rows: [] };
    };

    const response = await fetch(`${base}/interviews/${interviewId}`, {
        headers: authHeaders("44444444-4444-4444-8444-444444444444")
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Coding interview not found" });
    assert.deepEqual(ownerQuery.values, [interviewId, "44444444-4444-4444-8444-444444444444"]);

    const unknown = await fetch(`${base}/interviews/99999999-9999-4999-8999-999999999999`, {
        headers: authHeaders()
    });
    assert.equal(unknown.status, 404);
    assert.deepEqual(await unknown.json(), { error: "Coding interview not found" });
});

function evaluationRecord() {
    return {
        summary: "The candidate used a map and should discuss duplicate values.",
        problemSolvingApproach: "Track each value in a lookup map.",
        algorithmExplanation: "Check for the complement before inserting the current value.",
        timeComplexity: "O(n) expected.",
        spaceComplexity: "O(n).",
        codeQuality: "The implementation is readable.",
        suggestions: ["Explain the map invariant."],
        alternativeApproaches: ["Sort and use two pointers."],
        conceptualWeaknesses: ["Discuss duplicate handling."],
        interviewerFeedback: "Explain the trade-offs.",
        suggestedFollowUpTopic: "hash_tables",
        verifiedExecutionOutcome: "accepted",
        executionSummary: { passedTestCount: 4, totalTestCount: 4 },
        caveats: ["AI feedback is advisory."],
        generatedAt: "2026-11-05T00:00:00.000Z"
    };
}

test("submission history is owner-scoped, paginated, and excludes source and per-test details", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    const queries = [];
    pool.query = async (sql, values) => {
        queries.push({ sql, values });
        if (sql.includes("FROM coding_interviews")) return { rows: [{ id: interviewId }] };
        if (sql.includes("COUNT(*)")) return { rows: [{ total: 3 }] };
        return {
            rows: [{
                id: "55555555-5555-4555-8555-555555555555",
                problem_id: problemIds[0],
                problem_title: "Pair Sum",
                operation: "submit",
                language: "python",
                attempt_number: 2,
                status: "completed",
                execution_outcome: "wrong_answer",
                test_summary: {
                    passedTestCount: 3,
                    totalTestCount: 4,
                    hiddenTestCount: 2,
                    hiddenPassedTestCount: 1,
                    tests: [{ visibility: "hidden", passed: false, input: "secret input", expected: "secret output" }]
                },
                ai_evaluation: evaluationRecord(),
                source_code: "print('must not appear')",
                created_at: "2026-11-05T00:00:00.000Z",
                completed_at: "2026-11-05T00:00:01.000Z"
            }]
        };
    };

    const response = await fetch(`${base}/interviews/${interviewId}/submissions?limit=1&offset=1`, {
        headers: authHeaders()
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(queries[0].values, [interviewId, userId]);
    assert.match(queries[1].sql, /coding_interview_id = \$1 AND user_id = \$2/);
    assert.match(queries[2].sql, /LIMIT \$3 OFFSET \$4/);
    assert.deepEqual(queries[2].values, [interviewId, userId, 1, 1]);
    assert.doesNotMatch(queries[2].sql, /source_code|expected_output|coding_test_cases/i);
    assert.deepEqual(body.pagination, { limit: 1, offset: 1, total: 3, hasMore: true });
    assert.equal(body.submissions[0].problemTitle, "Pair Sum");
    assert.equal(body.submissions[0].attemptNumber, 2);
    assert.deepEqual(body.submissions[0].testSummary, {
        passedTestCount: 3,
        totalTestCount: 4,
        hiddenTestCount: 2,
        hiddenPassedTestCount: 1
    });
    assert.deepEqual(body.submissions[0].aiEvaluation, evaluationRecord());
    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes("must not appear"), false);
    assert.equal(serialized.includes("secret input"), false);
    assert.equal(serialized.includes("secret output"), false);
    assert.equal(serialized.includes('"tests"'), false);
});

test("submission history rejects cross-user access and invalid pagination", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    let queries = 0;
    pool.query = async () => {
        queries += 1;
        return { rows: [] };
    };
    const crossUser = await fetch(`${base}/interviews/${interviewId}/submissions`, {
        headers: authHeaders("44444444-4444-4444-8444-444444444444")
    });
    assert.equal(crossUser.status, 404);
    assert.deepEqual(await crossUser.json(), { error: "Coding interview not found" });
    assert.equal(queries, 1);

    const invalid = await fetch(`${base}/interviews/${interviewId}/submissions?limit=101`, {
        headers: authHeaders()
    });
    assert.equal(invalid.status, 400);
    assert.equal(queries, 1);
});

test("coding report marks an unfinished interview incomplete and does not invent metrics", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    pool.query = async (sql) => {
        if (sql.includes("jsonb_to_recordset")) return { rows: [] };
        return {
            rows: [{
                id: interviewId,
                status: "in_progress",
                selected_topic: "arrays",
                starting_difficulty: "introductory",
                current_difficulty: "intermediate",
                session_plan: interviewRow().session_plan,
                started_at: "2026-11-05T00:00:00.000Z",
                completed_at: null
            }]
        };
    };
    const response = await fetch(`${base}/interviews/${interviewId}/report`, { headers: authHeaders() });
    const report = await response.json();
    assert.equal(response.status, 200);
    assert.equal(report.status, "in_progress");
    assert.equal(report.completionStatus, "incomplete");
    assert.equal(report.plannedProblemCount, 3);
    assert.equal(report.attemptedProblemCount, 0);
    assert.equal(report.completedProblemCount, 0);
    assert.equal(report.verifiedExecutionMetrics.passedTestCount, null);
    assert.equal(report.verifiedExecutionMetrics.totalTestCount, null);
    assert.equal(report.aiAssessment.aiInterviewerSummary, null);
    assert.deepEqual(report.aiAssessment.strengths, null);
    assert.equal(JSON.stringify(report).includes("source_code"), false);
});

test("completed coding report reflects persisted metrics and validated advisory feedback", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    const aiEvaluation = evaluationRecord();
    const aggregateRows = [{
        problem_id: problemIds[0],
        problem_title: "Pair Sum",
        topic: "arrays",
        difficulty: "introductory",
        execution_request_count: 3,
        submission_attempt_count: 2,
        accepted_submission_count: 1,
        rejected_submission_count: 1,
        terminal_submission_count: 1,
        latest_outcome: "accepted",
        summarized_submit_count: 2,
        passed_test_count: 7,
        total_test_count: 8,
        latest_evaluation: aiEvaluation,
        latest_evaluation_created_at: "2026-11-05T00:00:02.000Z",
        languages_used: ["python"]
    }];
    pool.query = async (sql, values) => {
        if (sql.includes("jsonb_to_recordset")) {
            assert.deepEqual(values, [interviewId, userId, problemIds]);
            assert.match(sql, /s\.coding_interview_id = ci\.id AND s\.user_id = ci\.user_id/);
            return { rows: aggregateRows };
        }
        return {
            rows: [{
                id: interviewId,
                status: "completed",
                selected_topic: "arrays",
                starting_difficulty: "introductory",
                current_difficulty: "intermediate",
                session_plan: interviewRow().session_plan,
                started_at: "2026-11-05T00:00:00.000Z",
                completed_at: "2026-11-05T00:01:00.000Z"
            }]
        };
    };
    const response = await fetch(`${base}/interviews/${interviewId}/report`, { headers: authHeaders() });
    const report = await response.json();
    assert.equal(response.status, 200);
    assert.equal(report.completionStatus, "completed");
    assert.equal(report.totalSubmissionAttempts, 2);
    assert.equal(report.totalExecutionRequests, 3);
    assert.equal(report.acceptedSubmissionCount, 1);
    assert.equal(report.rejectedSubmissionCount, 1);
    assert.equal(report.attemptedProblemCount, 1);
    assert.equal(report.completedProblemCount, 1);
    assert.deepEqual(report.languagesUsed, ["python"]);
    assert.deepEqual(report.verifiedExecutionMetrics, {
        summarizedSubmitCount: 2,
        passedTestCount: 7,
        totalTestCount: 8
    });
    assert.deepEqual(report.problemResults[0].verifiedExecutionMetrics, {
        passedTestCount: 7,
        totalTestCount: 8
    });
    assert.equal(report.problemResults[0].aiAssessment.timeComplexity, aiEvaluation.timeComplexity);
    assert.deepEqual(report.aiAssessment.optimizationSuggestions, aiEvaluation.suggestions);
    assert.deepEqual(report.aiAssessment.weaknesses, aiEvaluation.conceptualWeaknesses);
    assert.deepEqual(report.aiAssessment.recommendedDsaTopics, ["hash_tables"]);
    assert.equal(report.aiAssessment.aiInterviewerSummary, `Pair Sum: ${aiEvaluation.summary}`);
    assert.equal(report.problemResults[1].aiAssessment, null);
    assert.equal(JSON.stringify(report).includes("expected_output"), false);
});

test("coding report returns not found for a session owned by another user", async (t) => {
    restorePool(t);
    const base = await withServer(t);
    let reportQueryReached = false;
    pool.query = async (sql) => {
        if (sql.includes("jsonb_to_recordset")) reportQueryReached = true;
        return { rows: [] };
    };
    const response = await fetch(`${base}/interviews/${interviewId}/report`, {
        headers: authHeaders("44444444-4444-4444-8444-444444444444")
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Coding interview not found" });
    assert.equal(reportQueryReached, false);
});

test.after(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
});
