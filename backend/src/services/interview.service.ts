import type { AnswerEvaluation, InterviewDifficulty, InterviewPlan, InterviewState, NextInterviewAction, TopicState } from "../types/interview";

export function createInitialInterviewState(plan: InterviewPlan): InterviewState {
    return {
        plan,
        currentTopic: plan.topics[0]?.id ?? null,
        difficulty: "intermediate",
        questionsAsked: 0,
        questionsAnswered: 0,
        assessedTopics: plan.topics.map((topic): TopicState => ({
            topicId: topic.id,
            status: "not_started",
            questionsAsked: 0,
            questionsAnswered: 0,
            evidence: [],
            lastScore: null
        })),
        strengths: [],
        weaknesses: [],
        evidence: [],
        claimsInvestigated: [],
        recentEvaluation: null,
        nextAction: { type: "continue", topicId: plan.topics[0]?.id ?? null, reason: "Begin with the highest-priority interview topic." },
        progress: 0,
        currentQuestionId: null
    };
}

function nextDifficulty(current: InterviewDifficulty, direction: "up" | "down"): InterviewDifficulty {
    const levels: InterviewDifficulty[] = ["introductory", "intermediate", "advanced"];
    const index = levels.indexOf(current);
    return levels[Math.max(0, Math.min(levels.length - 1, index + (direction === "up" ? 1 : -1)))];
}

function appendUnique(existing: string[], incoming: string[]): string[] {
    return [...existing, ...incoming.filter((item) => item.trim() && !existing.includes(item))];
}

export function updateInterviewState(state: InterviewState, evaluation: AnswerEvaluation): InterviewState {
    const topic = state.assessedTopics.find((item) => item.topicId === state.currentTopic);
    const topicEvidence = topic ? appendUnique(topic.evidence, evaluation.evidence) : evaluation.evidence;
    const topicAnswered = (topic?.questionsAnswered ?? 0) + 1;
    const enoughEvidence = topicEvidence.length >= 2 || (topicAnswered >= 2 && topicEvidence.length >= 1);
    const assessedTopics = state.assessedTopics.map((item) => item.topicId === state.currentTopic ? {
        ...item,
        status: enoughEvidence ? "assessed" as const : "in_progress" as const,
        questionsAnswered: topicAnswered,
        evidence: topicEvidence,
        lastScore: evaluation.score
    } : item);
    const newlyInvestigatedClaims = evaluation.claimEvidence.map((claim) => {
        const previous = state.claimsInvestigated.find((item) => item.claim === claim.claim);
        return { ...claim, investigationCount: (previous?.investigationCount ?? 0) + 1 };
    });
    const claimsInvestigated = [...state.claimsInvestigated];
    for (const claim of newlyInvestigatedClaims) {
        const existingIndex = claimsInvestigated.findIndex((item) => item.claim === claim.claim);
        if (existingIndex >= 0) claimsInvestigated[existingIndex] = claim;
        else claimsInvestigated.push(claim);
    }

    const unresolvedClaim = newlyInvestigatedClaims.find((claim) =>
        claim.status !== "supported" && !state.claimsInvestigated.some((item) => item.claim === claim.claim)
    );
    const currentTopicState = assessedTopics.find((item) => item.topicId === state.currentTopic);
    const nextTopic = assessedTopics.find((item) => item.status !== "assessed");
    let action: NextInterviewAction;
    let difficulty = state.difficulty;

    if (unresolvedClaim) {
        action = { type: "verify_claim", topicId: state.currentTopic, reason: "Gather direct evidence for a resume claim that is not yet fully supported." };
    } else if (currentTopicState?.status === "assessed" && nextTopic) {
        action = { type: "switch_topic", topicId: nextTopic.topicId, reason: "Sufficient evidence has been collected for this topic." };
    } else if (evaluation.score < 55) {
        difficulty = nextDifficulty(state.difficulty, "down");
        action = { type: "decrease_difficulty", topicId: state.currentTopic, reason: "The answer needs clarification, so the next question will be more focused and accessible." };
    } else if (evaluation.score >= 80) {
        difficulty = nextDifficulty(state.difficulty, "up");
        action = { type: "increase_difficulty", topicId: state.currentTopic, reason: "The answer was strong; probe the same objective at greater depth." };
    } else if (state.plan.topics.find((item) => item.id === state.currentTopic)?.name.toLowerCase().includes("project")) {
        action = { type: "explore_project", topicId: state.currentTopic, reason: "Explore the candidate's project contribution and decisions in more detail." };
    } else if (evaluation.missingEvidence.length > 0) {
        action = { type: "follow_up", topicId: state.currentTopic, reason: "Ask a focused follow-up to fill the evidence gaps in the answer." };
    } else if (nextTopic) {
        action = { type: "switch_topic", topicId: nextTopic.topicId, reason: "Move to the next unassessed interview topic." };
    } else {
        action = { type: "continue", topicId: state.currentTopic, reason: "Continue probing the current objective for additional evidence." };
    }

    const assessedCount = assessedTopics.filter((item) => item.status === "assessed").length;
    return {
        ...state,
        currentTopic: action.topicId ?? state.currentTopic,
        difficulty,
        questionsAnswered: state.questionsAnswered + 1,
        assessedTopics,
        strengths: appendUnique(state.strengths, evaluation.strengths),
        weaknesses: appendUnique(state.weaknesses, evaluation.weaknesses),
        evidence: appendUnique(state.evidence, evaluation.evidence),
        claimsInvestigated,
        recentEvaluation: evaluation,
        nextAction: action,
        progress: Math.round((assessedCount / Math.max(assessedTopics.length, 1)) * 100),
        currentQuestionId: null
    };
}

export function isInterviewComplete(state: InterviewState, hasPendingQuestion: boolean): boolean {
    if (hasPendingQuestion || state.currentQuestionId !== null || state.plan.topics.length === 0 || state.plan.objectives.length === 0) {
        return false;
    }

    const assessedTopicIds = new Set(
        state.assessedTopics.filter((topic) => topic.status === "assessed").map((topic) => topic.topicId)
    );
    const allTopicsAssessed = state.plan.topics.every((topic) => assessedTopicIds.has(topic.id));
    const allObjectivesCovered = state.plan.objectives.every((objective) =>
        state.plan.topics.some((topic) =>
            topic.objectiveIds.includes(objective.id) && assessedTopicIds.has(topic.id)
        )
    );
    return allTopicsAssessed && allObjectivesCovered;
}

export function topicForNextQuestion(state: InterviewState): string | null {
    if (state.nextAction.topicId) return state.nextAction.topicId;
    return state.assessedTopics.find((item) => item.status !== "assessed")?.topicId ?? state.currentTopic;
}
