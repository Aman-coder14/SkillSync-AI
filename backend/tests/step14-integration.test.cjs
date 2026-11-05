const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const test = require("node:test");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { Pool } = require("pg");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let baseUrl = process.env.SKILLSYNC_TEST_API_URL || "";
let backendProcess;
let backendStdout = "";
let backendStderr = "";
let backendSpawnError;
const testEmails = [];

function appendOutput(current, chunk) {
    return `${current}${chunk}`.slice(-12_000);
}

function startupError(reason, port, serverPath, workingDirectory, command = `${process.execPath} ${serverPath}`) {
    return new Error([
        reason,
        `command: ${command}`,
        `cwd: ${workingDirectory}`,
        `PORT: ${port}`,
        `health URL: ${baseUrl}/health`,
        `stdout:\n${backendStdout || "(empty)"}`,
        `stderr:\n${backendStderr || "(empty)"}`
    ].join("\n"));
}

async function findAvailablePort() {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (!address || typeof address === "string") throw new Error("Could not select a local test port");
    return address.port;
}

async function startBackend() {
    const externalBackend = Boolean(baseUrl);
    const workingDirectory = path.resolve(__dirname, "..");
    const serverPath = path.resolve(workingDirectory, "dist", "server.js");
    let port = "external";
    backendStdout = "";
    backendStderr = "";
    backendSpawnError = undefined;
    if (!externalBackend) {
        port = await findAvailablePort();
        if (!existsSync(serverPath)) throw startupError("Compiled test backend was not found", port, serverPath, workingDirectory);
        baseUrl = `http://127.0.0.1:${port}/api`;
        backendProcess = spawn(process.execPath, [serverPath], {
            cwd: workingDirectory,
            env: { ...process.env, PORT: String(port) },
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true
        });
        backendProcess.stdout.setEncoding("utf8");
        backendProcess.stdout.on("data", (chunk) => {
            backendStdout = appendOutput(backendStdout, chunk);
            process.stdout.write(chunk);
        });
        backendProcess.stderr.setEncoding("utf8");
        backendProcess.stderr.on("data", (chunk) => {
            backendStderr = appendOutput(backendStderr, chunk);
            process.stderr.write(chunk);
        });
        backendProcess.once("error", (error) => { backendSpawnError = error; });
    }

    const deadline = Date.now() + 20_000;
    let lastHealthResult = "no response received";
    while (Date.now() < deadline) {
        if (backendSpawnError) {
            throw startupError(`Could not spawn test backend: ${backendSpawnError.message}`, port, serverPath, workingDirectory);
        }
        if (backendProcess && (backendProcess.exitCode !== null || backendProcess.signalCode !== null)) {
            throw startupError(`Test backend exited before becoming healthy (exit code: ${backendProcess.exitCode}, signal: ${backendProcess.signalCode})`, port, serverPath, workingDirectory);
        }
        try {
            const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1_000) });
            const responseBody = await response.text();
            lastHealthResult = `HTTP ${response.status}: ${responseBody}`;
            if (response.ok) {
                console.log(JSON.stringify({ backendStartup: externalBackend ? "EXTERNAL" : "PASS", healthCheck: "PASS", healthStatus: response.status, port }));
                return;
            }
        } catch (error) {
            lastHealthResult = `${error.name}: ${error.message}`;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw startupError(
        `Timed out waiting for the test backend health endpoint; last health result: ${lastHealthResult}`,
        port,
        serverPath,
        workingDirectory,
        externalBackend ? "not spawned (SKILLSYNC_TEST_API_URL configured)" : undefined
    );
}

async function stopBackend() {
    if (!backendProcess) return;
    const child = backendProcess;
    if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((resolve) => child.once("close", resolve));
        child.kill();
        let timeout;
        const didExit = await Promise.race([
            exited.then(() => true),
            new Promise((resolve) => { timeout = setTimeout(() => resolve(false), 5_000); })
        ]);
        clearTimeout(timeout);
        if (!didExit) {
            child.kill("SIGKILL");
            await exited;
        }
    }
    backendProcess = undefined;
}

async function request(endpoint, token, body, method = "GET") {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers,
        signal: AbortSignal.timeout(90_000),
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json();
    return { status: response.status, data };
}

async function registerUser(label) {
    const email = `skillsync-step14-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`;
    testEmails.push(email);
    const password = "TempIntegrationPassword123!";
    const registration = await request("/auth/register", null, { name: label, email, password }, "POST");
    assert.equal(registration.status, 201, JSON.stringify(registration.data));
    const login = await request("/auth/login", null, { email, password }, "POST");
    assert.equal(login.status, 200, JSON.stringify(login.data));
    return login.data;
}

