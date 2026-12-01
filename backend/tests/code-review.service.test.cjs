const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
    AIProviderError,
    routeWithGeminiFallback,
    AIResponseError
} = require("../dist/services/ai.service.js");
const {
    createCodeReview,
    deleteCodeReview,
    generateCodeReview,
    MAX_CODE_REVIEW_SOURCE_BYTES,
    validateCodeReviewResult
} = require("../dist/services/code-review.service.js");
const reviewId = "11111111-1111-4111-8111-111111111111";

function validReview(overrides = {}) {
    return {
        summary: "Review summary.",
        bugs: [{
            title: "Boundary issue",
            description: "The condition skips the final element.",
            severity: "medium",
            line: 1,
            suggestedFix: "Include the last index.",
            improvedSnippet: null
        }],
        securityVulnerabilities: [],
        performanceImprovements: [],
        complexity: { time: "O(n)", space: "O(1)", explanation: "One pass and constant auxiliary storage." },
        codeQuality: ["Use a descriptive variable name."],
        maintainability: ["Keep input validation near the function boundary."],
        improvedCode: null,
        ...overrides
    };
}

test("generates and validates structured code review feedback", async () => {
    const calls = [];
    const result = await generateCodeReview({
        language: "typescript",
        reviewMode: "security",
        sourceCode: "const count = 0;"
    }, async (...args) => {
        calls.push(args);
        return validReview();
    });

    test("code review accepts a structured result returned through the shared Groq fallback", async () => {
        let geminiCalls = 0;
        let groqCalls = 0;
        const result = await generateCodeReview({
            language: "python",
            reviewMode: "performance",
            sourceCode: "sum(values)"
        }, async (_system, _contents, schema, operation) => {
            assert.ok(schema);
            assert.equal(operation, "reviewSourceCode");
            return routeWithGeminiFallback({
                operation,
                geminiModel: "gemini-mocked",
                groqModel: "groq-mocked",
                hasGeminiKey: true,
                hasGroqKey: true,
                callGemini: async () => {
                    geminiCalls += 1;
                    throw Object.assign(new Error("rate limited"), { status: 429 });
                },
                callGroq: async () => {
                    groqCalls += 1;
                    return validReview();
                }
            });
        });

        assert.equal(result.summary, "Review summary.");
        assert.equal(geminiCalls, 1);
        assert.equal(groqCalls, 1);
    });

    test("code review uses the Gemini result without invoking Groq on success", async () => {
        let geminiCalls = 0;
        let groqCalls = 0;
        const result = await generateCodeReview({
            language: "javascript",
            reviewMode: "general",
            sourceCode: "const value = 1;"
        }, async (_system, _contents, _schema, operation) => routeWithGeminiFallback({
            operation: operation ?? "reviewSourceCode",
            geminiModel: "gemini-mocked",
            groqModel: "groq-mocked",
            hasGeminiKey: true,
            hasGroqKey: true,
            callGemini: async () => {
                geminiCalls += 1;
                return validReview();
            },
            callGroq: async () => {
                groqCalls += 1;
                return validReview();
            }
        }));

        assert.equal(result.summary, "Review summary.");
        assert.equal(geminiCalls, 1);
        assert.equal(groqCalls, 0);
    });

    assert.equal(result.summary, "Review summary.");
    assert.match(result.advisoryNotice, /advisory only/);
    assert.equal(calls.length, 1);
    assert.match(calls[0][0], /untrusted data/);
    assert.match(calls[0][1], /const count/);
    assert.equal(calls[0][3], "reviewSourceCode");
});

test("rejects malformed AI feedback and out-of-range line references", () => {
    assert.throws(() => validateCodeReviewResult({ summary: "missing fields" }, "x"), AIResponseError);
    assert.throws(() => validateCodeReviewResult({ ...validReview(), sourceCode: "unexpected" }, "x"), AIResponseError);
    assert.throws(() => validateCodeReviewResult(validReview({
        summary: "unsafe\u0000summary"
    }), "x"), AIResponseError);
    assert.throws(() => validateCodeReviewResult(validReview({
        bugs: [{ ...validReview().bugs[0], line: 3 }]
    }), "x\ny"), AIResponseError);
});

