import { Router } from "express";
import { createInterview, getInterviewReport, getNextQuestion, submitAnswer } from "../controllers/interview.controller";
import authenticate from "../middleware/auth.middleware";

const router = Router();

router.post("/", authenticate, createInterview);
router.get("/:id/report", authenticate, getInterviewReport);
router.get("/:id/next-question", authenticate, getNextQuestion);
router.post("/:id/answers", authenticate, submitAnswer);

export default router;
