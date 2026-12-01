import type { RequestHandler } from "express";
import {
    CodingInterviewServiceError,
    createOrRestoreCodingInterview,
    getCodingInterview,
    listCodingInterviews,
    listCodingProblems
} from "../services/coding-interview.service";
import {
    getCodingInterviewReport,
    getCodingSubmissionHistory,
    validCodingInterviewId
} from "../services/coding-interview-report.service";
import type { CodingDifficulty, CodingLanguage } from "../types/coding-interview";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOPIC_PATTERN = /^[a-z0-9][a-z0-9_-]{0,99}$/;
const difficulties: readonly CodingDifficulty[] = ["introductory", "intermediate", "advanced"];
const languages: readonly CodingLanguage[] = ["cpp", "java", "python"];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validUserId(userId: string | undefined): userId is string {
    return typeof userId === "string" && UUID_PATTERN.test(userId);
}

function safeFailure(res: Parameters<RequestHandler>[1], error: unknown) {
    if (error instanceof CodingInterviewServiceError) {
        return res.status(error.statusCode).json({ error: error.message });
    }
    console.error("Coding interview request failed.");
    return res.status(500).json({ error: "Coding interview request could not be completed." });
}

export const listProblems: RequestHandler = async (req, res) => {
    const topic = req.query.topic;
    const difficulty = req.query.difficulty;
    if (topic !== undefined && (typeof topic !== "string" || !TOPIC_PATTERN.test(topic))) {
        return res.status(400).json({ error: "Topic must be a valid topic identifier." });
    }
    if (difficulty !== undefined &&
        (typeof difficulty !== "string" || !difficulties.includes(difficulty as CodingDifficulty))) {
        return res.status(400).json({ error: "Difficulty must be introductory, intermediate, or advanced." });
    }

    try {
        const problems = await listCodingProblems({
            topic: typeof topic === "string" ? topic : null,
            difficulty: typeof difficulty === "string" ? difficulty as CodingDifficulty : null
        });
        return res.json({ problems });
    } catch (error) {
        return safeFailure(res, error);
    }
};

export const createInterview: RequestHandler = async (req, res) => {
    if (!validUserId(req.userId)) return res.status(401).json({ error: "Authentication required" });
    const idempotencyKey = req.get("Idempotency-Key");
    if (!idempotencyKey || idempotencyKey.length < 16 || idempotencyKey.length > 128 ||
        /\s/.test(idempotencyKey)) {
        return res.status(400).json({ error: "A valid Idempotency-Key header is required." });
    }
    if (!isRecord(req.body) ||
        Object.keys(req.body).some((key) => !["topic", "difficulty", "language"].includes(key)) ||
        typeof req.body.topic !== "string" || !TOPIC_PATTERN.test(req.body.topic) ||
        typeof req.body.difficulty !== "string" || !difficulties.includes(req.body.difficulty as CodingDifficulty) ||
        typeof req.body.language !== "string" || !languages.includes(req.body.language as CodingLanguage)) {
        return res.status(400).json({ error: "Valid topic, difficulty, and supported language are required." });
    }

    try {
        const result = await createOrRestoreCodingInterview({
            userId: req.userId,
            topic: req.body.topic,
            difficulty: req.body.difficulty as CodingDifficulty,
            language: req.body.language as CodingLanguage,
            idempotencyKey
        });
        return res.status(result.reused ? 200 : 201).json({ interview: result.interview, reused: result.reused });
    } catch (error) {
        return safeFailure(res, error);
    }
};

export const listInterviews: RequestHandler = async (req, res) => {
    if (!validUserId(req.userId)) return res.status(401).json({ error: "Authentication required" });
    try {
        const interviews = await listCodingInterviews(req.userId);
        return res.json({ interviews });
    } catch (error) {
        return safeFailure(res, error);
    }
};

export const getInterview: RequestHandler = async (req, res) => {
    if (!validUserId(req.userId)) return res.status(401).json({ error: "Authentication required" });
    const interviewId = req.params.id;
    if (typeof interviewId !== "string" || !UUID_PATTERN.test(interviewId)) {
        return res.status(404).json({ error: "Coding interview not found" });
    }
    try {
        const interview = await getCodingInterview(interviewId, req.userId);
        if (!interview) return res.status(404).json({ error: "Coding interview not found" });
        return res.json({ interview });
    } catch (error) {
        return safeFailure(res, error);
    }
};

function paginationValue(value: unknown, fallback: number, maximum: number): number | null {
    if (value === undefined) return fallback;
    if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null;
}

export const getSubmissionHistory: RequestHandler = async (req, res) => {
    if (!validUserId(req.userId)) return res.status(401).json({ error: "Authentication required" });
    const interviewId = req.params.interviewId;
    if (typeof interviewId !== "string" || !validCodingInterviewId(interviewId)) {
        return res.status(404).json({ error: "Coding interview not found" });
    }
    const limit = paginationValue(req.query.limit, 20, 100);
    const offset = paginationValue(req.query.offset, 0, 100000);
    if (limit === null || limit < 1 || offset === null) {
        return res.status(400).json({ error: "Pagination limit must be 1–100 and offset must be between 0 and 100000." });
    }
    try {
        const history = await getCodingSubmissionHistory({
            interviewId,
            userId: req.userId,
            limit,
            offset
        });
        if (!history) return res.status(404).json({ error: "Coding interview not found" });
        return res.json(history);
    } catch (error) {
        return safeFailure(res, error);
    }
};

export const getCodingReport: RequestHandler = async (req, res) => {
    if (!validUserId(req.userId)) return res.status(401).json({ error: "Authentication required" });
    const interviewId = req.params.interviewId;
    if (typeof interviewId !== "string" || !validCodingInterviewId(interviewId)) {
        return res.status(404).json({ error: "Coding interview not found" });
    }
    try {
        const report = await getCodingInterviewReport({ interviewId, userId: req.userId });
        if (!report) return res.status(404).json({ error: "Coding interview not found" });
        return res.json(report);
    } catch (error) {
        return safeFailure(res, error);
    }
};
