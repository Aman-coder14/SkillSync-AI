import { createHash } from "node:crypto";
import type { Pool, PoolClient, QueryResultRow } from "pg";
import pool from "../config/database";
import type {
    CodeExecutionLimits,
    CodeExecutionProvider,
    CodeExecutionProviderResult,
    CodeExecutionProviderSubmission,
    CodingExecutionOperation,
    CodingExecutionOutcome,
    CodingExecutionPolicy,
    CodingEvaluation,
    CodingDifficulty,
    CodingInterviewPlan,
    CodingInterviewProgress,
    CodeExecutionProviderReference,
    CodingLanguage,
    CodingTestCaseVisibility
} from "../types/coding-interview";
import { CodingInterviewServiceError } from "./coding-interview.service";
import {
    CODING_EXECUTION_POLICY,
    CODING_PROVIDER_POLL_RETRIES,
    CODING_PROVIDER_POLL_RETRY_DELAY_MS,
    CODING_SOURCE_CODE_MAX_BYTES,
    CODING_TEST_CASES_PER_EXECUTION_MAX,
    isValidCodingIdempotencyKey,
    determineCodingProgression
} from "./coding-interview.policy";
import { CodeExecutionProviderError } from "./code-execution-provider";
import { evaluateCodingSubmission, type CodingEvaluationInput } from "./coding-evaluation.service";

const languages: readonly CodingLanguage[] = ["cpp", "java", "python"];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PUBLIC_OUTPUT_BYTES = 4096;

export class CodingExecutionServiceError extends Error {
    constructor(
        message: string,
        readonly statusCode: number,
        readonly executionJobId?: string
    ) {
        super(message);
        this.name = "CodingExecutionServiceError";
    }
}

interface EvaluationSubmissionRow extends QueryResultRow {
    id: string;
    operation: CodingExecutionOperation;
    source_code: string | null;
    language: CodingLanguage;
    execution_outcome: CodingExecutionOutcome | null;
    test_summary: {
        passedTestCount?: number;
        totalTestCount?: number;
    } | null;
    ai_evaluation: CodingEvaluation | null;
    problem_title: string;
    problem_description: string;
    problem_constraints: string[];
    problem_topic: string;
    problem_difficulty: CodingDifficulty;
}

interface ProgressInterviewRow extends QueryResultRow {
    id: string;
    status: "in_progress" | "completed" | "cancelled";
    current_difficulty: CodingDifficulty;
    session_plan: CodingInterviewPlan["plannedProblems"];
}

interface ProgressSubmissionRow extends QueryResultRow {
    problem_id: string;
    execution_outcome: CodingExecutionOutcome;
    test_summary: {
        tests?: Array<{ visibility: CodingTestCaseVisibility; passed: boolean }>;
    } | null;
}

interface InterviewAccessRow extends QueryResultRow {
    id: string;
    status: string;
    language: CodingLanguage;
    session_plan: { problemId: string }[];
}

interface TestCaseRow extends QueryResultRow {
    id: string;
    input: string;
    expected_output: string;
    is_hidden: boolean;
    display_name: string | null;
    sequence_number: number;
}

interface ExistingExecutionRow extends QueryResultRow {
    id: string;
    request_fingerprint: string;
    job_id: string;
    job_status: string;
    safe_execution_summary: Record<string, unknown> | null;
}

interface ProviderReferenceEntry {
    testCaseId: string;
    visibility: CodingTestCaseVisibility;
    displayName: string | null;
    reference: string;
}

interface PublicExecutionJob {
    id: string;
    operation: CodingExecutionOperation;
    status: string;
    result: Record<string, unknown> | null;
    createdAt: Date | string;
    startedAt: Date | string | null;
    completedAt: Date | string | null;
    evaluation: CodingEvaluation | null;
    evaluationStatus: "available" | "unavailable" | "not_applicable";
}

interface ExecutionJobRow extends QueryResultRow {
    id: string;
    coding_interview_id: string;
    submission_id: string;
    user_id: string;
    operation: CodingExecutionOperation;
    job_status: string;
    submission_status: string;
    provider_submission_references: ProviderReferenceEntry[];
    safe_execution_summary: Record<string, unknown> | null;
    created_at: Date | string;
    started_at: Date | string | null;
    completed_at: Date | string | null;
}

function requestFingerprint(input: {
    problemId: string;
    operation: CodingExecutionOperation;
    language: CodingLanguage;
    sourceCode: string;
}): string {
    return createHash("sha256")
        .update(JSON.stringify([input.problemId, input.operation, input.language, input.sourceCode]))
        .digest("hex");
}

