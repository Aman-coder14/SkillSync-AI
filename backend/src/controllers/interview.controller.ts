import type { RequestHandler } from "express";
import pool from "../config/database";
import { AIConfigurationError, AIProviderError, AIResponseError, isCandidateProfile } from "../services/ai.service";
import { createInterviewPlan, evaluateInterviewAnswer, generateInterviewQuestion } from "../services/interview.ai.service";
import { generateFinalInterviewReport } from "../services/interview.report.ai.service";
import { createInitialInterviewState, isInterviewComplete, topicForNextQuestion, updateInterviewState } from "../services/interview.service";
import type { InterviewQuestion, InterviewState, InterviewQuestionSource } from "../types/interview";
import type { JobProfile } from "../types/job";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ANSWER_LENGTH = 20_000;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJobProfile(value: unknown): value is JobProfile {
    if (!isRecord(value) || typeof value.title !== "string" || !Array.isArray(value.requiredSkills) || !Array.isArray(value.preferredSkills)) return false;
    return Array.isArray(value.responsibilities) && Array.isArray(value.qualifications) &&
        Array.isArray(value.experienceRequirements) && Array.isArray(value.educationRequirements) && Array.isArray(value.technologies);
}

function aiFailure(res: Parameters<RequestHandler>[1], error: unknown) {
    if (error instanceof AIConfigurationError) return res.status(503).json({ error: "Interview AI is not configured" });
    if (error instanceof AIResponseError) return res.status(502).json({ error: "AI returned an invalid interview response. Please try again." });
    if (error instanceof AIProviderError) return res.status(502).json({ error: "Interview AI is unavailable. Please try again later." });
    return res.status(502).json({ error: "Interview AI request failed. Please try again later." });
}

function sourceForAction(state: InterviewState): InterviewQuestionSource {
    switch (state.nextAction.type) {
        case "verify_claim": return "resume_claim";
        case "explore_project": return "project";
        case "follow_up":
        case "increase_difficulty":
        case "decrease_difficulty": return "previous_answer";
        case "switch_topic": return "job_requirement";
        default: return "interview_gap";
    }
}

function questionForResponse(row: Record<string, unknown>): InterviewQuestion {
    return {
        id: String(row.id),
        questionText: String(row.question_text),
        type: String(row.question_type) as InterviewQuestion["type"],
        topic: String(row.topic ?? "General"),
        difficulty: String(row.difficulty ?? "intermediate") as InterviewQuestion["difficulty"],
        source: String(row.source ?? "interview_gap") as InterviewQuestionSource,
        objective: String(row.objective ?? "")
    };
}

export const createInterview: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    if (!isRecord(req.body) || typeof req.body.resumeId !== "string" || typeof req.body.jobId !== "string" ||
        !UUID_PATTERN.test(req.body.resumeId) || !UUID_PATTERN.test(req.body.jobId)) {
        return res.status(400).json({ error: "Valid resumeId and jobId are required" });
    }

    try {
        const [resumeResult, jobResult] = await Promise.all([
            pool.query("SELECT id, parsed_data FROM resumes WHERE id = $1 AND user_id = $2", [req.body.resumeId, req.userId]),
            pool.query("SELECT id, parsed_data FROM jobs WHERE id = $1 AND user_id = $2", [req.body.jobId, req.userId])
        ]);
        const resume = resumeResult.rows[0];
        const job = jobResult.rows[0];
        if (!resume || !job) return res.status(404).json({ error: "Resume or job not found" });
        if (!isCandidateProfile(resume.parsed_data)) return res.status(400).json({ error: "Parse this resume before starting an interview" });
        if (!isJobProfile(job.parsed_data)) return res.status(400).json({ error: "Analyze this job before starting an interview" });

        const plan = await createInterviewPlan(resume.parsed_data, job.parsed_data);
        const state = createInitialInterviewState(plan);
        const result = await pool.query(
            `INSERT INTO interviews (user_id, resume_id, job_id, interview_state)
             VALUES ($1, $2, $3, $4::JSONB)
             RETURNING id, status, interview_state, started_at, created_at`,
            [req.userId, req.body.resumeId, req.body.jobId, JSON.stringify(state)]
        );
        return res.status(201).json({ interview: result.rows[0], plan, state });
    } catch (error) {
        if (error instanceof AIConfigurationError || error instanceof AIProviderError || error instanceof AIResponseError) return aiFailure(res, error);
        return res.status(500).json({ error: "Interview could not be created" });
    }
};

