const assert = require("node:assert/strict");
const test = require("node:test");
const { Judge0CodeExecutionProvider } = require("../dist/services/judge0-code-execution.provider.js");
const { CodeExecutionProviderError } = require("../dist/services/code-execution-provider.js");

function installFetch(t, implementation) {
    const originalFetch = global.fetch;
    global.fetch = implementation;
    t.after(() => { global.fetch = originalFetch; });
}

function response(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" }
    });
}

test("Judge0 batch submission pins runtime IDs and disables network access", async (t) => {
    let request;
    installFetch(t, async (url, init) => {
        request = { url: String(url), init };
        return response([{ token: "provider-token" }], 201);
    });
    const provider = new Judge0CodeExecutionProvider({
        baseUrl: "https://judge0.example",
        apiKey: "test-secret",
        rapidApiHost: "judge0.example"
    });
    const result = await provider.submitBatch([{
        language: "python",
        sourceCode: "print('candidate')",
        stdin: "1 2\n",
        limits: {
            cpuTimeLimitSeconds: 2,
            wallTimeLimitSeconds: 4,
            memoryLimitKb: 262144,
            processLimit: 32,
            maxFileSizeKb: 1024,
            enableNetwork: false
        }
    }]);

    assert.deepEqual(result, [{ reference: "provider-token" }]);
    assert.match(request.url, /\/submissions\/batch\?base64_encoded=true$/);
    assert.equal(request.init.redirect, "error");
    assert.equal(request.init.headers.get("X-RapidAPI-Key"), "test-secret");
    assert.equal(request.init.headers.get("Authorization"), null);
    const payload = JSON.parse(request.init.body);
    assert.equal(payload.submissions[0].language_id, 109);
    assert.equal(payload.submissions[0].source_code, Buffer.from("print('candidate')").toString("base64"));
    assert.equal(payload.submissions[0].stdin, Buffer.from("1 2\n").toString("base64"));
    assert.equal(payload.submissions[0].enable_network, false);
    assert.equal(payload.submissions[0].memory_limit, 262144);
});

test("C++, Java, and Python map only to verified pinned Judge0 IDs", async (t) => {
    const observedIds = [];
    installFetch(t, async (_url, init) => {
        observedIds.push(...JSON.parse(init.body).submissions.map((item) => item.language_id));
        return response([{ token: "cpp-token" }, { token: "java-token" }, { token: "python-token" }], 201);
    });
    const provider = new Judge0CodeExecutionProvider({ baseUrl: "https://judge0.example" });
    const emptySource = (language) => ({
        language,
        sourceCode: "code",
        stdin: "",
        limits: {
            cpuTimeLimitSeconds: 2,
            wallTimeLimitSeconds: 4,
            memoryLimitKb: 262144,
            processLimit: 32,
            maxFileSizeKb: 1024,
            enableNetwork: false
        }
    });
    await provider.submitBatch(["cpp", "java", "python"].map(emptySource));
    assert.deepEqual(observedIds, [105, 91, 109]);
});

test("Judge0 status mapping decodes bounded output and returns no provider token", async (t) => {
    let requestedUrl;
    installFetch(t, async (url) => {
        requestedUrl = String(url);
        return response({
            submissions: [{
                token: "private-token",
                status_id: 3,
                status: { id: 3, description: "Accepted" },
                stdout: Buffer.from("answer\n").toString("base64"),
                stderr: Buffer.from("runtime warning\n").toString("base64"),
                compile_output: Buffer.from("compiler warning\n").toString("base64"),
                time: "0.025",
                memory: 2048
            }]
        });
    });
    const provider = new Judge0CodeExecutionProvider({ baseUrl: "https://judge0.example" });
    const results = await provider.getBatch(["private-token"]);
    assert.match(requestedUrl, /\/submissions\/batch\?/);
    assert.match(requestedUrl, /fields=token%2Cstatus_id%2Cstdout%2Cstderr%2Ccompile_output%2Ctime%2Cmemory%2Cmessage/);
    assert.deepEqual(results, [{
        state: "completed",
        outcome: "accepted",
        stdout: "answer\n",
        stderr: "runtime warning\n",
        compilerOutput: "compiler warning\n",
        executionTimeMs: 25,
        memoryUsedMb: 2
    }]);
    assert.equal(JSON.stringify(results).includes("private-token"), false);
});

test("Judge0 compiler, runtime, timeout, memory, and infrastructure statuses are classified", async (t) => {
    const records = [
        { token: "token-0", status_id: 6, status: { description: "Compilation Error" } },
        { token: "token-1", status_id: 7, status: { description: "Runtime Error (SIGSEGV)" } },
        { token: "token-2", status_id: 5, status: { description: "Time Limit Exceeded" } },
        { token: "token-3", status_id: 11, status: { description: "Memory Limit Exceeded" } },
        { token: "token-4", status_id: 13, status: { description: "Internal Error" } }
    ];
    installFetch(t, async () => response({ submissions: records }));
    const provider = new Judge0CodeExecutionProvider({ baseUrl: "https://judge0.example" });
    const results = await provider.getBatch(records.map((_, index) => `token-${index}`));
    assert.deepEqual(results.map((item) => item.outcome), [
        "compilation_error",
        "runtime_error",
        "time_limit_exceeded",
        "memory_limit_exceeded",
        "infrastructure_error"
    ]);
});

test("output above the configured limit becomes an output-limit result", async (t) => {
    installFetch(t, async () => response({
        submissions: [{
            token: "private-token",
            status_id: 3,
            status: { id: 3, description: "Accepted" },
            stdout: Buffer.from("too long").toString("base64"),
            time: 0.1,
            memory: 1024
        }]
    }));
    const provider = new Judge0CodeExecutionProvider({ baseUrl: "https://judge0.example" });
    const [result] = await provider.getBatch(["private-token"], 3);
    assert.equal(result.outcome, "output_limit_exceeded");
    assert.equal(result.stdout, null);
});

test("provider timeouts and unavailable responses are safe and bounded by the service", async (t) => {
    let unavailable = false;
    installFetch(t, async () => {
        if (unavailable) return response({ message: "provider internal details" }, 503);
        throw new Error("sensitive network error");
    });
    const provider = new Judge0CodeExecutionProvider({ baseUrl: "https://judge0.example" });
    await assert.rejects(
        provider.getBatch(["private-token"]),
        (error) => error instanceof CodeExecutionProviderError &&
            error.state === "timeout" && !error.message.includes("sensitive")
    );

    unavailable = true;
    await assert.rejects(
        provider.getBatch(["private-token"]),
        (error) => error instanceof CodeExecutionProviderError &&
            error.retryable && !error.message.includes("internal")
    );
});

test("provider base URL cannot be request-controlled or configured with credentials", () => {
    assert.throws(
        () => new Judge0CodeExecutionProvider({ baseUrl: "http://127.0.0.1:8080" }),
        /HTTPS/
    );
    assert.throws(
        () => new Judge0CodeExecutionProvider({ baseUrl: "https://user:pass@judge0.example" }),
        /HTTPS origin/
    );
    assert.throws(
        () => new Judge0CodeExecutionProvider({
            baseUrl: "https://judge0.example",
            apiKey: "test-secret",
            rapidApiHost: "attacker.example"
        }),
        /must match/
    );
});
