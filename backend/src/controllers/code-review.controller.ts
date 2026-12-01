import type { RequestHandler } from "express";
import {
    CodeReviewServiceError,
    codeReviewInputLimits,
    createCodeReview,
    deleteCodeReview,
    getCodeReview,
    listCodeReviews
} from "../services/code-review.service";
import { AIConfigurationError, AIProviderError, AIResponseError } from "../services/ai.service";
import { CODE_REVIEW_LANGUAGES, CODE_REVIEW_MODES } from "../types/code-review";

const reviewIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLanguage(value: unknown): value is typeof CODE_REVIEW_LANGUAGES[number] {
    return typeof value === "string" && (CODE_REVIEW_LANGUAGES as readonly string[]).includes(value);
}

function isReviewMode(value: unknown): value is typeof CODE_REVIEW_MODES[number] {
    return typeof value === "string" && (CODE_REVIEW_MODES as readonly string[]).includes(value);
}

function sendFailure(res: Parameters<RequestHandler>[1], error: unknown) {
    if (error instanceof CodeReviewServiceError) {
        return res.status(error.statusCode).json({ error: error.message });
    }
    if (error instanceof AIResponseError) {
        return res.status(502).json({ error: "AI returned an invalid review. Please try again." });
    }
    if (error instanceof AIConfigurationError || error instanceof AIProviderError) {
        return res.status(503).json({ error: "Code review AI is temporarily unavailable." });
    }
    return res.status(500).json({ error: "Unable to complete the code review request." });
}

export const createReview: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    const body: unknown = req.body;
    if (!isRecord(body) ||
        !isLanguage(body.language) ||
        !isReviewMode(body.reviewMode) ||
        typeof body.sourceCode !== "string" ||
        (body.fileName !== undefined && typeof body.fileName !== "string")) {
        return res.status(400).json({ error: "A supported language, review mode, and source code are required." });
    }

    try {
        const review = await createCodeReview(req.userId, {
            language: body.language,
            reviewMode: body.reviewMode,
            sourceCode: body.sourceCode,
            ...(typeof body.fileName === "string" ? { fileName: body.fileName } : {})
        });
        return res.status(201).json({ review });
    } catch (error) {
        return sendFailure(res, error);
    }
};

export const getReviewHistory: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    const { defaultPageSize, maxPageSize, maxPageOffset } = codeReviewInputLimits();
    const limitValue = req.query.limit;
    const offsetValue = req.query.offset;
    const limit = limitValue === undefined ? defaultPageSize : Number(limitValue);
    const offset = offsetValue === undefined ? 0 : Number(offsetValue);
    if (!Number.isInteger(limit) || limit < 1 || limit > maxPageSize ||
        !Number.isInteger(offset) || offset < 0 || offset > maxPageOffset) {
        return res.status(400).json({ error: `Pagination must use limit 1-${maxPageSize} and offset 0-${maxPageOffset}.` });
    }

    try {
        const history = await listCodeReviews({ userId: req.userId, limit, offset });
        return res.json(history);
    } catch {
        return res.status(500).json({ error: "Unable to load code review history." });
    }
};

export const getReview: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    const reviewId = req.params.reviewId;
    if (typeof reviewId !== "string" || !reviewIdPattern.test(reviewId)) {
        return res.status(404).json({ error: "Code review not found" });
    }

    try {
        const review = await getCodeReview(reviewId, req.userId);
        if (!review) return res.status(404).json({ error: "Code review not found" });
        return res.json({ review });
    } catch {
        return res.status(500).json({ error: "Unable to load code review." });
    }
};

export const removeReview: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    const reviewId = req.params.reviewId;
    if (typeof reviewId !== "string" || !reviewIdPattern.test(reviewId)) {
        return res.status(404).json({ error: "Code review not found" });
    }

    try {
        const deleted = await deleteCodeReview(reviewId, req.userId);
        if (!deleted) return res.status(404).json({ error: "Code review not found" });
        return res.status(204).end();
    } catch {
        return res.status(500).json({ error: "Unable to delete code review." });
    }
};
