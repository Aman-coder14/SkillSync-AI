const assert = require("node:assert/strict");
const test = require("node:test");
const { getInterviewReport, submitAnswer } = require("../dist/controllers/interview.controller.js");
const pool = require("../dist/config/database.js").default;
const interviewAi = require("../dist/services/interview.ai.service.js");
const reportAi = require("../dist/services/interview.report.ai.service.js");
const { createInitialInterviewState, isInterviewComplete } = require("../dist/services/interview.service.js");

const interviewId = "11111111-1111-4111-8111-111111111111";
const questionId = "22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";

function plan() {
    return {
        summary: "Assess API design.",
        objectives: [{ id: "api-design", description: "Assess API design", relatedRequirements: ["REST APIs"] }],
        topics: [{ id: "apis", name: "API design", objectiveIds: ["api-design"], priority: "high" }]
    };
}

function createState() {
    return createInitialInterviewState(plan());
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

function request(extra = {}) {
    return { params: { id: interviewId }, userId, ...extra };
}

test("completion requires every planned topic and objective to be assessed with no pending question", () => {
    const state = createState();
    state.questionsAnswered = 1;
    state.assessedTopics[0].questionsAnswered = 1;
    assert.equal(isInterviewComplete(state, false), false);

    state.assessedTopics[0].status = "assessed";
    assert.equal(isInterviewComplete({ ...state, currentQuestionId: questionId }, false), false);
    assert.equal(isInterviewComplete(state, true), false);
    assert.equal(isInterviewComplete(state, false), true);
});

test("report endpoint hides interviews not owned by the authenticated user", async (t) => {
    const originalQuery = pool.query;
    t.after(() => { pool.query = originalQuery; });
    let query;
    pool.query = async (sql, params) => {
        query = { sql, params };
        return { rows: [] };
    };

    const res = response();
    await getInterviewReport(request(), res);

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.body, { error: "Interview not found" });
    assert.match(query.sql, /WHERE id = \$1 AND user_id = \$2/);
    assert.deepEqual(query.params, [interviewId, userId]);
});

test("report endpoint returns plan, final state, question evaluations, and report-ready aggregates", async (t) => {
    const originalQuery = pool.query;
    const originalGenerate = reportAi.generateFinalInterviewReport;
    t.after(() => {
        pool.query = originalQuery;
        reportAi.generateFinalInterviewReport = originalGenerate;
    });
    const state = createState();
    state.assessedTopics[0].status = "assessed";
    state.assessedTopics[0].evidence = ["Measured latency"];
    state.strengths = ["Clear technical explanation"];
    state.weaknesses = ["Limited scale details"];
    state.evidence = ["Measured latency"];
    state.claimsInvestigated = [{
        claim: "Reduced latency",
        status: "supported",
        evidence: "Provided before-and-after measurements",
        investigationCount: 1
    }];
    const evaluation = {
        score: 88,
        technicalAccuracy: 90,
        relevance: 85,
        depth: 86,
        communication: 91,
        evidence: ["Measured latency"],
        strengths: ["Clear technical explanation"],
        weaknesses: ["Limited scale details"],
        missingEvidence: ["Provide traffic volume"],
        claimEvidence: [],
        reasoningSummary: "Strong concrete example."
    };
    pool.query = async (sql) => sql.includes("FROM interviews")
        ? { rows: [{ id: interviewId, status: "completed", completed_at: "2026-10-28T10:00:00.000Z", interview_state: state }] }
        : {
            rows: [{
                id: questionId,
                question_text: "How did you design the API?",
                question_type: "technical",
                topic: "API design",
                difficulty: "intermediate",
                source: "job_requirement",
                objective: "Assess API design",
                sequence_number: 1,
                question_created_at: "2026-10-28T09:00:00.000Z",
                answer_id: "44444444-4444-4444-8444-444444444444",
                answer_text: "I used resource-oriented endpoints.",
                evaluation,
                score: "88.00",
                answered_at: "2026-10-28T09:05:00.000Z"
            }]
        };
    const generatedReport = {
        overallScore: 88,
        overallSummary: "Strong technical example.",
        topicPerformance: [{ topic: "API design", score: 88, strengths: ["Clear example"], weaknesses: [] }],
        strengths: ["Clear technical explanation"],
        weaknesses: ["Limited scale details"],
        evidence: ["Measured latency"],
        claimVerification: [],
        recommendations: ["Provide traffic volume"],
        finalVerdict: "Strong performance."
    };
    reportAi.generateFinalInterviewReport = async () => generatedReport;

    const res = response();
    await getInterviewReport(request(), res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.interview.status, "completed");
    assert.equal(res.body.interview.completed_at, "2026-10-28T10:00:00.000Z");
    assert.deepEqual(res.body.plan, plan());
    assert.equal(res.body.state, state);
    assert.equal(res.body.performance.overallScore, 88);
    assert.equal(res.body.performance.answeredQuestions, 1);
    assert.equal(res.body.topicAssessments[0].assessment.status, "assessed");
    assert.deepEqual(res.body.report, generatedReport);
    assert.equal(res.body.questionEvaluations[0].answer.evaluation, evaluation);
});