function publicJob(row: {
    id: string;
    operation: CodingExecutionOperation;
    job_status: string;
    safe_execution_summary: Record<string, unknown> | null;
    created_at: Date | string;
    started_at?: Date | string | null;
    completed_at: Date | string | null;
    evaluation?: CodingEvaluation | null;
    evaluationStatus?: "available" | "unavailable" | "not_applicable";
}): PublicExecutionJob {
    return {
        id: row.id,
        operation: row.operation,
        status: row.job_status,
        result: row.safe_execution_summary,
        createdAt: row.created_at,
        startedAt: row.started_at ?? null,
        completedAt: row.completed_at,
        evaluation: row.evaluation ?? null,
        evaluationStatus: row.evaluationStatus ?? "not_applicable"
    };
}

function executionLimits(policy: CodingExecutionPolicy): CodeExecutionLimits {
    return {
        cpuTimeLimitSeconds: policy.perTestCaseCpuTimeMs / 1000,
        wallTimeLimitSeconds: Math.max(3, policy.perTestCaseTimeoutMs / 1000 * 2),
        memoryLimitKb: policy.memoryLimitMb * 1024,
        processLimit: policy.processLimit,
        maxFileSizeKb: Math.ceil(policy.outputLimitBytes / 1024),
        enableNetwork: false
    };
}

function normalizedOutput(output: string): string {
    return output.replace(/\r\n/g, "\n").trim();
}

function safeNumber(value: number | null): number | null {
    return value !== null && Number.isFinite(value) && value >= 0 ? value : null;
}

function safeDisplayOutput(value: string | null | undefined): string | null {
    if (!value) return null;
    const unsafeLine = /(?:\b(?:api[_ -]?key|token|password|secret|credential|authorization)\b|(?:^|\s)(?:export\s+)?[A-Z_][A-Z0-9_]{2,}\s*=|(?:[A-Za-z]:\\|\/(?:home|root|tmp|workspace|app|usr|opt|var|etc)\/)|^\s*(?:traceback \(most recent call last\)|at\s+.+\(.+\)|File\s+".+",\s+line\s+\d+)|\bstack trace\b|https?:\/\/)/i;
    const lines = value
        .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
        .replace(/\0/g, "")
        .split(/\r?\n/)
        .filter((line) => !unsafeLine.test(line));
    let output = "";
    let bytes = 0;
    for (const character of lines.join("\n")) {
        const characterBytes = Buffer.byteLength(character, "utf8");
        if (bytes + characterBytes > MAX_PUBLIC_OUTPUT_BYTES) break;
        output += character;
        bytes += characterBytes;
    }
    return output.trim() || null;
}

async function retryProviderRead<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
        try {
            return await operation();
        } catch (error) {
            if (!(error instanceof CodeExecutionProviderError) ||
                !error.retryable || attempt >= CODING_PROVIDER_POLL_RETRIES) {
                throw error;
            }
            await new Promise((resolve) =>
                setTimeout(resolve, CODING_PROVIDER_POLL_RETRY_DELAY_MS * (attempt + 1))
            );
        }
    }
}

function resultOutcome(
    result: CodeExecutionProviderResult,
    expectedOutput: string,
    maxOutputBytes: number,
    memoryLimitMb: number
): CodingExecutionOutcome {
    if (result.state === "failed" || result.state === "timeout" || result.state === "unavailable") {
        return "infrastructure_error";
    }
    if (result.outcome && result.outcome !== "accepted") return result.outcome;
    if (result.stdout !== null && Buffer.byteLength(result.stdout, "utf8") > maxOutputBytes) {
        return "output_limit_exceeded";
    }
    if (result.memoryUsedMb !== null && result.memoryUsedMb > memoryLimitMb) {
        return "memory_limit_exceeded";
    }
    if (result.outcome === "accepted" && normalizedOutput(result.stdout ?? "") !== normalizedOutput(expectedOutput)) {
        return "wrong_answer";
    }
    return result.outcome ?? "infrastructure_error";
}

