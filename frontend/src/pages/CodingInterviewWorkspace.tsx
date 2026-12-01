import Editor from "@monaco-editor/react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getAuthErrorMessage } from "../services/auth";
import "../monacoSetup";
import {
    createCodingExecution,
    getCodingExecutionJob,
    getCodingInterview,
    type CodingEvaluation,
    type CodingExecutionJob,
    type CodingExecutionOperation,
    type CodingInterviewSession,
    type CodingLanguage,
    type CodingProblemOption
} from "../services/codingInterviews";

const languageLabels: Record<CodingLanguage, string> = {
    cpp: "C++",
    java: "Java",
    python: "Python"
};
const editorLanguages: Record<CodingLanguage, string> = {
    cpp: "cpp",
    java: "java",
    python: "python"
};
const MIN_FONT_SIZE = 12;
const MAX_FONT_SIZE = 24;
const EMPTY_DRAFTS: Record<string, string> = {};
const POLL_INTERVAL_MS = 1400;
const EVALUATION_RETRY_INTERVAL_MS = 5000;
const executionOutcomes: Record<string, string> = {
    accepted: "Accepted",
    wrong_answer: "Wrong answer",
    compilation_error: "Compilation error",
    runtime_error: "Runtime error",
    time_limit_exceeded: "Time limit exceeded",
    memory_limit_exceeded: "Memory limit exceeded",
    output_limit_exceeded: "Output limit exceeded",
    infrastructure_error: "Infrastructure error"
};
type TrackedJob = {
    job: CodingExecutionJob;
    problemId: string;
};
type PendingRequest = {
    operation: CodingExecutionOperation;
    problemId: string;
    language: CodingLanguage;
    sourceCode: string;
    fingerprint: string;
    idempotencyKey: string;
};

function requestFingerprint(request: Pick<PendingRequest, "operation" | "problemId" | "language" | "sourceCode">) {
    return JSON.stringify([request.operation, request.problemId, request.language, request.sourceCode]);
}

function newIdempotencyKey(): string {
    const bytes = new Uint8Array(24);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function trackedJobsStorageKey(interviewId: string) {
    return `coding-interview-jobs:${interviewId}`;
}

function readTrackedJobIds(interviewId: string): Array<{ jobId: string; problemId: string }> {
    try {
        const saved = globalThis.localStorage.getItem(trackedJobsStorageKey(interviewId));
        if (!saved) return [];
        const parsed: unknown = JSON.parse(saved);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item): item is { jobId: string; problemId: string } =>
            typeof item === "object" &&
            item !== null &&
            typeof item.jobId === "string" &&
            typeof item.problemId === "string"
        );
    } catch {
        return [];
    }
}

function draftKey(interviewId: string, problemId: string, language: CodingLanguage) {
    return `${interviewId}:${problemId}:${language}`;
}

function problemFromSession(session: CodingInterviewSession): CodingProblemOption | null {
    if (session.currentProblem) return session.currentProblem;
    if (session.status === "completed" || session.status === "cancelled") return null;
    return session.plan.plannedProblems.find((item) => item.required)?.problem ?? null;
}

function outcomeLabel(outcome: string | null | undefined): string {
    return outcome ? executionOutcomes[outcome] ?? "Execution failed" : "Awaiting execution";
}

function isTerminalJob(job: CodingExecutionJob): boolean {
    return job.status === "completed" || job.status === "failed" || job.status === "cancelled";
}

function FeedbackField({ title, value }: { title: string; value: string }) {
    return (
        <section className="coding-feedback-field">
            <h3>{title}</h3>
            <p>{value}</p>
        </section>
    );
}

function FeedbackList({ title, items }: { title: string; items: string[] }) {
    return (
        <section className="coding-feedback-field">
            <h3>{title}</h3>
            {items.length ? <ul>{items.map((item, index) => <li key={`${title}-${index}`}>{item}</li>)}</ul> : <p>None identified.</p>}
        </section>
    );
}