test("submitting the final assessed answer persists completed status and timestamp", async (t) => {
    const originalConnect = pool.connect;
    const originalEvaluate = interviewAi.evaluateInterviewAnswer;
    t.after(() => {
        pool.connect = originalConnect;
        interviewAi.evaluateInterviewAnswer = originalEvaluate;
    });

    const state = createState();
    state.currentQuestionId = questionId;
    state.questionsAsked = 1;
    state.assessedTopics[0].status = "in_progress";
    state.assessedTopics[0].questionsAsked = 1;
    const evaluation = {
        score: 70,
        technicalAccuracy: 70,
        relevance: 70,
        depth: 70,
        communication: 70,
        evidence: ["Design rationale", "Measured latency"],
        strengths: ["Clear example"],
        weaknesses: [],
        missingEvidence: [],
        claimEvidence: [],
        reasoningSummary: "Relevant example."
    };
    interviewAi.evaluateInterviewAnswer = async () => evaluation;

    const statements = [];
    const client = {
        async query(sql, params = []) {
            statements.push({ sql, params });
            if (sql.includes("FROM interviews")) {
                return { rows: [{ id: interviewId, resume_id: "resume-id", job_id: "job-id", status: "in_progress", interview_state: state }] };
            }
            if (sql.includes("FROM questions q") && sql.includes("WHERE q.id")) {
                return { rows: [{
                    id: questionId,
                    question_text: "How did you design the API?",
                    question_type: "technical",
                    topic: "API design",
                    difficulty: "intermediate",
                    source: "job_requirement",
                    objective: "Assess API design"
                }] };
            }
            if (sql.includes("SELECT id FROM answers")) return { rows: [] };
            if (sql.includes("FROM resumes")) {
                return { rows: [{ parsed_data: {
                    summary: "Backend engineer",
                    skills: [],
                    education: [],
                    experience: [],
                    projects: [],
                    certifications: [],
                    achievements: [],
                    languages: [],
                    resumeClaims: []
                } }] };
            }
            if (sql.includes("FROM jobs")) {
                return { rows: [{ parsed_data: {
                    title: "Backend Engineer",
                    requiredSkills: [],
                    preferredSkills: [],
                    responsibilities: [],
                    qualifications: [],
                    experienceRequirements: [],
                    educationRequirements: [],
                    technologies: []
                } }] };
            }
            if (sql.includes("INSERT INTO answers")) {
                return { rows: [{ id: "answer-id", question_id: questionId, answer_text: "A measured response", evaluation, score: 70 }] };
            }
            if (sql.includes("SELECT EXISTS")) return { rows: [{ has_pending_question: false }] };
            return { rows: [] };
        },
        release() {}
    };
    pool.connect = async () => client;

    const res = response();
    await submitAnswer(request({ body: { questionId, answerText: "A measured response" } }), res);

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.status, "completed");
    const completionUpdate = statements.find(({ sql }) => sql.includes("status = 'completed'"));
    assert.ok(completionUpdate);
    assert.match(completionUpdate.sql, /completed_at = NOW\(\)/);
    const persistedState = JSON.parse(completionUpdate.params[0]);
    assert.equal(persistedState.assessedTopics[0].status, "assessed");
});