function summaryForResults(
    operation: CodingExecutionOperation,
    references: ProviderReferenceEntry[],
    providerResults: CodeExecutionProviderResult[],
    cases: TestCaseRow[],
    policy: CodingExecutionPolicy
) {
    const casesById = new Map(cases.map((testCase) => [testCase.id, testCase]));
    const tests = references.map((reference, index) => {
        const testCase = casesById.get(reference.testCaseId);
        const result = providerResults[index];
        if (!testCase || !result) {
            throw new CodingExecutionServiceError("Execution job data is inconsistent.", 500);
        }
        const outcome = resultOutcome(
            result,
            testCase.expected_output,
            policy.outputLimitBytes,
            policy.memoryLimitMb
        );
        return {
            visibility: reference.visibility,
            displayName: reference.visibility === "sample" ? reference.displayName : null,
            passed: outcome === "accepted",
            outcome,
            executionTimeMs: safeNumber(result.executionTimeMs),
            memoryUsedMb: safeNumber(result.memoryUsedMb),
            runtimeOutput: reference.visibility === "sample"
                ? safeDisplayOutput([result.stdout, result.stderr].filter(Boolean).join("\n"))
                : null
        };
    });

    const outcomes = tests.map((result) => result.outcome);
    const outcome: CodingExecutionOutcome = outcomes.includes("infrastructure_error")
        ? "infrastructure_error"
        : outcomes.find((value) => value !== "accepted") ?? "accepted";
    return {
        outcome,
        totalTestCount: tests.length,
        passedTestCount: tests.filter((result) => result.passed).length,
        hiddenTestCount: tests.filter((result) => result.visibility === "hidden").length,
        hiddenPassedTestCount: tests.filter((result) =>
            result.visibility === "hidden" && result.passed
        ).length,
        executionTimeMs: tests.reduce((sum, result) => sum + (result.executionTimeMs ?? 0), 0),
        memoryUsedMb: tests.reduce<number | null>(
            (maximum, result) => result.memoryUsedMb === null
                ? maximum
                : Math.max(maximum ?? 0, result.memoryUsedMb),
            null
        ),
        compilerOutput: references
            .map((reference, index) => reference.visibility === "sample"
                ? safeDisplayOutput(providerResults[index]?.compilerOutput)
                : null)
            .find((output) => output !== null) ?? null,
        tests: operation === "run"
            ? tests
            : tests.filter((result) => result.visibility === "sample")
    };
}

function jobState(results: CodeExecutionProviderResult[]): "queued" | "running" | "completed" | "failed" {
    if (results.some((result) =>
        result.state === "failed" || result.state === "timeout" || result.state === "unavailable"
    )) return "failed";
    if (results.some((result) => result.state === "queued")) {
        return results.some((result) => result.state === "processing") ? "running" : "queued";
    }
    if (results.some((result) => result.state === "processing")) return "running";
    if (results.some((result) => result.outcome === "infrastructure_error")) return "failed";
    return "completed";
}

async function updateInfrastructureFailure(
    client: Pick<PoolClient, "query">,
    execution: { jobId: string; submissionId: string }
) {
    const now = new Date();
    const summary = {
        outcome: "infrastructure_error",
        totalTestCount: 0,
        passedTestCount: 0,
        executionTimeMs: 0,
        memoryUsedMb: null,
        tests: []
    };
    await client.query(
        `UPDATE coding_execution_jobs
         SET status = 'failed', last_error_category = 'infrastructure',
             safe_execution_summary = $2::JSONB, completed_at = $3, updated_at = $3
         WHERE id = $1 AND status IN ('queued', 'running')`,
        [execution.jobId, JSON.stringify(summary), now]
    );
    await client.query(
        `UPDATE coding_submissions
         SET status = 'failed', execution_outcome = 'infrastructure_error',
             test_summary = $2::JSONB, completed_at = $3, updated_at = $3
         WHERE id = $1 AND status IN ('queued', 'running')`,
        [execution.submissionId, JSON.stringify(summary), now]
    );
}

