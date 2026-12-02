const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const jwt = require("jsonwebtoken");
const pool = require("../dist/config/database.js").default;
const dashboardRoutes = require("../dist/routes/dashboard.routes.js").default;
const { dashboardRangeStart, getDashboardAnalytics } = require("../dist/services/dashboard.service.js");

const userId = "22222222-2222-4222-8222-222222222222";
const secret = "dashboard-analytics-test-secret";

function result(rows = []) {
    return { rows };
}

function databaseFor(rowsByTag = {}) {
    const calls = [];
    return {
        calls,
        async query(sql, values) {
            const tag = sql.match(/\/\* dashboard:([a-z-]+) \*\//)?.[1];
            calls.push({ tag, sql, values });
            return result(rowsByTag[tag] ?? []);
        }
    };
}

test("date range start is bounded and all-time has no start", () => {
    const now = new Date("2026-07-14T12:00:00.000Z");
    assert.equal(dashboardRangeStart("7d", now), "2026-07-07T12:00:00.000Z");
    assert.equal(dashboardRangeStart("30d", now), "2026-06-14T12:00:00.000Z");
    assert.equal(dashboardRangeStart("90d", now), "2026-04-15T12:00:00.000Z");
    assert.equal(dashboardRangeStart("all", now), null);
});

test("aggregates persisted metrics using owner-scoped parameterized queries", async () => {
    const now = new Date("2026-07-14T12:00:00.000Z");
    const database = databaseFor({
        resume: [{
            total: "3", parsed: "2", profile_skills: ["TypeScript", "SQL"], skills_count: "23",
            project_count: "4", experience_count: "2", education_count: "1",
            certification_count: "1", achievement_count: "0", has_summary: true,
            profile_updated_at: now
        }],
        jobs: [{ total: "5", analyzed: "4", matched: "2", average_compatibility: "81.25" }],
        matches: [{ id: "job-1", title: "Engineer", company: "Example", score: "81.25", updated_at: now }],
        interviews: [{
            total: "3", completed: "2", in_progress: "1", average_score: "79",
            technical_accuracy: "75", relevance: "80", depth: "78", communication: "83"
        }],
        "interview-trend": [{ interview_id: "interview-1", started_at: now, score: "79", answered: "4" }],
        "interview-topics": [{ topic: "Algorithms", score: "72", answered: "3" }],
        "recent-interviews": [{ id: "interview-1", status: "completed", started_at: now, score: "79", answered: "4" }],
        coding: [{
            sessions: "2", completed_sessions: "1", submission_attempts: "6", problems_attempted: "4",
            problems_solved: "2", accepted_submissions: "3", terminal_submissions: "5",
            passed_tests: "18", total_tests: "24"
        }],
        "coding-trend": [{ date: now, attempts: "3", accepted: "2" }],
        "coding-topics": [{ topic: "arrays", attempts: "3", solved: "2" }],
        "code-reviews": [{
            total: "2", bug_findings: "1", security_findings: "2", performance_findings: "3",
            low_count: "2", medium_count: "2", high_count: "1", critical_count: "1"
        }],
        "recent-code-reviews": [{ id: "review-1", language: "typescript", review_mode: "general", created_at: now }],
        activities: [{ id: "job-1", kind: "job", title: "Engineer", occurred_at: now, href: "/dashboard#job-heading" }]
    });

    const analytics = await getDashboardAnalytics(userId, "30d", database, now);
    assert.equal(database.calls.length, 13);
    assert.ok(database.calls.every((call) => call.values[0] === userId));
    assert.ok(database.calls.every((call) => call.sql.includes("$1")));
    assert.equal(database.calls.find((call) => call.tag === "interviews").values[1], "2026-06-14T12:00:00.000Z");
    assert.equal(analytics.resume.latestProfile.skillsCount, 23);
    assert.deepEqual(analytics.resume.latestProfile.skills, ["TypeScript", "SQL"]);
    assert.equal(analytics.jobs.averageCompatibility, 81.25);
    assert.equal(analytics.interviews.completed, 2);
    assert.equal(analytics.coding.accuracy, 60);
    assert.equal(analytics.coding.passedTests, 18);
    assert.equal(analytics.codeReviews.severity.critical, 1);
    assert.equal(analytics.activities[0].href, "/dashboard#job-heading");
});

test("each dashboard query references its required schema relations", async () => {
    const database = databaseFor();
    await getDashboardAnalytics(userId, "all", database);

    const expectedRelationsByQuery = {
        resume: ["resumes"],
        jobs: ["jobs"],
        matches: ["jobs"],
        interviews: ["interviews", "questions", "answers"],
        "interview-trend": ["interviews", "questions", "answers"],
        "interview-topics": ["interviews", "questions", "answers"],
        "recent-interviews": ["interviews", "questions", "answers"],
        coding: ["coding_interviews", "coding_submissions"],
        "coding-trend": ["coding_submissions"],
        "coding-topics": ["coding_submissions", "coding_interviews", "coding_problems"],
        "code-reviews": ["code_reviews"],
        "recent-code-reviews": ["code_reviews"],
        activities: ["resumes", "jobs", "interviews", "coding_interviews", "code_reviews"]
    };

    assert.deepEqual(
        database.calls.map((call) => call.tag).sort(),
        Object.keys(expectedRelationsByQuery).sort()
    );
    for (const call of database.calls) {
        for (const relation of expectedRelationsByQuery[call.tag]) {
            assert.match(call.sql, new RegExp(`\\b(?:FROM|JOIN)\\s+${relation}\\b`, "i"), `${call.tag} must reference ${relation}`);
        }
    }
});

test("logs the query ID and missing relation without exposing database error details", async (t) => {
    const diagnostics = [];
    const originalConsoleError = console.error;
    console.error = (message) => diagnostics.push(message);
    t.after(() => { console.error = originalConsoleError; });

    const database = {
        async query(sql) {
            const queryId = sql.match(/\/\* dashboard:([a-z-]+) \*\//)?.[1];
            if (queryId === "coding-trend") {
                throw Object.assign(new Error('relation "coding_submissions" does not exist'), {
                    code: "42P01",
                    detail: "private row data"
                });
            }
            return result();
        }
    };

    await assert.rejects(getDashboardAnalytics(userId, "all", database));
    assert.deepEqual(diagnostics.map((message) => JSON.parse(message)), [{
        queryId: "coding-trend",
        sqlState: "42P01",
        relation: "coding_submissions"
    }]);
    assert.doesNotMatch(diagnostics[0], /private row data/);
});

test("logs a missing column and schema without exposing the PostgreSQL error message", async (t) => {
    const diagnostics = [];
    const originalConsoleError = console.error;
    console.error = (message) => diagnostics.push(message);
    t.after(() => { console.error = originalConsoleError; });

    const database = {
        async query(sql) {
            const queryId = sql.match(/\/\* dashboard:([a-z-]+) \*\//)?.[1];
            if (queryId === "jobs") {
                throw Object.assign(new Error('column "match_data" does not exist'), {
                    code: "42703",
                    schema: "public",
                    detail: "private row data"
                });
            }
            return result();
        }
    };

    await assert.rejects(getDashboardAnalytics(userId, "all", database));
    assert.deepEqual(diagnostics.map((message) => JSON.parse(message)), [{
        queryId: "jobs",
        sqlState: "42703",
        schema: "public",
        column: "match_data"
    }]);
    assert.doesNotMatch(diagnostics[0], /private row data/);
});

test("dashboard analytics queries execute against the isolated PostgreSQL schema", async (t) => {
    if (process.env.SKILLSYNC_TEST_DATABASE !== "1" || !process.env.DATABASE_URL) {
        t.skip("requires SKILLSYNC_TEST_DATABASE=1 and the isolated testing database URL");
        return;
    }

    const { Pool } = require("pg");
    const testPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    let client;
    let queryQueue = Promise.resolve();
    let transactionOpen = false;
    try {
        client = await testPool.connect();
        await client.query("BEGIN READ ONLY");
        transactionOpen = true;
        const context = await client.query(
            "SELECT current_schema() AS schema, current_setting('search_path') AS search_path"
        );
        assert.ok(context.rows[0].schema);
        assert.match(context.rows[0].search_path, /public/);

        const requiredRelations = [
            "users", "resumes", "jobs", "interviews", "questions", "answers",
            "coding_problems", "coding_test_cases", "coding_interviews", "coding_submissions",
            "coding_execution_jobs", "coding_problem_public_metadata", "coding_sample_test_cases_public",
            "code_reviews", "code_review_rate_limits"
        ];
        const inventory = await client.query(
            "SELECT name, to_regclass(name) IS NOT NULL AS visible FROM unnest($1::text[]) AS relations(name)",
            [requiredRelations]
        );
        assert.deepEqual(
            inventory.rows.filter((row) => !row.visible).map((row) => row.name),
            [],
            "migrations 001-008 relations and views must resolve in the application search_path"
        );

        const migrationColumns = {
            jobs: ["match_data", "match_resume_id", "match_updated_at"],
            questions: ["source", "objective"],
            coding_interviews: ["creation_idempotency_key", "creation_request_fingerprint"],
            coding_execution_jobs: ["provider_submission_references"]
        };
        for (const [table, columns] of Object.entries(migrationColumns)) {
            const result = await client.query(
                `SELECT column_name
                 FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = $1 AND column_name = ANY($2::text[])`,
                [table, columns]
            );
            assert.deepEqual(result.rows.map((row) => row.column_name).sort(), [...columns].sort(), `${table} migration columns`);
        }

        const seed = await client.query(
            `SELECT COUNT(DISTINCT problem.id)::INTEGER AS problems,
                    COUNT(test_case.id)::INTEGER AS cases,
                    COUNT(test_case.id) FILTER (WHERE NOT test_case.is_hidden)::INTEGER AS samples,
                    COUNT(test_case.id) FILTER (WHERE test_case.is_hidden)::INTEGER AS hidden
             FROM coding_problems AS problem
             LEFT JOIN coding_test_cases AS test_case ON test_case.problem_id = problem.id
             WHERE problem.slug = ANY($1::TEXT[]) AND problem.version = 1`,
            [["pair-sum-indices", "first-occurrence-search", "shortest-grid-route"]]
        );
        assert.deepEqual(seed.rows[0], { problems: 3, cases: 12, samples: 6, hidden: 6 });

        const serialDatabase = {
            query: (sql, values) => {
                const result = queryQueue.then(() => client.query(sql, values));
                queryQueue = result.then(() => undefined, () => undefined);
                return result;
            }
        };
        await getDashboardAnalytics("00000000-0000-4000-8000-000000000001", "all", serialDatabase);
        await client.query("ROLLBACK");
        transactionOpen = false;
    } finally {
        await queryQueue;
        if (client) {
            if (transactionOpen) await client.query("ROLLBACK");
            client.release();
        }
        await testPool.end();
    }
});

test("returns explicit empty analytics when the user has no saved data", async () => {
    const analytics = await getDashboardAnalytics(userId, "all", databaseFor(), new Date("2026-07-14T12:00:00Z"));
    assert.equal(analytics.resume.total, 0);
    assert.equal(analytics.resume.latestProfile, null);
    assert.equal(analytics.jobs.averageCompatibility, null);
    assert.equal(analytics.interviews.averageScore, null);
    assert.equal(analytics.coding.accuracy, null);
    assert.deepEqual(analytics.activities, []);
});

test("dashboard endpoint requires authentication and validates date range", async (t) => {
    const originalSecret = process.env.JWT_SECRET;
    const originalQuery = pool.query;
    process.env.JWT_SECRET = secret;
    pool.query = async () => result();

    const app = express();
    app.use("/api/dashboard", dashboardRoutes);
    app.use("/api", dashboardRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(async () => {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        pool.query = originalQuery;
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    const baseUrl = `http://127.0.0.1:${server.address().port}/api/dashboard/analytics`;
    const unauthorized = await fetch(baseUrl);
    assert.equal(unauthorized.status, 401);

    const token = jwt.sign({}, secret, { subject: userId, algorithm: "HS256" });
    const invalidRange = await fetch(`${baseUrl}?range=forever`, {
        headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(invalidRange.status, 400);

    const valid = await fetch(`${baseUrl}?range=7d`, {
        headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(valid.status, 200);
    const body = await valid.json();
    assert.equal(body.analytics.range, "7d");
    assert.equal(body.analytics.resume.total, 0);

    const aliasBaseUrl = `http://127.0.0.1:${server.address().port}/api/analytics`;
    const alias = await fetch(`${aliasBaseUrl}?range=30d`, {
        headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(alias.status, 200);
    assert.equal((await alias.json()).analytics.range, "30d");

    const diagnostics = [];
    const originalConsoleError = console.error;
    const databaseError = Object.assign(new Error("private query details and parameters"), {
        code: "42P01",
        detail: "private database detail"
    });
    pool.query = () => { throw databaseError; };
    console.error = (message) => diagnostics.push(message);
    try {
        const failed = await fetch(`${aliasBaseUrl}?range=7d`, {
            headers: { authorization: `Bearer ${token}` }
        });
        assert.equal(failed.status, 500);
        assert.deepEqual(await failed.json(), { error: "Dashboard analytics could not be loaded." });
    } finally {
        console.error = originalConsoleError;
    }

    assert.deepEqual(diagnostics.map((message) => JSON.parse(message)), [
        { queryId: "resume", sqlState: "42P01" },
        { queryId: "jobs", sqlState: "42P01" },
        { queryId: "matches", sqlState: "42P01" },
        { queryId: "interviews", sqlState: "42P01" },
        { queryId: "interview-trend", sqlState: "42P01" },
        { queryId: "interview-topics", sqlState: "42P01" },
        { queryId: "recent-interviews", sqlState: "42P01" },
        { queryId: "coding", sqlState: "42P01" },
        { queryId: "coding-trend", sqlState: "42P01" },
        { queryId: "coding-topics", sqlState: "42P01" },
        { queryId: "code-reviews", sqlState: "42P01" },
        { queryId: "recent-code-reviews", sqlState: "42P01" },
        { queryId: "activities", sqlState: "42P01" }
    ]);
});
