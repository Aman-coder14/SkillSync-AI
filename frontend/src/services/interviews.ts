import api from "./api";

export type InterviewDifficulty = "introductory" | "intermediate" | "advanced";
export type InterviewActionType = "follow_up" | "increase_difficulty" | "decrease_difficulty" | "switch_topic" | "explore_project" | "verify_claim" | "continue";

export interface InterviewQuestion {
    id: string;
    questionText: string;
    type: "technical" | "behavioral" | "experience" | "claim_verification";
    topic: string;
    difficulty: InterviewDifficulty;
    source: string;
    objective: string;
}

export interface AnswerEvaluation {
    score: number;
    technicalAccuracy: number;
    relevance: number;
    depth: number;
    communication: number;
    evidence: string[];
    strengths: string[];
    weaknesses: string[];
    missingEvidence: string[];
    claimEvidence: { claim: string; status: "supported" | "partially_supported" | "insufficient_evidence"; evidence: string }[];
    reasoningSummary: string;
}

export interface InterviewState {
    currentTopic: string | null;
    difficulty: InterviewDifficulty;
    questionsAsked: number;
    questionsAnswered: number;
    progress: number;
    nextAction: { type: InterviewActionType; topicId: string | null; reason: string };
}

export interface InterviewRecord {
    id: string;
    status: string;
    completed_at?: string | null;
    interview_state: InterviewState;
}

export interface FinalInterviewReport {
    overallScore: number;
    overallSummary: string;
    topicPerformance: {
        topic: string;
        score: number;
        strengths: string[];
        weaknesses: string[];
    }[];
    strengths: string[];
    weaknesses: string[];
    evidence: string[];
    claimVerification: {
        claim: string;
        status: "supported" | "partially_supported" | "insufficient_evidence";
        evidence: string;
    }[];
    recommendations: string[];
    finalVerdict: string;
}

export interface InterviewReportResponse {
    interview: {
        id: string;
        status: string;
        completed_at: string | null;
    };
    report: FinalInterviewReport;
    plan: {
        summary: string;
        objectives: { id: string; description: string; relatedRequirements: string[] }[];
        topics: { id: string; name: string; objectiveIds: string[]; priority: "high" | "medium" | "low" }[];
    };
    state: InterviewState;
    performance: {
        overallScore: number | null;
        dimensions: {
            technicalAccuracy: number | null;
            relevance: number | null;
            depth: number | null;
            communication: number | null;
        };
        answeredQuestions: number;
        totalQuestions: number;
    };
    topicAssessments: {
        id: string;
        name: string;
        objectiveIds: string[];
        priority: "high" | "medium" | "low";
        assessment: {
            topicId: string;
            status: "not_started" | "in_progress" | "assessed";
            questionsAsked: number;
            questionsAnswered: number;
            evidence: string[];
            lastScore: number | null;
        } | null;
    }[];
    questionEvaluations: {
        question: InterviewQuestion & { sequenceNumber: number; createdAt: string };
        answer: {
            id: string;
            answerText: string;
            evaluation: AnswerEvaluation | null;
            score: number | string | null;
            answeredAt: string;
        } | null;
    }[];
}

export async function createInterview(input: { resumeId: string; jobId: string }): Promise<InterviewRecord> {
    const response = await api.post<{ interview: InterviewRecord }>("/interviews", input);
    return response.data.interview;
}

export async function getNextQuestion(interviewId: string): Promise<{ question: InterviewQuestion; state: InterviewState }> {
    const response = await api.get<{ question: InterviewQuestion; state: InterviewState }>(`/interviews/${encodeURIComponent(interviewId)}/next-question`);
    return response.data;
}

export async function submitInterviewAnswer(interviewId: string, input: { questionId: string; answerText: string }): Promise<{
    evaluation: AnswerEvaluation;
    nextAction: InterviewState["nextAction"];
    state: InterviewState;
    status: string;
}> {
    const response = await api.post(`/interviews/${encodeURIComponent(interviewId)}/answers`, input);
    return response.data;
}

export async function getInterviewReport(interviewId: string): Promise<InterviewReportResponse> {
    const response = await api.get<InterviewReportResponse>(`/interviews/${encodeURIComponent(interviewId)}/report`);
    return response.data;
}
