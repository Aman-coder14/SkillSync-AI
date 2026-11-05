const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");
const test = require("node:test");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { Pool } = require("pg");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let baseUrl = process.env.SKILLSYNC_TEST_API_URL || "";
let backendProcess;
const testEmails = [];
const testUserIds = [];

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

async function startBackend(model) {
    if (baseUrl) return;

    const port = process.env.SKILLSYNC_TEST_PORT ? Number(process.env.SKILLSYNC_TEST_PORT) : await findAvailablePort();
    baseUrl = `http://127.0.0.1:${port}/api`;
    backendProcess = spawn(process.execPath, [path.join(__dirname, "../dist/server.js")], {
        cwd: path.join(__dirname, ".."),
        env: { ...process.env, PORT: String(port), GEMINI_MODEL: model },
        stdio: "ignore"
    });

    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
        if (backendProcess.exitCode !== null) throw new Error("Test backend exited before becoming healthy");
        try {
            const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1_000) });
            if (response.ok) return;
        } catch {
            await new Promise((resolve) => setTimeout(resolve, 200));
        }
    }
    throw new Error("Timed out waiting for the test backend health endpoint");
}

async function stopBackend() {
    if (!backendProcess) return;
    const child = backendProcess;
    if (child.exitCode === null) {
        const exited = new Promise((resolve) => child.once("exit", resolve));
        child.kill();
        await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))]);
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
        signal: AbortSignal.timeout(75_000),
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: response.status, data: await response.json() };
}

async function registerTestUser(name) {
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const email = `skillsync-step13-${suffix}@example.test`;
    testEmails.push(email);
    const password = "TempIntegrationPassword123!";
    const registered = await request("/auth/register", null, { name, email, password }, "POST");
    assert.equal(registered.status, 201);
    const authenticated = await request("/auth/login", null, { email, password }, "POST");
    assert.equal(authenticated.status, 200);
    testUserIds.push(authenticated.data.user.id);
    return authenticated.data;
}

async function addResume(userId, fileName, parsedData) {
    const result = await pool.query(
        `INSERT INTO resumes (user_id, file_name, file_path, raw_text, parsed_data)
         VALUES ($1, $2, NULL, $3, $4::JSONB) RETURNING id`,
        [userId, fileName, "Temporary Step 13 integration fixture", parsedData ? JSON.stringify(parsedData) : null]
    );
    return result.rows[0].id;
}

async function analyzeJobWithTransientRetry(token, description) {
    const input = { title: "Backend Engineer", company: "Example Co", description };
    let result;
    let attempts = 0;
    do {
        if (attempts > 0) await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** (attempts - 1))));
        attempts += 1;
        result = await request("/jobs/analyze", token, input, "POST");
    } while (result.status === 502 && attempts < 5);
    result.attempts = attempts;
    return result;
}