export function createCodingExecutionService(
    provider: CodeExecutionProvider,
    database: Pick<Pool, "connect" | "query"> = pool,
    policy: CodingExecutionPolicy = CODING_EXECUTION_POLICY,
    evaluator: typeof evaluateCodingSubmission = evaluateCodingSubmission
) {
    async function updateInterviewProgress(
        client: Pick<PoolClient, "query">,
        input: { userId: string; interviewId: string }
    ) {
        const interviewResult = await client.query<ProgressInterviewRow>(
            `SELECT id, status, current_difficulty, session_plan
             FROM coding_interviews
             WHERE id = $1 AND user_id = $2
             FOR UPDATE`,
            [input.interviewId, input.userId]
        );
        const interview = interviewResult.rows[0];
        if (!interview || interview.status !== "in_progress") return;

        const [submissionResult, pendingResult] = await Promise.all([
            client.query<ProgressSubmissionRow>(
                `SELECT DISTINCT ON (problem_id) problem_id, execution_outcome, test_summary
                 FROM coding_submissions
                 WHERE coding_interview_id = $1 AND user_id = $2
                   AND operation = 'submit'
                   AND status IN ('completed', 'failed')
                   AND execution_outcome IS NOT NULL
                   AND execution_outcome <> 'infrastructure_error'
                 ORDER BY problem_id, attempt_number DESC`,
                [input.interviewId, input.userId]
            ),
            client.query<{ count: string }>(
                `SELECT COUNT(*)::TEXT AS count
                 FROM coding_execution_jobs
                 WHERE coding_interview_id = $1 AND user_id = $2
                   AND status IN ('queued', 'running')`,
                [input.interviewId, input.userId]
            )
        ]);
        const terminalSubmissions = submissionResult.rows.map((submission) => {
            const planned = interview.session_plan.find((problem) => problem.problemId === submission.problem_id);
            return planned ? {
                problemId: submission.problem_id,
                difficulty: planned.difficulty,
                outcome: submission.execution_outcome
            } : null;
        }).filter((submission): submission is NonNullable<typeof submission> => submission !== null);
        const terminalProblemCount = terminalSubmissions.length;
        const passedProblemCount = terminalSubmissions.filter((submission) => submission.outcome === "accepted").length;
        const hiddenTestResults = submissionResult.rows.flatMap((submission) =>
            submission.test_summary?.tests?.filter((result) => result.visibility === "hidden") ?? []
        );
        const requiredProblemCount = interview.session_plan.filter((problem) => problem.required).length;
        const progress: CodingInterviewProgress = {
            requiredProblemCount,
            terminalProblemCount,
            passedProblemCount,
            percentage: requiredProblemCount ? Math.round((terminalProblemCount / requiredProblemCount) * 100) : 0,
            allHiddenTestsPassed: hiddenTestResults.length
                ? hiddenTestResults.every((result) => result.passed)
                : null
        };
        const decision = determineCodingProgression({
            plan: { plannedProblems: interview.session_plan },
            currentDifficulty: interview.current_difficulty,
            terminalSubmissions,
            pendingJobCount: Number(pendingResult.rows[0]?.count ?? 0),
            progress
        });
        await client.query(
            `UPDATE coding_interviews
             SET progress = $3::JSONB,
                 current_difficulty = $4,
                 current_problem_id = $5,
                 status = $6,
                 completed_at = CASE WHEN $6 = 'completed' THEN NOW() ELSE NULL END,
                 updated_at = NOW()
             WHERE id = $1 AND user_id = $2 AND status = 'in_progress'`,
            [
                input.interviewId,
                input.userId,
                JSON.stringify(decision.progress),
                decision.currentDifficulty,
                decision.currentProblemId,
                decision.status
            ]
        );
    }

    async function getOrCreateEvaluation(input: {
        userId: string;
        interviewId: string;
        submissionId: string;
    }): Promise<CodingEvaluation | null> {
        const client = await database.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                [`coding-evaluation:${input.submissionId}`]
            );
            const selected = await client.query<EvaluationSubmissionRow>(
                `SELECT s.id, s.operation, s.source_code, s.language, s.execution_outcome,
                        s.test_summary, s.ai_evaluation,
                        p.title AS problem_title, p.description AS problem_description,
                        p.constraints AS problem_constraints, p.topic AS problem_topic,
                        p.difficulty AS problem_difficulty
                 FROM coding_submissions AS s
                 JOIN coding_problems AS p ON p.id = s.problem_id
                 WHERE s.id = $1 AND s.user_id = $2 AND s.coding_interview_id = $3`,
                [input.submissionId, input.userId, input.interviewId]
            );
            const submission = selected.rows[0];
            if (!submission || submission.operation !== "submit" ||
                !submission.execution_outcome || submission.execution_outcome === "infrastructure_error" ||
                submission.source_code === null) {
                await client.query("COMMIT");
                return null;
            }
            if (submission.ai_evaluation) {
                await client.query("COMMIT");
                return submission.ai_evaluation;
            }
            const summary = submission.test_summary ?? {};
            const evaluationInput: CodingEvaluationInput = {
                problem: {
                    title: submission.problem_title,
                    statement: submission.problem_description,
                    constraints: submission.problem_constraints,
                    topic: submission.problem_topic,
                    difficulty: submission.problem_difficulty
                },
                language: submission.language,
                sourceCode: submission.source_code,
                execution: {
                    outcome: submission.execution_outcome,
                    passedTestCount: Number(summary.passedTestCount ?? 0),
                    totalTestCount: Number(summary.totalTestCount ?? 0)
                }
            };
            const evaluation = await evaluator(evaluationInput);
            const persisted = await client.query<{ ai_evaluation: CodingEvaluation }>(
                `UPDATE coding_submissions
                 SET ai_evaluation = $4::JSONB, updated_at = NOW()
                 WHERE id = $1 AND user_id = $2 AND coding_interview_id = $3
                   AND ai_evaluation IS NULL
                 RETURNING ai_evaluation`,
                [input.submissionId, input.userId, input.interviewId, JSON.stringify(evaluation)]
            );
            await client.query("COMMIT");
            return persisted.rows[0]?.ai_evaluation ?? evaluation;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    async function jobWithEvaluation(row: ExecutionJobRow): Promise<PublicExecutionJob> {
        const job = publicJob(row);
        if (row.operation !== "submit" ||
            (row.job_status !== "completed" && row.job_status !== "failed")) {
            return job;
        }
        try {
            const evaluation = await getOrCreateEvaluation({
                userId: row.user_id,
                interviewId: row.coding_interview_id,
                submissionId: row.submission_id
            });
            return {
                ...job,
                evaluation,
                evaluationStatus: evaluation ? "available" : "not_applicable"
            };
        } catch {
            console.warn("Coding AI evaluation unavailable; deterministic execution result preserved.");
            return { ...job, evaluation: null, evaluationStatus: "unavailable" };
        }
    }

    async function createExecution(input: {
        userId: string;
        interviewId: string;
        problemId: string;
        operation: CodingExecutionOperation;
        language: CodingLanguage;
        sourceCode: string;
        idempotencyKey: string;
    }) {
        if (!uuidPattern.test(input.interviewId) || !uuidPattern.test(input.problemId)) {
            throw new CodingExecutionServiceError("Coding interview or problem was not found.", 404);
        }
        if (!languages.includes(input.language) || typeof input.sourceCode !== "string" ||
            input.sourceCode.trim().length === 0 ||
            Buffer.byteLength(input.sourceCode, "utf8") > CODING_SOURCE_CODE_MAX_BYTES) {
            throw new CodingExecutionServiceError("Source code or language is invalid or exceeds the size limit.", 400);
        }
        if (!isValidCodingIdempotencyKey(input.idempotencyKey)) {
            throw new CodingExecutionServiceError("A valid Idempotency-Key header is required.", 400);
        }

        const client = await database.connect();
        let transactionOpen = false;
        const fingerprint = requestFingerprint(input);
        let execution: {
            jobId: string;
            submissionId: string;
            references: ProviderReferenceEntry[];
            createdAt: Date | string;
            reused: boolean;
            status: string;
            result: Record<string, unknown> | null;
            startedAt: Date | string | null;
            completedAt: Date | string | null;
        };
        try {
            await client.query("BEGIN");
            transactionOpen = true;
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                [`${input.userId}:coding-execution-admission`]
            );
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                [`${input.userId}:${input.interviewId}:${input.operation}:${input.idempotencyKey}`]
            );
            const interviewResult = await client.query<InterviewAccessRow>(
                `SELECT id, status, language, session_plan
                 FROM coding_interviews
                 WHERE id = $1 AND user_id = $2
                 FOR UPDATE`,
                [input.interviewId, input.userId]
            );
            const interview = interviewResult.rows[0];
            if (!interview) throw new CodingExecutionServiceError("Coding interview not found.", 404);

            const duplicateResult = await client.query<ExistingExecutionRow>(
                `SELECT s.id, s.payload_fingerprint AS request_fingerprint, j.id AS job_id,
                        j.status AS job_status, j.safe_execution_summary
                 FROM coding_submissions AS s
                 JOIN coding_execution_jobs AS j
                   ON j.submission_id = s.id AND j.coding_interview_id = s.coding_interview_id
                 WHERE s.user_id = $1 AND s.coding_interview_id = $2
                   AND s.operation = $3 AND s.idempotency_key = $4
                 FOR UPDATE OF s, j`,
                [input.userId, input.interviewId, input.operation, input.idempotencyKey]
            );
            const duplicate = duplicateResult.rows[0];
            if (duplicate) {
                if (duplicate.request_fingerprint !== fingerprint) {
                    throw new CodingExecutionServiceError(
                        "Idempotency key was already used with a different execution request.",
                        409
                    );
                }
                const details = await client.query<ExecutionJobRow>(
                    `SELECT j.id, j.coding_interview_id, j.submission_id, j.user_id, s.operation,
                            j.status AS job_status, s.status AS submission_status,
                            j.provider_submission_references, j.safe_execution_summary,
                            j.created_at, j.started_at, j.completed_at
                     FROM coding_execution_jobs AS j
                     JOIN coding_submissions AS s ON s.id = j.submission_id
                     WHERE j.id = $1 AND j.user_id = $2 AND j.coding_interview_id = $3`,
                    [duplicate.job_id, input.userId, input.interviewId]
                );
                const row = details.rows[0];
                if (!row) {
                    throw new CodingExecutionServiceError("Execution job could not be restored.", 500);
                }
                await client.query("COMMIT");
                transactionOpen = false;
                return {
                    job: await jobWithEvaluation(row),
                    reused: true
                };
            }

            if (interview.status !== "in_progress") {
                throw new CodingExecutionServiceError("Coding interview is not active.", 409);
            }
            if (interview.language !== input.language ||
                !interview.session_plan.some((planned) => planned.problemId === input.problemId)) {
                throw new CodingExecutionServiceError("Problem or language is not part of this coding interview.", 400);
            }
            const problemResult = await client.query<{
                id: string;
                supported_languages: CodingLanguage[];
            }>(
                `SELECT id, supported_languages
                 FROM coding_problems
                 WHERE id = $1 AND is_active = TRUE`,
                [input.problemId]
            );
            if (!problemResult.rows[0] || !problemResult.rows[0].supported_languages.includes(input.language)) {
                throw new CodingExecutionServiceError("Problem or language is unavailable.", 404);
            }

            const queueResult = await client.query<{ count: string }>(
                `SELECT COUNT(*)::TEXT AS count
                 FROM coding_execution_jobs
                 WHERE user_id = $1 AND status IN ('queued', 'running')`,
                [input.userId]
            );
            if (Number(queueResult.rows[0]?.count ?? 0) >= policy.maxQueueDepthPerUser) {
                throw new CodingExecutionServiceError("Execution queue is full. Try again after a job finishes.", 429);
            }
            const rateLimit = input.operation === "run"
                ? policy.runRequestsPerMinute
                : policy.submitRequestsPerMinute;
            const rateResult = await client.query<{ count: string }>(
                `SELECT COUNT(*)::TEXT AS count
                 FROM coding_submissions
                 WHERE user_id = $1 AND operation = $2
                   AND created_at >= NOW() - INTERVAL '1 minute'`,
                [input.userId, input.operation]
            );
            if (Number(rateResult.rows[0]?.count ?? 0) >= rateLimit) {
                throw new CodingExecutionServiceError("Execution request rate limit exceeded.", 429);
            }

            const caseResult = await client.query<TestCaseRow>(
                `SELECT id, input, expected_output, is_hidden, display_name, sequence_number
                 FROM coding_test_cases
                 WHERE problem_id = $1 AND ($2::BOOLEAN OR is_hidden = FALSE)
                 ORDER BY sequence_number ASC`,
                [input.problemId, input.operation === "submit"]
            );
            if (caseResult.rows.length === 0 ||
                caseResult.rows.length > CODING_TEST_CASES_PER_EXECUTION_MAX) {
                throw new CodingExecutionServiceError("Problem has no usable test cases or exceeds the execution case limit.", 409);
            }

            const attemptResult = await client.query<{ attempt_number: number }>(
                `SELECT COALESCE(MAX(attempt_number), 0) + 1 AS attempt_number
                 FROM coding_submissions
                 WHERE coding_interview_id = $1 AND problem_id = $2 AND operation = $3`,
                [input.interviewId, input.problemId, input.operation]
            );
            const attemptNumber = Number(attemptResult.rows[0].attempt_number);
            const submissionResult = await client.query<{ id: string }>(
                `INSERT INTO coding_submissions (
                    coding_interview_id, problem_id, user_id, operation, source_code,
                    language, status, attempt_number, idempotency_key, payload_fingerprint
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, 'queued', $7, $8, $9)
                 RETURNING id`,
                [
                    input.interviewId,
                    input.problemId,
                    input.userId,
                    input.operation,
                    input.sourceCode,
                    input.language,
                    attemptNumber,
                    input.idempotencyKey,
                    fingerprint
                ]
            );
            const submissionId = submissionResult.rows[0].id;
            const jobResult = await client.query<{
                id: string;
                created_at: Date | string;
            }>(
                `INSERT INTO coding_execution_jobs (
                    coding_interview_id, submission_id, user_id, status
                 )
                 VALUES ($1, $2, $3, 'queued')
                 RETURNING id, created_at`,
                [input.interviewId, submissionId, input.userId]
            );
            const job = jobResult.rows[0];
            await client.query("COMMIT");
            transactionOpen = false;

            execution = {
                jobId: job.id,
                submissionId,
                references: [],
                createdAt: job.created_at,
                reused: false,
                status: "queued",
                result: null,
                startedAt: null,
                completedAt: null
            };
            const testCases = caseResult.rows;
            const submissions: CodeExecutionProviderSubmission[] = testCases.map((testCase) => ({
                language: input.language,
                sourceCode: input.sourceCode,
                stdin: testCase.input,
                limits: executionLimits(policy)
            }));

            try {
                const references = await provider.submitBatch(submissions);
                if (references.length !== testCases.length) {
                    throw new CodeExecutionProviderError("Execution provider returned an invalid batch response.", true);
                }
                execution.references = references.map((reference: CodeExecutionProviderReference, index) => ({
                    testCaseId: testCases[index].id,
                    visibility: testCases[index].is_hidden ? "hidden" : "sample",
                    displayName: testCases[index].display_name,
                    reference: reference.reference
                }));
                await database.query(
                    `UPDATE coding_execution_jobs
                     SET provider_submission_references = $2::JSONB, updated_at = NOW()
                     WHERE id = $1 AND user_id = $3 AND coding_interview_id = $4`,
                    [
                        execution.jobId,
                        JSON.stringify(execution.references),
                        input.userId,
                        input.interviewId
                    ]
                );
            } catch (error) {
                const failureClient = await database.connect();
                try {
                    await failureClient.query("BEGIN");
                    await updateInfrastructureFailure(failureClient, execution);
                    await failureClient.query("COMMIT");
                } catch {
                    await failureClient.query("ROLLBACK");
                    throw new CodingExecutionServiceError(
                        "Execution provider is unavailable and the job could not be updated.",
                        503,
                        execution.jobId
                    );
                } finally {
                    failureClient.release();
                }
                throw new CodingExecutionServiceError(
                    error instanceof CodeExecutionProviderError && error.state === "timeout"
                        ? "Execution provider timed out. Retry with a new idempotency key."
                        : "Execution provider is unavailable. Retry with a new idempotency key.",
                    503,
                    execution.jobId
                );
            }

            return {
                job: publicJob({
                    id: execution.jobId,
                    operation: input.operation,
                    job_status: execution.status,
                    safe_execution_summary: execution.result,
                    created_at: execution.createdAt,
                    started_at: execution.startedAt,
                    completed_at: execution.completedAt
                }),
                reused: false
            };
        } catch (error) {
            if (transactionOpen) await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    async function getExecution(
        input: { userId: string; interviewId: string; jobId: string }
    ): Promise<PublicExecutionJob> {
        if (!uuidPattern.test(input.interviewId) || !uuidPattern.test(input.jobId)) {
            throw new CodingExecutionServiceError("Execution job not found.", 404);
        }
        const selected = await database.query<ExecutionJobRow>(
            `SELECT j.id, j.coding_interview_id, j.submission_id, j.user_id, s.operation,
                    j.status AS job_status, s.status AS submission_status,
                    j.provider_submission_references, j.safe_execution_summary,
                    j.created_at, j.started_at, j.completed_at
             FROM coding_execution_jobs AS j
             JOIN coding_submissions AS s ON s.id = j.submission_id
             WHERE j.id = $1 AND j.coding_interview_id = $2 AND j.user_id = $3
               AND s.user_id = $3`,
            [input.jobId, input.interviewId, input.userId]
        );
        const job = selected.rows[0];
        if (!job) throw new CodingExecutionServiceError("Execution job not found.", 404);
        if (job.job_status === "completed" || job.job_status === "failed" || job.job_status === "cancelled") {
            return await jobWithEvaluation(job);
        }
        if (job.provider_submission_references.length === 0) return publicJob(job);

        let providerResults: CodeExecutionProviderResult[];
        try {
            providerResults = await retryProviderRead(() =>
                provider.getBatch(
                    job.provider_submission_references.map((reference) => reference.reference),
                    policy.outputLimitBytes
                )
            );
        } catch (error) {
            if (error instanceof CodeExecutionProviderError) {
                throw new CodingExecutionServiceError(
                    error.state === "timeout"
                        ? "Execution provider timed out. Retry checking this job."
                        : "Execution provider is temporarily unavailable. Retry checking this job.",
                    503
                );
            }
            throw error;
        }
        if (providerResults.length !== job.provider_submission_references.length) {
            throw new CodingExecutionServiceError("Execution provider returned an invalid status response.", 503);
        }

        const state = jobState(providerResults);
        if (state === "queued" || state === "running") {
            const client = await database.connect();
            let updatedRow: ExecutionJobRow | undefined;
            try {
                await client.query("BEGIN");
                const updated = await client.query<ExecutionJobRow>(
                    `UPDATE coding_execution_jobs
                     SET status = CASE
                             WHEN status = 'running' OR $2 = 'running' THEN 'running'
                             ELSE 'queued'
                         END,
                         started_at = CASE
                             WHEN status = 'running' OR $2 = 'running' THEN COALESCE(started_at, NOW())
                             ELSE started_at
                         END,
                         updated_at = NOW()
                     WHERE id = $1 AND user_id = $3 AND coding_interview_id = $4
                       AND status IN ('queued', 'running')
                     RETURNING id, coding_interview_id, submission_id, status AS job_status,
                               provider_submission_references, safe_execution_summary,
                               created_at, started_at, completed_at`,
                    [job.id, state, input.userId, input.interviewId]
                );
                updatedRow = updated.rows[0];
                if (updatedRow) {
                    await client.query(
                        `UPDATE coding_submissions
                         SET status = $2, updated_at = NOW()
                         WHERE id = $1 AND user_id = $3 AND coding_interview_id = $4
                           AND status IN ('queued', 'running')`,
                        [job.submission_id, updatedRow.job_status, input.userId, input.interviewId]
                    );
                }
                await client.query("COMMIT");
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }
            if (!updatedRow) {
                const latest = await database.query<ExecutionJobRow>(
                    `SELECT j.id, j.coding_interview_id, j.submission_id, j.user_id, s.operation,
                            j.status AS job_status, s.status AS submission_status,
                            j.provider_submission_references, j.safe_execution_summary,
                            j.created_at, j.started_at, j.completed_at
                     FROM coding_execution_jobs AS j
                     JOIN coding_submissions AS s ON s.id = j.submission_id
                     WHERE j.id = $1 AND j.coding_interview_id = $2 AND j.user_id = $3
                       AND s.user_id = $3`,
                    [job.id, input.interviewId, input.userId]
                );
                if (!latest.rows[0]) throw new CodingExecutionServiceError("Execution job not found.", 404);
                return publicJob(latest.rows[0]);
            }
            return publicJob({ ...updatedRow, operation: job.operation });
        }

        const caseIds = job.provider_submission_references.map((reference) => reference.testCaseId);
        const testCaseResult = await database.query<TestCaseRow>(
            `SELECT id, input, expected_output, is_hidden, display_name, sequence_number
             FROM coding_test_cases
             WHERE id = ANY($1::UUID[])
             ORDER BY sequence_number ASC`,
            [caseIds]
        );
        if (testCaseResult.rows.length !== caseIds.length) {
            throw new CodingExecutionServiceError("Execution job test data is unavailable.", 500);
        }
        const summary = summaryForResults(
            job.operation,
            job.provider_submission_references,
            providerResults,
            testCaseResult.rows,
            policy
        );
        const terminalStatus = state === "failed" ? "failed" : "completed";
        const now = new Date();
        const client = await database.connect();
        try {
            await client.query("BEGIN");
            const updateJob = await client.query<ExecutionJobRow>(
                `UPDATE coding_execution_jobs
                 SET status = $2, safe_execution_summary = $3::JSONB,
                     last_error_category = $4, completed_at = $5, updated_at = $5
                 WHERE id = $1 AND user_id = $6 AND coding_interview_id = $7
                   AND status IN ('queued', 'running')
                 RETURNING id, coding_interview_id, submission_id, status AS job_status,
                           provider_submission_references, safe_execution_summary,
                           created_at, started_at, completed_at`,
                [
                    job.id,
                    terminalStatus,
                    JSON.stringify(summary),
                    terminalStatus === "failed" ? "infrastructure" : null,
                    now,
                    input.userId,
                    input.interviewId
                ]
            );
            if (!updateJob.rows[0]) {
                await client.query("ROLLBACK");
                const latest: PublicExecutionJob = await getExecution(input);
                return latest;
            }
            await client.query(
                `UPDATE coding_submissions
                 SET status = $2, execution_outcome = $3, test_summary = $4::JSONB,
                     completed_at = $5, updated_at = $5
                 WHERE id = $1 AND user_id = $6 AND coding_interview_id = $7
                   AND status IN ('queued', 'running')`,
                [
                    job.submission_id,
                    terminalStatus,
                    summary.outcome,
                    JSON.stringify(summary),
                    now,
                    input.userId,
                    input.interviewId
                ]
            );
            await updateInterviewProgress(client, {
                userId: input.userId,
                interviewId: input.interviewId
            });
            await client.query("COMMIT");
            return await jobWithEvaluation({
                ...updateJob.rows[0],
                operation: job.operation,
                submission_id: job.submission_id,
                user_id: input.userId
            });
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    return { createExecution, getExecution };
}
