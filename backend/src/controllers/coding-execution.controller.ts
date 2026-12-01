import type { RequestHandler } from "express";
import {
    CodingExecutionServiceError,
    createCodingExecutionService
} from "../services/coding-execution.service";
import { Judge0CodeExecutionProvider } from "../services/judge0-code-execution.provider";
import type { CodingExecutionOperation, CodingLanguage } from "../types/coding-interview";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type CodingExecution = ReturnType<typeof createCodingExecutionService>;

function getCodingExecution(): CodingExecution | null {
    if (process.env.JUDGE0_EXECUTION_APPROVED !== "true" || !process.env.JUDGE0_BASE_URL) {
        return null;
    }
    try {
        return createCodingExecutionService(new Judge0CodeExecutionProvider());
    } catch {
        console.error("Coding execution provider configuration is invalid; execution is disabled.");
        return null;
    }
}
const languages: readonly CodingLanguage[] = ["cpp", "java", "python"];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requestId(value: string | string[] | undefined): value is string {
    return typeof value === "string" && UUID_PATTERN.test(value);
}

function validUserId(value: string | undefined): value is string {
    return typeof value === "string" && UUID_PATTERN.test(value);
}

function sendFailure(res: Parameters<RequestHandler>[1], error: unknown) {
    if (error instanceof CodingExecutionServiceError) {
        return res.status(error.statusCode).json({
            error: error.message,
            ...(error.executionJobId ? { executionJobId: error.executionJobId } : {})
        });
    }
    console.error("Coding execution request failed.");
    return res.status(500).json({ error: "Coding execution request could not be completed." });
}

function createExecutionHandler(operation: CodingExecutionOperation): RequestHandler {
    return async (req, res) => {
        if (!validUserId(req.userId)) return res.status(401).json({ error: "Authentication required" });
        if (!requestId(req.params.interviewId) || !requestId(req.params.problemId)) {
            return res.status(404).json({ error: "Coding interview or problem was not found." });
        }
        const codingExecution = getCodingExecution();
        if (!codingExecution) {
            return res.status(503).json({ error: "Coding execution is not configured or approved." });
        }
        const idempotencyKey = req.get("Idempotency-Key");
        if (!isRecord(req.body) ||
            Object.keys(req.body).some((key) => key !== "sourceCode" && key !== "language") ||
            typeof req.body.sourceCode !== "string" ||
            typeof req.body.language !== "string" ||
            !languages.includes(req.body.language as CodingLanguage)) {
            return res.status(400).json({ error: "Valid sourceCode and supported language are required." });
        }
        try {
            const result = await codingExecution.createExecution({
                userId: req.userId,
                interviewId: req.params.interviewId,
                problemId: req.params.problemId,
                operation,
                language: req.body.language as CodingLanguage,
                sourceCode: req.body.sourceCode,
                idempotencyKey: idempotencyKey ?? ""
            });
            return res.status(result.reused ? 200 : 202).json({
                job: result.job,
                reused: result.reused
            });
        } catch (error) {
            return sendFailure(res, error);
        }
    };
}

export const runCode: RequestHandler = createExecutionHandler("run");
export const submitCode: RequestHandler = createExecutionHandler("submit");

export const getExecutionJob: RequestHandler = async (req, res) => {
    if (!validUserId(req.userId)) return res.status(401).json({ error: "Authentication required" });
    if (!requestId(req.params.interviewId) || !requestId(req.params.jobId)) {
        return res.status(404).json({ error: "Execution job not found." });
    }
    const codingExecution = getCodingExecution();
    if (!codingExecution) {
        return res.status(503).json({ error: "Coding execution is not configured or approved." });
    }
    try {
        const job = await codingExecution.getExecution({
            userId: req.userId,
            interviewId: req.params.interviewId,
            jobId: req.params.jobId
        });
        return res.json({ job });
    } catch (error) {
        return sendFailure(res, error);
    }
};
