import type { Pool, QueryResult, QueryResultRow } from "pg";
import pool from "../config/database";
import type { DashboardAnalytics, DashboardDateRange } from "../types/dashboard";

interface ResumeStatsRow extends QueryResultRow {
    total: string | number;
    parsed: string | number;
    profile_skills: unknown;
    skills_count: string | number | null;
    project_count: string | number | null;
    experience_count: string | number | null;
    education_count: string | number | null;
    certification_count: string | number | null;
    achievement_count: string | number | null;
    has_summary: boolean;
    profile_updated_at: Date | string | null;
}

interface JobStatsRow extends QueryResultRow {
    total: string | number;
    analyzed: string | number;
    matched: string | number;
    average_compatibility: string | number | null;
}

interface InterviewStatsRow extends QueryResultRow {
    total: string | number;
    completed: string | number;
    in_progress: string | number;
    average_score: string | number | null;
    technical_accuracy: string | number | null;
    relevance: string | number | null;
    depth: string | number | null;
    communication: string | number | null;
}

interface CodingStatsRow extends QueryResultRow {
    sessions: string | number;
    completed_sessions: string | number;
    submission_attempts: string | number;
    problems_attempted: string | number;
    problems_solved: string | number;
    accepted_submissions: string | number;
    terminal_submissions: string | number;
    passed_tests: string | number;
    total_tests: string | number;
}

interface CodeReviewStatsRow extends QueryResultRow {
    total: string | number;
    bug_findings: string | number;
    security_findings: string | number;
    performance_findings: string | number;
    low_count: string | number;
    medium_count: string | number;
    high_count: string | number;
    critical_count: string | number;
}

interface CurrentMatchRow extends QueryResultRow {
    id: string;
    title: string;
    company: string | null;
    score: string | number;
    updated_at: Date | string | null;
}

interface InterviewTrendRow extends QueryResultRow {
    interview_id: string;
    started_at: Date | string;
    score: string | number;
    answered: string | number;
}

interface InterviewTopicRow extends QueryResultRow {
    topic: string;
    score: string | number;
    answered: string | number;
}

interface RecentInterviewRow extends QueryResultRow {
    id: string;
    status: string;
    started_at: Date | string;
    score: string | number | null;
    answered: string | number;
}

interface CodingTrendRow extends QueryResultRow {
    date: Date | string;
    attempts: string | number;
    accepted: string | number;
}

interface CodingTopicRow extends QueryResultRow {
    topic: string;
    attempts: string | number;
    solved: string | number;
}

interface RecentCodeReviewRow extends QueryResultRow {
    id: string;
    language: string;
    review_mode: string;
    created_at: Date | string;
}

interface ActivityRow extends QueryResultRow {
    id: string;
    kind: DashboardAnalytics["activities"][number]["kind"];
    title: string;
    occurred_at: Date | string;
    href: string;
}

function count(value: unknown): number {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function score(value: unknown): number | null {
    if (value === null || value === undefined) return null;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) return null;
    return Math.round(parsed * 100) / 100;
}

function timestamp(value: Date | string | null): string | null {
    return value === null ? null : new Date(value).toISOString();
}

function stringArray(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.filter((item): item is string => typeof item === "string").slice(0, 20);
    }
    if (typeof value === "string") {
        try {
            return stringArray(JSON.parse(value) as unknown);
        } catch {
            return [];
        }
    }
    return [];
}

