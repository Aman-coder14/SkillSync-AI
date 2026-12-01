const assert = require("node:assert/strict");
const test = require("node:test");
const { interviewQuestionSources, isInterviewQuestion } = require("../dist/services/interview.ai.service.js");

function question(source) {
    return {
        questionText: "Describe how you would design a reliable API.",
        type: "technical",
        topic: "API reliability",
        difficulty: "intermediate",
        source,
        objective: "Assess API design experience."
    };
}

test("accepts a source from the Gemini question schema values", () => {
    assert.ok(interviewQuestionSources.includes("job_requirement"));
    assert.equal(isInterviewQuestion(question("job_requirement")), true);
});

test("rejects a source outside the Gemini question schema values", () => {
    assert.equal(interviewQuestionSources.includes("job_requirements"), false);
    assert.equal(isInterviewQuestion(question("job_requirements")), false);
});

test("accepts a complete valid generated question and rejects missing fields", () => {
    assert.equal(isInterviewQuestion(question("project")), true);
    const incomplete = question("project");
    delete incomplete.objective;
    assert.equal(isInterviewQuestion(incomplete), false);
});
