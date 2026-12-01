import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getAuthErrorMessage } from "../services/auth";
import {
    createCodingInterview,
    listCodingProblems,
    type CodingLanguage,
    type CodingProblemOption,
    type CodingTopicDifficulty
} from "../services/codingInterviews";

const difficulties: readonly CodingTopicDifficulty[] = ["introductory", "intermediate", "advanced"];
const languageLabels: Record<CodingLanguage, string> = {
    cpp: "C++",
    java: "Java",
    python: "Python"
};
const languages: readonly CodingLanguage[] = ["cpp", "java", "python"];
const CodingInterviewWorkspace = lazy(() =>
    import("./CodingInterviewWorkspace").then((module) => ({ default: module.CodingInterviewWorkspace }))
);

interface PendingCreation {
    idempotencyKey: string;
    payload: { topic: string; difficulty: CodingTopicDifficulty; language: CodingLanguage };
}

function createIdempotencyKey(): string {
    const randomBytes = new Uint8Array(24);
    globalThis.crypto.getRandomValues(randomBytes);
    return Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function getAvailableTopics(problems: CodingProblemOption[], language: CodingLanguage): string[] {
    return [...new Set(
        problems
            .filter((problem) => problem.supportedLanguages.includes(language))
            .map((problem) => problem.topic)
    )].sort((left, right) => left.localeCompare(right));
}

function getAvailableDifficulties(
    problems: CodingProblemOption[],
    topic: string,
    language: CodingLanguage
): CodingTopicDifficulty[] {
    return difficulties.filter((difficulty) =>
        problems.some((problem) =>
            problem.topic === topic &&
            problem.difficulty === difficulty &&
            problem.supportedLanguages.includes(language)
        )
    );
}

export function CodingInterviewPage() {
    const { id } = useParams<{ id: string }>();
    return id
        ? (
            <Suspense fallback={<div className="coding-workspace-state" role="status">Loading code editor…</div>}>
                <CodingInterviewWorkspace interviewId={id} />
            </Suspense>
        )
        : <CodingInterviewSetupPage />;
}

function CodingInterviewSetupPage() {
    const { user, logout } = useAuth();
    const navigate = useNavigate();
    const [problems, setProblems] = useState<CodingProblemOption[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [topic, setTopic] = useState("");
    const [difficulty, setDifficulty] = useState<CodingTopicDifficulty>("introductory");
    const [language, setLanguage] = useState<CodingLanguage>("python");
    const [isCreating, setIsCreating] = useState(false);
    const [createError, setCreateError] = useState("");
    const [pendingCreation, setPendingCreation] = useState<PendingCreation | null>(null);

    async function loadProblems() {
        setIsLoading(true);
        setLoadError("");
        try {
            const availableProblems = await listCodingProblems();
            setProblems(availableProblems);
            const topics = getAvailableTopics(availableProblems, language);
            const nextTopic = topics.includes(topic) ? topic : topics[0] ?? "";
            const topicDifficulties = getAvailableDifficulties(availableProblems, nextTopic, language);
            setTopic(nextTopic);
            setDifficulty(topicDifficulties.includes(difficulty) ? difficulty : topicDifficulties[0] ?? "introductory");
        } catch (error) {
            setLoadError(getAuthErrorMessage(error, "Coding problems could not be loaded. Please try again."));
        } finally {
            setIsLoading(false);
        }
    }

    useEffect(() => {
        void loadProblems();
        // Initial data load only; changing selectors filters the loaded catalog locally.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const topics = useMemo(() => getAvailableTopics(problems, language), [problems, language]);
    const availableDifficulties = useMemo(
        () => getAvailableDifficulties(problems, topic, language),
        [problems, topic, language]
    );
    const matchingProblems = useMemo(
        () => problems.filter((problem) =>
            problem.topic === topic &&
            problem.difficulty === difficulty &&
            problem.supportedLanguages.includes(language)
        ),
        [problems, topic, difficulty, language]
    );

    function clearPendingCreation() {
        setPendingCreation(null);
        setCreateError("");
    }

    function handleTopicChange(value: string) {
        setTopic(value);
        const nextDifficulties = getAvailableDifficulties(problems, value, language);
        if (!nextDifficulties.includes(difficulty)) setDifficulty(nextDifficulties[0] ?? "introductory");
        clearPendingCreation();
    }

    function handleLanguageChange(value: CodingLanguage) {
        setLanguage(value);
        const nextTopics = getAvailableTopics(problems, value);
        const nextTopic = nextTopics.includes(topic) ? topic : nextTopics[0] ?? "";
        const nextDifficulties = getAvailableDifficulties(problems, nextTopic, value);
        setTopic(nextTopic);
        setDifficulty(nextDifficulties.includes(difficulty) ? difficulty : nextDifficulties[0] ?? "introductory");
        clearPendingCreation();
    }

    async function handleStartInterview(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!topic || !availableDifficulties.includes(difficulty) || matchingProblems.length === 0) {
            setCreateError("Choose a topic, difficulty, and language with an available problem.");
            return;
        }

        const payload = { topic, difficulty, language };
        const pending = pendingCreation?.payload.topic === payload.topic &&
            pendingCreation.payload.difficulty === payload.difficulty &&
            pendingCreation.payload.language === payload.language
            ? pendingCreation
            : { idempotencyKey: createIdempotencyKey(), payload };
        setPendingCreation(pending);
        setIsCreating(true);
        setCreateError("");
        try {
            const result = await createCodingInterview(payload, pending.idempotencyKey);
            navigate(`/coding-interview/${encodeURIComponent(result.interview.id)}`);
            setPendingCreation(null);
        } catch (error) {
            setCreateError(getAuthErrorMessage(error, "Coding interview could not be started. Retry to safely reuse this request."));
        } finally {
            setIsCreating(false);
        }
    }

    function handleLogout() {
        logout();
        navigate("/login", { replace: true });
    }

    return (
        <main className="coding-interview-page">
            <header className="dashboard-header coding-interview-header">
                <Link className="brand" to="/dashboard">SkillSync AI</Link>
                <div className="coding-interview-header__actions">
                    <span>{user?.name}</span>
                    <button className="sign-out" onClick={handleLogout} type="button">Sign out</button>
                </div>
            </header>

            <section className="coding-interview-content" aria-labelledby="coding-interview-title">
                <Link className="coding-back-link" to="/dashboard">← Back to dashboard</Link>
                <div className="coding-interview-intro">
                    <p className="eyebrow">Coding &amp; DSA practice</p>
                    <h1 id="coding-interview-title">Set up your coding interview</h1>
                    <p>Choose a focus and language. Your session includes three curated problems with bounded difficulty progression.</p>
                </div>

                {isLoading ? (
                    <div className="coding-state" role="status" aria-live="polite">
                        <span className="coding-state__spinner" aria-hidden="true" />
                        <p>Loading available topics…</p>
                    </div>
                ) : loadError ? (
                    <div className="coding-notice coding-notice--error" role="alert">
                        <p>{loadError}</p>
                        <button className="coding-secondary-button" type="button" onClick={() => void loadProblems()}>
                            Retry loading topics
                        </button>
                    </div>
                ) : problems.length === 0 ? (
                    <div className="coding-empty-state" role="status">
                        <span className="coding-empty-state__icon" aria-hidden="true">&lt;/&gt;</span>
                        <h2>Problem bank is being prepared</h2>
                        <p>There are no coding problems available yet. Please check back soon.</p>
                        <button className="coding-secondary-button" type="button" onClick={() => void loadProblems()}>
                            Check again
                        </button>
                    </div>
                ) : (
                    <div className="coding-setup-grid">
                        <section className="coding-setup-card" aria-labelledby="coding-setup-heading">
                            <div className="coding-setup-card__heading">
                                <span className="coding-setup-card__step" aria-hidden="true">01</span>
                                <div>
                                    <h2 id="coding-setup-heading">Interview setup</h2>
                                    <p>Tailor the session to your practice goals.</p>
                                </div>
                            </div>
                            <form className="coding-setup-form" onSubmit={(event) => void handleStartInterview(event)}>
                                <div className="form-field">
                                    <label htmlFor="coding-topic">Topic</label>
                                    <select
                                        id="coding-topic"
                                        value={topic}
                                        onChange={(event) => handleTopicChange(event.target.value)}
                                        disabled={isCreating || topics.length === 0}
                                        required
                                    >
                                        {topics.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
                                    </select>
                                    <span className="field-hint">Select a data structure or algorithm area.</span>
                                </div>
                                <div className="form-field">
                                    <label htmlFor="coding-difficulty">Starting difficulty</label>
                                    <select
                                        id="coding-difficulty"
                                        value={difficulty}
                                        onChange={(event) => {
                                            setDifficulty(event.target.value as CodingTopicDifficulty);
                                            clearPendingCreation();
                                        }}
                                        disabled={isCreating || availableDifficulties.length === 0}
                                        required
                                    >
                                        {availableDifficulties.map((item) => (
                                            <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>
                                        ))}
                                    </select>
                                    <span className="field-hint">Difficulty can adapt based on verified submissions.</span>
                                </div>
                                <fieldset className="coding-language-fieldset" disabled={isCreating}>
                                    <legend>Programming language</legend>
                                    <div className="coding-language-options">
                                        {languages.map((item) => (
                                            <label
                                                className={`coding-language-option${language === item ? " coding-language-option--selected" : ""}`}
                                                key={item}
                                            >
                                                <input
                                                    aria-label={languageLabels[item]}
                                                    type="radio"
                                                    name="coding-language"
                                                    value={item}
                                                    checked={language === item}
                                                    onChange={() => handleLanguageChange(item)}
                                                />
                                                <span className="coding-language-option__symbol" aria-hidden="true">
                                                    {item === "cpp" ? "C++" : item === "java" ? "J" : "Py"}
                                                </span>
                                                <span>{languageLabels[item]}</span>
                                            </label>
                                        ))}
                                    </div>
                                </fieldset>

                                {createError && (
                                    <div className="coding-notice coding-notice--error" role="alert">
                                        <p>{createError}</p>
                                        {pendingCreation && (
                                            <p className="coding-notice__hint">Retry uses the same request key. Changing any selection starts a new request.</p>
                                        )}
                                    </div>
                                )}

                                <button
                                    className="coding-start-button"
                                    type="submit"
                                    disabled={isCreating || !topics.length || !availableDifficulties.includes(difficulty) || matchingProblems.length === 0}
                                >
                                    {isCreating ? (
                                        <>
                                            <span className="coding-start-button__spinner" aria-hidden="true" />
                                            Starting session…
                                        </>
                                    ) : pendingCreation && createError ? (
                                        "Retry start request"
                                    ) : (
                                        <>Start Coding Interview <span aria-hidden="true">→</span></>
                                    )}
                                </button>
                            </form>
                        </section>

                        <aside className="coding-session-preview" aria-labelledby="coding-preview-heading">
                            <div className="coding-session-preview__topline">
                                <span className="coding-session-preview__icon" aria-hidden="true">&lt;/&gt;</span>
                                <span className="coding-session-preview__label">SESSION PREVIEW</span>
                            </div>
                            <h2 id="coding-preview-heading">{topic ? topic.replaceAll("_", " ") : "Choose a topic"}</h2>
                            <div className="coding-session-preview__badges">
                                <span>{difficulty}</span>
                                <span>{languageLabels[language]}</span>
                            </div>
                            <div className="coding-session-preview__divider" />
                            <h3>What to expect</h3>
                            <ul>
                                <li><span aria-hidden="true">01</span><div><strong>Three curated problems</strong><small>Selected from the active problem bank</small></div></li>
                                <li><span aria-hidden="true">02</span><div><strong>Adaptive difficulty</strong><small>Progress responds to verified results</small></div></li>
                                <li><span aria-hidden="true">03</span><div><strong>Private execution</strong><small>Hidden test details remain protected</small></div></li>
                            </ul>
                            <p className="coding-session-preview__availability" role="status">
                                <span aria-hidden="true" /> {matchingProblems.length} matching starting problem{matchingProblems.length === 1 ? "" : "s"} available
                            </p>
                        </aside>
                    </div>
                )}

            </section>
        </main>
    );
}
