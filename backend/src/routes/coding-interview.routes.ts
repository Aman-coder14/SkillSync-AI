import { Router } from "express";
import {
    createInterview,
    getCodingReport,
    getInterview,
    getSubmissionHistory,
    listInterviews,
    listProblems
} from "../controllers/coding-interview.controller";
import { getExecutionJob, runCode, submitCode } from "../controllers/coding-execution.controller";
import authenticate from "../middleware/auth.middleware";

const router = Router();

router.get("/problems", authenticate, listProblems);
router.post("/interviews", authenticate, createInterview);
router.get("/interviews/:id", authenticate, getInterview);
router.get("/interviews/", authenticate, listInterviews);
router.get("/interviews/:interviewId/submissions", authenticate, getSubmissionHistory);
router.get("/interviews/:interviewId/report", authenticate, getCodingReport);
router.post("/interviews/:interviewId/problems/:problemId/run", authenticate, runCode);
router.post("/interviews/:interviewId/problems/:problemId/submit", authenticate, submitCode);
router.get("/interviews/:interviewId/execution-jobs/:jobId", authenticate, getExecutionJob);

export default router;
