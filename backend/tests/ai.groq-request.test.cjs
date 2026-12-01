const assert = require("node:assert/strict");
const test = require("node:test");

const groqSdkPath = require.resolve("groq-sdk");
require(groqSdkPath);
const originalGroqModule = require.cache[groqSdkPath].exports;
let capturedRequest;

class MockGroq {
    constructor() {
        this.chat = {
            completions: {
                create: async (request) => {
                    capturedRequest = request;
                    return { choices: [{ message: { content: "{\"ok\":true}" } }] };
                }
            }
        };
    }
}

require.cache[groqSdkPath].exports = MockGroq;
const { generateStructuredJson } = require("../dist/services/ai.service.js");

test("defaults Groq fallback to a documented model supporting strict JSON schema", async (t) => {
    const envNames = ["GEMINI_API_KEY", "GEMINI_MODEL", "GROQ_API_KEY", "GROQ_MODEL"];
    const originalEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
    process.env.GROQ_API_KEY = "groq-test-key";
    delete process.env.GROQ_MODEL;

    t.after(() => {
        for (const name of envNames) {
            if (originalEnv[name] === undefined) delete process.env[name];
            else process.env[name] = originalEnv[name];
        }
        require.cache[groqSdkPath].exports = originalGroqModule;
    });

    capturedRequest = undefined;
    const result = await generateStructuredJson(
        "Return a JSON object.",
        "Synthetic input.",
        {
            type: "OBJECT",
            properties: { ok: { type: "BOOLEAN" } },
            required: ["ok"]
        },
        "testGroqDefaultModel"
    );

    assert.deepEqual(result, { ok: true });
    assert.equal(capturedRequest.model, "openai/gpt-oss-20b");
    assert.equal(capturedRequest.response_format.type, "json_schema");
    assert.equal(capturedRequest.response_format.json_schema.strict, true);
    assert.equal(capturedRequest.response_format.json_schema.schema.additionalProperties, false);
});
