export const CODE_REVIEW_LANGUAGES = [
    "cpp",
    "java",
    "python",
    "javascript",
    "typescript"
] as const;

export type CodeReviewLanguage = (typeof CODE_REVIEW_LANGUAGES)[number];

export const CODE_REVIEW_MODES = [
    "general",
    "bugs",
    "security",
    "performance",
    "code_quality"
] as const;

export type CodeReviewMode = (typeof CODE_REVIEW_MODES)[number];
export type CodeReviewSeverity = "low" | "medium" | "high" | "critical";

export interface CodeReviewFinding {
    title: string;
    description: string;
    severity: CodeReviewSeverity;
    line: number | null;
    suggestedFix: string;
    improvedSnippet: string | null;
}

export interface CodeReviewResult {
    summary: string;
    bugs: CodeReviewFinding[];
    securityVulnerabilities: CodeReviewFinding[];
    performanceImprovements: CodeReviewFinding[];
    complexity: {
        time: string;
        space: string;
        explanation: string;
    };
    codeQuality: string[];
    maintainability: string[];
    improvedCode: string | null;
    advisoryNotice: string;
}

export interface CodeReviewRecord {
    id: string;
    language: CodeReviewLanguage;
    reviewMode: CodeReviewMode;
    review: CodeReviewResult;
    createdAt: string;
}

export interface CodeReviewHistory {
    reviews: CodeReviewRecord[];
    pagination: {
        limit: number;
        offset: number;
        total: number;
        hasMore: boolean;
    };
}
