const assert = require("node:assert/strict");
const test = require("node:test");

const pool = require("../dist/config/database.js").default;
const aiService = require("../dist/services/ai.service.js");
const { createInterview } = require("../dist/controllers/interview.controller.js");

const userId = "00000000-0000-4000-8000-000000000001";
const resumeId = "00000000-0000-4000-8000-000000000002";
const jobId = "00000000-0000-4000-8000-000000000003";
const interviewId = "00000000-0000-4000-8000-000000000004";

const candidate = {
    summary: null,
    skills: [],
    education: [],
    experience: [],
    projects: [],
    certifications: [],
    achievements: [],
    languages: [],
    resumeClaims: []
};

const job = {
    title: "Backend engineer",
    requiredSkills: [],
    preferredSkills: [],
    responsibilities: [],
    qualifications: [],
    experienceRequirements: [],
    educationRequirements: [],
    technologies: []
};

function interviewPlan(priority = "high") {
    return {
        summary: "Assess API design experience.",
        objectives: [{
            id: "api-design",
            description: "Assess API design experience.",
            relatedRequirements: []
        }],
        topics: [{
            id: "api-design",
            name: "API design",
            objectiveIds: ["api-design"],
            priority
        }]
    };
}

function responseRecorder() {
    return {
        statusCode: 200,
        body: undefined,
        status(statusCode) {
            this.statusCode = statusCode;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        }
    };
}

function mockDependencies(t, providerPlan) {
    const originalQuery = pool.query;
    const originalGenerate = aiService.generateStructuredJson;
    const queries = [];
    const delays = [];
    let capturedSchema;
    let geminiCalls = 0;
    let groqCalls = 0;

    pool.query = async (sql, parameters = []) => {
        queries.push({ sql, parameters });
        if (sql.includes("FROM resumes WHERE")) {
            return { rows: [{ id: resumeId, parsed_data: candidate }] };
        }
        if (sql.includes("FROM jobs WHERE")) {
            return { rows: [{ id: jobId, parsed_data: job }] };
        }
        if (sql.includes("INSERT INTO interviews")) {
            const state = JSON.parse(parameters[3]);
            return {
                rows: [{
                    id: interviewId,
                    status: "in_progress",
                    interview_state: state,
                    started_at: "2026-01-01T00:00:00.000Z",
                    created_at: "2026-01-01T00:00:00.000Z"
                }]
            };
        }
        throw new Error("Unexpected interview database query");
    };

    aiService.generateStructuredJson = async (_instruction, _contents, schema, operation) => {
        capturedSchema = schema;
        const response = await aiService.routeWithGeminiFallback({
            operation,
            geminiModel: "gemini-mocked",
            groqModel: "groq-mocked",
            hasGeminiKey: true,
            hasGroqKey: true,
            callGemini: async () => {
                geminiCalls += 1;
                throw Object.assign(new Error("mock Gemini unavailable"), { status: 503 });
            },
            callGroq: async () => {
                groqCalls += 1;
                return JSON.stringify(providerPlan);
            },
            wait: async (delay) => { delays.push(delay); }
        });
        return aiService.parseStructuredJsonResponse(response);
    };

    t.after(() => {
        pool.query = originalQuery;
        aiService.generateStructuredJson = originalGenerate;
    });

    return {
        queries,
        delays,
        get capturedSchema() { return capturedSchema; },
        get geminiCalls() { return geminiCalls; },
        get groqCalls() { return groqCalls; }
    };
}

async function callCreateInterview() {
    const response = responseRecorder();
    await createInterview({
        userId,
        body: { resumeId, jobId }
    }, response, () => {});
    return response;
}

test("Gemini 503 fallback produces a validated plan that is persisted and returned", async (t) => {
    const mocks = mockDependencies(t, interviewPlan());
    const response = await callCreateInterview();

    assert.equal(response.statusCode, 201);
    assert.deepEqual(response.body.plan, interviewPlan());
    assert.equal(response.body.state.currentTopic, "api-design");
    assert.equal(mocks.geminiCalls, 4);
    assert.equal(mocks.groqCalls, 1);
    assert.deepEqual(mocks.delays, [500, 1_000, 2_000]);
    assert.deepEqual(
        mocks.capturedSchema.properties.topics.items.properties.priority.enum,
        ["high", "medium", "low"]
    );
    assert.deepEqual(
        aiService.toGroqJsonSchema(mocks.capturedSchema).properties.topics.items.properties.priority.enum,
        ["high", "medium", "low"]
    );

    const insert = mocks.queries.find(({ sql }) => sql.includes("INSERT INTO interviews"));
    assert.ok(insert);
    assert.deepEqual(JSON.parse(insert.parameters[3]).plan, response.body.plan);
});

test("invalid plan priority returns 502 before interview persistence", async (t) => {
    const mocks = mockDependencies(t, interviewPlan("urgent"));
    const response = await callCreateInterview();

    assert.equal(response.statusCode, 502);
    assert.equal(response.body.error, "AI returned an invalid interview response. Please try again.");
    assert.equal(mocks.queries.some(({ sql }) => sql.includes("INSERT INTO interviews")), false);
});
