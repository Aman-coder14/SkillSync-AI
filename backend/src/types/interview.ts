export type InterviewDifficulty = "introductory" | "intermediate" | "advanced";
export type InterviewTopicPriority = "high" | "medium" | "low";
export type TopicAssessmentStatus = "not_started" | "in_progress" | "assessed";
export type ClaimSupportStatus = "supported" | "partially_supported" | "insufficient_evidence";
export type InterviewQuestionSource = "resume_claim" | "project" | "skill" | "job_requirement" | "previous_answer" | "interview_gap";
export type NextInterviewActionType = "follow_up" | "increase_difficulty" | "decrease_difficulty" | "switch_topic" | "explore_project" | "verify_claim" | "continue";

export interface InterviewObjective {
    id: string;
    description: string;
    relatedRequirements: string[];
}

export interface InterviewTopic {
    id: string;
    name: string;
    objectiveIds: string[];
    priority: InterviewTopicPriority;
}

export interface InterviewPlan {
    summary: string;
    objectives: InterviewObjective[];
    topics: InterviewTopic[];
}

export interface ClaimEvidence {
    claim: string;
    status: ClaimSupportStatus;
    evidence: string;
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
    claimEvidence: ClaimEvidence[];
    reasoningSummary: string;
}

export interface TopicState {
    topicId: string;
    status: TopicAssessmentStatus;
    questionsAsked: number;
    questionsAnswered: number;
    evidence: string[];
    lastScore: number | null;
}

export interface NextInterviewAction {
    type: NextInterviewActionType;
    topicId: string | null;
    reason: string;
}

export interface InterviewQuestion {
    id?: string;
    questionText: string;
    type: "technical" | "behavioral" | "experience" | "claim_verification";
    topic: string;
    difficulty: InterviewDifficulty;
    source: InterviewQuestionSource;
    objective: string;
}

export interface CandidateAnswer {
    questionId: string;
    answerText: string;
}

export interface InvestigatedClaim extends ClaimEvidence {
    investigationCount: number;
}

export interface InterviewState {
    plan: InterviewPlan;
    currentTopic: string | null;
    difficulty: InterviewDifficulty;
    questionsAsked: number;
    questionsAnswered: number;
    assessedTopics: TopicState[];
    strengths: string[];
    weaknesses: string[];
    evidence: string[];
    claimsInvestigated: InvestigatedClaim[];
    recentEvaluation: AnswerEvaluation | null;
    nextAction: NextInterviewAction;
    progress: number;
    currentQuestionId: string | null;
}
