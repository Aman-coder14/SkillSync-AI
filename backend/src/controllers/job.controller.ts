import type { RequestHandler } from "express";
import pool from "../config/database";
import { AIConfigurationError, AIProviderError, AIResponseError, analyzeJobDescription, isCandidateProfile } from "../services/ai.service";
import { matchCandidateToJob } from "../services/matching.service";
import type { JobProfile } from "../types/job";

const MAX_TITLE_LENGTH = 200;
const MAX_COMPANY_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 20_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJobProfile(value: unknown): value is JobProfile {
    if (!isRecord(value) || typeof value.title !== "string" || !(typeof value.company === "string" || value.company === null) || !(typeof value.summary === "string" || value.summary === null)) return false;
    const hasSkills = (skills: unknown, importance: "required" | "preferred") => Array.isArray(skills) && skills.every((skill) =>
        isRecord(skill) && typeof skill.name === "string" && skill.name.trim().length > 0 &&
        (typeof skill.category === "string" || skill.category === null) && skill.importance === importance
    );
    const hasStringArray = (items: unknown) => Array.isArray(items) && items.every((item) => typeof item === "string");
    return hasSkills(value.requiredSkills, "required") && hasSkills(value.preferredSkills, "preferred") &&
        hasStringArray(value.responsibilities) && hasStringArray(value.qualifications) &&
        hasStringArray(value.experienceRequirements) && hasStringArray(value.educationRequirements) && hasStringArray(value.technologies);
}

export const listJobs: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    try {
        const result = await pool.query(
            `SELECT id, title, company, description, parsed_data, match_data, match_resume_id, created_at
             FROM jobs WHERE user_id = $1 ORDER BY created_at DESC`,
            [req.userId]
        );
        return res.json({ jobs: result.rows });
    } catch {
        return res.status(500).json({ error: "Jobs could not be loaded" });
    }
};

export const analyzeJob: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    if (!isRecord(req.body)) return res.status(400).json({ error: "Provide a job title and description" });

    const title = typeof req.body.title === "string" ? req.body.title.trim() : "";
    const companyInput = typeof req.body.company === "string" ? req.body.company.trim() : "";
    const description = typeof req.body.description === "string" ? req.body.description.trim() : "";
    if (!title) return res.status(400).json({ error: "Job title is required" });
    if (title.length > MAX_TITLE_LENGTH) return res.status(400).json({ error: `Job title must be ${MAX_TITLE_LENGTH} characters or fewer` });
    if (companyInput.length > MAX_COMPANY_LENGTH) return res.status(400).json({ error: `Company name must be ${MAX_COMPANY_LENGTH} characters or fewer` });
    if (!description) return res.status(400).json({ error: "Job description is required" });
    if (description.length > MAX_DESCRIPTION_LENGTH) return res.status(400).json({ error: `Job description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer` });

    let jobProfile: JobProfile;
    try {
        jobProfile = await analyzeJobDescription(description, title, companyInput || null);
    } catch (error) {
        if (error instanceof AIConfigurationError) return res.status(503).json({ error: "Job analysis is not configured" });
        if (error instanceof AIResponseError) return res.status(502).json({ error: "AI returned an invalid job profile. Please try again." });
        if (error instanceof AIProviderError) return res.status(502).json({ error: "Job analysis is unavailable. Please try again later." });
        return res.status(502).json({ error: "Job analysis failed. Please try again later." });
    }
    if (!isJobProfile(jobProfile)) return res.status(502).json({ error: "AI returned an invalid job profile. Please try again." });

    try {
        const result = await pool.query(
            `INSERT INTO jobs (user_id, title, company, description, parsed_data)
             VALUES ($1, $2, $3, $4, $5::JSONB)
             RETURNING id, title, company, description, parsed_data, created_at`,
            [req.userId, title, companyInput || null, description, JSON.stringify(jobProfile)]
        );
        return res.status(201).json({ job: result.rows[0], jobProfile });
    } catch {
        return res.status(500).json({ error: "Analyzed job could not be saved" });
    }
};

export const matchJobToResume: RequestHandler = async (req, res) => {
    if (!req.userId) return res.status(401).json({ error: "Authentication required" });
    const { jobId, resumeId } = req.params;
    if (typeof jobId !== "string" || typeof resumeId !== "string" || !UUID_PATTERN.test(jobId) || !UUID_PATTERN.test(resumeId)) {
        return res.status(400).json({ error: "Job ID and resume ID must be valid UUIDs" });
    }

    let job;
    try {
        const result = await pool.query(
            "SELECT id, parsed_data FROM jobs WHERE id = $1 AND user_id = $2",
            [jobId, req.userId]
        );
        job = result.rows[0];
    } catch {
        return res.status(500).json({ error: "Job could not be loaded" });
    }
    if (!job) return res.status(404).json({ error: "Job not found" });
    if (!isJobProfile(job.parsed_data)) return res.status(400).json({ error: "This job has no valid parsed profile" });

    let resume;
    try {
        const result = await pool.query(
            "SELECT id, parsed_data FROM resumes WHERE id = $1 AND user_id = $2",
            [resumeId, req.userId]
        );
        resume = result.rows[0];
    } catch {
        return res.status(500).json({ error: "Resume could not be loaded" });
    }
    if (!resume) return res.status(404).json({ error: "Resume not found" });
    if (!isCandidateProfile(resume.parsed_data)) return res.status(400).json({ error: "Resume has not been parsed. Parse it before matching." });

    const jobMatch = matchCandidateToJob(resume.parsed_data, job.parsed_data);
    try {
        await pool.query(
            `UPDATE jobs SET match_data = $1::JSONB, match_resume_id = $2, match_updated_at = NOW(), updated_at = NOW()
             WHERE id = $3 AND user_id = $4`,
            [JSON.stringify(jobMatch), resumeId, jobId, req.userId]
        );
        return res.json({ jobId, resumeId, jobMatch });
    } catch {
        return res.status(500).json({ error: "Job match could not be saved" });
    }
};