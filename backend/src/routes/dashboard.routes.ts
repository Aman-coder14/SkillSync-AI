import { Router } from "express";
import { getDashboard } from "../controllers/dashboard.controller";
import authenticate from "../middleware/auth.middleware";

const router = Router();

router.get("/analytics", authenticate, getDashboard);

export default router;