test("rejects oversized source and mismatched file extension before provider invocation", async () => {
    let providerCalls = 0;
    const generate = async () => {
        providerCalls += 1;
        return validReview();
    };
    await assert.rejects(generateCodeReview({
        language: "python",
        reviewMode: "general",
        sourceCode: "x".repeat(MAX_CODE_REVIEW_SOURCE_BYTES + 1)
    }, generate), { statusCode: 400 });
    await assert.rejects(generateCodeReview({
        language: "typescript",
        reviewMode: "general",
        sourceCode: "const value = 1;",
        fileName: "script.py"
    }, generate), { statusCode: 400 });
    await assert.rejects(generateCodeReview({
        language: "typescript",
        reviewMode: "general",
        sourceCode: "const value = \u0000;"
    }, generate), { statusCode: 400 });
    assert.equal(providerCalls, 0);
});

test("persists an owner-scoped review and returns feedback without source code", async () => {
    let statement;
    let parameters;
    const sourceCode = "const secretImplementation = true;";
    const database = {
        async query(sql, values) {
            if (sql.includes("code_review_rate_limits")) return { rows: [{ user_id: values[0] }] };
            statement = sql;
            parameters = values;
            return {
                rows: [{
                    id: "11111111-1111-4111-8111-111111111111",
                    language: "typescript",
                    review_mode: "general",
                    review: JSON.parse(values[4]),
                    created_at: "2026-11-05T12:00:00.000Z"
                }]
            };
        }
    };
    const record = await createCodeReview("22222222-2222-4222-8222-222222222222", {
        language: "typescript",
        reviewMode: "general",
        sourceCode
    }, database, async () => validReview());

    assert.match(statement, /INSERT INTO code_reviews/);
    assert.match(statement, /user_id/);
    assert.equal(parameters[0], "22222222-2222-4222-8222-222222222222");
    assert.equal(parameters[3], sourceCode);
    assert.equal(record.review.summary, "Review summary.");
    assert.equal(Object.hasOwn(record, "sourceCode"), false);
    assert.equal(JSON.stringify(record).includes(sourceCode), false);
});

test("enforces a database-backed per-user request limit before contacting AI", async () => {
    let aiCalls = 0;
    let rateQuery;
    const database = {
        async query(sql, values) {
            rateQuery = { sql, values };
            return { rows: [] };
        }
    };
    await assert.rejects(createCodeReview("22222222-2222-4222-8222-222222222222", {
        language: "python",
        reviewMode: "general",
        sourceCode: "print('safe')"
    }, database, async () => {
        aiCalls += 1;
        return validReview();
    }), { statusCode: 429 });

    assert.match(rateQuery.sql, /ON CONFLICT \(user_id\) DO UPDATE/);
    assert.deepEqual(rateQuery.values, ["22222222-2222-4222-8222-222222222222", 15, 5]);
    assert.equal(aiCalls, 0);
});

test("deletes only the authenticated user's review", async () => {
    let query;
    const database = {
        async query(sql, values) {
            query = { sql, values };
            return { rows: [{ id: reviewId }] };
        }
    };
    const deleted = await deleteCodeReview(reviewId, "22222222-2222-4222-8222-222222222222", database);
    assert.equal(deleted, true);
    assert.match(query.sql, /DELETE FROM code_reviews WHERE id = \$1 AND user_id = \$2/);
    assert.deepEqual(query.values, [reviewId, "22222222-2222-4222-8222-222222222222"]);
});

test("does not suppress provider failures", async () => {
    const providerError = new AIProviderError("Provider unavailable", 503);
    await assert.rejects(generateCodeReview({
        language: "python",
        reviewMode: "bugs",
        sourceCode: "print('safe')"
    }, async () => { throw providerError; }), (error) => error === providerError);
});

    test("migration defines idempotent review and rate-limit tables with owner deletion", () => {
        const migrationPath = path.join(__dirname, "..", "migrations", "008_code_reviews.sql");
        const migration = fs.readFileSync(migrationPath, "utf8");
        assert.match(migration, /CREATE TABLE IF NOT EXISTS code_reviews/i);
        assert.match(migration, /REFERENCES users\(id\) ON DELETE CASCADE/i);
        assert.match(migration, /octet_length\(source_code\) <= 51200/i);
        assert.match(migration, /code_reviews_owner_created_idx/i);
        assert.match(migration, /CREATE TABLE IF NOT EXISTS code_review_rate_limits/i);
        assert.match(migration, /user_id UUID PRIMARY KEY REFERENCES users\(id\) ON DELETE CASCADE/i);
    });