export function dashboardRangeStart(range: DashboardDateRange, now = new Date()): string | null {
    if (range === "all") return null;
    const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
    return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

type DashboardQueryId =
    | "resume"
    | "jobs"
    | "matches"
    | "interviews"
    | "interview-trend"
    | "interview-topics"
    | "recent-interviews"
    | "coding"
    | "coding-trend"
    | "coding-topics"
    | "code-reviews"
    | "recent-code-reviews"
    | "activities";

function postgresSqlState(error: unknown): string | null {
    if (typeof error !== "object" || error === null || !("code" in error)) return null;
    return typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : null;
}

function postgresIdentifier(value: unknown): string | undefined {
    return typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(value)
        ? value
        : undefined;
}

function postgresErrorDiagnostic(error: unknown): {
    sqlState: string | null;
    schema?: string;
    relation?: string;
    column?: string;
    constraint?: string;
} {
    const sqlState = postgresSqlState(error);
    if (typeof error !== "object" || error === null) return { sqlState };

    const diagnostic: ReturnType<typeof postgresErrorDiagnostic> = { sqlState };
    if ("schema" in error) diagnostic.schema = postgresIdentifier(error.schema);
    if ("table" in error) diagnostic.relation = postgresIdentifier(error.table);
    if ("column" in error) diagnostic.column = postgresIdentifier(error.column);
    if ("constraint" in error) diagnostic.constraint = postgresIdentifier(error.constraint);

    if ("message" in error && typeof error.message === "string") {
        if (sqlState === "42P01" && !diagnostic.relation) {
            const missingRelation = error.message.match(/^relation "([A-Za-z_][A-Za-z0-9_$]{0,62})" does not exist$/);
            if (missingRelation) diagnostic.relation = missingRelation[1];
        } else if (sqlState === "42703" && !diagnostic.column) {
            const missingColumn = error.message.match(/^column "([A-Za-z_][A-Za-z0-9_$]{0,62})" does not exist$/);
            if (missingColumn) diagnostic.column = missingColumn[1];
        }
    }

    return diagnostic;
}

async function dashboardQuery<Row extends QueryResultRow>(
    database: Pick<Pool, "query">,
    queryId: DashboardQueryId,
    sql: string,
    parameters: readonly unknown[]
): Promise<QueryResult<Row>> {
    try {
        return await database.query<Row>(sql, [...parameters]);
    } catch (error) {
        console.error(JSON.stringify({ queryId, ...postgresErrorDiagnostic(error) }));
        throw error;
    }
}

export async function getDashboardAnalytics(
    userId: string,
    range: DashboardDateRange,
    database: Pick<Pool, "query"> = pool,
    now = new Date()
): Promise<DashboardAnalytics> {
    const since = dashboardRangeStart(range, now);
    const userAndRange = [userId, since];
    const [
        resumeResult,
        jobResult,
        matchesResult,
        interviewResult,
        interviewTrendResult,
        interviewTopicsResult,
        recentInterviewsResult,
        codingResult,
        codingTrendResult,
        codingTopicsResult,
        reviewsResult,
        recentReviewsResult,
        activitiesResult
    ] = await Promise.all([
        dashboardQuery<ResumeStatsRow>(database, "resume",
            `/* dashboard:resume */
             WITH latest AS (
                 SELECT parsed_data, updated_at
                 FROM resumes
                 WHERE user_id = $1 AND jsonb_typeof(parsed_data) = 'object'
                 ORDER BY updated_at DESC
                 LIMIT 1
             )
             SELECT
                 (SELECT COUNT(*) FROM resumes WHERE user_id = $1) AS total,
                 (SELECT COUNT(*) FROM resumes
                  WHERE user_id = $1 AND jsonb_typeof(parsed_data) = 'object') AS parsed,
                 COALESCE((
                     SELECT jsonb_agg(skill_name)
                     FROM (
                         SELECT skills.value->>'name' AS skill_name
                         FROM latest
                         CROSS JOIN LATERAL jsonb_array_elements(
                             CASE WHEN jsonb_typeof(parsed_data->'skills') = 'array'
                                  THEN parsed_data->'skills' ELSE '[]'::jsonb END
                         ) AS skills(value)
                         WHERE jsonb_typeof(skills.value) = 'object'
                           AND NULLIF(skills.value->>'name', '') IS NOT NULL
                         LIMIT 20
                     ) recent_skills
                 ), '[]'::jsonb) AS profile_skills,
                 (SELECT COUNT(*)
                  FROM latest
                  CROSS JOIN LATERAL jsonb_array_elements(
                      CASE WHEN jsonb_typeof(parsed_data->'skills') = 'array'
                           THEN parsed_data->'skills' ELSE '[]'::jsonb END
                  ) AS skills(value)
                  WHERE jsonb_typeof(skills.value) = 'object'
                    AND NULLIF(skills.value->>'name', '') IS NOT NULL) AS skills_count,
                 (SELECT CASE WHEN jsonb_typeof(parsed_data->'projects') = 'array'
                         THEN jsonb_array_length(parsed_data->'projects') ELSE 0 END
                  FROM latest) AS project_count,
                 (SELECT CASE WHEN jsonb_typeof(parsed_data->'experience') = 'array'
                         THEN jsonb_array_length(parsed_data->'experience') ELSE 0 END
                  FROM latest) AS experience_count,
                 (SELECT CASE WHEN jsonb_typeof(parsed_data->'education') = 'array'
                         THEN jsonb_array_length(parsed_data->'education') ELSE 0 END
                  FROM latest) AS education_count,
                 (SELECT CASE WHEN jsonb_typeof(parsed_data->'certifications') = 'array'
                         THEN jsonb_array_length(parsed_data->'certifications') ELSE 0 END
                  FROM latest) AS certification_count,
                 (SELECT CASE WHEN jsonb_typeof(parsed_data->'achievements') = 'array'
                         THEN jsonb_array_length(parsed_data->'achievements') ELSE 0 END
                  FROM latest) AS achievement_count,
                 (SELECT NULLIF(BTRIM(parsed_data->>'summary'), '') IS NOT NULL FROM latest) AS has_summary,
                 (SELECT updated_at FROM latest) AS profile_updated_at`,
            [userId]
        ),
        dashboardQuery<JobStatsRow>(database, "jobs",
            `/* dashboard:jobs */
             SELECT COUNT(*) AS total,
                    COUNT(*) FILTER (WHERE jsonb_typeof(parsed_data) = 'object') AS analyzed,
                    COUNT(*) FILTER (WHERE jsonb_typeof(match_data) = 'object') AS matched,
                    AVG(CASE WHEN match_data->>'overallScore' ~ '^[0-9]+([.][0-9]+)?$'
                             THEN CASE WHEN (match_data->>'overallScore')::NUMERIC BETWEEN 0 AND 100
                                       THEN (match_data->>'overallScore')::NUMERIC END END)
                        AS average_compatibility
             FROM jobs
             WHERE user_id = $1`,
            [userId]
        ),
        dashboardQuery<CurrentMatchRow>(database, "matches",
            `/* dashboard:matches */
             WITH matches AS (
                 SELECT id, title, company, match_updated_at AS updated_at, created_at,
                        CASE WHEN match_data->>'overallScore' ~ '^[0-9]+([.][0-9]+)?$'
                             THEN CASE WHEN (match_data->>'overallScore')::NUMERIC BETWEEN 0 AND 100
                                       THEN (match_data->>'overallScore')::NUMERIC END END AS score
                 FROM jobs
                 WHERE user_id = $1 AND jsonb_typeof(match_data) = 'object'
             )
             SELECT id, title, company, score, updated_at
             FROM matches
             WHERE score IS NOT NULL
             ORDER BY updated_at DESC NULLS LAST, created_at DESC
             LIMIT 8`,
            [userId]
        ),
        dashboardQuery<InterviewStatsRow>(database, "interviews",
            `/* dashboard:interviews */
             SELECT COUNT(DISTINCT i.id) AS total,
                    COUNT(DISTINCT i.id) FILTER (WHERE i.status = 'completed') AS completed,
                    COUNT(DISTINCT i.id) FILTER (WHERE i.status = 'in_progress') AS in_progress,
                    AVG(a.score) AS average_score,
                    AVG(CASE WHEN a.evaluation->>'technicalAccuracy' ~ '^[0-9]+([.][0-9]+)?$'
                             THEN (a.evaluation->>'technicalAccuracy')::NUMERIC END) AS technical_accuracy,
                    AVG(CASE WHEN a.evaluation->>'relevance' ~ '^[0-9]+([.][0-9]+)?$'
                             THEN (a.evaluation->>'relevance')::NUMERIC END) AS relevance,
                    AVG(CASE WHEN a.evaluation->>'depth' ~ '^[0-9]+([.][0-9]+)?$'
                             THEN (a.evaluation->>'depth')::NUMERIC END) AS depth,
                    AVG(CASE WHEN a.evaluation->>'communication' ~ '^[0-9]+([.][0-9]+)?$'
                             THEN (a.evaluation->>'communication')::NUMERIC END) AS communication
             FROM interviews i
             LEFT JOIN questions q ON q.interview_id = i.id
             LEFT JOIN answers a ON a.question_id = q.id
             WHERE i.user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR i.started_at >= $2)`,
            userAndRange
        ),
        dashboardQuery<InterviewTrendRow>(database, "interview-trend",
            `/* dashboard:interview-trend */
             SELECT i.id AS interview_id, i.started_at, AVG(a.score) AS score, COUNT(a.id) AS answered
             FROM interviews i
             JOIN questions q ON q.interview_id = i.id
             JOIN answers a ON a.question_id = q.id
             WHERE i.user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR i.started_at >= $2)
             GROUP BY i.id, i.started_at
             ORDER BY i.started_at DESC
             LIMIT 30`,
            userAndRange
        ),
        dashboardQuery<InterviewTopicRow>(database, "interview-topics",
            `/* dashboard:interview-topics */
             SELECT COALESCE(NULLIF(q.topic, ''), 'Uncategorized') AS topic,
                    AVG(a.score) AS score, COUNT(a.id) AS answered
             FROM interviews i
             JOIN questions q ON q.interview_id = i.id
             JOIN answers a ON a.question_id = q.id
             WHERE i.user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR i.started_at >= $2)
             GROUP BY COALESCE(NULLIF(q.topic, ''), 'Uncategorized')
             HAVING AVG(a.score) IS NOT NULL
             ORDER BY AVG(a.score) ASC
             LIMIT 8`,
            userAndRange
        ),
        dashboardQuery<RecentInterviewRow>(database, "recent-interviews",
            `/* dashboard:recent-interviews */
             SELECT i.id, i.status, i.started_at, AVG(a.score) AS score, COUNT(a.id) AS answered
             FROM interviews i
             LEFT JOIN questions q ON q.interview_id = i.id
             LEFT JOIN answers a ON a.question_id = q.id
             WHERE i.user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR i.started_at >= $2)
             GROUP BY i.id
             ORDER BY i.started_at DESC
             LIMIT 6`,
            userAndRange
        ),
        dashboardQuery<CodingStatsRow>(database, "coding",
            `/* dashboard:coding */
             SELECT COUNT(DISTINCT ci.id) AS sessions,
                    COUNT(DISTINCT ci.id) FILTER (WHERE ci.status = 'completed') AS completed_sessions,
                    COUNT(s.id) FILTER (WHERE s.operation = 'submit') AS submission_attempts,
                    COUNT(DISTINCT s.problem_id) FILTER (
                        WHERE s.operation = 'submit' AND s.execution_outcome IS NOT NULL
                    ) AS problems_attempted,
                    COUNT(DISTINCT s.problem_id) FILTER (
                        WHERE s.operation = 'submit' AND s.execution_outcome = 'accepted'
                    ) AS problems_solved,
                    COUNT(s.id) FILTER (
                        WHERE s.operation = 'submit' AND s.execution_outcome = 'accepted'
                    ) AS accepted_submissions,
                    COUNT(s.id) FILTER (
                        WHERE s.operation = 'submit' AND s.execution_outcome IS NOT NULL
                          AND s.execution_outcome <> 'infrastructure_error'
                    ) AS terminal_submissions,
                    COALESCE(SUM(CASE WHEN s.operation = 'submit'
                         AND s.test_summary->>'passedTestCount' ~ '^[0-9]+$'
                         THEN (s.test_summary->>'passedTestCount')::INTEGER ELSE 0 END), 0) AS passed_tests,
                    COALESCE(SUM(CASE WHEN s.operation = 'submit'
                         AND s.test_summary->>'totalTestCount' ~ '^[0-9]+$'
                         THEN (s.test_summary->>'totalTestCount')::INTEGER ELSE 0 END), 0) AS total_tests
             FROM coding_interviews ci
             LEFT JOIN coding_submissions s
               ON s.coding_interview_id = ci.id AND s.user_id = ci.user_id
              AND ($2::TIMESTAMPTZ IS NULL OR s.created_at >= $2)
             WHERE ci.user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR ci.started_at >= $2)`,
            userAndRange
        ),
        dashboardQuery<CodingTrendRow>(database, "coding-trend",
            `/* dashboard:coding-trend */
             SELECT DATE_TRUNC('day', s.created_at)::DATE AS date,
                    COUNT(*) AS attempts,
                    COUNT(*) FILTER (WHERE s.execution_outcome = 'accepted') AS accepted
             FROM coding_submissions s
             WHERE s.user_id = $1 AND s.operation = 'submit'
               AND s.execution_outcome IS NOT NULL
               AND ($2::TIMESTAMPTZ IS NULL OR s.created_at >= $2)
             GROUP BY DATE_TRUNC('day', s.created_at)::DATE
             ORDER BY date DESC
             LIMIT 30`,
            userAndRange
        ),
        dashboardQuery<CodingTopicRow>(database, "coding-topics",
            `/* dashboard:coding-topics */
             SELECT COALESCE(NULLIF(p.topic, ''), 'Uncategorized') AS topic,
                    COUNT(s.id) FILTER (WHERE s.execution_outcome IS NOT NULL) AS attempts,
                    COUNT(s.id) FILTER (WHERE s.execution_outcome = 'accepted') AS solved
             FROM coding_submissions s
             JOIN coding_interviews ci ON ci.id = s.coding_interview_id AND ci.user_id = s.user_id
             JOIN coding_problems p ON p.id = s.problem_id
             WHERE s.user_id = $1 AND s.operation = 'submit'
               AND ($2::TIMESTAMPTZ IS NULL OR s.created_at >= $2)
             GROUP BY COALESCE(NULLIF(p.topic, ''), 'Uncategorized')
             ORDER BY attempts DESC
             LIMIT 8`,
            userAndRange
        ),
        dashboardQuery<CodeReviewStatsRow>(database, "code-reviews",
            `/* dashboard:code-reviews */
             WITH owner_reviews AS (
                 SELECT review
                 FROM code_reviews
                 WHERE user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR created_at >= $2)
             ), findings AS (
                 SELECT category, finding
                 FROM owner_reviews r
                 CROSS JOIN LATERAL (
                     SELECT 'bugs' AS category, value AS finding
                     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.review->'bugs') = 'array'
                         THEN r.review->'bugs' ELSE '[]'::jsonb END)
                     UNION ALL
                     SELECT 'security', value
                     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.review->'securityVulnerabilities') = 'array'
                         THEN r.review->'securityVulnerabilities' ELSE '[]'::jsonb END)
                     UNION ALL
                     SELECT 'performance', value
                     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.review->'performanceImprovements') = 'array'
                         THEN r.review->'performanceImprovements' ELSE '[]'::jsonb END)
                 ) all_findings
             )
             SELECT (SELECT COUNT(*) FROM owner_reviews) AS total,
                    COUNT(*) FILTER (WHERE category = 'bugs') AS bug_findings,
                    COUNT(*) FILTER (WHERE category = 'security') AS security_findings,
                    COUNT(*) FILTER (WHERE category = 'performance') AS performance_findings,
                    COUNT(*) FILTER (WHERE finding->>'severity' = 'low') AS low_count,
                    COUNT(*) FILTER (WHERE finding->>'severity' = 'medium') AS medium_count,
                    COUNT(*) FILTER (WHERE finding->>'severity' = 'high') AS high_count,
                    COUNT(*) FILTER (WHERE finding->>'severity' = 'critical') AS critical_count
             FROM findings`,
            userAndRange
        ),
        dashboardQuery<RecentCodeReviewRow>(database, "recent-code-reviews",
            `/* dashboard:recent-code-reviews */
             SELECT id, language, review_mode, created_at
             FROM code_reviews
             WHERE user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR created_at >= $2)
             ORDER BY created_at DESC
             LIMIT 5`,
            userAndRange
        ),
        dashboardQuery<ActivityRow>(database, "activities",
            `/* dashboard:activities */
             SELECT id, kind, title, occurred_at, href
             FROM (
                 SELECT id, 'resume'::TEXT AS kind, file_name AS title, created_at AS occurred_at,
                        '/dashboard#resume-heading' AS href
                 FROM resumes WHERE user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR created_at >= $2)
                 UNION ALL
                 SELECT id, 'job'::TEXT, title, created_at, '/dashboard#job-heading'
                 FROM jobs WHERE user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR created_at >= $2)
                 UNION ALL
                 SELECT id, 'interview'::TEXT, 'Text interview', started_at, '/dashboard#interview-heading'
                 FROM interviews WHERE user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR started_at >= $2)
                 UNION ALL
                 SELECT id, 'coding'::TEXT, 'Coding interview', started_at, '/coding-interview'
                 FROM coding_interviews WHERE user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR started_at >= $2)
                 UNION ALL
                 SELECT id, 'code_review'::TEXT, 'AI code review', created_at, '/code-review/history'
                 FROM code_reviews WHERE user_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR created_at >= $2)
             ) activity
             ORDER BY occurred_at DESC
             LIMIT 8`,
            userAndRange
        )
    ]);

    const resume = resumeResult.rows[0];
    const job = jobResult.rows[0];
    const interview = interviewResult.rows[0];
    const coding = codingResult.rows[0];
    const reviews = reviewsResult.rows[0];
    const parsed = count(resume?.parsed);
    const total = count(resume?.total);
    const scoreAttempts = count(coding?.terminal_submissions);

    return {
        range,
        generatedAt: now.toISOString(),
        resume: {
            total,
            parsed,
            latestProfile: parsed > 0 && resume
                ? {
                    skills: stringArray(resume.profile_skills),
                    skillsCount: count(resume.skills_count),
                    projectCount: count(resume.project_count),
                    experienceCount: count(resume.experience_count),
                    educationCount: count(resume.education_count),
                    certificationCount: count(resume.certification_count),
                    achievementCount: count(resume.achievement_count),
                    hasSummary: resume.has_summary === true,
                    updatedAt: timestamp(resume.profile_updated_at)
                }
                : null
        },
        jobs: {
            total: count(job?.total),
            analyzed: count(job?.analyzed),
            matched: count(job?.matched),
            averageCompatibility: score(job?.average_compatibility),
            currentMatches: matchesResult.rows.map((row) => ({
                id: row.id,
                title: row.title,
                company: row.company,
                score: score(row.score) ?? 0,
                updatedAt: timestamp(row.updated_at)
            })),
            compatibilityHistoryAvailable: false
        },
        interviews: {
            total: count(interview?.total),
            completed: count(interview?.completed),
            inProgress: count(interview?.in_progress),
            averageScore: score(interview?.average_score),
            dimensions: {
                technicalAccuracy: score(interview?.technical_accuracy),
                relevance: score(interview?.relevance),
                depth: score(interview?.depth),
                communication: score(interview?.communication)
            },
            trend: interviewTrendResult.rows
                .slice()
                .reverse()
                .map((row) => ({
                    date: new Date(row.started_at).toISOString(),
                    score: score(row.score) ?? 0,
                    answered: count(row.answered)
                })),
            topics: interviewTopicsResult.rows.map((row) => ({
                topic: row.topic,
                score: score(row.score) ?? 0,
                answered: count(row.answered)
            })),
            recent: recentInterviewsResult.rows.map((row) => ({
                id: row.id,
                status: row.status,
                startedAt: new Date(row.started_at).toISOString(),
                score: score(row.score),
                answered: count(row.answered)
            }))
        },
        coding: {
            sessions: count(coding?.sessions),
            completedSessions: count(coding?.completed_sessions),
            submissionAttempts: count(coding?.submission_attempts),
            problemsAttempted: count(coding?.problems_attempted),
            problemsSolved: count(coding?.problems_solved),
            accuracy: scoreAttempts > 0
                ? Math.round((count(coding?.accepted_submissions) / scoreAttempts) * 10000) / 100
                : null,
            passedTests: count(coding?.passed_tests),
            totalTests: count(coding?.total_tests),
            trend: codingTrendResult.rows
                .slice()
                .reverse()
                .map((row) => ({
                    date: new Date(row.date).toISOString(),
                    attempts: count(row.attempts),
                    accepted: count(row.accepted)
                })),
            topics: codingTopicsResult.rows.map((row) => ({
                topic: row.topic,
                attempts: count(row.attempts),
                solved: count(row.solved)
            }))
        },
        codeReviews: {
            total: count(reviews?.total),
            bugFindings: count(reviews?.bug_findings),
            securityFindings: count(reviews?.security_findings),
            performanceFindings: count(reviews?.performance_findings),
            severity: {
                low: count(reviews?.low_count),
                medium: count(reviews?.medium_count),
                high: count(reviews?.high_count),
                critical: count(reviews?.critical_count)
            },
            recent: recentReviewsResult.rows.map((row) => ({
                id: row.id,
                language: row.language,
                reviewMode: row.review_mode,
                createdAt: new Date(row.created_at).toISOString()
            }))
        },
        activities: activitiesResult.rows.map((row) => ({
            id: row.id,
            kind: row.kind,
            title: row.title,
            occurredAt: new Date(row.occurred_at).toISOString(),
            href: row.href
        }))
    };
}