export function CodingInterviewWorkspace({ interviewId }: { interviewId: string }) {
    const { user, logout } = useAuth();
    const navigate = useNavigate();
    const [interview, setInterview] = useState<CodingInterviewSession | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [language, setLanguage] = useState<CodingLanguage | null>(null);
    const [activeProblem, setActiveProblem] = useState<CodingProblemOption | null>(null);
    const [drafts, setDrafts] = useState<Record<string, string>>(EMPTY_DRAFTS);
    const [code, setCode] = useState("");
    const [fontSize, setFontSize] = useState(14);
    const [isEditorExpanded, setIsEditorExpanded] = useState(false);
    const [bottomTab, setBottomTab] = useState<"results" | "submissions">("results");
    const [activePanel, setActivePanel] = useState<"problem" | "results" | "feedback" | "progress">("problem");
    const [notice, setNotice] = useState("");
    const [trackedJobs, setTrackedJobs] = useState<TrackedJob[]>([]);
    const [jobsRestored, setJobsRestored] = useState(false);
    const [pollCycle, setPollCycle] = useState(0);
    const [isRequesting, setIsRequesting] = useState<CodingExecutionOperation | null>(null);
    const [requestError, setRequestError] = useState("");
    const [pendingRequest, setPendingRequest] = useState<PendingRequest | null>(null);
    const [pollErrors, setPollErrors] = useState<Record<string, string>>({});
    const pendingRequestRef = useRef<PendingRequest | null>(null);
    const lastExecutionProblemId = useRef<string | null>(null);

    function storeTrackedJobs(nextJobs: TrackedJob[]) {
        setTrackedJobs(nextJobs);
        try {
            globalThis.localStorage.setItem(
                trackedJobsStorageKey(interviewId),
                JSON.stringify(nextJobs.map(({ job, problemId }) => ({ jobId: job.id, problemId })))
            );
        } catch {
            setNotice("Execution job recovery is unavailable because browser storage could not be updated.");
        }
    }

    function updateSession(result: CodingInterviewSession) {
        setInterview(result);
        const nextProblem = problemFromSession(result);
        setActiveProblem(nextProblem);
        setLanguage(result.language);
        if (nextProblem) {
            const key = draftKey(result.id, nextProblem.id, result.language);
            if (lastExecutionProblemId.current !== nextProblem.id) {
                lastExecutionProblemId.current = nextProblem.id;
                setCode(drafts[key] ?? nextProblem.starterCode[result.language] ?? "");
            }
        } else {
            lastExecutionProblemId.current = null;
            setCode("");
        }
    }

    async function loadInterview() {
        setIsLoading(true);
        setLoadError("");
        try {
            const result = await getCodingInterview(interviewId);
            updateSession(result);
        } catch (error) {
            setLoadError(getAuthErrorMessage(error, "This coding interview could not be loaded."));
        } finally {
            setIsLoading(false);
        }
    }

    useEffect(() => {
        let current = true;
        setIsLoading(true);
        setLoadError("");
        getCodingInterview(interviewId)
            .then(async (result) => {
                if (!current) return;
                updateSession(result);
                const storedJobs = readTrackedJobIds(interviewId);
                const restoredJobs = await Promise.all(storedJobs.map(async (tracked) => {
                    try {
                        const job = await getCodingExecutionJob(interviewId, tracked.jobId);
                        return { job, problemId: tracked.problemId };
                    } catch {
                        return null;
                    }
                }));
                if (current) storeTrackedJobs(restoredJobs.filter((tracked): tracked is TrackedJob => tracked !== null));
            })
            .catch((error: unknown) => {
                if (current) setLoadError(getAuthErrorMessage(error, "This coding interview could not be loaded."));
            })
            .finally(() => {
                if (current) {
                    setJobsRestored(true);
                    setIsLoading(false);
                }
            });
        return () => {
            current = false;
        };
        // A route change loads its own session; edits must not trigger another request.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [interviewId]);

    useEffect(() => {
        const pollable = trackedJobs.filter(({ job }) =>
            job.status === "queued" || job.status === "running" ||
            (job.operation === "submit" && job.evaluationStatus === "unavailable")
        );
        if (!pollable.length) return;
        const delay = pollable.some(({ job }) => job.status === "queued" || job.status === "running")
            ? POLL_INTERVAL_MS
            : EVALUATION_RETRY_INTERVAL_MS;
        const timer = globalThis.setTimeout(() => {
            void Promise.all(pollable.map(async ({ job }) => {
                try {
                    const updated = await getCodingExecutionJob(interviewId, job.id);
                    setPollErrors((existing) => {
                        const next = { ...existing };
                        delete next[job.id];
                        return next;
                    });
                    setTrackedJobs((existing) => existing.map((tracked) =>
                        tracked.job.id === updated.id ? { ...tracked, job: updated } : tracked
                    ));
                    if ((updated.status === "completed" || updated.status === "failed") &&
                        (job.status === "queued" || job.status === "running")) {
                        try {
                            const refreshed = await getCodingInterview(interviewId);
                            updateSession(refreshed);
                        } catch {
                            setNotice("Execution finished, but progress could not be refreshed. Use Refresh progress to retry.");
                        }
                    }
                } catch (error) {
                    setPollErrors((existing) => ({
                        ...existing,
                        [job.id]: getAuthErrorMessage(error, "Status check failed.")
                    }));
                    setPollCycle((cycle) => cycle + 1);
                }
            }));
        }, delay);
        return () => globalThis.clearTimeout(timer);
        // Poll while tracked jobs are active. Updating status starts/stops the next timer.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [interviewId, pollCycle, trackedJobs]);

    useEffect(() => {
        if (!jobsRestored) return;
        try {
            globalThis.localStorage.setItem(
                trackedJobsStorageKey(interviewId),
                JSON.stringify(trackedJobs.map(({ job, problemId }) => ({ jobId: job.id, problemId })))
            );
        } catch {
            // The UI can continue; recovery across reloads is best-effort.
        }
    }, [interviewId, jobsRestored, trackedJobs]);

    function handleCodeChange(value: string | undefined) {
        const nextCode = value ?? "";
        setCode(nextCode);
        if (interview && activeProblem && language) {
            setDrafts((existing) => ({
                ...existing,
                [draftKey(interview.id, activeProblem.id, language)]: nextCode
            }));
        }
    }

    async function submitExecution(
        operation: CodingExecutionOperation,
        retryExistingRequest = false
    ) {
        if (!interview || !activeProblem || !language || isRequesting) return;
        const fingerprint = requestFingerprint({
            operation,
            problemId: activeProblem.id,
            language,
            sourceCode: code
        });
        const existingPending = pendingRequestRef.current;
        const request: PendingRequest = retryExistingRequest &&
            existingPending?.fingerprint === fingerprint &&
            existingPending.operation === operation
            ? existingPending
            : {
                operation,
                problemId: activeProblem.id,
                language,
                sourceCode: code,
                fingerprint,
                idempotencyKey: newIdempotencyKey()
            };
        pendingRequestRef.current = request;
        setPendingRequest(request);
        setIsRequesting(operation);
        setRequestError("");
        try {
            const response = await createCodingExecution({
                interviewId,
                problemId: request.problemId,
                operation,
                language: request.language,
                sourceCode: request.sourceCode,
                idempotencyKey: request.idempotencyKey
            });
            pendingRequestRef.current = null;
            setPendingRequest(null);
            const nextJobs = [
                { job: response.job, problemId: request.problemId },
                ...trackedJobs.filter(({ job }) => job.id !== response.job.id)
            ];
            storeTrackedJobs(nextJobs);
            setActivePanel(operation === "run" ? "results" : "feedback");
            setBottomTab(operation === "run" ? "results" : "submissions");
            if (isTerminalJob(response.job)) {
                try {
                    updateSession(await getCodingInterview(interviewId));
                } catch {
                    setNotice("Execution finished, but progress could not be refreshed. Use Refresh progress to retry.");
                }
            }
        } catch (error) {
            setRequestError(getAuthErrorMessage(error, "The execution request could not be sent."));
            setActivePanel("results");
        } finally {
            setIsRequesting(null);
        }
    }

    async function refreshJob(jobId: string) {
        try {
            const updated = await getCodingExecutionJob(interviewId, jobId);
            setTrackedJobs((existing) => existing.map((tracked) =>
                tracked.job.id === jobId ? { ...tracked, job: updated } : tracked
            ));
            setPollErrors((existing) => {
                const next = { ...existing };
                delete next[jobId];
                return next;
            });
            if (updated.status === "completed" || updated.status === "failed") {
                updateSession(await getCodingInterview(interviewId));
            }
        } catch (error) {
            setPollErrors((existing) => ({
                ...existing,
                [jobId]: getAuthErrorMessage(error, "Execution status could not be refreshed.")
            }));
        }
    }

    function handleResetCode() {
        if (!activeProblem || !language || !interview) return;
        if (!globalThis.confirm("Reset this draft to the problem's starter code? Your current edits will be replaced.")) return;
        const starterCode = activeProblem.starterCode[language] ?? "";
        setCode(starterCode);
        setDrafts((existing) => ({
            ...existing,
            [draftKey(interview.id, activeProblem.id, language)]: starterCode
        }));
        setNotice("Code reset to starter template.");
    }

    async function handleCopyCode() {
        try {
            await navigator.clipboard.writeText(code);
            setNotice("Code copied to clipboard.");
        } catch {
            setNotice("Clipboard access is unavailable in this browser.");
        }
    }

    function handleLogout() {
        logout();
        navigate("/login", { replace: true });
    }

    const progress = interview ? Math.min(100, Math.max(0, interview.progress.percentage)) : 0;
    const currentProblem = activeProblem;
    const selectedLanguage = language ?? interview?.language;
    const currentProblemNumber = Math.max(
        1,
        (interview ? interview.plan.plannedProblems.findIndex((planned) => planned.problemId === currentProblem?.id) : -1) + 1
    );
    const currentJobs = trackedJobs.filter(({ problemId }) => problemId === currentProblem?.id);
    const latestRun = currentJobs.find(({ job }) => job.operation === "run")?.job;
    const latestSubmit = currentJobs.find(({ job }) => job.operation === "submit")?.job;
    const evaluation: CodingEvaluation | null = latestSubmit?.evaluation ?? null;
    const activeJob = currentJobs.find(({ job }) => job.status === "queued" || job.status === "running");

    if (isLoading) {
        return (
            <main className="coding-workspace-page">
                <div className="coding-workspace-state" role="status" aria-live="polite">
                    <span className="coding-state__spinner" aria-hidden="true" />
                    <p>Restoring your coding interview…</p>
                </div>
            </main>
        );
    }

    if (loadError || !interview) {
        return (
            <main className="coding-workspace-page">
                <section className="coding-workspace-error" role="alert">
                    <p className="eyebrow">Session unavailable</p>
                    <h1>We couldn't open this workspace</h1>
                    <p>{loadError || "This coding interview could not be found."}</p>
                    <div className="coding-workspace-error__actions">
                        <button className="coding-secondary-button" type="button" onClick={() => void loadInterview()}>
                            Retry loading session
                        </button>
                        <Link className="coding-back-link" to="/coding-interview">Start another session</Link>
                    </div>
                </section>
            </main>
        );
    }

    return (
        <main className="coding-workspace-page">
            <header className="coding-ide-header">
                <Link className="brand" to="/dashboard">SkillSync AI</Link>
                <div className="coding-ide-session">
                    <span className="coding-ide-session__status"><i aria-hidden="true" /> {interview.status.replaceAll("_", " ")}</span>
                    <span className="coding-ide-session__name">{user?.name}</span>
                    <button className="coding-ide-sign-out" onClick={handleLogout} type="button">Sign out</button>
                </div>
            </header>

            <section className="coding-workspace-summary" aria-label="Interview progress">
                <Link className="coding-back-link" to="/coding-interview">← Setup</Link>
                <div className="coding-workspace-summary__session">
                    <span>CODING INTERVIEW</span>
                    <strong>{interview.topic.replaceAll("_", " ")}</strong>
                </div>
                <div className="coding-progress">
                    <div className="coding-progress__label">
                        <span>Session progress</span>
                        <strong>{interview.progress.terminalProblemCount} / {interview.progress.requiredProblemCount} problems</strong>
                    </div>
                    <progress aria-label="Session progress" value={progress} max="100" />
                </div>
                <span className="coding-workspace-summary__percent">{progress}%</span>
            </section>

            <nav className="coding-workspace-tabs" aria-label="Coding interview panels">
                {([
                    ["problem", "Problem"],
                    ["results", "Results"],
                    ["feedback", "AI feedback"],
                    ["progress", "Progress"]
                ] as const).map(([panel, label]) => (
                    <button
                        key={panel}
                        type="button"
                        aria-current={activePanel === panel ? "page" : undefined}
                        onClick={() => setActivePanel(panel)}
                    >{label}</button>
                ))}
            </nav>

            {interview.status === "completed" && (
                <section className="coding-interview-complete" role="status">
                    <div>
                        <strong>Coding interview completed</strong>
                        <span>Completion was confirmed by the backend. The coding report endpoint is not currently available.</span>
                    </div>
                </section>
            )}

            {currentProblem ? (
                <div className={`coding-ide-layout${isEditorExpanded ? " coding-ide-layout--expanded" : ""}`}>
                    {!isEditorExpanded && activePanel === "problem" && (
                        <aside className="coding-problem-panel" aria-label="Problem description">
                            <div className="coding-ide-panel-title">
                                <span>PROBLEM</span>
                                <span>{currentProblemNumber} / {interview.plan.plannedProblems.length}</span>
                            </div>
                            <div className="coding-problem-content">
                                <div className="coding-problem-heading">
                                    <h1>{currentProblem.title}</h1>
                                    <div className="coding-problem-tags">
                                        <span>{currentProblem.difficulty}</span>
                                        <span>{currentProblem.topic.replaceAll("_", " ")}</span>
                                    </div>
                                </div>
                                <section className="coding-problem-section">
                                    <h2>Problem</h2>
                                    <p className="coding-problem-description">{currentProblem.description}</p>
                                </section>
                                <section className="coding-problem-section">
                                    <h2>Constraints</h2>
                                    {currentProblem.constraints.length > 0 ? (
                                        <ul className="coding-constraint-list">
                                            {currentProblem.constraints.map((constraint, index) => <li key={`${index}-${constraint}`}>{constraint}</li>)}
                                        </ul>
                                    ) : <p className="coding-muted-text">No constraints were provided.</p>}
                                </section>
                                <section className="coding-problem-section">
                                    <h2>Sample examples</h2>
                                    {currentProblem.examples?.length ? (
                                        <div className="coding-example-list">
                                            {currentProblem.examples.map((example, index) => (
                                                <article className="coding-example" key={`${example.name ?? "sample"}-${index}`}>
                                                    <h3>{example.name || `Example ${index + 1}`}</h3>
                                                    <dl>
                                                        <div><dt>Input</dt><dd><pre>{example.input}</pre></dd></div>
                                                        <div><dt>Output</dt><dd><pre>{example.output}</pre></dd></div>
                                                    </dl>
                                                </article>
                                            ))}
                                        </div>
                                    ) : (
                                        <p className="coding-muted-text">Sample examples are not included in the available public problem metadata.</p>
                                    )}
                                </section>
                            </div>
                        </aside>
                    )}
                    {!isEditorExpanded && activePanel === "results" && (
                        <aside className="coding-insight-panel" aria-label="Execution results">
                            <div className="coding-ide-panel-title"><span>VERIFIED EXECUTION</span><span>DETERMINISTIC</span></div>
                            <div className="coding-insight-content">
                                {requestError && (
                                    <div className="coding-execution-error" role="alert">
                                        <p>{requestError}</p>
                                        {pendingRequest && (
                                            <button
                                                className="coding-secondary-button"
                                                type="button"
                                                onClick={() => void submitExecution(pendingRequest.operation, true)}
                                            >Retry same request</button>
                                        )}
                                    </div>
                                )}
                                {activeJob && (
                                    <div className="coding-job-status" role="status" aria-live="polite">
                                        <span className="coding-state__spinner" aria-hidden="true" />
                                        <div><strong>{activeJob.job.status === "queued" ? "Queued for execution" : "Running test cases"}</strong><span>Job status refreshes automatically.</span></div>
                                    </div>
                                )}
                                {currentJobs.filter(({ job }) => job.operation === "run" || job.operation === "submit").length === 0 && !requestError && (
                                    <div className="coding-result-empty">
                                        <span aria-hidden="true">&lt;/&gt;</span>
                                        <p>Run sample cases or submit your solution to see verified results.</p>
                                    </div>
                                )}
                                {([["run", latestRun], ["submit", latestSubmit]] as const).map(([operation, job]) => job && (
                                    <section className="coding-execution-card" key={operation} aria-label={`${operation === "run" ? "Run" : "Submit"} results`}>
                                        <header>
                                            <div>
                                                <span className="coding-execution-card__kind">{operation === "run" ? "RUN · SAMPLE CASES" : "SUBMIT · ALL CASES"}</span>
                                                <strong className={`coding-outcome coding-outcome--${job.result?.outcome ?? job.status}`}>
                                                    {isTerminalJob(job) ? outcomeLabel(job.result?.outcome) : job.status}
                                                </strong>
                                            </div>
                                            <span className="coding-execution-card__date">{new Date(job.createdAt).toLocaleTimeString()}</span>
                                        </header>
                                        {job.result ? (
                                            <>
                                                <div className="coding-result-stats">
                                                    <div><strong>{job.result.passedTestCount} / {job.result.totalTestCount}</strong><span>tests passed</span></div>
                                                    <div><strong>{job.result.executionTimeMs ?? "—"}<small>{job.result.executionTimeMs === null ? "" : " ms"}</small></strong><span>execution time</span></div>
                                                    <div><strong>{job.result.memoryUsedMb ?? "—"}<small>{job.result.memoryUsedMb === null ? "" : " MB"}</small></strong><span>peak memory</span></div>
                                                </div>
                                                {operation === "run" && job.result.tests.map((test, index) => (
                                                    <div className={`coding-test-row${test.passed ? " coding-test-row--passed" : " coding-test-row--failed"}`} key={`${index}-${test.displayName ?? "sample"}`}>
                                                        <span aria-hidden="true">{test.passed ? "✓" : "×"}</span>
                                                        <strong>{test.displayName || `Sample ${index + 1}`}</strong>
                                                        <span>{outcomeLabel(test.outcome)}</span>
                                                        <small>{test.executionTimeMs ?? "—"} ms</small>
                                                    </div>
                                                ))}
                                                {operation === "submit" && (
                                                    <div className="coding-hidden-summary">
                                                        <strong>Hidden test cases</strong>
                                                        <span>{job.result.hiddenPassedTestCount} passed of {job.result.hiddenTestCount}</span>
                                                        <small>Hidden inputs, expected outputs, and per-case details are not shown.</small>
                                                    </div>
                                                )}
                                                {(job.result.outcome === "infrastructure_error" || job.result.outcome === "time_limit_exceeded" || job.result.outcome === "memory_limit_exceeded") && (
                                                    <button
                                                        className="coding-secondary-button"
                                                        type="button"
                                                        disabled={isRequesting !== null}
                                                        onClick={() => void submitExecution(operation)}
                                                    >Retry execution</button>
                                                )}
                                            </>
                                        ) : (
                                            <p className="coding-muted-text">Execution results are not available yet.</p>
                                        )}
                                        {pollErrors[job.id] && (
                                            <div className="coding-execution-error" role="alert">
                                                <p>{pollErrors[job.id]}</p>
                                                <button className="coding-secondary-button" type="button" onClick={() => void refreshJob(job.id)}>Retry status check</button>
                                            </div>
                                        )}
                                    </section>
                                ))}
                                <p className="coding-verified-note">These results are produced by the isolated execution service and are authoritative for correctness.</p>
                            </div>
                        </aside>
                    )}
                    {!isEditorExpanded && activePanel === "feedback" && (
                        <aside className="coding-insight-panel" aria-label="AI coding feedback">
                            <div className="coding-ide-panel-title"><span>AI INTERVIEWER FEEDBACK</span><span>ADVISORY</span></div>
                            <div className="coding-insight-content">
                                {!latestSubmit ? (
                                    <div className="coding-result-empty"><p>AI feedback is available after a completed Submit evaluation.</p></div>
                                ) : latestSubmit.status === "queued" || latestSubmit.status === "running" ? (
                                    <div className="coding-job-status" role="status"><span className="coding-state__spinner" aria-hidden="true" /><div><strong>Evaluation pending</strong><span>Feedback will appear when the backend finishes evaluation.</span></div></div>
                                ) : evaluation ? (
                                    <>
                                        <div className="coding-advisory-banner"><strong>AI-generated advisory</strong><span>Verified outcome: {outcomeLabel(latestSubmit.result?.outcome)} · {evaluation.executionSummary.passedTestCount}/{evaluation.executionSummary.totalTestCount} tests</span><small>AI feedback cannot change the deterministic execution outcome.</small></div>
                                        <p className="coding-evaluation-summary">{evaluation.summary}</p>
                                        <FeedbackField title="Problem-solving approach" value={evaluation.problemSolvingApproach} />
                                        <FeedbackField title="Algorithm explanation" value={evaluation.algorithmExplanation} />
                                        <div className="coding-complexity-grid">
                                            <FeedbackField title="Time complexity" value={evaluation.timeComplexity} />
                                            <FeedbackField title="Space complexity" value={evaluation.spaceComplexity} />
                                        </div>
                                        <FeedbackField title="Code quality" value={evaluation.codeQuality} />
                                        <FeedbackList title="Optimization suggestions" items={evaluation.suggestions} />
                                        <FeedbackList title="Alternative approaches" items={evaluation.alternativeApproaches} />
                                        <FeedbackList title="Conceptual weaknesses" items={evaluation.conceptualWeaknesses} />
                                        <FeedbackField title="Interviewer feedback" value={evaluation.interviewerFeedback} />
                                        <FeedbackField title="Suggested follow-up topic" value={evaluation.suggestedFollowUpTopic} />
                                    </>
                                ) : latestSubmit.evaluationStatus === "unavailable" ? (
                                    <div className="coding-execution-error" role="status">
                                        <p>AI evaluation is temporarily unavailable. The verified execution result remains unchanged.</p>
                                        <button className="coding-secondary-button" type="button" onClick={() => void refreshJob(latestSubmit.id)}>Retry AI evaluation</button>
                                    </div>
                                ) : (
                                    <div className="coding-result-empty"><p>No AI evaluation is available for this execution outcome.</p></div>
                                )}
                            </div>
                        </aside>
                    )}
                    {!isEditorExpanded && activePanel === "progress" && (
                        <aside className="coding-insight-panel" aria-label="Coding interview progress">
                            <div className="coding-ide-panel-title"><span>SESSION PROGRESS</span><span>BACKEND CONFIRMED</span></div>
                            <div className="coding-insight-content coding-progress-content">
                                <div className="coding-progress-feature">
                                    <strong>{currentProblemNumber} <small>/ {interview.plan.plannedProblems.length}</small></strong>
                                    <span>Current problem</span>
                                    <b>{currentProblem.title}</b>
                                </div>
                                <div className="coding-progress-feature">
                                    <strong>{interview.progress.terminalProblemCount} <small>/ {interview.progress.requiredProblemCount}</small></strong>
                                    <span>Completed problems</span>
                                    <div className="coding-progress-track"><i style={{ width: `${progress}%` }} /></div>
                                </div>
                                <dl className="coding-progress-details">
                                    <div><dt>Backend session status</dt><dd>{interview.status.replaceAll("_", " ")}</dd></div>
                                    <div><dt>Current difficulty</dt><dd>{interview.currentDifficulty}</dd></div>
                                    <div><dt>Accepted problems</dt><dd>{interview.progress.passedProblemCount}</dd></div>
                                    <div><dt>Submissions tracked here</dt><dd>{trackedJobs.filter(({ job }) => job.operation === "submit").length}</dd></div>
                                    <div><dt>Next problem</dt><dd>{interview.status === "completed" ? "Session complete" : currentProblemNumber < interview.plan.plannedProblems.length ? "Awaiting backend progression" : "No additional planned problem"}</dd></div>
                                </dl>
                                <p className="coding-progress-note">Difficulty, next problem, and completion status are read from the backend. This client does not advance the session.</p>
                                <button className="coding-secondary-button" type="button" onClick={() => void loadInterview()}>Refresh progress</button>
                            </div>
                        </aside>
                    )}

                    <section className="coding-editor-panel" aria-label="Code editor">
                        <div className="coding-editor-toolbar">
                            <div className="coding-ide-panel-title">
                                <span>EDITOR</span>
                                <span className="coding-editor-file">{selectedLanguage ? `solution.${selectedLanguage === "cpp" ? "cpp" : selectedLanguage === "java" ? "java" : "py"}` : "solution"}</span>
                            </div>
                            <div className="coding-editor-controls">
                                <label className="coding-language-select">
                                    <span className="visually-hidden">Programming language</span>
                                    <span className="coding-language-pill" aria-label={`Session language ${selectedLanguage ? languageLabels[selectedLanguage] : ""}`}>
                                        {selectedLanguage ? languageLabels[selectedLanguage] : ""}
                                    </span>
                                </label>
                                <div className="coding-font-control" aria-label="Editor font size">
                                    <button
                                        aria-label="Decrease editor font size"
                                        type="button"
                                        disabled={fontSize <= MIN_FONT_SIZE}
                                        onClick={() => setFontSize((value) => Math.max(MIN_FONT_SIZE, value - 1))}
                                    >−</button>
                                    <span>{fontSize}px</span>
                                    <button
                                        aria-label="Increase editor font size"
                                        type="button"
                                        disabled={fontSize >= MAX_FONT_SIZE}
                                        onClick={() => setFontSize((value) => Math.min(MAX_FONT_SIZE, value + 1))}
                                    >+</button>
                                </div>
                                <button className="coding-editor-tool" type="button" onClick={handleCopyCode}>Copy</button>
                                <button className="coding-editor-tool" type="button" onClick={handleResetCode}>Reset</button>
                                <button
                                    className="coding-run-button"
                                    type="button"
                                    disabled={!interview || interview.status !== "in_progress" || !code.trim() || Boolean(activeJob) || isRequesting !== null}
                                    onClick={() => void submitExecution("run")}
                                >{isRequesting === "run" ? "Queueing…" : "Run"}</button>
                                <button
                                    className="coding-submit-button"
                                    type="button"
                                    disabled={!interview || interview.status !== "in_progress" || !code.trim() || Boolean(activeJob) || isRequesting !== null}
                                    onClick={() => void submitExecution("submit")}
                                >{isRequesting === "submit" ? "Submitting…" : "Submit"}</button>
                                <button
                                    className="coding-editor-tool coding-editor-tool--expand"
                                    type="button"
                                    aria-pressed={isEditorExpanded}
                                    onClick={() => setIsEditorExpanded((expanded) => !expanded)}
                                >
                                    {isEditorExpanded ? "Collapse" : "Expand"}
                                </button>
                            </div>
                        </div>
                        <div className="coding-monaco-container">
                            <Editor
                                aria-label="Source code editor"
                                height="100%"
                                language={selectedLanguage ? editorLanguages[selectedLanguage] : "plaintext"}
                                theme="vs-dark"
                                value={code}
                                onChange={handleCodeChange}
                                options={{
                                    automaticLayout: true,
                                    fontSize,
                                    minimap: { enabled: false },
                                    scrollBeyondLastLine: false,
                                    tabSize: 4,
                                    wordWrap: "on",
                                    padding: { top: 16, bottom: 16 }
                                }}
                            />
                        </div>
                        <p className="coding-editor-notice" aria-live="polite">{notice}</p>
                    </section>

                    <section className="coding-results-panel" aria-label="Execution results panel">
                        <div className="coding-results-tabs" role="tablist" aria-label="Workspace bottom panel">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={bottomTab === "results"}
                                onClick={() => setBottomTab("results")}
                            >Results</button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={bottomTab === "submissions"}
                                onClick={() => setBottomTab("submissions")}
                            >Submissions</button>
                        </div>
                        {bottomTab === "results" ? (
                            <div className="coding-results-placeholder" role="tabpanel">
                                {activeJob ? (
                                    <p role="status">{activeJob.job.status === "queued" ? "Queued…" : "Execution in progress…"}</p>
                                ) : latestRun?.result ? (
                                    <p>{outcomeLabel(latestRun.result.outcome)} · {latestRun.result.passedTestCount}/{latestRun.result.totalTestCount} sample tests passed</p>
                                ) : latestSubmit?.result ? (
                                    <p>Latest Submit: {outcomeLabel(latestSubmit.result.outcome)} · {latestSubmit.result.passedTestCount}/{latestSubmit.result.totalTestCount} total tests passed</p>
                                ) : (
                                    <><span className="coding-results-placeholder__icon" aria-hidden="true">⌁</span><p>Run results will appear here.</p></>
                                )}
                                <small>Run sample results and Submit outcomes remain separate.</small>
                            </div>
                        ) : (
                            <div className="coding-submission-list" role="tabpanel">
                                {currentJobs.filter(({ job }) => job.operation === "submit").length === 0
                                    ? <p>No Submit requests have been tracked for this problem.</p>
                                    : currentJobs.filter(({ job }) => job.operation === "submit").map(({ job }, index) => (
                                        <div className="coding-submission-row" key={job.id}>
                                            <span>Attempt {currentJobs.filter(({ job: item }) => item.operation === "submit").length - index}</span>
                                            <strong>{isTerminalJob(job) ? outcomeLabel(job.result?.outcome) : job.status}</strong>
                                            <span>{job.result ? `${job.result.passedTestCount}/${job.result.totalTestCount} tests` : "Results pending"}</span>
                                        </div>
                                    ))}
                            </div>
                        )}
                    </section>
                </div>
            ) : (
                <section className="coding-workspace-empty" role="status">
                    <h1>No problem is available for this session</h1>
                    <p>The session is accessible, but its current problem metadata is unavailable.</p>
                    <button className="coding-secondary-button" type="button" onClick={() => void loadInterview()}>
                        Retry loading problem
                    </button>
                </section>
            )}
        </main>
    );
}
