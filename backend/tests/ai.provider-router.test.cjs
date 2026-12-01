const assert = require("node:assert/strict");
const test = require("node:test");
const {
    AIConfigurationError,
    AIProviderError,
    routeWithGeminiFallback,
    toGroqJsonSchema
} = require("../dist/services/ai.service.js");

function providerError(status) {
    return Object.assign(new Error(`provider failure ${status}`), { status });
}

function routerOptions(overrides = {}) {
    return {
        operation: "testStructuredJson",
        geminiModel: "gemini-test",
        groqModel: "groq-test",
        hasGeminiKey: true,
        hasGroqKey: true,
        callGemini: async () => ({ result: "gemini" }),
        callGroq: async () => ({ result: "groq" }),
        wait: async () => {},
        ...overrides
    };
}

test("returns Gemini success without calling Groq", async () => {
    let groqCalls = 0;
    const result = await routeWithGeminiFallback(routerOptions({
        callGroq: async () => {
            groqCalls += 1;
            return { result: "groq" };
        }
    }));

    assert.deepEqual(result, { result: "gemini" });
    assert.equal(groqCalls, 0);
});

test("falls back to Groq immediately after Gemini rate limiting", async () => {
    let geminiCalls = 0;
    let groqCalls = 0;
    const result = await routeWithGeminiFallback(routerOptions({
        callGemini: async () => {
            geminiCalls += 1;
            throw providerError(429);
        },
        callGroq: async () => {
            groqCalls += 1;
            return { result: "groq" };
        }
    }));

    assert.deepEqual(result, { result: "groq" });
    assert.equal(geminiCalls, 1);
    assert.equal(groqCalls, 1);
});

test("retries transient Gemini failures before falling back", async () => {
    let geminiCalls = 0;
    const delays = [];
    const result = await routeWithGeminiFallback(routerOptions({
        callGemini: async () => {
            geminiCalls += 1;
            throw providerError(geminiCalls < 4 ? 503 : 504);
        },
        wait: async (delay) => { delays.push(delay); }
    }));

    assert.deepEqual(result, { result: "groq" });
    assert.equal(geminiCalls, 4);
    assert.deepEqual(delays, [500, 1_000, 2_000]);
});

test("returns a clear configuration error for an invalid Gemini key without retry or fallback", async () => {
    let geminiCalls = 0;
    let groqCalls = 0;
    await assert.rejects(routeWithGeminiFallback(routerOptions({
        callGemini: async () => {
            geminiCalls += 1;
            throw providerError(401);
        },
        callGroq: async () => {
            groqCalls += 1;
            return { result: "groq" };
        }
    })), (error) => error instanceof AIConfigurationError && /GEMINI_API_KEY/.test(error.message));

    assert.equal(geminiCalls, 1);
    assert.equal(groqCalls, 0);
});

test("reports a graceful provider error when both providers fail", async () => {
    await assert.rejects(routeWithGeminiFallback(routerOptions({
        callGemini: async () => { throw providerError(429); },
        callGroq: async () => { throw providerError(503); }
    })), (error) => error instanceof AIProviderError && /Gemini and Groq/.test(error.message));
});

test("requires at least one configured provider", async () => {
    await assert.rejects(routeWithGeminiFallback(routerOptions({
        hasGeminiKey: false,
        hasGroqKey: false
    })), (error) => error instanceof AIConfigurationError && /GEMINI_API_KEY or GROQ_API_KEY/.test(error.message));
});

test("converts Gemini response schemas to strict Groq JSON schemas", () => {
    const schema = toGroqJsonSchema({
        type: "OBJECT",
        properties: {
            summary: { type: "STRING", nullable: true },
            items: { type: "ARRAY", items: { type: "STRING" } }
        },
        required: ["summary", "items"]
    });

    assert.equal(schema.type, "object");
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, ["summary", "items"]);
    assert.deepEqual(schema.properties.summary.type, ["string", "null"]);
    assert.equal(schema.properties.items.items.type, "string");
});
