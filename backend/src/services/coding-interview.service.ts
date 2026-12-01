import { createHash } from "node:crypto";
import type { Pool, PoolClient, QueryResultRow } from "pg";
import pool from "../config/database";
import { CODING_PROBLEMS_PER_SESSION } from "./coding-interview.policy";
import type {
    CodingDifficulty,
    CodingInterviewPlan,
    CodingLanguage,
    CodingPlannedProblem
} from "../types/coding-interview";

const difficultyOrder: readonly CodingDifficulty[] = ["introductory", "intermediate", "advanced"];

export class CodingInterviewServiceError extends Error {
    constructor(
        message: string,
        readonly statusCode: number
    ) {
        super(message);
        this.name = "CodingInterviewServiceError";
    }
}

function creationFingerprint(input: { topic: string; difficulty: CodingDifficulty; language: CodingLanguage }) {
    return createHash("sha256")
        .update(JSON.stringify({
            topic: input.topic,
            difficulty: input.difficulty,
            language: input.language
        }))
        .digest("hex");
}

interface ProblemRow extends QueryResultRow {
    id: string;
    title: string;
    description: string;
    constraints: string[];
    topic: string;
    difficulty: CodingDifficulty;
    supported_languages: CodingLanguage[];
    starter_code: Partial<Record<CodingLanguage, string>>;
    time_complexity_guidance: string | null;
    space_complexity_guidance: string | null;
    version: number;
}

interface InterviewRow extends QueryResultRow {
    id: string;
    status: string;
    selected_topic: string;
    starting_difficulty: CodingDifficulty;
    current_difficulty: CodingDifficulty;
    language: CodingLanguage;
    session_plan: CodingInterviewPlan["plannedProblems"];
    progress: Record<string, unknown>;
    current_problem_id: string | null;
    started_at: Date | string;
    completed_at: Date | string | null;
    creation_request_fingerprint?: string;
    created_at?: Date | string;
    updated_at?: Date | string;
}

function problemMetadata(row: ProblemRow) {
    return {
        id: row.id,
        title: row.title,
        description: row.description,
        constraints: row.constraints,
        topic: row.topic,
        difficulty: row.difficulty,
        supportedLanguages: row.supported_languages,
        starterCode: row.starter_code,
        timeComplexityGuidance: row.time_complexity_guidance,
        spaceComplexityGuidance: row.space_complexity_guidance,
        version: row.version
    };
}

function interviewResponse(row: InterviewRow, currentProblem: ProblemRow | null) {
    return {
        id: row.id,
        status: row.status,
        topic: row.selected_topic,
        startingDifficulty: row.starting_difficulty,
        currentDifficulty: row.current_difficulty,
        language: row.language,
        plan: { plannedProblems: row.session_plan },
        progress: row.progress,
        currentProblem: currentProblem ? problemMetadata(currentProblem) : null,
        startedAt: row.started_at,
        completedAt: row.completed_at
    };
}

function interviewPlan(row: InterviewRow, problems: ProblemRow[]) {
    const problemsById = new Map(problems.map((problem) => [problem.id, problem]));
    return {
        plannedProblems: row.session_plan.map((plannedProblem) => {
            const problem = problemsById.get(plannedProblem.problemId);
            return {
                ...plannedProblem,
                problem: problem ? problemMetadata(problem) : null
            };
        })
    };
}

function orderedProblems(problems: ProblemRow[], topic: string, difficulty: CodingDifficulty): ProblemRow[] {
    const anchor = problems.find((problem) => problem.topic === topic && problem.difficulty === difficulty);
    if (!anchor) return [];

    const startingLevel = difficultyOrder.indexOf(difficulty);
    const remaining = problems
        .filter((problem) => problem.id !== anchor.id)
        .sort((left, right) => {
            const leftDistance = Math.abs(difficultyOrder.indexOf(left.difficulty) - startingLevel);
            const rightDistance = Math.abs(difficultyOrder.indexOf(right.difficulty) - startingLevel);
            return leftDistance - rightDistance ||
                left.topic.localeCompare(right.topic) ||
                left.title.localeCompare(right.title) ||
                left.id.localeCompare(right.id);
        });

    return [anchor, ...remaining].slice(0, CODING_PROBLEMS_PER_SESSION);
}

