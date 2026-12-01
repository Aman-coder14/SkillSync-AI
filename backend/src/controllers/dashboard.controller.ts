import type { RequestHandler } from "express";
import { getDashboardAnalytics } from "../services/dashboard.service";
import type { DashboardDateRange } from "../types/dashboard";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ranges: readonly DashboardDateRange[] = ["7d", "30d", "90d", "all"];

export const getDashboard: RequestHandler = async (req, res) => {
    if (typeof req.userId !== "string" || !UUID_PATTERN.test(req.userId)) {
        return res.status(401).json({ error: "Authentication required" });
    }

    const range = req.query.range ?? "30d";
    if (typeof range !== "string" || !ranges.includes(range as DashboardDateRange)) {
        return res.status(400).json({ error: "Range must be 7d, 30d, 90d, or all." });
    }

    try {
        const analytics = await getDashboardAnalytics(req.userId, range as DashboardDateRange);
        return res.json({ analytics });
    } catch {
        console.error("Dashboard analytics query failed.");
        return res.status(500).json({ error: "Dashboard analytics could not be loaded." });
    }
};
