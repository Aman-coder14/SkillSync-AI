const assert = require("node:assert/strict");
const test = require("node:test");
const { matchCandidateToJob } = require("../dist/services/matching.service.js");

function candidateProfile() {
    return {
        summary: null,
        skills: [{ name: "Java Script", category: "language", proficiency: null }],
        education: [],
        experience: [{
            company: "Acme",
            role: "Developer",
            startDate: null,
            endDate: null,
            description: [],
            technologies: ["Node.js"]
        }],
        projects: [{
            name: "Web App",
            description: "",
            technologies: ["React.js"],
            responsibilities: []
        }],
        certifications: [],
        achievements: [],
        languages: [],
        resumeClaims: []
    };
}

function jobProfile() {
    return {
        title: "Software Engineer",
        company: null,
        summary: null,
        requiredSkills: [
            { name: "JavaScript", category: null, importance: "required" },
            { name: "TypeScript", category: null, importance: "required" }
        ],
        preferredSkills: [{ name: "React", category: null, importance: "preferred" }],
        responsibilities: [],
        qualifications: [],
        experienceRequirements: [],
        educationRequirements: [],
        technologies: ["Node"]
    };
}

test("normalizes specified technology aliases and detects evidence sources", () => {
    const result = matchCandidateToJob(candidateProfile(), jobProfile());
    assert.equal(result.matchedSkills.find((item) => item.jobSkill === "JavaScript").matchType, "exact");
    assert.equal(result.matchedSkills.find((item) => item.jobSkill === "React").source, "project");
    assert.equal(result.matchedSkills.find((item) => item.jobSkill === "Node").source, "experience");
});

test("reports missing required skills and applies the documented weighted score", () => {
    const result = matchCandidateToJob(candidateProfile(), jobProfile());
    assert.deepEqual(result.missingRequiredSkills, ["TypeScript"]);
    assert.deepEqual(result.missingPreferredSkills, []);
    assert.equal(result.overallScore, 64);
});

test("produces the same match for identical profiles and avoids unrelated normalization", () => {
    const candidate = candidateProfile();
    const job = jobProfile();
    assert.deepEqual(matchCandidateToJob(candidate, job), matchCandidateToJob(candidate, job));

    candidate.skills = [{ name: "Deno", category: null, proficiency: null }];
    candidate.experience[0].technologies = [];
    candidate.projects[0].technologies = [];
    job.requiredSkills = [{ name: "Node", category: null, importance: "required" }];
    job.preferredSkills = [];
    job.technologies = [];
    const unrelatedResult = matchCandidateToJob(candidate, job);
    assert.deepEqual(unrelatedResult.missingRequiredSkills, ["Node"]);
    assert.equal(unrelatedResult.overallScore, 0);
});