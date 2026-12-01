import api from "./api";

export type DashboardDateRange = "7d" | "30d" | "90d" | "all";

export interface DashboardAnalytics {
    range: DashboardDateRange;
    generatedAt: string;
    resume: {
        total: number;
        parsed: number;
        latestProfile: {
            skills: string[];
            skillsCount: number;
            projectCount: number;
            experienceCount: number;
            educationCount: number;
            certificationCount: number;
            achievementCount: number;
            hasSummary: boolean;
            updatedAt: string | null;
        } | null;
    };
    jobs: {
        total: number;
        analyzed: number;
        matched: number;
        averageCompatibility: number | null;
        currentMatches: { id: string; title: string; company: string | null; score: number; updatedAt: string | null }[];
        compatibilityHistoryAvailable: false;
    };
    interviews: {
        total: number;
        completed: number;
        inProgress: number;
        averageScore: number | null;
        dimensions: {
            technicalAccuracy: number | null;
            relevance: number | null;
            depth: number | null;
            communication: number | null;
        };
        trend: { date: string; score: number; answered: number }[];
        topics: { topic: string; score: number; answered: number }[];
        recent: { id: string; status: string; startedAt: string; score: number | null; answered: number }[];
    };
    coding: {
        sessions: number;
        completedSessions: number;
        submissionAttempts: number;
        problemsAttempted: number;
        problemsSolved: number;
        accuracy: number | null;
        passedTests: number;
        totalTests: number;
        trend: { date: string; attempts: number; accepted: number }[];
        topics: { topic: string; attempts: number; solved: number }[];
    };
    codeReviews: {
        total: number;
        bugFindings: number;
        securityFindings: number;
        performanceFindings: number;
        severity: { low: number; medium: number; high: number; critical: number };
        recent: { id: string; language: string; reviewMode: string; createdAt: string }[];
    };
    activities: { id: string; kind: "resume" | "job" | "interview" | "coding" | "code_review"; title: string; occurredAt: string; href: string }[];
}

export async function getDashboardAnalytics(range: DashboardDateRange): Promise<DashboardAnalytics> {
    const response = await api.get<{ analytics: DashboardAnalytics }>("/dashboard/analytics", { params: { range } });
    return response.data.analytics;
}