async function addProfiles(userId, suffix) {
    const candidateProfile = {
        summary: "Backend engineer focused on API reliability.",
        skills: [{ name: "TypeScript", category: "language", proficiency: "advanced" }, { name: "PostgreSQL", category: "database", proficiency: "intermediate" }],
        education: [],
        experience: [{ company: "Example Systems", role: "Backend Engineer", startDate: null, endDate: null, description: ["Built and operated REST APIs"], technologies: ["Node.js", "PostgreSQL"] }],
        projects: [{ name: "Event Platform", description: "A service for processing events", technologies: ["TypeScript", "PostgreSQL"], responsibilities: ["Designed API boundaries", "Improved retry handling"] }],
        certifications: [],
        achievements: [],
        languages: [],
        resumeClaims: [{ claim: "Led a multi-region migration", category: "leadership", evidence: "Listed in the resume summary" }]
    };
    const jobProfile = {
        title: "Senior Backend Engineer",
        company: "Example Systems",
        summary: "Build reliable data services.",
        requiredSkills: [{ name: "TypeScript", category: "language", importance: "required" }, { name: "PostgreSQL", category: "database", importance: "required" }],
        preferredSkills: [],
        responsibilities: ["Design reliable APIs", "Lead technical delivery"],
        qualifications: ["Production backend experience"],
        experienceRequirements: ["Experience operating APIs"],
        educationRequirements: [],
        technologies: ["Node.js", "PostgreSQL"]
    };
    const resume = await pool.query(
        `INSERT INTO resumes (user_id, file_name, file_path, raw_text, parsed_data)
         VALUES ($1, $2, NULL, $3, $4::JSONB) RETURNING id`,
        [userId, `step14-${suffix}.pdf`, "Temporary Step 14 fixture", JSON.stringify(candidateProfile)]
    );
    const job = await pool.query(
        `INSERT INTO jobs (user_id, title, company, description, parsed_data)
         VALUES ($1, $2, $3, $4, $5::JSONB) RETURNING id`,
        [userId, jobProfile.title, jobProfile.company, "Build reliable data services", JSON.stringify(jobProfile)]
    );
    return { resumeId: resume.rows[0].id, jobId: job.rows[0].id };
}

async function retryGeminiRequest(endpoint, token, body, method) {
    const retryDelays = [250, 500, 1_000];
    for (let retryCount = 0; ; retryCount += 1) {
        const result = await request(endpoint, token, body, method);
        if (![502, 503].includes(result.status) || retryCount === retryDelays.length) return result;
        await new Promise((resolve) => setTimeout(resolve, retryDelays[retryCount]));
    }
}

