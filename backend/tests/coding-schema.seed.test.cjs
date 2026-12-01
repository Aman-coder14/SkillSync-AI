const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");

const migration = readFileSync(join(__dirname, "../migrations/005_coding_interview_schema.sql"), "utf8");
const idempotencyMigration = readFileSync(
    join(__dirname, "../migrations/006_coding_interview_creation_idempotency.sql"),
    "utf8"
);
const executionMigration = readFileSync(
    join(__dirname, "../migrations/007_coding_execution_provider_references.sql"),
    "utf8"
);
const seed = readFileSync(join(__dirname, "../seeds/001_coding_problem_bank.sql"), "utf8");

test("coding schema migration defines all required tables and scoped idempotency", () => {
    for (const table of [
        "coding_problems",
        "coding_test_cases",
        "coding_interviews",
        "coding_submissions",
        "coding_execution_jobs"
    ]) {
        assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(`));
    }

    assert.match(migration, /UNIQUE \(user_id, coding_interview_id, operation, idempotency_key\)/);
    assert.match(migration, /payload_fingerprint TEXT NOT NULL CHECK \(payload_fingerprint ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    assert.match(migration, /source_code_retain_until/);
    assert.match(migration, /source code to application logs/);
});

test("creation idempotency migration persists a unique user-scoped key and payload fingerprint", () => {
    assert.match(idempotencyMigration, /ADD COLUMN IF NOT EXISTS creation_idempotency_key TEXT/);
    assert.match(idempotencyMigration, /ADD COLUMN IF NOT EXISTS creation_request_fingerprint TEXT/);
    assert.match(idempotencyMigration, /ON coding_interviews \(user_id, creation_idempotency_key\)/);
    assert.match(idempotencyMigration, /WHERE creation_idempotency_key IS NOT NULL/);
    assert.match(idempotencyMigration, /creation_request_fingerprint ~ '\^\[0-9a-f\]\{64\}\$'/);
});

test("execution migration stores provider references privately as a checked JSON array", () => {
    assert.match(executionMigration, /ADD COLUMN IF NOT EXISTS provider_submission_references JSONB/);
    assert.match(executionMigration, /jsonb_typeof\(provider_submission_references\) = 'array'/);
    assert.match(executionMigration, /Never expose this column through API responses/);
});

test("frontend-facing database views omit hidden test data", () => {
    const metadataView = migration.match(/CREATE VIEW coding_problem_public_metadata[\s\S]*?WHERE is_active;/)?.[0];
    const sampleView = migration.match(/CREATE VIEW coding_sample_test_cases_public[\s\S]*?WHERE is_hidden = FALSE;/)?.[0];

    assert.ok(metadataView);
    assert.doesNotMatch(metadataView, /coding_test_cases|expected_output|\binput\b/i);
    assert.ok(sampleView);
    assert.match(sampleView, /WHERE is_hidden = FALSE/);
    assert.doesNotMatch(sampleView, /is_hidden = TRUE/);
});

test("problem-bank seed is repeatable and contains three original problems with visible and hidden cases", () => {
    assert.match(seed, /ON CONFLICT \(slug, version\) DO UPDATE/);
    assert.match(seed, /ON CONFLICT \(problem_id, sequence_number\) DO UPDATE/);

    const seededSlugs = [...seed.matchAll(/\(\s*'([a-z0-9-]+)',\s*\n\s*'[^']+'/g)]
        .map((match) => match[1]);
    assert.deepEqual(seededSlugs, [
        "pair-sum-indices",
        "first-occurrence-search",
        "shortest-grid-route"
    ]);

    const testCases = [...seed.matchAll(/^\s*\('(?:pair-sum-indices|first-occurrence-search|shortest-grid-route)', 1, \d+, (TRUE|FALSE),/gm)];
    assert.equal(testCases.length, 12);
    assert.ok(testCases.some(([, hidden]) => hidden === "TRUE"));
    assert.ok(testCases.some(([, hidden]) => hidden === "FALSE"));
});
