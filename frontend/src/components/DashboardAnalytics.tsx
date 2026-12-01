import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getAuthErrorMessage } from "../services/auth";
import { getDashboardAnalytics, type DashboardAnalytics, type DashboardDateRange } from "../services/dashboard";

const dateRanges: { value: DashboardDateRange; label: string }[] = [
    { value: "7d", label: "Last 7 days" },
    { value: "30d", label: "Last 30 days" },
    { value: "90d", label: "Last 90 days" },
    { value: "all", label: "All time" }
];

function Sparkline({
    values,
    label,
    color = "#3e7960"
}: {
    values: number[];
    label: string;
    color?: string;
}) {
    if (values.length < 2) {
        return <p className="dashboard-chart-empty">More completed activity is needed to show a trend.</p>;
    }

    const width = 560;
    const height = 150;
    const padding = 12;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const spread = max - min || 1;
    const points = values.map((value, index) => {
        const x = padding + (index / (values.length - 1)) * (width - padding * 2);
        const y = height - padding - ((value - min) / spread) * (height - padding * 2);
        return `${x},${y}`;
    }).join(" ");

    return (
        <svg className="dashboard-sparkline" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
            <line x1={padding} y1={height - padding} x2={width - padding} y2={height - padding} />
            <polyline points={points} fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
            {values.map((value, index) => {
                const x = padding + (index / (values.length - 1)) * (width - padding * 2);
                const y = height - padding - ((value - min) / spread) * (height - padding * 2);
                return <circle key={`${index}-${value}`} cx={x} cy={y} r="4" fill={color} />;
            })}
        </svg>
    );
}

function MetricCard({ label, value, detail, href }: { label: string; value: string; detail: string; href: string }) {
    return (
        <Link className="dashboard-metric-card" to={href}>
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{detail}</small>
        </Link>
    );
}

function readinessMilestones(data: DashboardAnalytics) {
    return [
        { label: "Parse a resume", complete: data.resume.parsed > 0, href: "/dashboard#resume-heading" },
        { label: "Analyze a job", complete: data.jobs.analyzed > 0, href: "/dashboard#job-heading" },
        { label: "Match your profile", complete: data.jobs.matched > 0, href: "/dashboard#job-heading" },
        { label: "Complete an interview", complete: data.interviews.completed > 0, href: "/dashboard#interview-heading" },
        { label: "Solve a coding problem", complete: data.coding.problemsSolved > 0, href: "/coding-interview" },
        { label: "Review code", complete: data.codeReviews.total > 0, href: "/code-review" }
    ];
}

function LoadingOverview() {
    return (
        <section className="dashboard-analytics" aria-label="Dashboard analytics">
            <p className="eyebrow">Your preparation overview</p>
            <div className="dashboard-analytics-loading" role="status">Loading your saved progress and analytics…</div>
        </section>
    );
}

