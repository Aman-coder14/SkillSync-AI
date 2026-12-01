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
