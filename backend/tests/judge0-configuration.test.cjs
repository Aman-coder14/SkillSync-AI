const assert = require("node:assert/strict");
const test = require("node:test");
const { Judge0CodeExecutionProvider } = require("../dist/services/judge0-code-execution.provider.js");

test("requires an explicit Judge0 endpoint instead of defaulting to a public service", () => {
    const previousUrl = process.env.JUDGE0_BASE_URL;
    delete process.env.JUDGE0_BASE_URL;
    try {
        assert.throws(
            () => new Judge0CodeExecutionProvider(),
            /JUDGE0_BASE_URL must be explicitly configured/
        );
        assert.doesNotThrow(() => new Judge0CodeExecutionProvider({
            baseUrl: "https://judge0.example.test"
        }));
    } finally {
        if (previousUrl === undefined) delete process.env.JUDGE0_BASE_URL;
        else process.env.JUDGE0_BASE_URL = previousUrl;
    }
});
