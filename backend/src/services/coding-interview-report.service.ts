import type { Pool, QueryResultRow } from "pg";
import pool from "../config/database";
import type {
    CodingDifficulty,
    CodingEvaluation,
    CodingExecutionOutcome,
    CodingInterviewReport,
    CodingInterviewStatus,
    CodingLanguage,
    CodingSubmissionHistory,
    CodingSubmissionHistoryItem,
    CodingSubmissionStatus,
    CodingSubmissionTestSummary
} from "../types/coding-interview";

interface InterviewAccessRow extends QueryResultRow {
    id: string;
    status: CodingInterviewStatus;
    selected_topic: string;
    starting_difficulty: CodingDifficulty;
    current_difficulty: CodingDifficulty;
    session_plan: Array<{
        problemId: string;
        topic: string;
        difficulty: CodingDifficulty;
        sequence: number;
        required: boolean;
    }>;
    started_at: Date | string;
    completed_at: Date | string | null;
}

interface SubmissionRow extends QueryResultRow {
    id: string;
    problem_id: string;
    problem_title: string | null;
    operation: "run" | "submit";
    language: CodingLanguage;
    attempt_number: number;
    status: CodingSubmissionStatus;
    execution_outcome: CodingExecutionOutcome | null;
    test_summary: unknown;
    ai_evaluation: unknown;
    created_at: Date | string;
    completed_at: Date | string | null;
}