test("authenticated adaptive interview loop persists one question, answer, evaluation, and state", { timeout: 240_000 }, async (context) => {
    if (!process.env.DATABASE_URL || !process.env.GEMINI_API_KEY || !process.env.JWT_SECRET) {
        context.skip("DATABASE_URL, GEMINI_API_KEY, and JWT_SECRET are required");
        return;
    }
    try {
        await startBackend();
        const owner = await registerUser("Step 14 Integration Owner");
        const other = await registerUser("Step 14 Integration Other");
        const ownerProfiles = await addProfiles(owner.user.id, "owner");
        const otherProfiles = await addProfiles(other.user.id, "other");

        const unauthenticated = await request("/interviews", null, ownerProfiles, "POST");
        assert.equal(unauthenticated.status, 401);
        const foreignResume = await request("/interviews", owner.token, { resumeId: otherProfiles.resumeId, jobId: ownerProfiles.jobId }, "POST");
        assert.equal(foreignResume.status, 404);
        const foreignJob = await request("/interviews", owner.token, { resumeId: ownerProfiles.resumeId, jobId: otherProfiles.jobId }, "POST");
        assert.equal(foreignJob.status, 404);
        const malformed = await request("/interviews", owner.token, { resumeId: "bad", jobId: ownerProfiles.jobId }, "POST");
        assert.equal(malformed.status, 400);

        const created = await retryGeminiRequest("/interviews", owner.token, ownerProfiles, "POST");
        assert.equal(created.status, 201, JSON.stringify(created.data));
        const interviewId = created.data.interview.id;
        assert.equal(created.data.state.questionsAsked, 0);
        assert.equal(created.data.state.questionsAnswered, 0);
        assert.ok(created.data.plan.topics.length > 0);
        assert.equal("questions" in created.data.plan, false);
        const persistedInitial = await pool.query("SELECT interview_state FROM interviews WHERE id = $1 AND user_id = $2", [interviewId, owner.user.id]);
        assert.equal(persistedInitial.rows[0].interview_state.plan.topics.length, created.data.plan.topics.length);
        console.log(JSON.stringify({
            interviewCreation: "PASS",
            status: created.status,
            ownershipChecks: "PASS",
            interviewPlan: { generated: true, topicCount: created.data.plan.topics.length, preGeneratedQuestions: "none" },
            interviewState: { initialized: true, questionsAsked: created.data.state.questionsAsked, questionsAnswered: created.data.state.questionsAnswered },
            postgresInterviewState: "PASS"
        }));

        const otherUserInterview = await request(`/interviews/${interviewId}/next-question`, other.token);
        assert.equal(otherUserInterview.status, 404);
        const unauthenticatedQuestion = await request(`/interviews/${interviewId}/next-question`, null);
        assert.equal(unauthenticatedQuestion.status, 401);

        const firstQuestion = await retryGeminiRequest(`/interviews/${interviewId}/next-question`, owner.token);
        assert.equal(firstQuestion.status, 200, JSON.stringify(firstQuestion.data));
        assert.ok(firstQuestion.data.question.questionText.trim());
        assert.ok(firstQuestion.data.question.source);
        assert.ok(firstQuestion.data.question.objective);
        const sameQuestion = await request(`/interviews/${interviewId}/next-question`, owner.token);
        assert.equal(sameQuestion.status, 200);
        assert.equal(sameQuestion.data.question.id, firstQuestion.data.question.id);
        const questionCount = await pool.query("SELECT COUNT(*)::INT AS count FROM questions WHERE interview_id = $1", [interviewId]);
        assert.equal(questionCount.rows[0].count, 1);

        const emptyAnswer = await request(`/interviews/${interviewId}/answers`, owner.token, { questionId: firstQuestion.data.question.id, answerText: "   " }, "POST");
        assert.equal(emptyAnswer.status, 400);
        const unauthorizedAnswer = await request(`/interviews/${interviewId}/answers`, null, { questionId: firstQuestion.data.question.id, answerText: "A concrete example answer." }, "POST");
        assert.equal(unauthorizedAnswer.status, 401);
        const foreignQuestion = await request(`/interviews/${interviewId}/answers`, owner.token, { questionId: "00000000-0000-4000-8000-000000000001", answerText: "A concrete example answer." }, "POST");
        assert.equal(foreignQuestion.status, 404);

        const answer = await retryGeminiRequest(`/interviews/${interviewId}/answers`, owner.token, {
            questionId: firstQuestion.data.question.id,
            answerText: "I led the migration by defining service boundaries, validating records in batches, and coordinating a staged rollout. We monitored error rates and latency, then rolled back one region when retry volume exceeded the agreed threshold."
        }, "POST");
        assert.equal(answer.status, 201, JSON.stringify(answer.data));
        for (const key of ["score", "technicalAccuracy", "relevance", "depth", "communication"]) {
            assert.ok(Number.isInteger(answer.data.evaluation[key]) && answer.data.evaluation[key] >= 0 && answer.data.evaluation[key] <= 100);
        }
        assert.ok(Array.isArray(answer.data.evaluation.claimEvidence));
        assert.equal(typeof answer.data.evaluation.reasoningSummary, "string");
        assert.ok(answer.data.evaluation.reasoningSummary.length <= 400);
        const persisted = await pool.query("SELECT interview_state FROM interviews WHERE id = $1 AND user_id = $2", [interviewId, owner.user.id]);
        assert.equal(persisted.rows[0].interview_state.questionsAnswered, 1);
        assert.equal(persisted.rows[0].interview_state.recentEvaluation.score, answer.data.evaluation.score);
        const storedAnswer = await pool.query("SELECT evaluation, score FROM answers WHERE question_id = $1", [firstQuestion.data.question.id]);
        assert.deepEqual(storedAnswer.rows[0].evaluation, answer.data.evaluation);
        assert.equal(Number(storedAnswer.rows[0].score), answer.data.evaluation.score);
        const duplicateAnswer = await request(`/interviews/${interviewId}/answers`, owner.token, {
            questionId: firstQuestion.data.question.id,
            answerText: "A repeated answer."
        }, "POST");
        assert.equal(duplicateAnswer.status, 409);

        console.log(JSON.stringify({ realGemini: true, endpoints: "create, question, answer/evaluation", interviewStatePersisted: true, repeatedQuestionIdempotent: true }));
    } finally {
        try {
            if (testEmails.length > 0) {
                const deleted = await pool.query("DELETE FROM users WHERE email = ANY($1::TEXT[]) RETURNING id", [testEmails]);
                assert.equal(deleted.rowCount, testEmails.length);
                console.log(JSON.stringify({ cleanup: "PASS", temporaryUsersDeleted: deleted.rowCount }));
            }
        } finally {
            try {
                await pool.end();
            } finally {
                await stopBackend();
            }
        }
    }
});
