import api from "./api";

export type CodeReviewLanguage = "cpp" | "java" | "python" | "javascript" | "typescript";
export type CodeReviewMode = "general" | "bugs" | "security" | "performance" | "code_quality";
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
    complexity: { time: string; space: string; explanation: string };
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
    pagination: { limit: number; offset: number; total: number; hasMore: boolean };
}

export interface CreateCodeReviewInput {
    language: CodeReviewLanguage;
    reviewMode: CodeReviewMode;
    sourceCode: string;
    fileName?: string;
}

export async function createCodeReview(input: CreateCodeReviewInput): Promise<CodeReviewRecord> {
    const response = await api.post<{ review: CodeReviewRecord }>("/code-reviews", input);
    return response.data.review;
}

export async function getCodeReviewHistory(limit = 20, offset = 0): Promise<CodeReviewHistory> {
    const response = await api.get<CodeReviewHistory>("/code-reviews", { params: { limit, offset } });
    return response.data;
}

export async function getCodeReview(reviewId: string): Promise<CodeReviewRecord> {
    const response = await api.get<{ review: CodeReviewRecord }>(`/code-reviews/${encodeURIComponent(reviewId)}`);
    return response.data.review;
}

export async function deleteCodeReview(reviewId: string): Promise<void> {
    await api.delete(`/code-reviews/${encodeURIComponent(reviewId)}`);
}