interface ProblemAggregateRow extends QueryResultRow {
    problem_id: string;
    problem_title: string | null;
    topic: string;
    difficulty: CodingDifficulty;
    execution_request_count: string | number;
    submission_attempt_count: string | number;
    accepted_submission_count: string | number;
    rejected_submission_count: string | number;
    terminal_submission_count: string | number;
    latest_outcome: CodingExecutionOutcome | null;
    summarized_submit_count: string | number;
    passed_test_count: string | number | null;
    total_test_count: string | number | null;
    latest_evaluation: unknown;
    latest_evaluation_created_at: Date | string | null;
    languages_used: CodingLanguage[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonNegativeInteger(value: unknown): number | null {
    const number = typeof value === "number" ? value : Number(value);
    return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function safeTestSummary(value: unknown): CodingSubmissionTestSummary | null {
    if (!isRecord(value)) return null;
    const passedTestCount = nonNegativeInteger(value.passedTestCount);
    const totalTestCount = nonNegativeInteger(value.totalTestCount);
    if (passedTestCount === null || totalTestCount === null || passedTestCount > totalTestCount) return null;

    const storedTests = Array.isArray(value.tests) ? value.tests.filter(isRecord) : [];
    const hiddenTests = storedTests.filter((item) => item.visibility === "hidden");
    const hiddenTestCount = nonNegativeInteger(value.hiddenTestCount) ??
        (hiddenTests.length ? hiddenTests.length : null);
    const hiddenPassedTestCount = nonNegativeInteger(value.hiddenPassedTestCount) ??
        (hiddenTests.length && hiddenTests.every((item) => typeof item.passed === "boolean")
            ? hiddenTests.filter((item) => item.passed === true).length
            : null);
    return {
        passedTestCount,
        totalTestCount,
        hiddenTestCount: hiddenTestCount !== null && hiddenPassedTestCount !== null &&
            hiddenPassedTestCount <= hiddenTestCount ? hiddenTestCount : null,
        hiddenPassedTestCount: hiddenTestCount !== null && hiddenPassedTestCount !== null &&
            hiddenPassedTestCount <= hiddenTestCount ? hiddenPassedTestCount : null
    };
}

const evaluationStrings = [
    "summary",
    "problemSolvingApproach",
    "algorithmExplanation",
    "timeComplexity",
    "spaceComplexity",
    "codeQuality",
    "interviewerFeedback",
    "suggestedFollowUpTopic",
    "verifiedExecutionOutcome",
    "generatedAt"
] as const;
const evaluationLists = ["suggestions", "alternativeApproaches", "conceptualWeaknesses", "caveats"] as const;
const executionOutcomes: readonly CodingExecutionOutcome[] = [
    "accepted",
    "wrong_answer",
    "compilation_error",
    "runtime_error",
    "time_limit_exceeded",
    "memory_limit_exceeded",
    "output_limit_exceeded",
    "infrastructure_error"
];

function safeEvaluation(value: unknown): CodingEvaluation | null {
    if (!isRecord(value) ||
        evaluationStrings.some((field) => typeof value[field] !== "string" ||
            (value[field] as string).length === 0 || (value[field] as string).length > 2000) ||
        evaluationLists.some((field) => !Array.isArray(value[field]) ||
            (value[field] as unknown[]).length > 6 ||
            (value[field] as unknown[]).some((item) =>
                typeof item !== "string" || item.length === 0 || item.length > 500
            ))) {
        return null;
    }
    if (!/\bO\s*\(/i.test(value.timeComplexity as string) ||
        !/\bO\s*\(/i.test(value.spaceComplexity as string) ||
        !executionOutcomes.includes(value.verifiedExecutionOutcome as CodingExecutionOutcome) ||
        !isRecord(value.executionSummary)) return null;
    const passedTestCount = nonNegativeInteger(value.executionSummary.passedTestCount);
    const totalTestCount = nonNegativeInteger(value.executionSummary.totalTestCount);
    if (passedTestCount === null || totalTestCount === null || passedTestCount > totalTestCount) return null;

    return {
        summary: value.summary as string,
        problemSolvingApproach: value.problemSolvingApproach as string,
        algorithmExplanation: value.algorithmExplanation as string,
        timeComplexity: value.timeComplexity as string,
        spaceComplexity: value.spaceComplexity as string,
        codeQuality: value.codeQuality as string,
        suggestions: value.suggestions as string[],
        alternativeApproaches: value.alternativeApproaches as string[],
        conceptualWeaknesses: value.conceptualWeaknesses as string[],
        interviewerFeedback: value.interviewerFeedback as string,
        suggestedFollowUpTopic: value.suggestedFollowUpTopic as string,
        verifiedExecutionOutcome: value.verifiedExecutionOutcome as CodingExecutionOutcome,
        executionSummary: { passedTestCount, totalTestCount },
        caveats: value.caveats as string[],
        generatedAt: value.generatedAt as string
    };
}

function historyItem(row: SubmissionRow): CodingSubmissionHistoryItem {
    return {
        id: row.id,
        problemId: row.problem_id,
        problemTitle: row.problem_title,
        operation: row.operation,
        language: row.language,
        attemptNumber: row.attempt_number,
        status: row.status,
        executionOutcome: row.execution_outcome,
        testSummary: safeTestSummary(row.test_summary),
        aiEvaluation: safeEvaluation(row.ai_evaluation),
        createdAt: new Date(row.created_at).toISOString(),
        completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null
    };
}

export async function getCodingSubmissionHistory(
    input: { interviewId: string; userId: string; limit: number; offset: number },
    database: Pick<Pool, "query"> = pool
): Promise<CodingSubmissionHistory | null> {
    const ownedInterview = await database.query<{ id: string }>(
        `SELECT id
         FROM coding_interviews
         WHERE id = $1 AND user_id = $2`,
        [input.interviewId, input.userId]
    );
    if (!ownedInterview.rows[0]) return null;

    const [countResult, submissionResult] = await Promise.all([
        database.query<{ total: string | number }>(
            `SELECT COUNT(*)::INTEGER AS total
             FROM coding_submissions
             WHERE coding_interview_id = $1 AND user_id = $2`,
            [input.interviewId, input.userId]
        ),
        database.query<SubmissionRow>(
            `SELECT s.id, s.problem_id, p.title AS problem_title, s.operation, s.language,
                    s.attempt_number, s.status, s.execution_outcome, s.test_summary,
                    s.ai_evaluation, s.created_at, s.completed_at
             FROM coding_submissions AS s
             LEFT JOIN coding_problems AS p ON p.id = s.problem_id
             WHERE s.coding_interview_id = $1 AND s.user_id = $2
             ORDER BY s.created_at DESC, s.id DESC
             LIMIT $3 OFFSET $4`,
            [input.interviewId, input.userId, input.limit, input.offset]
        )
    ]);
    const total = nonNegativeInteger(countResult.rows[0]?.total) ?? 0;
    return {
        interviewId: input.interviewId,
        submissions: submissionResult.rows.map(historyItem),
        pagination: {
            limit: input.limit,
            offset: input.offset,
            total,
            hasMore: input.offset + submissionResult.rows.length < total
        }
    };
}

function aggregateNumber(value: string | number): number {
    return nonNegativeInteger(value) ?? 0;
}

function latestEvaluations(rows: ProblemAggregateRow[]) {
    return rows
        .map((row) => ({
            row,
            evaluation: safeEvaluation(row.latest_evaluation)
        }))
        .filter((item): item is { row: ProblemAggregateRow; evaluation: CodingEvaluation } =>
            item.evaluation !== null
        )
        .sort((left, right) =>
            new Date(right.row.latest_evaluation_created_at ?? 0).getTime() -
            new Date(left.row.latest_evaluation_created_at ?? 0).getTime()
        );
}

export async function getCodingInterviewReport(
    input: { interviewId: string; userId: string },
    database: Pick<Pool, "query"> = pool
): Promise<CodingInterviewReport | null> {
    const interviewResult = await database.query<InterviewAccessRow>(
        `SELECT id, status, selected_topic, starting_difficulty, current_difficulty,
                session_plan, started_at, completed_at
         FROM coding_interviews
         WHERE id = $1 AND user_id = $2`,
        [input.interviewId, input.userId]
    );
    const interview = interviewResult.rows[0];
    if (!interview) return null;

    const problemIds = interview.session_plan.map((problem) => problem.problemId);
    const aggregateResult = await database.query<ProblemAggregateRow>(
        `SELECT s.problem_id, p.title AS problem_title,
                COALESCE(p.topic, plan.topic) AS topic,
                COALESCE(p.difficulty, plan.difficulty) AS difficulty,
                COUNT(*)::INTEGER AS execution_request_count,
                COUNT(*) FILTER (WHERE s.operation = 'submit')::INTEGER AS submission_attempt_count,
                COUNT(*) FILTER (
                    WHERE s.operation = 'submit' AND s.execution_outcome = 'accepted'
                )::INTEGER AS accepted_submission_count,
                COUNT(*) FILTER (
                    WHERE s.operation = 'submit'
                      AND s.execution_outcome IS NOT NULL
                      AND s.execution_outcome NOT IN ('accepted', 'infrastructure_error')
                )::INTEGER AS rejected_submission_count,
                COUNT(*) FILTER (
                    WHERE s.operation = 'submit'
                      AND s.status IN ('completed', 'failed')
                      AND s.execution_outcome IS NOT NULL
                      AND s.execution_outcome <> 'infrastructure_error'
                )::INTEGER AS terminal_submission_count,
                (array_agg(s.execution_outcome ORDER BY s.created_at DESC)
                    FILTER (WHERE s.operation = 'submit'))[1] AS latest_outcome,
                COUNT(*) FILTER (
                    WHERE s.operation = 'submit'
                      AND s.test_summary ? 'passedTestCount'
                      AND s.test_summary ? 'totalTestCount'
                )::INTEGER AS summarized_submit_count,
                SUM(CASE
                    WHEN s.test_summary->>'passedTestCount' ~ '^[0-9]+$'
                    THEN (s.test_summary->>'passedTestCount')::INTEGER
                    ELSE 0
                END) FILTER (WHERE s.operation = 'submit')::INTEGER AS passed_test_count,
                SUM(CASE
                    WHEN s.test_summary->>'totalTestCount' ~ '^[0-9]+$'
                    THEN (s.test_summary->>'totalTestCount')::INTEGER
                    ELSE 0
                END) FILTER (WHERE s.operation = 'submit')::INTEGER AS total_test_count,
                (array_agg(s.ai_evaluation ORDER BY s.created_at DESC)
                    FILTER (WHERE s.operation = 'submit' AND s.ai_evaluation IS NOT NULL))[1]
                    AS latest_evaluation,
                (array_agg(s.created_at ORDER BY s.created_at DESC)
                    FILTER (WHERE s.operation = 'submit' AND s.ai_evaluation IS NOT NULL))[1]
                    AS latest_evaluation_created_at,
                array_agg(DISTINCT s.language ORDER BY s.language) AS languages_used
         FROM coding_interviews AS ci
         CROSS JOIN LATERAL jsonb_to_recordset(ci.session_plan) AS plan(
             \"problemId\" UUID, topic TEXT, difficulty TEXT, sequence INTEGER, required BOOLEAN
         )
         JOIN coding_submissions AS s
           ON s.coding_interview_id = ci.id AND s.user_id = ci.user_id
          AND s.problem_id = plan.\"problemId\"
         LEFT JOIN coding_problems AS p ON p.id = s.problem_id
         WHERE ci.id = $1 AND ci.user_id = $2 AND s.problem_id = ANY($3::UUID[])
         GROUP BY s.problem_id, p.title, p.topic, p.difficulty, plan.topic, plan.difficulty`,
        [input.interviewId, input.userId, problemIds]
    );
    const aggregatesByProblem = new Map(aggregateResult.rows.map((row) => [row.problem_id, row]));
    const problemResults = interview.session_plan
        .slice()
        .sort((left, right) => left.sequence - right.sequence)
        .map((planned) => {
            const row = aggregatesByProblem.get(planned.problemId);
            return {
                problemId: planned.problemId,
                problemTitle: row?.problem_title ?? null,
                topic: row?.topic ?? planned.topic,
                difficulty: row?.difficulty ?? planned.difficulty,
                executionRequestCount: row ? aggregateNumber(row.execution_request_count) : 0,
                submissionAttemptCount: row ? aggregateNumber(row.submission_attempt_count) : 0,
                completed: Boolean(row && aggregateNumber(row.terminal_submission_count) > 0),
                latestOutcome: row?.latest_outcome ?? null,
                verifiedExecutionMetrics: {
                    passedTestCount: row?.summarized_submit_count
                        ? aggregateNumber(row.passed_test_count ?? 0)
                        : null,
                    totalTestCount: row?.summarized_submit_count
                        ? aggregateNumber(row.total_test_count ?? 0)
                        : null
                },
                aiAssessment: row ? safeEvaluation(row.latest_evaluation) : null
            };
        });
    const rows = aggregateResult.rows;
    const evaluations = latestEvaluations(rows);
    const allLanguages = [...new Set(rows.flatMap((row) => row.languages_used ?? []))];
    const summarizedSubmitCount = rows.reduce(
        (total, row) => total + aggregateNumber(row.summarized_submit_count), 0
    );
    const passedTestCount = rows.reduce(
        (total, row) => total + aggregateNumber(row.passed_test_count ?? 0), 0
    );
    const totalTestCount = rows.reduce(
        (total, row) => total + aggregateNumber(row.total_test_count ?? 0), 0
    );
    const allSubmissions = rows.reduce(
        (total, row) => total + aggregateNumber(row.execution_request_count), 0
    );
    const submitAttempts = rows.reduce(
        (total, row) => total + aggregateNumber(row.submission_attempt_count), 0
    );
    const acceptedSubmissions = rows.reduce(
        (total, row) => total + aggregateNumber(row.accepted_submission_count), 0
    );
    const rejectedSubmissions = rows.reduce(
        (total, row) => total + aggregateNumber(row.rejected_submission_count), 0
    );

    return {
        interviewId: interview.id,
        status: interview.status,
        completionStatus: interview.status === "completed"
            ? "completed"
            : interview.status === "cancelled" ? "cancelled" : "incomplete",
        topic: interview.selected_topic,
        startingDifficulty: interview.starting_difficulty,
        currentDifficulty: interview.current_difficulty,
        startedAt: new Date(interview.started_at).toISOString(),
        completedAt: interview.completed_at ? new Date(interview.completed_at).toISOString() : null,
        plannedProblemCount: interview.session_plan.filter((problem) => problem.required).length,
        attemptedProblemCount: problemResults.filter((problem) => problem.executionRequestCount > 0).length,
        completedProblemCount: problemResults.filter((problem) => problem.completed).length,
        totalSubmissionAttempts: submitAttempts,
        totalExecutionRequests: allSubmissions,
        acceptedSubmissionCount: acceptedSubmissions,
        rejectedSubmissionCount: rejectedSubmissions,
        languagesUsed: allLanguages,
        verifiedExecutionMetrics: {
            summarizedSubmitCount,
            passedTestCount: summarizedSubmitCount ? passedTestCount : null,
            totalTestCount: summarizedSubmitCount ? totalTestCount : null
        },
        problemResults,
        aiAssessment: {
            timeComplexityFeedback: evaluations.map(({ row, evaluation }) => ({
                problemId: row.problem_id,
                feedback: evaluation.timeComplexity
            })),
            spaceComplexityFeedback: evaluations.map(({ row, evaluation }) => ({
                problemId: row.problem_id,
                feedback: evaluation.spaceComplexity
            })),
            codeQualityFeedback: evaluations.map(({ row, evaluation }) => ({
                problemId: row.problem_id,
                feedback: evaluation.codeQuality
            })),
            optimizationSuggestions: [...new Set(evaluations.flatMap(({ evaluation }) => evaluation.suggestions))],
            strengths: null,
            weaknesses: [...new Set(evaluations.flatMap(({ evaluation }) => evaluation.conceptualWeaknesses))],
            recommendedDsaTopics: [...new Set(evaluations.map(({ evaluation }) =>
                evaluation.suggestedFollowUpTopic
            ))],
            aiInterviewerSummary: evaluations.length
                ? evaluations.map(({ row, evaluation }) =>
                    `${row.problem_title ?? row.problem_id}: ${evaluation.summary}`
                ).join("\n\n")
                : null
        }
    };
}

export function validCodingInterviewId(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