test("authenticated job analysis, ownership, and resume matching", { timeout: 120_000 }, async () => {
    assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required");
    assert.ok(process.env.GEMINI_API_KEY, "GEMINI_API_KEY is required");

    try {
        let geminiModel = process.env.SKILLSYNC_TEST_GEMINI_MODEL || process.env.GEMINI_MODEL || "gemini-3.8-flash";
        await startBackend(geminiModel);
        const unauthenticated = await request("/jobs", null);
        assert.equal(unauthenticated.status, 401);
        const unauthenticatedAnalysis = await request("/jobs/analyze", null, {
            title: "Backend Engineer",
            company: "",
            description: "Temporary unauthenticated request"
        }, "POST");
        assert.equal(unauthenticatedAnalysis.status, 401);
        const unauthenticatedMatch = await request(
            "/jobs/00000000-0000-4000-8000-000000000001/match/00000000-0000-4000-8000-000000000002",
            null,
            null,
            "POST"
        );
        assert.equal(unauthenticatedMatch.status, 401);

        const owner = await registerTestUser("Step 13 Integration Owner");
        const otherUser = await registerTestUser("Step 13 Integration Other User");
        const candidateProfile = {
            summary: null,
            skills: [{ name: "JavaScript", category: "language", proficiency: null }],
            education: [],
            experience: [{
                company: "Example Co",
                role: "Software Developer",
                startDate: null,
                endDate: null,
                description: ["Built REST APIs"],
                technologies: ["Node.js"]
            }],
            projects: [{
                name: "Skills Demo",
                description: "A small web application",
                technologies: ["React.js"],
                responsibilities: ["Built a user interface"]
            }],
            certifications: [],
            achievements: [],
            languages: [],
            resumeClaims: []
        };

        const parsedResumeId = await addResume(owner.user.id, "step13-parsed.pdf", candidateProfile);
        const unparsedResumeId = await addResume(owner.user.id, "step13-unparsed.pdf", null);
        const foreignResumeId = await addResume(otherUser.user.id, "step13-foreign.pdf", candidateProfile);

        const emptyDescription = await request("/jobs/analyze", owner.token, {
            title: "Backend Engineer",
            company: "Example Co",
            description: "   "
        }, "POST");
        assert.equal(emptyDescription.status, 400);

        let analysis = await analyzeJobWithTransientRetry(
            owner.token,
            "Backend Engineer at Example Co. Required skills: JavaScript and Node.js. Preferred skill: React.js. Responsibilities include building REST APIs. Qualifications: experience building REST APIs. Technologies: JavaScript, Node.js, and PostgreSQL."
        );
        if (analysis.status === 502 && !process.env.SKILLSYNC_TEST_API_URL && !process.env.SKILLSYNC_TEST_GEMINI_MODEL) {
            await stopBackend();
            baseUrl = "";
            geminiModel = "gemini-2.5-flash";
            await startBackend(geminiModel);
            analysis = await analyzeJobWithTransientRetry(
                owner.token,
                "Backend Engineer at Example Co. Required skills: JavaScript and Node.js. Preferred skill: React.js. Responsibilities include building REST APIs. Qualifications: experience building REST APIs. Technologies: JavaScript, Node.js, and PostgreSQL."
            );
        }
        assert.equal(analysis.status, 201, JSON.stringify(analysis.data));
        assert.equal(analysis.data.jobProfile.title, "Backend Engineer");
        assert.equal(analysis.data.jobProfile.company, "Example Co");
        assert.ok(Array.isArray(analysis.data.jobProfile.requiredSkills));
        assert.ok(Array.isArray(analysis.data.jobProfile.preferredSkills));
        assert.ok(Array.isArray(analysis.data.jobProfile.responsibilities));
        assert.ok(Array.isArray(analysis.data.jobProfile.technologies));

        const jobId = analysis.data.job.id;
        const storedJob = await pool.query(
            "SELECT parsed_data FROM jobs WHERE id = $1 AND user_id = $2",
            [jobId, owner.user.id]
        );
        assert.ok(storedJob.rows[0].parsed_data.requiredSkills.length > 0);

        const unparsedMatch = await request(`/jobs/${jobId}/match/${unparsedResumeId}`, owner.token, null, "POST");
        assert.equal(unparsedMatch.status, 400);

        const match = await request(`/jobs/${jobId}/match/${parsedResumeId}`, owner.token, null, "POST");
        assert.equal(match.status, 200, JSON.stringify(match.data));
        assert.ok(Number.isInteger(match.data.jobMatch.overallScore));
        const repeatedMatch = await request(`/jobs/${jobId}/match/${parsedResumeId}`, owner.token, null, "POST");
        assert.deepEqual(repeatedMatch.data.jobMatch, match.data.jobMatch);

        const storedMatch = await pool.query(
            "SELECT match_data, match_resume_id FROM jobs WHERE id = $1 AND user_id = $2",
            [jobId, owner.user.id]
        );
        assert.deepEqual(storedMatch.rows[0].match_data, match.data.jobMatch);
        assert.equal(storedMatch.rows[0].match_resume_id, parsedResumeId);

        const foreignResume = await request(`/jobs/${jobId}/match/${foreignResumeId}`, owner.token, null, "POST");
        assert.equal(foreignResume.status, 404);
        const foreignJob = await request(`/jobs/${jobId}/match/${foreignResumeId}`, otherUser.token, null, "POST");
        assert.equal(foreignJob.status, 404);
        const otherUsersJobs = await request("/jobs", otherUser.token);
        assert.equal(otherUsersJobs.data.jobs.some((job) => job.id === jobId), false);

        const nonexistentJob = await request(`/jobs/00000000-0000-4000-8000-000000000001/match/${parsedResumeId}`, owner.token, null, "POST");
        assert.equal(nonexistentJob.status, 404);
        const invalidId = await request(`/jobs/not-a-uuid/match/${parsedResumeId}`, owner.token, null, "POST");
        assert.equal(invalidId.status, 400);

        console.log(JSON.stringify({
            jobProfile: analysis.data.jobProfile,
            jobMatch: match.data.jobMatch,
            geminiModel,
            geminiAttempts: analysis.attempts,
            ownershipChecks: "passed"
        }));
    } finally {
        try {
            let deletedUsers = 0;
            if (testEmails.length > 0) {
                const deleted = await pool.query("DELETE FROM users WHERE email = ANY($1::TEXT[]) RETURNING id", [testEmails]);
                deletedUsers = deleted.rowCount ?? 0;
                assert.equal(deletedUsers, testEmails.length);
            }
            const remaining = await pool.query(
                `SELECT
                    (SELECT COUNT(*)::INT FROM jobs WHERE user_id = ANY($1::UUID[])) AS jobs,
                    (SELECT COUNT(*)::INT FROM resumes WHERE user_id = ANY($1::UUID[])) AS resumes`,
                [testUserIds]
            );
            assert.equal(remaining.rows[0].jobs, 0);
            assert.equal(remaining.rows[0].resumes, 0);
            console.log(JSON.stringify({ deletedTestUsers: deletedUsers, remainingTestJobs: 0, remainingTestResumes: 0 }));
        } finally {
            try {
                await pool.end();
            } finally {
                await stopBackend();
            }
        }
    }
});