const assert = require("node:assert/strict");
const test = require("node:test");
const { ApiError } = require("@google/genai");
const { retryGeminiRequest } = require("../dist/services/ai.service.js");

function providerError(status) {
    const error = Object.assign(Object.create(ApiError.prototype), new Error(`HTTP ${status}`));
    error.status = status;
    return error;
}

test("retries Gemini 502 and 503 errors", async (context) => {
    for (const status of [502, 503]) {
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