export const getNextQuestion: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    const interviewId = req.params.id;
    if (typeof interviewId !== "string" || !UUID_PATTERN.test(interviewId)) return res.status(400).json({ error: "Interview ID must be a valid UUID" });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const interviewResult = await client.query(
            "SELECT id, resume_id, job_id, status, interview_state FROM interviews WHERE id = $1 AND user_id = $2 FOR UPDATE",
            [interviewId, req.userId]
        );
        const interview = interviewResult.rows[0];
        if (!interview) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Interview not found" });
        }
        if (interview.status === "completed") {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "Interview is already complete" });
        }
        const state = interview.interview_state as InterviewState;
        if (state.currentQuestionId) {
            const pending = await client.query(
                `SELECT q.* FROM questions q
                 WHERE q.id = $1 AND q.interview_id = $2
                   AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.question_id = q.id)`,
                [state.currentQuestionId, interviewId]
            );
            if (pending.rows[0]) {
                await client.query("COMMIT");
                return res.json({ question: questionForResponse(pending.rows[0]), state });
            }
        }

        const [resumeResult, jobResult] = await Promise.all([
            client.query("SELECT parsed_data FROM resumes WHERE id = $1 AND user_id = $2", [interview.resume_id, req.userId]),
            client.query("SELECT parsed_data FROM jobs WHERE id = $1 AND user_id = $2", [interview.job_id, req.userId])
        ]);
        const resume = resumeResult.rows[0];
        const job = jobResult.rows[0];
        if (!resume || !job || !isCandidateProfile(resume.parsed_data) || !isJobProfile(job.parsed_data)) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Interview profile data is no longer available" });
        }

        const targetTopicId = topicForNextQuestion(state);
        const topic = state.plan.topics.find((item) => item.id === targetTopicId) ?? state.plan.topics[0];
        if (!topic) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Interview plan has no topics" });
        }
        const promptState = { ...state, currentTopic: topic.id };
        const generated = await generateInterviewQuestion(resume.parsed_data, job.parsed_data, promptState);
        const objective = state.plan.objectives.find((item) => topic.objectiveIds.includes(item.id)) ?? state.plan.objectives[0];
        const questionData: InterviewQuestion = {
            ...generated,
            topic: topic.name,
            difficulty: state.difficulty,
            source: sourceForAction(state),
            objective: objective?.description ?? state.nextAction.reason
        };
        const sequenceNumber = state.questionsAsked + 1;
        const inserted = await client.query(
            `INSERT INTO questions (interview_id, question_text, question_type, topic, difficulty, sequence_number, source, objective)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, question_text, question_type, topic, difficulty, source, objective`,
            [interviewId, questionData.questionText, questionData.type, questionData.topic, questionData.difficulty, sequenceNumber, questionData.source, questionData.objective]
        );
        const nextState: InterviewState = {
            ...state,
            currentTopic: topic.id,
            questionsAsked: sequenceNumber,
            assessedTopics: state.assessedTopics.map((item) => item.topicId === topic.id ? {
                ...item,
                status: item.status === "not_started" ? "in_progress" : item.status,
                questionsAsked: item.questionsAsked + 1
            } : item),
            currentQuestionId: inserted.rows[0].id
        };
        await client.query("UPDATE interviews SET interview_state = $1::JSONB WHERE id = $2 AND user_id = $3", [JSON.stringify(nextState), interviewId, req.userId]);
        await client.query("COMMIT");
        return res.json({ question: questionForResponse(inserted.rows[0]), state: nextState });
    } catch (error) {
        await client.query("ROLLBACK");
        if (error instanceof AIConfigurationError || error instanceof AIProviderError || error instanceof AIResponseError) return aiFailure(res, error);
        return res.status(500).json({ error: "Next interview question could not be generated" });
    } finally {
        client.release();
    }
};

