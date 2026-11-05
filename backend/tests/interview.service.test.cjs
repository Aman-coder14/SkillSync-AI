const assert = require("node:assert/strict");
const test = require("node:test");
const { createInitialInterviewState, updateInterviewState } = require("../dist/services/interview.service.js");

function plan() {
    return {
        summary: "Assess job fit and evidence.",
        objectives: [
            { id: "api-design", description: "Assess API design", relatedRequirements: ["REST APIs"] },
            { id: "delivery", description: "Assess project delivery", relatedRequirements: ["Project ownership"] }
        ],
        topics: [
            { id: "apis", name: "API design", objectiveIds: ["api-design"], priority: "high" },
            { id: "projects", name: "Projects", objectiveIds: ["delivery"], priority: "medium" }
        ]
    };
}

function evaluation(overrides = {}) {
    return {
        score: 70,
        technicalAccuracy: 70,
        relevance: 70,
        depth: 70,
        communication: 70,
        evidence: ["Described a concrete design decision"],
        strengths: ["Clear example"],
        weaknesses: [],
        missingEvidence: ["No scale details"],
        claimEvidence: [],
        reasoningSummary: "Relevant example with room for more detail.",
        ...overrides
    };
}

test("initializes adaptive state without a fixed question bank", () => {
    const state = createInitialInterviewState(plan());
    assert.equal(state.currentTopic, "apis");
    assert.equal(state.difficulty, "intermediate");
    assert.equal(state.questionsAsked, 0);
    assert.equal(state.questionsAnswered, 0);
    assert.equal(state.progress, 0);
    assert.equal(state.assessedTopics.length, 2);
    assert.equal("questions" in state.plan, false);
});

test("strong answers raise difficulty and target a deeper follow-up", () => {
    const state = createInitialInterviewState(plan());
    const updated = updateInterviewState(state, evaluation({ score: 90 }));
    assert.equal(updated.difficulty, "advanced");
    assert.equal(updated.nextAction.type, "increase_difficulty");
    assert.equal(updated.currentTopic, "apis");
    assert.equal(updated.questionsAnswered, 1);
});

test("weak answers lower difficulty for clarification", () => {
    const state = createInitialInterviewState(plan());
    const updated = updateInterviewState(state, evaluation({ score: 35 }));
    assert.equal(updated.difficulty, "introductory");
    assert.equal(updated.nextAction.type, "decrease_difficulty");
});

test("sufficient evidence switches to the next topic", () => {
    const state = createInitialInterviewState(plan());
    const updated = updateInterviewState(state, evaluation({ evidence: ["Design rationale", "Measured outcome"] }));
    assert.equal(updated.assessedTopics[0].status, "assessed");
    assert.equal(updated.nextAction.type, "switch_topic");
    assert.equal(updated.currentTopic, "projects");
    assert.equal(updated.progress, 50);
});

test("insufficient resume claim evidence schedules verification without alleging dishonesty", () => {
    const state = createInitialInterviewState(plan());
    const updated = updateInterviewState(state, evaluation({
        claimEvidence: [{ claim: "Led a migration", status: "insufficient_evidence", evidence: "No specific example yet." }]
    }));
    assert.equal(updated.nextAction.type, "verify_claim");
    assert.equal(updated.claimsInvestigated[0].status, "insufficient_evidence");
    assert.equal(updated.claimsInvestigated[0].investigationCount, 1);
    assert.equal(JSON.stringify(updated).includes("lie"), false);
});
