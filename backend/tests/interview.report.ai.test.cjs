const assert = require("node:assert/strict");
const test = require("node:test");
const controller = require("../dist/controllers/interview.controller.js");
const pool = require("../dist/config/database.js").default;
const aiService = require("../dist/services/ai.service.js");
const { AIResponseError } = aiService;
const reportAiService = require("../dist/services/interview.report.ai.service.js");

const interviewId = "11111111-1111-4111-8111-111111111111";
const userId = "33333333-3333-4333-8333-333333333333";

function finalReport() {
    return {
        overallScore: 84,
        overallSummary: "The candidate demonstrated strong API design skills with concrete evidence.",
        topicPerformance: [{
            topic: "API design",
            score: 84,
            strengths: ["Explained design tradeoffs"],
            weaknesses: ["Limited load-testing detail"]
        }],
        strengths: ["Clear technical reasoning"],
        weaknesses: ["Limited performance measurements"],
        evidence: ["Explained an API versioning decision"],
        claimVerification: [{
            claim: "Designed a public API",
            status: "supported",
            evidence: "Described the design and compatibility strategy"
        }],
        recommendations: ["Add specific production-scale metrics to future examples."],
        finalVerdict: "Strong alignment with the role's API design requirements."
    };
}

function response() {
    return {
        statusCode: 200,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        }
    };
}

function request() {
    return { params: { id: interviewId }, userId };
}

function state() {
    return {
        plan: {
            summary: "Assess API design.",
            objectives: [{ id: "api", description: "Assess API design", relatedRequirements: ["REST APIs"] }],
            topics: [{ id: "api-design", name: "API design", objectiveIds: ["api"], priority: "high" }]
        },
        assessedTopics: [{ topicId: "api-design", status: "assessed", questionsAsked: 1, questionsAnswered: 1, evidence: ["API versioning"], lastScore: 84 }],
        strengths: ["Clear technical reasoning"],
        weaknesses: ["Limited performance measurements"],
        evidence: ["Explained an API versioning decision"],
        claimsInvestigated: [],
        questionsAsked: 1,
        questionsAnswered: 1,
        currentQuestionId: null
    };
}

test("rejects report requests while the interview is incomplete without generating a report", async (t) => {
    const originalQuery = pool.query;
    const originalGenerate = reportAiService.generateFinalInterviewReport;
    t.after(() => {
        pool.query = originalQuery;
        reportAiService.generateFinalInterviewReport = originalGenerate;
    });

    let queries = 0;
    let generationCalls = 0;
    pool.query = async () => {
        queries += 1;
        return { rows: [{ id: interviewId, status: "in_progress", completed_at: null, interview_state: state() }] };
    };
    reportAiService.generateFinalInterviewReport = async () => {
        generationCalls += 1;
        return finalReport();
    };

    const res = response();
    await controller.getInterviewReport(request(), res);

    assert.equal(res.statusCode, 409);
    assert.deepEqual(res.body, { error: "Interview is not complete yet" });
    assert.equal(queries, 1);
    assert.equal(generationCalls, 0);
});

test("generates and returns the structured report using the completed interview data", async (t) => {
    const originalQuery = pool.query;
    const originalGenerate = reportAiService.generateFinalInterviewReport;
    t.after(() => {
        pool.query = originalQuery;
        reportAiService.generateFinalInterviewReport = originalGenerate;
    });

    const interviewState = state();
    let reportInput;
    pool.query = async (sql) => sql.includes("FROM interviews")
        ? { rows: [{ id: interviewId, status: "completed", completed_at: "2026-10-28T10:00:00.000Z", interview_state: interviewState }] }
        : { rows: [] };
    reportAiService.generateFinalInterviewReport = async (input) => {
        reportInput = input;
        return finalReport();
    };

    const res = response();
    await controller.getInterviewReport(request(), res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.report, finalReport());
    assert.equal(res.body.overallScore, 84);
    assert.deepEqual(res.body.topicPerformance, finalReport().topicPerformance);
    assert.equal(res.body.interview.status, "completed");
    assert.deepEqual(reportInput.plan, interviewState.plan);
    assert.deepEqual(reportInput.state, interviewState);
    assert.deepEqual(reportInput.topicAssessments, interviewState.assessedTopics);
    assert.deepEqual(reportInput.claimInvestigations, interviewState.claimsInvestigated);
    assert.deepEqual(reportInput.questions, []);
});

test("generates a valid structured report with the required evidence terminology", async (t) => {
    const originalGenerate = aiService.generateStructuredJson;
    t.after(() => { aiService.generateStructuredJson = originalGenerate; });

    let call;
    aiService.generateStructuredJson = async (instruction, contents, schema) => {
        call = { instruction, contents, schema };
        return finalReport();
    };
    const interviewData = { plan: state().plan, questions: [{ question: "Explain the API" }] };

    const result = await reportAiService.generateFinalInterviewReport(interviewData);

    assert.deepEqual(result, finalReport());
    assert.deepEqual(JSON.parse(call.contents).plan, interviewData.plan);
    assert.equal(call.schema.properties.overallScore.type, "NUMBER");
    assert.deepEqual(call.schema.properties.claimVerification.items.properties.status.enum, [
        "supported",
        "partially_supported",
        "insufficient_evidence"
    ]);
});

test("rejects an invalid structured AI report", async (t) => {
    const originalGenerate = aiService.generateStructuredJson;
    t.after(() => { aiService.generateStructuredJson = originalGenerate; });

    aiService.generateStructuredJson = async () => ({
        ...finalReport(),
        overallScore: 101,
        claimVerification: [{ claim: "A claim", status: "unknown", evidence: "No evidence" }]
    });

    await assert.rejects(
        reportAiService.generateFinalInterviewReport({}),
        (error) => error instanceof AIResponseError && /invalid final interview report/i.test(error.message)
    );
});

test("returns not found for interviews not owned by the authenticated user", async (t) => {
    const originalQuery = pool.query;
    t.after(() => { pool.query = originalQuery; });

    let query;
    pool.query = async (sql, params) => {
        query = { sql, params };
        return { rows: [] };
    };

    const res = response();
    await controller.getInterviewReport(request(), res);

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.body, { error: "Interview not found" });
    assert.match(query.sql, /WHERE id = \$1 AND user_id = \$2/);
    assert.deepEqual(query.params, [interviewId, userId]);
});