function planForProblems(problems: ProblemRow[]): CodingInterviewPlan {
    return {
        plannedProblems: problems.map((problem, index): CodingPlannedProblem => ({
            problemId: problem.id,
            topic: problem.topic,
            difficulty: problem.difficulty,
            sequence: index + 1,
            required: true
        }))
    };
}

async function findCurrentProblem(
    client: Pick<PoolClient, "query">,
    problemId: string | null
): Promise<ProblemRow | null> {
    if (!problemId) return null;
    const result = await client.query<ProblemRow>(
        `SELECT id, title, description, constraints, topic, difficulty, supported_languages,
                starter_code, time_complexity_guidance, space_complexity_guidance, version
         FROM coding_problem_public_metadata
         WHERE id = $1`,
        [problemId]
    );
    return result.rows[0] ?? null;
}

export async function listCodingProblems(
    filters: { topic: string | null; difficulty: CodingDifficulty | null },
    database: Pick<Pool, "query"> = pool
) {
    const result = await database.query<ProblemRow>(
        `SELECT id, title, description, constraints, topic, difficulty, supported_languages,
                starter_code, time_complexity_guidance, space_complexity_guidance, version
         FROM coding_problem_public_metadata
         WHERE ($1::TEXT IS NULL OR topic = $1)
           AND ($2::TEXT IS NULL OR difficulty = $2)
         ORDER BY topic ASC, difficulty ASC, title ASC`,
        [filters.topic, filters.difficulty]
    );
    return result.rows.map(problemMetadata);
}

