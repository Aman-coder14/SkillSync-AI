import { Router } from "express";
import { analyzeJob, listJobs, matchJobToResume } from "../controllers/job.controller";
import authenticate from "../middleware/auth.middleware";

const router = Router();

router.get("/", authenticate, listJobs);
router.post("/analyze", authenticate, analyzeJob);
router.post("/:jobId/match/:resumeId", authenticate, matchJobToResume);

export default router;