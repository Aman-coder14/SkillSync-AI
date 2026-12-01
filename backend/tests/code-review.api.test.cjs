const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const jwt = require("jsonwebtoken");
const pool = require("../dist/config/database.js").default;
const codeReviewRoutes = require("../dist/routes/code-review.routes.js").default;
const aiService = require("../dist/services/ai.service.js");

const userId = "22222222-2222-4222-8222-222222222222";
const foreignUserId = "33333333-3333-4333-8333-333333333333";
const reviewId = "11111111-1111-4111-8111-111111111111";
const originalSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = "code-review-api-test-secret";

function record(id = reviewId) {
    return {
        id,
        language: "typescript",
        review_mode: "general",
        review: {
            summary: "Advisory feedback.",
            bugs: [],
            securityVulnerabilities: [],
            performanceImprovements: [],
            complexity: { time: "O(n)", space: "O(1)", explanation: "One pass." },
            codeQuality: [],
            maintainability: [],
            improvedCode: null,
            advisoryNotice: "AI-generated code review is advisory only."
        },
        created_at: "2026-11-05T12:00:00.000Z"
    };
}

function aiReview() {
    return {
        summary: "A mocked review found a boundary issue.",
        bugs: [{
            title: "Boundary issue",
            description: "The final element is skipped.",
            severity: "medium",
            line: 1,
            suggestedFix: "Include the last element.",
            improvedSnippet: null
        }],
        securityVulnerabilities: [],
        performanceImprovements: [],
        complexity: { time: "O(n)", space: "O(1)", explanation: "Single pass." },
        codeQuality: ["Use clear names."],
        maintainability: ["Keep functions focused."],
        improvedCode: null
    };
}

function token(subject = userId) {
    return jwt.sign({}, process.env.JWT_SECRET, { subject, algorithm: "HS256" });
}

function headers(subject = userId) {
    return { authorization: `Bearer ${token(subject)}` };
}

async function withServer(t) {
    const app = express();
    app.use(express.json());
    app.use("/api/code-reviews", codeReviewRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(() => new Promise((resolve, reject) =>
        server.close((error) => error ? reject(error) : resolve())
    ));
    return `http://127.0.0.1:${server.address().port}/api/code-reviews`;
}

function restorePool(t) {
    const originalQuery = pool.query;
    t.after(() => {
        pool.query = originalQuery;
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });
}

test("requires authentication and validates create input before calling AI", async (t) => {
    restorePool(t);
    const baseUrl = await withServer(t);
    let queryCount = 0;
    pool.query = async () => { queryCount += 1; throw new Error("Unexpected database request"); };

    const unauthorized = await fetch(baseUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ language: "typescript", reviewMode: "general", sourceCode: "const x=1;" })
    });
    assert.equal(unauthorized.status, 401);

    const invalid = await fetch(baseUrl, {
        method: "POST",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify({ language: "rust", reviewMode: "general", sourceCode: "fn main() {}" })
    });
    assert.equal(invalid.status, 400);

    const oversized = await fetch(baseUrl, {
        method: "POST",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify({
            language: "typescript",
            reviewMode: "general",
            sourceCode: "x".repeat(50 * 1024 + 1)
        })
    });
    assert.equal(oversized.status, 400);
    assert.match((await oversized.json()).error, /50 KB/);
    assert.equal(queryCount, 0);
});

test("history pagination is bounded and owner-scoped", async (t) => {
    restorePool(t);
    const baseUrl = await withServer(t);
    const calls = [];
    pool.query = async (sql, values) => {
        calls.push({ sql, values });
        if (sql.includes("COUNT(*)")) return { rows: [{ total: 1 }] };
        return { rows: [record()] };
    };

    const result = await fetch(`${baseUrl}?limit=10&offset=0`, { headers: headers() });
    assert.equal(result.status, 200);
    const body = await result.json();
    assert.equal(body.reviews.length, 1);
    assert.equal(body.pagination.total, 1);
    assert.equal(calls.length, 2);
    for (const call of calls) {
        assert.match(call.sql, /user_id = \$1/);
        assert.equal(call.values[0], userId);
    }

    const invalid = await fetch(`${baseUrl}?limit=101`, { headers: headers() });
    assert.equal(invalid.status, 400);
    const invalidOffset = await fetch(`${baseUrl}?offset=100001`, { headers: headers() });
    assert.equal(invalidOffset.status, 400);
});

