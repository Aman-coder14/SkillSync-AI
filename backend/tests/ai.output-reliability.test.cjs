const assert = require("node:assert/strict");
const test = require("node:test");

const geminiSdkPath = require.resolve("@google/genai");
const groqSdkPath = require.resolve("groq-sdk");
const originalGeminiModule = require(geminiSdkPath);
const originalGroqModule = require(groqSdkPath);
const groqRequests = [];
const geminiRequests = [];
const groqResponses = [];
const geminiResponses = [];

class MockGoogleGenAI {
    constructor() {
        this.models = {
            generateContent: async (request) => {
                geminiRequests.push(request);
                const response = geminiResponses.shift();
                if (response instanceof Error) throw response;
                return response;
            }
        };
    }
}

class MockGroq {
    constructor() {
        this.chat = {
            completions: {
                create: async (request) => {
                    groqRequests.push(request);
                    const response = groqResponses.shift();
                    if (response instanceof Error) throw response;
                    return {
                        choices: [{
                            message: { content: response.content },
                            finish_reason: response.finishReason ?? "stop"
                        }]
                    };
                }
            }
        };
    }
}

require.cache[geminiSdkPath].exports = { ...originalGeminiModule, GoogleGenAI: MockGoogleGenAI };
require.cache[groqSdkPath].exports = MockGroq;

const { parseResume, analyzeJobDescription } = require("../dist/services/ai.service.js");
const { createInterviewPlan, generateInterviewQuestion } = require("../dist/services/interview.ai.service.js");
const { createInitialInterviewState } = require("../dist/services/interview.service.js");

const candidate = {
    summary: "Backend engineer",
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
    title: "Backend Engineer",
    company: null,
    summary: "Build reliable services",
    requiredSkills: [{ name: "TypeScript", category: "Programming", importance: "required" }],
    preferredSkills: [{ name: "PostgreSQL", category: "Database", importance: "preferred" }],
    responsibilities: [],
    qualifications: [],
    experienceRequirements: [],
    educationRequirements: [],
    technologies: ["TypeScript"]
};

const resumeJson = JSON.stringify(candidate);
const jobJson = JSON.stringify(job);
const planJson = JSON.stringify({
    summary: "Assess backend engineering skills",
    objectives: [{ id: "api", description: "Assess API design", relatedRequirements: ["TypeScript"] }],
    topics: [{ id: "api-design", name: "API design", objectiveIds: ["api"], priority: "high" }]
});
const invalidPlanJson = JSON.stringify({
    summary: "Assess backend engineering skills",
    objectives: [{ id: "api", description: "Assess API design", relatedRequirements: ["TypeScript"] }],
    topics: [{ id: "api-design", name: "API design", objectiveIds: ["api"], priority: "urgent" }]
});
const questionJson = JSON.stringify({
    questionText: "How would you design a reliable API?",
    type: "technical",
    topic: "API design",
    difficulty: "intermediate",
    source: "job_requirement",
    objective: "Assess API design"
});

function providerError(status, code, message) {
    return Object.assign(new Error(message), { status, code });
}

test("uses operation-specific output limits and retries Groq truncation/schema errors", async (t) => {
    const envNames = ["GEMINI_API_KEY", "GEMINI_MODEL", "GROQ_API_KEY", "GROQ_MODEL"];
    const originalEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
    const originalLogs = {
        info: console.info,
        warn: console.warn,
        error: console.error
    };
    process.env.GEMINI_API_KEY = "gemini-test-key";
    process.env.GROQ_API_KEY = "groq-test-key";
    delete process.env.GEMINI_MODEL;
    delete process.env.GROQ_MODEL;
    console.info = () => {};
    console.warn = () => {};
    console.error = () => {};
    groqRequests.length = 0;
    geminiRequests.length = 0;
    groqResponses.length = 0;
    geminiResponses.length = 0;

    t.after(() => {
        for (const name of envNames) {
            if (originalEnv[name] === undefined) delete process.env[name];
            else process.env[name] = originalEnv[name];
        }
        console.info = originalLogs.info;
        console.warn = originalLogs.warn;
        console.error = originalLogs.error;
        require.cache[geminiSdkPath].exports = originalGeminiModule;
        require.cache[groqSdkPath].exports = originalGroqModule;
    });

    geminiResponses.push(
        ...Array.from({ length: 4 }, () => providerError(429, "rate_limited", "provider rate limited"))
    );
    groqResponses.push(
        providerError(400, "max_completion_tokens", "completion token limit reached; JSON truncated"),
        { content: resumeJson },
        providerError(400, "json_validate_failed", "structured JSON validation failed"),
        { content: jobJson },
        { content: invalidPlanJson },
        { content: planJson },
        { content: "{\"questionText\":", finishReason: "length" },
        { content: questionJson }
    );

    assert.deepEqual(await parseResume("Synthetic resume text"), candidate);
    assert.deepEqual(await analyzeJobDescription("Synthetic job description", "Backend Engineer", null), {
        ...job,
        title: "Backend Engineer",
        company: null
    });
    const plan = await createInterviewPlan(candidate, job);
    assert.equal(plan.topics[0].priority, "high");
    const question = await generateInterviewQuestion(candidate, job, createInitialInterviewState(plan));
    assert.equal(question.type, "technical");

    geminiResponses.push({ text: "not valid JSON" });
    groqResponses.push({ content: resumeJson });
    assert.deepEqual(await parseResume("Synthetic resume text"), candidate);

    assert.deepEqual(geminiRequests.map((request) => request.config.maxOutputTokens), [4096, 3072, 1536, 512, 4096]);
    assert.deepEqual(groqRequests.map((request) => request.max_completion_tokens), [
        4096, 8192,
        3072, 6144,
        1536, 3072,
        512, 1024,
        4096
    ]);
    assert.ok(groqRequests.every((request) => request.model === "openai/gpt-oss-20b"));

    const jobSchema = groqRequests[2].response_format.json_schema.schema;
    assert.deepEqual(jobSchema.properties.requiredSkills.items.properties.importance.enum, ["required"]);
    assert.deepEqual(jobSchema.properties.preferredSkills.items.properties.importance.enum, ["preferred"]);
    const planSchema = groqRequests[4].response_format.json_schema.schema;
    assert.deepEqual(planSchema.properties.topics.items.properties.priority.enum, ["high", "medium", "low"]);
    const questionSchema = groqRequests[6].response_format.json_schema.schema;
    assert.deepEqual(questionSchema.properties.type.enum, ["technical", "behavioral", "experience", "claim_verification"]);
    assert.deepEqual(questionSchema.properties.difficulty.enum, ["introductory", "intermediate", "advanced"]);

    assert.equal(groqResponses.length, 0);
    assert.equal(geminiResponses.length, 0);
    assert.equal(geminiRequests.length, 5);
});