export const submitAnswer: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    const interviewId = req.params.id;
    if (typeof interviewId !== "string" || !UUID_PATTERN.test(interviewId)) return res.status(400).json({ error: "Interview ID must be a valid UUID" });
    if (!isRecord(req.body) || typeof req.body.questionId !== "string" || !UUID_PATTERN.test(req.body.questionId)) {
        return res.status(400).json({ error: "A valid questionId is required" });
    }
    const answerText = typeof req.body.answerText === "string" ? req.body.answerText.trim() : "";
    if (!answerText) return res.status(400).json({ error: "Answer cannot be empty" });
    if (answerText.length > MAX_ANSWER_LENGTH) return res.status(400).json({ error: `Answer must be ${MAX_ANSWER_LENGTH} characters or fewer` });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const interviewResult = await client.query(
            "SELECT id, resume_id, job_id, status, interview_state FROM interviews WHERE id = $1 AND user_id = $2 FOR UPDATE",
            [interviewId, req.userId]
        );
        const interview = interviewResult.rows[0];
        if (!interview) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Interview not found" });
        }
        if (interview.status === "completed") {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "Interview is already complete" });
        }
        const questionResult = await client.query(
            `SELECT q.* FROM questions q
             WHERE q.id = $1 AND q.interview_id = $2`,
            [req.body.questionId, interviewId]
        );
        const questionRow = questionResult.rows[0];
        if (!questionRow) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Question not found for this interview" });
        }
        const existingAnswer = await client.query("SELECT id FROM answers WHERE question_id = $1 LIMIT 1", [req.body.questionId]);
        if (existingAnswer.rows[0]) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "This question has already been answered" });
        }
        const [resumeResult, jobResult] = await Promise.all([
            client.query("SELECT parsed_data FROM resumes WHERE id = $1 AND user_id = $2", [interview.resume_id, req.userId]),
            client.query("SELECT parsed_data FROM jobs WHERE id = $1 AND user_id = $2", [interview.job_id, req.userId])
        ]);
        const resume = resumeResult.rows[0];
        const job = jobResult.rows[0];
        if (!resume || !job || !isCandidateProfile(resume.parsed_data) || !isJobProfile(job.parsed_data)) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Interview profile data is no longer available" });
        }

        const state = interview.interview_state as InterviewState;
        const question = questionForResponse(questionRow);
        const evaluation = await evaluateInterviewAnswer(resume.parsed_data, job.parsed_data, state, question, answerText);
        const answerResult = await client.query(
            `INSERT INTO answers (question_id, answer_text, evaluation, score)
             VALUES ($1, $2, $3::JSONB, $4)
             RETURNING id, question_id, answer_text, evaluation, score, created_at`,
            [req.body.questionId, answerText, JSON.stringify(evaluation), evaluation.score]
        );
        const nextState = updateInterviewState(state, evaluation);
        const pendingQuestionResult = await client.query(
            `SELECT EXISTS (
                 SELECT 1 FROM questions q
                 WHERE q.interview_id = $1
                   AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.question_id = q.id)
             ) AS has_pending_question`,
            [interviewId]
        );
        const hasPendingQuestion = pendingQuestionResult.rows[0].has_pending_question === true;
        const completed = isInterviewComplete(nextState, hasPendingQuestion);
        if (completed) {
            await client.query(
                `UPDATE interviews
                 SET interview_state = $1::JSONB, status = 'completed', completed_at = NOW()
                 WHERE id = $2 AND user_id = $3`,
                [JSON.stringify(nextState), interviewId, req.userId]
            );
        } else {
            await client.query("UPDATE interviews SET interview_state = $1::JSONB WHERE id = $2 AND user_id = $3", [JSON.stringify(nextState), interviewId, req.userId]);
        }
        await client.query("COMMIT");
        return res.status(201).json({
            answer: answerResult.rows[0],
            evaluation,
            nextAction: nextState.nextAction,
            state: nextState,
            status: completed ? "completed" : interview.status
        });
    } catch (error) {
        await client.query("ROLLBACK");
        if (error instanceof AIConfigurationError || error instanceof AIProviderError || error instanceof AIResponseError) return aiFailure(res, error);
        return res.status(500).json({ error: "Answer could not be evaluated" });
    } finally {
        client.release();
    }
};

