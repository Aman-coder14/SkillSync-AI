import Editor from "@monaco-editor/react";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getAuthErrorMessage } from "../services/auth";
import {
    createCodeReview,
    deleteCodeReview,
    getCodeReview,
    getCodeReviewHistory,
    type CodeReviewFinding,
    type CodeReviewLanguage,
    type CodeReviewMode,
    type CodeReviewRecord
} from "../services/codeReviews";
import "../monacoSetup";

const languageOptions: { value: CodeReviewLanguage; label: string; monaco: string }[] = [
    { value: "cpp", label: "C++", monaco: "cpp" },
    { value: "java", label: "Java", monaco: "java" },
    { value: "python", label: "Python", monaco: "python" },
    { value: "javascript", label: "JavaScript", monaco: "javascript" },
    { value: "typescript", label: "TypeScript", monaco: "typescript" }
];

const modeOptions: { value: CodeReviewMode; label: string; description: string }[] = [
    { value: "general", label: "General", description: "Balanced review of correctness, safety, and maintainability." },
    { value: "bugs", label: "Bugs", description: "Focus on logic errors, boundary conditions, and unexpected behavior." },
    { value: "security", label: "Security", description: "Focus on potential security issues for human verification." },
    { value: "performance", label: "Performance", description: "Focus on algorithmic and resource efficiency." },
    { value: "code_quality", label: "Code Quality", description: "Focus on clarity, structure, and maintainability." }
];

const MAX_SOURCE_BYTES = 50 * 1024;
const HISTORY_PAGE_SIZE = 20;
const extensions: Record<string, CodeReviewLanguage> = {
    ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".h": "cpp", ".hpp": "cpp",
    ".java": "java", ".py": "python",
    ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".ts": "typescript", ".tsx": "typescript", ".mts": "typescript", ".cts": "typescript"
};
const languageLabel: Record<CodeReviewLanguage, string> = {
    cpp: "C++",
    java: "Java",
    python: "Python",
    javascript: "JavaScript",
    typescript: "TypeScript"
};
const modeLabel: Record<CodeReviewMode, string> = {
    general: "General",
    bugs: "Bugs",
    security: "Security",
    performance: "Performance",
    code_quality: "Code Quality"
};

function Navigation({ signOut }: { signOut: () => void }) {
    return (
        <header className="code-review-header">
            <Link className="code-review-brand" to="/dashboard">SkillSync AI</Link>
            <nav aria-label="Code review navigation">
                <Link to="/code-review">New review</Link>
                <Link to="/code-review/history">Review history</Link>
                <button type="button" onClick={signOut}>Sign out</button>
            </nav>
        </header>
    );
}

function useReviewNavigation() {
    const { logout } = useAuth();
    return { signOut: () => { void logout(); } };
}