export async function createOrRestoreCodingInterview(
    input: {
        userId: string;
        topic: string;
        difficulty: CodingDifficulty;
        language: CodingLanguage;
        idempotencyKey: string;
    },
    database: Pick<Pool, "connect"> = pool
) {
    const client = await database.connect();
    let transactionOpen = false;
    const requestFingerprint = creationFingerprint(input);
    try {
        await client.query("BEGIN");
        transactionOpen = true;

        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [input.userId]);
        const existing = await client.query<InterviewRow>(
            `SELECT id, status, selected_topic, starting_difficulty, current_difficulty, language,
                    session_plan, progress, current_problem_id, started_at, completed_at,
                    creation_request_fingerprint
             FROM coding_interviews
             WHERE user_id = $1 AND creation_idempotency_key = $2
             FOR UPDATE`,
            [input.userId, input.idempotencyKey]
        );

        if (existing.rows[0]) {
            if (existing.rows[0].creation_request_fingerprint !== requestFingerprint) {
                throw new CodingInterviewServiceError(
                    "Idempotency key was already used with different interview settings.",
                    409
                );
            }
            const currentProblem = await findCurrentProblem(client, existing.rows[0].current_problem_id);
            await client.query("COMMIT");
            transactionOpen = false;
            return { interview: interviewResponse(existing.rows[0], currentProblem), reused: true };
        }

        const problems = await client.query<ProblemRow>(
            `SELECT id, title, description, constraints, topic, difficulty, supported_languages,
                    starter_code, time_complexity_guidance, space_complexity_guidance, version
             FROM coding_problem_public_metadata
             WHERE supported_languages @> ARRAY[$1]::TEXT[]
             ORDER BY topic ASC, difficulty ASC, title ASC, id ASC`,
            [input.language]
        );
        const selectedProblems = orderedProblems(problems.rows, input.topic, input.difficulty);
        if (selectedProblems.length !== CODING_PROBLEMS_PER_SESSION) {
            throw new CodingInterviewServiceError(
                "Not enough active coding problems are available for this topic and language.",
                409
            );
        }

        const plan = planForProblems(selectedProblems);
        const currentProblem = selectedProblems[0];
        const inserted = await client.query<InterviewRow>(
            `INSERT INTO coding_interviews (
                user_id, selected_topic, starting_difficulty, current_difficulty,
                language, session_plan, current_problem_id, creation_idempotency_key,
                creation_request_fingerprint
             )
             VALUES ($1, $2, $3, $3, $4, $5::JSONB, $6, $7, $8)
             RETURNING id, status, selected_topic, starting_difficulty, current_difficulty, language,
                       session_plan, progress, current_problem_id, started_at, completed_at`,
            [
                input.userId,
                input.topic,
                input.difficulty,
                input.language,
                JSON.stringify(plan.plannedProblems),
                currentProblem.id,
                input.idempotencyKey,
                requestFingerprint
            ]
        );
        await client.query("COMMIT");
        transactionOpen = false;

        return { interview: interviewResponse(inserted.rows[0], currentProblem), reused: false };
    } catch (error) {
        if (transactionOpen) await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function listCodingInterviews(userId: string, database: Pick<Pool, "query"> = pool) {
    const result = await database.query<InterviewRow & {
        current_problem_title: string | null;
        current_problem_description: string | null;
        current_problem_constraints: string[] | null;
        current_problem_topic: string | null;
        current_problem_difficulty: CodingDifficulty | null;
        current_problem_supported_languages: CodingLanguage[] | null;
        current_problem_starter_code: Partial<Record<CodingLanguage, string>> | null;
        current_problem_time_complexity_guidance: string | null;
        current_problem_space_complexity_guidance: string | null;
        current_problem_version: number | null;
    }>(
        `SELECT ci.id, ci.status, ci.selected_topic, ci.starting_difficulty, ci.current_difficulty,
                ci.language, ci.session_plan, ci.progress, ci.current_problem_id, ci.started_at, ci.completed_at,
                cp.title AS current_problem_title,
                cp.description AS current_problem_description,
                cp.constraints AS current_problem_constraints,
                cp.topic AS current_problem_topic,
                cp.difficulty AS current_problem_difficulty,
                cp.supported_languages AS current_problem_supported_languages,
                cp.starter_code AS current_problem_starter_code,
                cp.time_complexity_guidance AS current_problem_time_complexity_guidance,
                cp.space_complexity_guidance AS current_problem_space_complexity_guidance,
                cp.version AS current_problem_version
         FROM coding_interviews AS ci
         LEFT JOIN coding_problem_public_metadata AS cp ON cp.id = ci.current_problem_id
         WHERE ci.user_id = $1
         ORDER BY ci.started_at DESC`,
        [userId]
    );

    return result.rows.map((row) => {
        const currentProblem = row.current_problem_id && row.current_problem_title !== null
            ? {
                id: row.current_problem_id,
                title: row.current_problem_title,
                description: row.current_problem_description ?? "",
                constraints: row.current_problem_constraints ?? [],
                topic: row.current_problem_topic ?? "",
                difficulty: row.current_problem_difficulty ?? row.current_difficulty,
                supported_languages: row.current_problem_supported_languages ?? [],
                starter_code: row.current_problem_starter_code ?? {},
                time_complexity_guidance: row.current_problem_time_complexity_guidance,
                space_complexity_guidance: row.current_problem_space_complexity_guidance,
                version: row.current_problem_version ?? 1
            }
            : null;
        return interviewResponse(row, currentProblem);
    });
}

export async function getCodingInterview(
    interviewId: string,
    userId: string,
    database: Pick<Pool, "query"> = pool
) {
    const result = await database.query<InterviewRow>(
        `SELECT id, status, selected_topic, starting_difficulty, current_difficulty, language,
                session_plan, progress, current_problem_id, started_at, completed_at
         FROM coding_interviews
         WHERE id = $1 AND user_id = $2`,
        [interviewId, userId]
    );
    const row = result.rows[0];
    if (!row) return null;

    const plannedProblemIds = row.session_plan.map((problem) => problem.problemId);
    const problems = await database.query<ProblemRow>(
        `SELECT id, title, description, constraints, topic, difficulty, supported_languages,
                starter_code, time_complexity_guidance, space_complexity_guidance, version
         FROM coding_problem_public_metadata
         WHERE id = ANY($1::UUID[])`,
        [plannedProblemIds]
    );
    const problemsById = new Map(problems.rows.map((problem) => [problem.id, problem]));
    const currentProblem = row.current_problem_id
        ? problemsById.get(row.current_problem_id) ?? null
        : null;

    return {
        ...interviewResponse(row, currentProblem),
        plan: interviewPlan(row, problems.rows)
    };
}