export function DashboardAnalytics() {
    const [range, setRange] = useState<DashboardDateRange>("30d");
    const [data, setData] = useState<DashboardAnalytics | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState("");
    const [requestNumber, setRequestNumber] = useState(0);

    useEffect(() => {
        let isCurrent = true;
        getDashboardAnalytics(range).then((analytics) => {
            if (isCurrent) setData(analytics);
        }).catch((requestError: unknown) => {
            if (isCurrent) setError(getAuthErrorMessage(requestError, "Dashboard analytics could not be loaded."));
        }).finally(() => {
            if (isCurrent) setIsLoading(false);
        });
        return () => { isCurrent = false; };
    }, [range, requestNumber]);

    if (!data && isLoading) return <LoadingOverview />;
    if (!data && error) {
        return (
            <section className="dashboard-analytics" aria-label="Dashboard analytics">
                <p className="eyebrow">Your preparation overview</p>
                <div className="dashboard-analytics-error" role="alert">
                    <p>{error}</p>
                    <button type="button" onClick={() => {
                        setIsLoading(true);
                        setError("");
                        setRequestNumber((value) => value + 1);
                    }}>Try again</button>
                </div>
            </section>
        );
    }
    if (!data) return null;

    const milestones = readinessMilestones(data);
    const completedMilestones = milestones.filter((item) => item.complete).length;
    const profile = data.resume.latestProfile;
    const profileSections = profile
        ? [profile.hasSummary, profile.skills.length > 0, profile.educationCount > 0, profile.experienceCount > 0,
            profile.projectCount > 0, profile.certificationCount > 0, profile.achievementCount > 0]
        : [];
    const profilePercent = profileSections.length
        ? Math.round((profileSections.filter(Boolean).length / profileSections.length) * 100)
        : null;
    const nextSteps = milestones.filter((item) => !item.complete).slice(0, 3);
    const scoredTopics = data.interviews.topics.slice().sort((left, right) => right.score - left.score);
    const strongestTopic = scoredTopics[0];
    const weakestTopic = scoredTopics[scoredTopics.length - 1];

    return (
        <section className="dashboard-analytics" aria-labelledby="dashboard-analytics-heading">
            <div className="dashboard-analytics__heading">
                <div>
                    <p className="eyebrow">Your preparation overview</p>
                    <h2 id="dashboard-analytics-heading">Progress & analytics</h2>
                    <p>Built from your saved resume, job, interview, coding and review activity.</p>
                </div>
                <label className="dashboard-range">
                    Analytics period
                    <select value={range} onChange={(event) => {
                        const selected = dateRanges.find((item) => item.value === event.target.value);
                        if (selected) {
                            setIsLoading(true);
                            setError("");
                            setRange(selected.value);
                        }
                    }}>
                        {dateRanges.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}
                    </select>
                </label>
            </div>
            {error && <p className="dashboard-analytics-inline-error" role="status">{error} Showing the last loaded data.</p>}
            {isLoading ? <div className="dashboard-analytics-loading" role="status">Updating analytics…</div> : (
                <>
                    <div className="dashboard-readiness">
                        <div className="dashboard-readiness__summary">
                            <span>Preparation checklist</span>
                            <strong>{completedMilestones} <small>/ {milestones.length}</small></strong>
                            <p>Milestones completed from saved activity; this is not a hiring-readiness score.</p>
                        </div>
                        <div className="dashboard-readiness__items">
                            {milestones.map((item) => (
                                <Link className={item.complete ? "is-complete" : ""} to={item.href} key={item.label}>
                                    <span aria-hidden="true">{item.complete ? "✓" : "○"}</span>{item.label}
                                </Link>
                            ))}
                        </div>
                    </div>

                    <div className="dashboard-metric-grid">
                        <MetricCard label="Parsed resumes" value={`${data.resume.parsed} / ${data.resume.total}`} detail="Profile data extracted" href="/dashboard#resume-heading" />
                        <MetricCard label="Job matches" value={String(data.jobs.matched)} detail={data.jobs.averageCompatibility === null ? "No compatibility score saved" : `${data.jobs.averageCompatibility}% average saved score`} href="/dashboard#job-heading" />
                        <MetricCard label="Interview sessions" value={String(data.interviews.total)} detail={data.interviews.averageScore === null ? "No evaluated answers in period" : `${data.interviews.averageScore}% average answer score`} href="/dashboard#interview-heading" />
                        <MetricCard label="Problems solved" value={String(data.coding.problemsSolved)} detail={`${data.coding.submissionAttempts} submit attempts · ${data.coding.accuracy === null ? "accuracy unavailable" : `${data.coding.accuracy}% accepted`}`} href="/coding-interview" />
                        <MetricCard label="Code reviews" value={String(data.codeReviews.total)} detail={`${data.codeReviews.securityFindings} security advisories stored`} href="/code-review/history" />
                        <MetricCard label="Profile sections" value={profilePercent === null ? "—" : `${profilePercent}%`} detail={profile ? `${profile.skillsCount > profile.skills.length ? "20+" : profile.skillsCount} skills · ${profile.projectCount} projects · ${profile.experienceCount} roles` : "Parse a resume to build your profile"} href="/dashboard#resume-heading" />
                    </div>

                    <div className="dashboard-analytics-grid">
                        <section className="dashboard-chart-card">
                            <div><h3>Interview performance</h3><span>{data.interviews.completed} completed · {data.interviews.inProgress} in progress</span></div>
                            <Sparkline values={data.interviews.trend.map((item) => item.score)} label="Interview average score over time" />
                            {data.interviews.trend.length > 0 && <div className="dashboard-chart-caption"><span>{new Date(data.interviews.trend[0].date).toLocaleDateString()}</span><span>{new Date(data.interviews.trend[data.interviews.trend.length - 1].date).toLocaleDateString()}</span></div>}
                            {data.interviews.topics.length > 0 && (
                                <div className="dashboard-topic-insights">
                                    <p><strong>Strongest area:</strong> {strongestTopic?.topic} ({strongestTopic?.score}%)</p>
                                    <p><strong>Practice area:</strong> {weakestTopic?.topic} ({weakestTopic?.score}%)</p>
                                </div>
                            )}
                        </section>
                        <section className="dashboard-chart-card">
                            <div><h3>Coding progress</h3><span>{data.coding.problemsAttempted} problems attempted · {data.coding.problemsSolved} accepted</span></div>
                            <Sparkline values={data.coding.trend.map((item) => item.accepted)} label="Accepted coding submissions over time" color="#b76a43" />
                            {data.coding.totalTests > 0 && <p className="dashboard-chart-note">Verified test cases: {data.coding.passedTests} / {data.coding.totalTests} passed across submissions.</p>}
                            {data.coding.topics.length > 0 && <ul className="dashboard-topic-list">{data.coding.topics.slice(0, 4).map((topic) => <li key={topic.topic}><span>{topic.topic}</span><strong>{topic.solved}/{topic.attempts} solved</strong></li>)}</ul>}
                        </section>
                        <section className="dashboard-chart-card">
                            <div><h3>Job compatibility</h3><span>Current saved match scores</span></div>
                            {data.jobs.currentMatches.length === 0 ? <p className="dashboard-chart-empty">Match a parsed resume to an analyzed job to see compatibility.</p> : (
                                <ul className="dashboard-match-list">{data.jobs.currentMatches.map((match) => (
                                    <li key={match.id}>
                                        <span>{match.title}{match.company ? ` · ${match.company}` : ""}</span>
                                        <strong>{match.score}%</strong>
                                        <progress value={match.score} max="100" aria-label={`${match.title} compatibility`} />
                                    </li>
                                ))}</ul>
                            )}
                            <p className="dashboard-chart-note">Historical compatibility trends are unavailable because only each job’s latest match is persisted.</p>
                        </section>
                        <section className="dashboard-chart-card">
                            <div><h3>Code review insights</h3><span>{data.codeReviews.total} saved reviews in this period</span></div>
                            {data.codeReviews.total === 0 ? <p className="dashboard-chart-empty">Saved AI review findings will appear here. All findings are advisory.</p> : (
                                <>
                                    <div className="dashboard-review-stats">
                                        <span>Bugs <strong>{data.codeReviews.bugFindings}</strong></span>
                                        <span>Security <strong>{data.codeReviews.securityFindings}</strong></span>
                                        <span>Performance <strong>{data.codeReviews.performanceFindings}</strong></span>
                                    </div>
                                    <div className="dashboard-severity-list">
                                        {Object.entries(data.codeReviews.severity).map(([level, value]) => <span key={level}>{level}<strong>{value}</strong></span>)}
                                    </div>
                                    <Link to="/code-review/history">Review history →</Link>
                                </>
                            )}
                        </section>
                    </div>

                    <div className="dashboard-lower-grid">
                        <section className="dashboard-next-steps">
                            <h3>Suggested next steps</h3>
                            {nextSteps.length === 0
                                ? <p>You’ve completed each tracked preparation milestone. Continue practicing to build a longer performance history.</p>
                                : <ul>{nextSteps.map((step) => <li key={step.label}><Link to={step.href}>{step.label} →</Link></li>)}</ul>}
                        </section>
                        <section className="dashboard-activity">
                            <h3>Recent activity</h3>
                            {data.activities.length === 0 ? <p>Your resume, interviews and practice activity will appear here.</p> : (
                                <ul>{data.activities.map((activity) => (
                                    <li key={`${activity.kind}-${activity.id}`}>
                                        <Link to={activity.href}><span>{activity.title}</span><time>{new Date(activity.occurredAt).toLocaleString()}</time></Link>
                                    </li>
                                ))}</ul>
                            )}
                        </section>
                    </div>
                    <p className="dashboard-analytics-footnote">Scores and counts reflect persisted activity only. AI feedback is advisory; execution outcomes are verified separately.</p>
                </>
            )}
        </section>
    );
}
