const assert = require("node:assert/strict");
const test = require("node:test");
const { ApiError } = require("@google/genai");
const { AIResponseError, parseStructuredJsonResponse, retryGeminiRequest } = require("../dist/services/ai.service.js");

function providerError(status) {
    const error = Object.assign(Object.create(ApiError.prototype), new Error(`HTTP ${status}`));
    error.status = status;
    return error;
}

test("retries Gemini 502, 503, and 504 errors", async (context) => {
    for (const status of [502, 503, 504]) {
        await context.test(`retries status ${status}`, async () => {
            let attempts = 0;
            const delays = [];
            const result = await retryGeminiRequest(async () => {
                attempts += 1;
                if (attempts === 1) throw providerError(status);
                return "ok";
            }, async (delay) => { delays.push(delay); });

            assert.equal(result, "ok");
            assert.equal(attempts, 2);
            assert.deepEqual(delays, [500]);
        });
    }
});

test("stops after three retries using exponential backoff", async () => {
    const error = providerError(503);
    const delays = [];
    let attempts = 0;

    await assert.rejects(retryGeminiRequest(async () => {
        attempts += 1;
        throw error;
    }, async (delay) => { delays.push(delay); }), (received) => received === error);

    assert.equal(attempts, 4);
    assert.deepEqual(delays, [500, 1_000, 2_000]);
});

test("does not retry 4xx provider errors", async () => {
    const error = providerError(400);
    const delays = [];
    let attempts = 0;

    await assert.rejects(retryGeminiRequest(async () => {
        attempts += 1;
        throw error;
    }, async (delay) => { delays.push(delay); }), (received) => received === error);

    assert.equal(attempts, 1);
    assert.deepEqual(delays, []);
});

test("parses plain and Markdown-wrapped JSON responses", () => {
    assert.deepEqual(parseStructuredJsonResponse('{"questionText":"Tell me about your project."}'), {
        questionText: "Tell me about your project."
    });
    assert.deepEqual(parseStructuredJsonResponse("```json\n{\"questionText\":\"Tell me about your project.\"}\n```"), {
        questionText: "Tell me about your project."
    });
});

test("rejects empty and malformed structured responses", () => {
    assert.throws(() => parseStructuredJsonResponse("   "), AIResponseError);
    assert.throws(() => parseStructuredJsonResponse("```json\n{not valid}\n```"), AIResponseError);
    assert.throws(() => parseStructuredJsonResponse("Here is your JSON: {\"questionText\":\"...\"}"), AIResponseError);
});