export const getInterviewReport: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    const interviewId = req.params.id;
    if (typeof interviewId !== "string" || !UUID_PATTERN.test(interviewId)) {
        return res.status(400).json({ error: "Interview ID must be a valid UUID" });
    }

    try {
        const interviewResult = await pool.query(
            "SELECT id, status, completed_at, interview_state FROM interviews WHERE id = $1 AND user_id = $2",
            [interviewId, req.userId]
        );
        const interview = interviewResult.rows[0];
        if (!interview) return res.status(404).json({ error: "Interview not found" });
        if (interview.status !== "completed") {
            return res.status(409).json({ error: "Interview is not complete yet" });
        }

        const state = interview.interview_state as InterviewState;
        const questionsResult = await pool.query(
            `SELECT q.id, q.question_text, q.question_type, q.topic, q.difficulty, q.source, q.objective,
                    q.sequence_number, q.created_at AS question_created_at,
                    a.id AS answer_id, a.answer_text, a.evaluation, a.score, a.created_at AS answered_at
             FROM questions q
             LEFT JOIN answers a ON a.question_id = q.id
             WHERE q.interview_id = $1
             ORDER BY q.sequence_number ASC`,
            [interviewId]
        );
        const questionEvaluations = questionsResult.rows.map((row) => ({
            question: {
                id: row.id,
                questionText: row.question_text,
                type: row.question_type,
                topic: row.topic,
                difficulty: row.difficulty,
                source: row.source,
                objective: row.objective,
                sequenceNumber: row.sequence_number,
                createdAt: row.question_created_at
            },
            answer: row.answer_id ? {
                id: row.answer_id,
                answerText: row.answer_text,
                evaluation: row.evaluation,
                score: row.score,
                answeredAt: row.answered_at
            } : null
        }));
        const evaluations = questionEvaluations
            .map((item) => item.answer?.evaluation)
            .filter((evaluation): evaluation is Record<string, unknown> => isRecord(evaluation));
        const average = (values: unknown[]): number | null => {
            const scores = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
            return scores.length ? Math.round((scores.reduce((total, value) => total + value, 0) / scores.length) * 100) / 100 : null;
        };
        const report = await generateFinalInterviewReport({
            plan: state.plan,
            state,
            questions: questionEvaluations,
            topicAssessments: state.assessedTopics,
            strengths: state.strengths,
            weaknesses: state.weaknesses,
            evidence: state.evidence,
            claimInvestigations: state.claimsInvestigated
        });

        return res.json({
            interview: { id: interview.id, status: interview.status, completed_at: interview.completed_at },
            report,
            ...report,
            plan: state.plan,
            state,
            performance: {
                overallScore: average(evaluations.map((evaluation) => evaluation.score)),
                dimensions: {
                    technicalAccuracy: average(evaluations.map((evaluation) => evaluation.technicalAccuracy)),
                    relevance: average(evaluations.map((evaluation) => evaluation.relevance)),
                    depth: average(evaluations.map((evaluation) => evaluation.depth)),
                    communication: average(evaluations.map((evaluation) => evaluation.communication))
                },
                answeredQuestions: questionEvaluations.filter((item) => item.answer !== null).length,
                totalQuestions: questionEvaluations.length
            },
            topicAssessments: state.plan.topics.map((topic) => ({
                ...topic,
                assessment: state.assessedTopics.find((item) => item.topicId === topic.id) ?? null
            })),
            questionEvaluations
        });
    } catch (error) {
        if (error instanceof AIConfigurationError || error instanceof AIProviderError || error instanceof AIResponseError) {
            return aiFailure(res, error);
        }
        return res.status(500).json({ error: "Interview report could not be retrieved" });
    }
};