test("individual review lookup rejects foreign-owned and unknown records", async (t) => {
    restorePool(t);
    const baseUrl = await withServer(t);
    const calls = [];
    pool.query = async (sql, values) => {
        calls.push({ sql, values });
        return { rows: values[1] === userId ? [{ id: reviewId }] : [] };
    };

    const foreign = await fetch(`${baseUrl}/${reviewId}`, { headers: headers(foreignUserId) });
    assert.equal(foreign.status, 404);
    assert.deepEqual(calls[0].values, [reviewId, foreignUserId]);
    assert.match(calls[0].sql, /id = \$1 AND user_id = \$2/);

    const invalidId = await fetch(`${baseUrl}/not-a-uuid`, { headers: headers() });
    assert.equal(invalidId.status, 404);
    assert.equal(calls.length, 1);
});

test("authenticated delete is owner-scoped and hides foreign-owned records", async (t) => {
    restorePool(t);
    const baseUrl = await withServer(t);
    const calls = [];
    pool.query = async (sql, values) => {
        calls.push({ sql, values });
        return { rows: values[1] === userId ? [{ id: reviewId }] : [] };
    };

    const foreign = await fetch(`${baseUrl}/${reviewId}`, {
        method: "DELETE",
        headers: headers(foreignUserId)
    });
    assert.equal(foreign.status, 404);
    assert.match(calls[0].sql, /DELETE FROM code_reviews WHERE id = \$1 AND user_id = \$2/);
    assert.deepEqual(calls[0].values, [reviewId, foreignUserId]);

    const ownReview = await fetch(`${baseUrl}/${reviewId}`, {
        method: "DELETE",
        headers: headers()
    });
    assert.equal(ownReview.status, 204);
    assert.deepEqual(calls[1].values, [reviewId, userId]);

    const unauthorized = await fetch(`${baseUrl}/${reviewId}`, { method: "DELETE" });
    assert.equal(unauthorized.status, 401);
    assert.equal(calls.length, 2);
});

test("code-review creation responds with 429 when the database rate limit is exhausted", async (t) => {
    restorePool(t);
    const baseUrl = await withServer(t);
    let aiRateLimitCount = 0;
    pool.query = async (sql) => {
        if (sql.includes("code_review_rate_limits")) aiRateLimitCount += 1;
        return { rows: [] };
    };

    const result = await fetch(baseUrl, {
        method: "POST",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify({
            language: "typescript",
            reviewMode: "general",
            sourceCode: "const safe = true;"
        })
    });
    assert.equal(result.status, 429);
    assert.equal(aiRateLimitCount, 1);
    assert.match((await result.json()).error, /limit reached/i);
});

test("mocked AI review is persisted and returned by owner-scoped history and detail APIs", async (t) => {
    restorePool(t);
    const baseUrl = await withServer(t);
    const originalGenerate = aiService.generateStructuredJson;
    const sourceCode = "function unsafeButUnexecuted() { return 1; }";
    const stored = record();
    aiService.generateStructuredJson = async () => aiReview();
    pool.query = async (sql, values = []) => {
        if (sql.includes("code_review_rate_limits")) return { rows: [{ user_id: userId }] };
        if (sql.includes("INSERT INTO code_reviews")) {
            assert.equal(values[0], userId);
            assert.equal(values[3], sourceCode);
            stored.language = values[1];
            stored.review_mode = values[2];
            stored.review = JSON.parse(values[4]);
            return { rows: [stored] };
        }
        if (sql.includes("COUNT(*)")) return { rows: [{ total: 1 }] };
        if (sql.includes("FROM code_reviews") && sql.includes("LIMIT $2 OFFSET $3")) {
            return { rows: [stored] };
        }
        if (sql.includes("WHERE id = $1 AND user_id = $2")) {
            return values[1] === userId ? { rows: [stored] } : { rows: [] };
        }
        throw new Error("Unexpected mocked SQL query");
    };
    t.after(() => { aiService.generateStructuredJson = originalGenerate; });

    const createdResponse = await fetch(baseUrl, {
        method: "POST",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify({ language: "javascript", reviewMode: "bugs", sourceCode })
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.review.review.summary, "A mocked review found a boundary issue.");
    assert.equal(JSON.stringify(created).includes(sourceCode), false);

    const historyResponse = await fetch(`${baseUrl}?limit=20&offset=0`, { headers: headers() });
    assert.equal(historyResponse.status, 200);
    const history = await historyResponse.json();
    assert.equal(history.reviews[0].id, reviewId);
    assert.equal(JSON.stringify(history).includes(sourceCode), false);

    const detailResponse = await fetch(`${baseUrl}/${reviewId}`, { headers: headers() });
    assert.equal(detailResponse.status, 200);
    const detail = await detailResponse.json();
    assert.equal(detail.review.review.bugs[0].title, "Boundary issue");
    assert.equal(JSON.stringify(detail).includes(sourceCode), false);
});
