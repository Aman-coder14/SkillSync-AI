import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import pool from "./config/database";
import authRoutes from "./routes/auth.routes";
import resumeRoutes from "./routes/resume.routes";
import jobRoutes from "./routes/job.routes";
import interviewRoutes from "./routes/interview.routes";
import codingInterviewRoutes from "./routes/coding-interview.routes";
import codeReviewRoutes from "./routes/code-review.routes";
import dashboardRoutes from "./routes/dashboard.routes";

dotenv.config();

const app = express();
const configuredFrontendOrigin = process.env.FRONTEND_URL || "http://localhost:5173";
const allowedFrontendOrigins = new Set([configuredFrontendOrigin]);

try {
    const frontendUrl = new URL(configuredFrontendOrigin);
    if (frontendUrl.hostname === "localhost" || frontendUrl.hostname === "127.0.0.1") {
        for (const hostname of ["localhost", "127.0.0.1"]) {
            const localUrl = new URL(frontendUrl);
            localUrl.hostname = hostname;
            allowedFrontendOrigins.add(localUrl.origin);
        }
    }
} catch {
    throw new Error("FRONTEND_URL must be a valid origin");
}

app.use(cors({
    origin: (origin, callback) => {
        callback(null, !origin || allowedFrontendOrigins.has(origin));
    }
}));

app.use("/api/code-reviews", express.json({ limit: "320kb" }));
app.use(express.json());
app.use("/api/auth", authRoutes);
app.use("/api/resumes", resumeRoutes);
app.use("/api/jobs", jobRoutes);
app.use("/api/interviews", interviewRoutes);
app.use("/api/coding", codingInterviewRoutes);
app.use("/api/code-reviews", codeReviewRoutes);
app.use("/api/dashboard", dashboardRoutes);

app.get("/api/health", (req, res) => {
    res.json({
        status: "ok",
        message: "SkillSync AI backend is running"
    });
});

app.get("/api/db-test", async (req, res) => {
    if (!process.env.DATABASE_URL) {
        return res.status(500).json({
            status: "error",
            message: "Database connection is not configured"
        });
    }

    try {
        const result = await pool.query("SELECT NOW()");
        return res.json({
            status: "ok",
            message: "Database connection successful",
            time: result.rows[0].now
        });
    } catch {
        return res.status(500).json({
            status: "error",
            message: "Database connection failed"
        });
    }
});

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Backend running on http://localhost:${PORT}`);
});