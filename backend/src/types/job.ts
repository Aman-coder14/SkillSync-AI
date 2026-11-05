export interface JobSkill {
    name: string;
    category: string | null;
    importance: "required" | "preferred";
}

export interface JobProfile {
    title: string;
    company: string | null;
    summary: string | null;
    requiredSkills: JobSkill[];
    preferredSkills: JobSkill[];
    responsibilities: string[];
    qualifications: string[];
    experienceRequirements: string[];
    educationRequirements: string[];
    technologies: string[];
}

export interface SkillMatch {
    candidateSkill: string;
    jobSkill: string;
    matchType: "exact" | "related";
    source: "skill" | "experience" | "project";
}

export interface JobMatch {
    overallScore: number;
    matchedSkills: SkillMatch[];
    missingRequiredSkills: string[];
    missingPreferredSkills: string[];
    relevantProjects: string[];
    relevantExperience: string[];
    strengths: string[];
    gaps: string[];
}