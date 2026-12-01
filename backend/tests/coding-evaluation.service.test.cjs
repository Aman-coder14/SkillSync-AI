const assert = require("node:assert/strict");
const test = require("node:test");
const aiService = require("../dist/services/ai.service.js");
const {
    evaluateCodingSubmission
} = require("../dist/services/coding-evaluation.service.js");

function evaluation(overrides = {}) {
    return {
        summary: "Uses a hash map for lookup.",
        problemSolvingApproach: "Track previously visited values.",
        algorithmExplanation: "For each value, check its complement before storing it.",
        timeComplexity: "O(n) expected.",
        spaceComplexity: "O(n).",
        codeQuality: "The implementation is concise and readable.",
        optimizationSuggestions: ["Use a clearer variable name."],
        alternativeApproaches: ["Sort and use two pointers."],
        conceptualWeaknesses: ["Explain the hash collision assumption."],
        interviewerFeedback: "Explain why the lookup occurs before insertion.",
        suggestedFollowUpTopic: "Hash table collision resolution",
        ...overrides
    };
}

function input(outcome = "accepted") {
    return {
        problem: {
            title: "Pair Sum",
            statement: "Return indices of two values whose sum equals the target.",
            constraints: ["2 <= values.length <= 100"],
            topic: "arrays",
            difficulty: "introductory"
        },
        language: "python",
        sourceCode: "def solve(values, target):\n    return []",
        execution: {
            outcome,
            passedTestCount: outcome === "accepted" ? 4 : 2,
            totalTestCount: 4
        }
    };
}

test("accepted submission receives structured advisory evaluation without changing its outcome", async () => {
    let captured;
    const result = await evaluateCodingSubmission(input("accepted"), async (instruction, contents, schema, operation) => {
        captured = { instruction, contents: JSON.parse(contents), schema, operation };
        return evaluation();
    });

    assert.equal(result.verifiedExecutionOutcome, "accepted");
    assert.deepEqual(result.executionSummary, { passedTestCount: 4, totalTestCount: 4 });
    assert.equal(result.timeComplexity, "O(n) expected.");
    assert.equal(result.spaceComplexity, "O(n).");
    assert.equal(result.suggestions[0], "Use a clearer variable name.");
    assert.equal(result.caveats.length > 0, true);
    assert.equal(captured.operation, "evaluateCodingSubmission");
    assert.deepEqual(captured.schema.required, [
        "summary",
        "problemSolvingApproach",
        "algorithmExplanation",
        "timeComplexity",
        "spaceComplexity",
        "codeQuality",
        "optimizationSuggestions",
        "alternativeApproaches",
        "conceptualWeaknesses",
        "interviewerFeedback",
        "suggestedFollowUpTopic"
    ]);
});

test("rejected submission remains rejected regardless of positive AI feedback", async () => {
    const result = await evaluateCodingSubmission(input("wrong_answer"), async () => evaluation({
        summary: "The approach is strong.",
        interviewerFeedback: "Good implementation."
    }));
    assert.equal(result.verifiedExecutionOutcome, "wrong_answer");
    assert.equal(result.executionSummary.passedTestCount, 2);
});

test("hidden inputs and expected outputs are not included in the evaluator prompt", async () => {
    let contents;
    await evaluateCodingSubmission(input(), async (_instruction, prompt) => {
        contents = prompt;
        return evaluation();
    });
    assert.equal(contents.includes("secret hidden input"), false);
    assert.equal(contents.includes("secret hidden output"), false);
    assert.deepEqual(Object.keys(JSON.parse(contents)), [
        "problem",
        "language",
        "sourceCode",
        "verifiedExecution"
    ]);
    assert.deepEqual(JSON.parse(contents).verifiedExecution, {
        verifiedOutcome: "accepted",
        passedTestCount: 4,
        totalTestCount: 4
    });
});

test("malformed or incomplete structured output is rejected", async (t) => {
    await t.test("missing required fields", async () => {
        await assert.rejects(
            evaluateCodingSubmission(input(), async () => ({ summary: "partial" })),
            /incomplete|invalid/i
        );
    });
    await t.test("complexity must contain Big O notation", async () => {
        await assert.rejects(
            evaluateCodingSubmission(input(), async () => evaluation({ timeComplexity: "linear" })),
            /Big O/
        );
    });
    await t.test("extra fields cannot carry AI claims about outcomes", async () => {
        await assert.rejects(
            evaluateCodingSubmission(input(), async () => evaluation({ verifiedExecutionOutcome: "accepted" })),
            /unsupported fields/
        );
    });
});

test("coding evaluation uses the shared Gemini/Groq router and falls back on a mocked Gemini failure", async (t) => {
    const originalGenerate = aiService.generateStructuredJson;
    t.after(() => { aiService.generateStructuredJson = originalGenerate; });
    let geminiCalls = 0;
    let groqCalls = 0;
    aiService.generateStructuredJson = async (_instruction, _contents, _schema) => {
        const result = await aiService.routeWithGeminiFallback({
            operation: "evaluateCodingSubmission",
            geminiModel: "gemini-test",
            groqModel: "groq-test",
            hasGeminiKey: true,
            hasGroqKey: true,
            callGemini: async () => {
                geminiCalls += 1;
                const error = new Error("quota");
                error.status = 429;
                throw error;
            },
            callGroq: async () => {
                groqCalls += 1;
                return JSON.stringify(evaluation());
            }
        });
        return JSON.parse(result);
    };

    const result = await evaluateCodingSubmission(input(), aiService.generateStructuredJson);
    assert.equal(result.verifiedExecutionOutcome, "accepted");
    assert.equal(geminiCalls, 1);
    assert.equal(groqCalls, 1);
});

test("both providers failing leaves evaluation unavailable without changing verified execution", async () => {
    const originalGenerate = aiService.generateStructuredJson;
    aiService.generateStructuredJson = async () => {
        await aiService.routeWithGeminiFallback({
            operation: "evaluateCodingSubmission",
            geminiModel: "gemini-test",
            groqModel: "groq-test",
            hasGeminiKey: true,
            hasGroqKey: true,
            callGemini: async () => {
                const error = new Error("quota");
                error.status = 429;
                throw error;
            },
            callGroq: async () => { throw new Error("unavailable"); }
        });
    };
    try {
        await assert.rejects(
            evaluateCodingSubmission(input("wrong_answer"), aiService.generateStructuredJson),
            /Gemini and Groq/
        );
        assert.equal(input("wrong_answer").execution.outcome, "wrong_answer");
    } finally {
        aiService.generateStructuredJson = originalGenerate;
    }
});
