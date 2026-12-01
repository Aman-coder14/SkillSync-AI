import { Router } from "express";
import { createReview, getReview, getReviewHistory, removeReview } from "../controllers/code-review.controller";
import authenticate from "../middleware/auth.middleware";

const router = Router();

router.post("/", authenticate, createReview);
router.get("/", authenticate, getReviewHistory);
router.delete("/:reviewId", authenticate, removeReview);
router.get("/:reviewId", authenticate, getReview);

export default router;
