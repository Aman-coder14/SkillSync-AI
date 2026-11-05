import type { CandidateProfile } from "../types/resume";
import type { JobMatch, JobProfile, JobSkill, SkillMatch } from "../types/job";

interface Evidence {
    label: string;
    text: string;
    source: SkillMatch["source"];
}

interface Criterion {
    name: string;
    weight: number;
    required: boolean;
    category: string;
    evidenceText?: string;
}

function normalize(value: string): string {
    return value
        .toLowerCase()
        .replace(/java\s*script/g, "javascript")
        .replace(/react\.js/g, "react")
        .replace(/node\.js/g, "node")
        .replace(/[^a-z0-9+#]+/g, " ")
        .trim()
        .replace(/\s+/g, " ");
}

function tokens(value: string): string[] {
    return normalize(value).split(" ").filter((token) => token.length > 1);
}

function compareTerms(left: string, right: string): "exact" | "related" | null {
    const normalizedLeft = normalize(left);
    const normalizedRight = normalize(right);
    if (!normalizedLeft || !normalizedRight) return null;
    if (normalizedLeft === normalizedRight) return "exact";

    const leftTokens = new Set(tokens(left));
    const rightTokens = new Set(tokens(right));
    const shorter = leftTokens.size <= rightTokens.size ? leftTokens : rightTokens;
    const longer = leftTokens.size > rightTokens.size ? leftTokens : rightTokens;
    if (shorter.size < 2) return null;

    let overlap = 0;
    for (const token of shorter) {
        if (longer.has(token)) overlap += 1;
    }
    return overlap / shorter.size >= 0.8 ? "related" : null;
}

function makeCriteria(profile: JobProfile): Criterion[] {
    const criteria = new Map<string, Criterion>();
    const addSkill = (skill: JobSkill, weight: number, required: boolean, category: string) => {
        const key = normalize(skill.name);
        const existing = criteria.get(key);
        if (!existing || weight > existing.weight) {
            criteria.set(key, { name: skill.name, weight, required, category });
        }
    };

    profile.requiredSkills.forEach((skill) => addSkill(skill, 4, true, "required skill"));
    profile.preferredSkills.forEach((skill) => addSkill(skill, 1, false, "preferred skill"));
    profile.technologies.forEach((technology) => addSkill({ name: technology, category: null, importance: "required" }, 2, true, "technology"));

    for (const [category, values] of [
        ["qualification", profile.qualifications],
        ["experience requirement", profile.experienceRequirements],
        ["education requirement", profile.educationRequirements]
    ] as const) {
        values.forEach((value) => criteria.set(`${category}:${normalize(value)}`, {
            name: value,
            weight: 2,
            required: true,
            category,
            evidenceText: value
        }));
    }
    return [...criteria.values()];
}

function collectEvidence(profile: CandidateProfile): Evidence[] {
    return [
        ...profile.skills.map((skill) => ({ label: skill.name, text: skill.name, source: "skill" as const })),
        ...profile.experience.flatMap((item) => {
            const label = `${item.role} at ${item.company}`;
            return [
                ...item.technologies.map((technology) => ({ label, text: technology, source: "experience" as const })),
                { label, text: [item.role, item.company, ...item.description].join(" "), source: "experience" as const }
            ];
        }),
        ...profile.projects.flatMap((item) => [
            ...item.technologies.map((technology) => ({ label: item.name, text: technology, source: "project" as const })),
            { label: item.name, text: [item.name, item.description, ...item.responsibilities].join(" "), source: "project" as const }
        ]),
        ...profile.education.map((item) => ({
            label: [item.degree, item.field, item.institution].filter(Boolean).join(" "),
            text: [item.degree, item.field, item.institution].filter(Boolean).join(" "),
            source: "skill" as const
        }))
    ];
}

function bestEvidence(criterion: Criterion, evidence: Evidence[]): { matchType: "exact" | "related"; evidence: Evidence } | null {
    const matches = evidence.flatMap((item) => {
        const matchType = compareTerms(criterion.evidenceText ?? criterion.name, item.text);
        return matchType ? [{ matchType, evidence: item }] : [];
    });
    matches.sort((left, right) => {
        const sourceOrder = { skill: 0, experience: 1, project: 2 };
        const sourceDifference = sourceOrder[left.evidence.source] - sourceOrder[right.evidence.source];
        if (sourceDifference !== 0) return sourceDifference;
        return left.matchType === "exact" ? -1 : 1;
    });
    return matches[0] ?? null;
}

export function matchCandidateToJob(candidateProfile: CandidateProfile, jobProfile: JobProfile): JobMatch {
    const criteria = makeCriteria(jobProfile);
    const evidence = collectEvidence(candidateProfile);
    const matchedSkills: SkillMatch[] = [];
    const missingRequiredSkills: string[] = [];
    const missingPreferredSkills: string[] = [];
    const strengths: string[] = [];
    const gaps: string[] = [];
    const relevantProjects = new Set<string>();
    const relevantExperience = new Set<string>();
    let possibleWeight = 0;
    let earnedWeight = 0;

    for (const criterion of criteria) {
        possibleWeight += criterion.weight;
        const match = bestEvidence(criterion, evidence);
        if (!match) {
            if (criterion.category === "required skill") missingRequiredSkills.push(criterion.name);
            if (criterion.category === "preferred skill") missingPreferredSkills.push(criterion.name);
            if (criterion.required) gaps.push(`No resume evidence found for ${criterion.category}: ${criterion.name}`);
            continue;
        }

        earnedWeight += criterion.weight * (match.matchType === "exact" ? 1 : 0.65);
        if (!criterion.evidenceText) {
            matchedSkills.push({
                candidateSkill: match.evidence.label,
                jobSkill: criterion.name,
                matchType: match.matchType,
                source: match.evidence.source
            });
        }
        strengths.push(`${criterion.category[0].toUpperCase()}${criterion.category.slice(1)}: ${criterion.name}`);
        if (match.evidence.source === "project") relevantProjects.add(match.evidence.label);
        if (match.evidence.source === "experience") relevantExperience.add(match.evidence.label);
    }

    // Score is weighted evidence coverage: required skills weigh 4, technologies 2, preferred skills 1,
    // and each qualification/experience/education requirement 2; related evidence earns 65% credit.
    const overallScore = possibleWeight === 0 ? 0 : Math.round((earnedWeight / possibleWeight) * 100);
    return {
        overallScore,
        matchedSkills,
        missingRequiredSkills,
        missingPreferredSkills,
        relevantProjects: [...relevantProjects],
        relevantExperience: [...relevantExperience],
        strengths,
        gaps
    };
}