function ReviewPanel({ record }: { record: CodeReviewRecord }) {
    const { review } = record;
    const sections: { title: string; findings: CodeReviewFinding[] }[] = [
        { title: "Bugs and logic", findings: review.bugs },
        { title: "Security vulnerabilities", findings: review.securityVulnerabilities },
        { title: "Performance improvements", findings: review.performanceImprovements }
    ];

    return (
        <section className="code-review-result" aria-label="AI code review results">
            <div className="code-review-advisory" role="note">
                <strong>AI-generated advisory</strong>
                <span>{review.advisoryNotice}</span>
            </div>
            <section className="code-review-summary">
                <p className="eyebrow">Review summary</p>
                <p>{review.summary}</p>
            </section>
            <section className="code-review-complexity" aria-label="Complexity analysis">
                <div><span>Time complexity</span><strong>{review.complexity.time}</strong></div>
                <div><span>Space complexity</span><strong>{review.complexity.space}</strong></div>
                <p>{review.complexity.explanation}</p>
            </section>
            {sections.map(({ title, findings }) => (
                <section className="code-review-findings" key={title}>
                    <h2>{title}</h2>
                    {findings.length === 0
                        ? <p className="code-review-empty-note">No findings returned for this category.</p>
                        : findings.map((finding, index) => (
                            <article className="code-review-finding" key={`${finding.title}-${index}`}>
                                <div className="code-review-finding__heading">
                                    <h3>{finding.title}</h3>
                                    <span className={`code-review-severity code-review-severity--${finding.severity}`}>{finding.severity}</span>
                                </div>
                                <p>{finding.description}</p>
                                <p className="code-review-finding__meta">
                                    {finding.line === null ? "Location not specified" : `Line ${finding.line}`}
                                </p>
                                <p><strong>Suggested fix:</strong> {finding.suggestedFix}</p>
                                {finding.improvedSnippet && <pre className="code-review-snippet"><code>{finding.improvedSnippet}</code></pre>}
                            </article>
                        ))}
                </section>
            ))}
            <section className="code-review-list-section">
                <h2>Code quality</h2>
                {review.codeQuality.length
                    ? <ul>{review.codeQuality.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>
                    : <p className="code-review-empty-note">No specific code-quality observations returned.</p>}
            </section>
            <section className="code-review-list-section">
                <h2>Maintainability</h2>
                {review.maintainability.length
                    ? <ul>{review.maintainability.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>
                    : <p className="code-review-empty-note">No specific maintainability observations returned.</p>}
            </section>
            {review.improvedCode && (
                <section className="code-review-list-section">
                    <h2>Suggested improved code</h2>
                    <p className="code-review-empty-note">Suggested code is advisory and has not been run or verified.</p>
                    <pre className="code-review-snippet"><code>{review.improvedCode}</code></pre>
                </section>
            )}
        </section>
    );
}

export function CodeReviewWorkspacePage() {
    const navigate = useNavigate();
    const { signOut } = useReviewNavigation();
    const [language, setLanguage] = useState<CodeReviewLanguage>("typescript");
    const [reviewMode, setReviewMode] = useState<CodeReviewMode>("general");
    const [sourceCode, setSourceCode] = useState("");
    const [fileName, setFileName] = useState<string | undefined>();
    const [isReviewing, setIsReviewing] = useState(false);
    const [error, setError] = useState("");
    const selectedMode = modeOptions.find((option) => option.value === reviewMode)!;

    async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        if (file.size > MAX_SOURCE_BYTES) {
            setError("Choose a source file no larger than 50 KB.");
            return;
        }
        const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
        const fileLanguage = extensions[extension];
        if (!fileLanguage) {
            setError("Choose a C++, Java, Python, JavaScript, or TypeScript source file.");
            return;
        }
        try {
            const contents = await file.text();
            if (new TextEncoder().encode(contents).byteLength > MAX_SOURCE_BYTES) {
                setError("Choose a source file no larger than 50 KB.");
                return;
            }
            setSourceCode(contents);
            setFileName(file.name);
            setLanguage(fileLanguage);
            setError("");
        } catch {
            setError("The selected file could not be read.");
        }
    }

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (isReviewing) return;
        if (!sourceCode.trim()) {
            setError("Paste code or upload a source file to continue.");
            return;
        }
        if (new TextEncoder().encode(sourceCode).byteLength > MAX_SOURCE_BYTES) {
            setError("Source code must be no larger than 50 KB.");
            return;
        }
        setError("");
        setIsReviewing(true);
        try {
            const record = await createCodeReview({
                language,
                reviewMode,
                sourceCode,
                ...(fileName ? { fileName } : {})
            });
            navigate(`/code-review/${encodeURIComponent(record.id)}`);
        } catch (requestError) {
            setError(getAuthErrorMessage(requestError, "The review could not be completed. Your code is still available to retry."));
        } finally {
            setIsReviewing(false);
        }
    }

    return (
        <main className="code-review-page">
            <Navigation signOut={signOut} />
            <div className="code-review-layout">
                <section className="code-review-workspace">
                    <div className="code-review-title">
                        <div>
                            <p className="eyebrow">AI-assisted analysis</p>
                            <h1>Code review</h1>
                            <p>Get structured feedback on code quality, correctness, performance, and potential security concerns.</p>
                        </div>
                        <Link className="code-review-history-link" to="/code-review/history">View review history →</Link>
                    </div>
                    <form onSubmit={handleSubmit}>
                        <div className="code-review-options">
                            <label>
                                Language
                                <select value={language} onChange={(event) => {
                                    const nextLanguage = languageOptions.find((option) => option.value === event.target.value);
                                    if (nextLanguage) setLanguage(nextLanguage.value);
                                    if (fileName) setFileName(undefined);
                                }} disabled={isReviewing}>
                                    {languageOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                                </select>
                            </label>
                            <label>
                                Review mode
                                <select value={reviewMode} onChange={(event) => {
                                    const nextMode = modeOptions.find((option) => option.value === event.target.value);
                                    if (nextMode) setReviewMode(nextMode.value);
                                }} disabled={isReviewing}>
                                    {modeOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                                </select>
                            </label>
                            <label className="code-review-upload">
                                Upload source file
                                <input
                                    type="file"
                                    accept=".cpp,.cc,.cxx,.h,.hpp,.java,.py,.js,.jsx,.mjs,.cjs,.ts,.tsx,.mts,.cts"
                                    onChange={(event) => void handleUpload(event)}
                                    disabled={isReviewing}
                                />
                            </label>
                        </div>
                        <p className="code-review-mode-description">{selectedMode.description}</p>
                        {fileName && <p className="code-review-file-name" role="status">Loaded: {fileName}</p>}
                        <div className="code-review-editor">
                            <Editor
                                height="420px"
                                language={languageOptions.find((option) => option.value === language)?.monaco}
                                value={sourceCode}
                                onChange={(value) => setSourceCode(value ?? "")}
                                theme="vs-dark"
                                options={{
                                    minimap: { enabled: false },
                                    fontSize: 14,
                                    lineNumbers: "on",
                                    scrollBeyondLastLine: false,
                                    readOnly: isReviewing,
                                    wordWrap: "on",
                                    automaticLayout: true
                                }}
                            />
                        </div>
                        <div className="code-review-submit-row">
                            <span>{new TextEncoder().encode(sourceCode).byteLength.toLocaleString()} / 51,200 bytes</span>
                            <button className="auth-submit" type="submit" disabled={isReviewing || !sourceCode.trim()}>
                                {isReviewing ? "Reviewing code…" : "Review code"}
                            </button>
                        </div>
                        {error && <p className="form-message form-message--error" role="alert">{error}</p>}
                    </form>
                    <p className="code-review-privacy-note">Your code is sent to the configured AI provider for analysis and saved to your private review history. It is never executed.</p>
                </section>
            </div>
        </main>
    );
}

export function CodeReviewHistoryPage() {
    const { signOut } = useReviewNavigation();
    const [reviews, setReviews] = useState<CodeReviewRecord[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState("");
    const [offset, setOffset] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [deletingId, setDeletingId] = useState("");

    async function handleDelete(reviewId: string) {
        if (!window.confirm("Delete this code review and its saved source code?")) return;
        setDeletingId(reviewId);
        setError("");
        try {
            await deleteCodeReview(reviewId);
            await loadHistory(offset);
        } catch (requestError) {
            setError(getAuthErrorMessage(requestError, "This code review could not be deleted."));
        } finally {
            setDeletingId("");
        }
    }

    async function loadHistory(pageOffset: number) {
        setIsLoading(true);
        setError("");
        try {
            let result = await getCodeReviewHistory(HISTORY_PAGE_SIZE, pageOffset);
            if (result.reviews.length === 0 && pageOffset > 0) {
                const previousOffset = Math.max(0, pageOffset - HISTORY_PAGE_SIZE);
                setOffset(previousOffset);
                result = await getCodeReviewHistory(HISTORY_PAGE_SIZE, previousOffset);
            }
            setReviews(result.reviews);
            setHasMore(result.pagination.hasMore);
        } catch (requestError) {
            setError(getAuthErrorMessage(requestError, "Review history could not be loaded."));
        } finally {
            setIsLoading(false);
        }
    }

    useEffect(() => {
        let isCurrent = true;
        void (async () => {
            try {
                const result = await getCodeReviewHistory(HISTORY_PAGE_SIZE, 0);
                if (!isCurrent) return;
                setReviews(result.reviews);
                setHasMore(result.pagination.hasMore);
            } catch (requestError) {
                if (isCurrent) setError(getAuthErrorMessage(requestError, "Review history could not be loaded."));
            } finally {
                if (isCurrent) setIsLoading(false);
            }
        })();
        return () => { isCurrent = false; };
    }, []);

    return (
        <main className="code-review-page">
            <Navigation signOut={signOut} />
            <section className="code-review-history">
                <div className="code-review-title">
                    <div><p className="eyebrow">Your saved reviews</p><h1>Review history</h1></div>
                    <Link className="auth-submit" to="/code-review">New review</Link>
                </div>
                {isLoading ? <p className="code-review-loading" role="status">Loading your review history…</p> : error ? (
                    <div className="code-review-state">
                        <h2>History unavailable</h2><p>{error}</p>
                        <button type="button" onClick={() => void loadHistory(offset)}>Try again</button>
                    </div>
                ) : reviews.length === 0 ? (
                    <div className="code-review-state">
                        <h2>No reviews yet</h2><p>Your completed code reviews will appear here.</p>
                        <Link to="/code-review">Start a code review</Link>
                    </div>
                ) : (
                    <>
                        <div className="code-review-history-list">
                            {reviews.map((record) => (
                                <article className="code-review-history-card" key={record.id}>
                                    <Link className="code-review-history-card__link" to={`/code-review/${encodeURIComponent(record.id)}`}>
                                        <div><h2>{languageLabel[record.language]} · {modeLabel[record.reviewMode]}</h2><time>{new Date(record.createdAt).toLocaleString()}</time></div>
                                        <p>{record.review.summary}</p><span>View review →</span>
                                    </Link>
                                    <button
                                        className="code-review-delete-button"
                                        type="button"
                                        disabled={deletingId !== ""}
                                        onClick={() => void handleDelete(record.id)}
                                    >{deletingId === record.id ? "Deleting…" : "Delete"}</button>
                                </article>
                            ))}
                        </div>
                        <div className="code-review-pagination">
                            <button type="button" disabled={offset === 0 || isLoading} onClick={() => {
                                const next = Math.max(0, offset - HISTORY_PAGE_SIZE);
                                setOffset(next);
                                void loadHistory(next);
                            }}>Previous</button>
                            <span>Showing {offset + 1}–{offset + reviews.length}</span>
                            <button type="button" disabled={!hasMore || isLoading} onClick={() => {
                                const next = offset + HISTORY_PAGE_SIZE;
                                setOffset(next);
                                void loadHistory(next);
                            }}>Next</button>
                        </div>
                    </>
                )}
            </section>
        </main>
    );
}

export function CodeReviewDetailPage() {
    const { id = "" } = useParams<{ id: string }>();
    const { signOut } = useReviewNavigation();
    const [record, setRecord] = useState<CodeReviewRecord | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState("");
    const [isDeleting, setIsDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState("");
    const navigate = useNavigate();

    async function loadReview() {
        setIsLoading(true);
        setError("");
        try {
            setRecord(await getCodeReview(id));
        } catch (requestError) {
            setError(getAuthErrorMessage(requestError, "This code review could not be loaded."));
        } finally {
            setIsLoading(false);
        }

    }

    async function handleDelete() {
        if (!record || !window.confirm("Delete this code review and its saved source code?")) return;
        setIsDeleting(true);
        setDeleteError("");
        try {
            await deleteCodeReview(record.id);
            navigate("/code-review/history", { replace: true });
        } catch (requestError) {
            setDeleteError(getAuthErrorMessage(requestError, "This code review could not be deleted."));
        } finally {
            setIsDeleting(false);
        }
    }

    useEffect(() => {
        let isCurrent = true;
        void (async () => {
            try {
                const review = await getCodeReview(id);
                if (isCurrent) setRecord(review);
            } catch (requestError) {
                if (isCurrent) setError(getAuthErrorMessage(requestError, "This code review could not be loaded."));
            } finally {
                if (isCurrent) setIsLoading(false);
            }
        })();
        return () => { isCurrent = false; };
    }, [id]);

    return (
        <main className="code-review-page">
            <Navigation signOut={signOut} />
            <section className="code-review-detail">
                <div className="code-review-title">
                    <div><p className="eyebrow">Saved advisory feedback</p><h1>Code review</h1></div>
                    <div className="code-review-detail__actions">
                        <Link to="/code-review/history">← Review history</Link>
                        {record && <button className="code-review-delete-button" type="button" onClick={() => void handleDelete()} disabled={isDeleting}>
                            {isDeleting ? "Deleting…" : "Delete review"}
                        </button>}
                    </div>
                </div>
                {isLoading ? <p className="code-review-loading" role="status">Loading code review…</p> : error ? (
                    <div className="code-review-state">
                        <h2>Review unavailable</h2><p>{error}</p>
                        <button type="button" onClick={() => void loadReview()}>Try again</button>
                    </div>
                ) : record ? (
                    <>
                        {deleteError && <p className="form-message form-message--error" role="alert">{deleteError}</p>}
                        <div className="code-review-record-meta">
                            <span>{languageLabel[record.language]}</span><span>{modeLabel[record.reviewMode]}</span>
                            <time>{new Date(record.createdAt).toLocaleString()}</time>
                        </div>
                        <ReviewPanel record={record} />
                    </>
                ) : null}
            </section>
        </main>
    );
}
