import axios from "axios";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getInterviewReport, type InterviewReportResponse } from "../services/interviews";

type ReportErrorKind = "incomplete" | "unauthorized" | "not-found" | "generation" | "network" | "unknown";

function classifyReportError(error: unknown): { kind: ReportErrorKind; message: string } {
    if (!axios.isAxiosError<{ error?: string }>(error)) {
        return { kind: "unknown", message: "The final report could not be loaded. Please try again." };
    }

    const status = error.response?.status;
    if (status === 409) {
        return { kind: "incomplete", message: "This interview is not complete yet. Finish all planned topics before viewing its final report." };
    }
    if (status === 401 || status === 403) {
        return { kind: "unauthorized", message: "You are not authorized to view this interview report. Sign in with the account that owns this interview." };
    }
    if (status === 404) {
        return { kind: "not-found", message: "This interview report could not be found for your account." };
    }
    if (!error.response) {
        return { kind: "network", message: "We could not reach the server. Check your connection and try again." };
    }
    if (status && status >= 500) {
        return { kind: "generation", message: error.response.data?.error ?? "The final report could not be generated right now. Please try again." };
    }
    return {
        kind: "unknown",
        message: error.response.data?.error ?? "The final report could not be loaded. Please try again."
    };
}

function ReportList({ items, emptyMessage }: { items: string[]; emptyMessage: string }) {
    if (!items.length) return <p className="report-empty">{emptyMessage}</p>;
    return <ul className="report-list">{items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>;
}

function formatCompletionDate(value: string | null): string {
    if (!value) return "Unavailable";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Unavailable" : date.toLocaleString();
}

export function InterviewReportPage() {
    const { id } = useParams();
    const [retryCount, setRetryCount] = useState(0);
    const requestKey = JSON.stringify([id ?? null, retryCount]);
    const [requestResult, setRequestResult] = useState<{
        requestKey: string;
        reportData: InterviewReportResponse | null;
        error: { kind: ReportErrorKind; message: string } | null;
    } | null>(null);
    const currentResult = requestResult?.requestKey === requestKey ? requestResult : null;
    const loading = Boolean(id) && !currentResult;
    const reportData = currentResult?.reportData ?? null;
    const error = id
        ? currentResult?.error ?? null
        : { kind: "not-found" as const, message: "An interview ID is required to view a report." };

    useEffect(() => {
        let active = true;
        if (!id) return () => { active = false; };
        getInterviewReport(id)
            .then((result) => {
                if (active) setRequestResult({ requestKey, reportData: result, error: null });
            })
            .catch((requestError: unknown) => {
                if (active) {
                    setRequestResult({ requestKey, reportData: null, error: classifyReportError(requestError) });
                }
            });

        return () => { active = false; };
    }, [id, requestKey]);

    return (
        <main className="dashboard-page report-page">
            <header className="dashboard-header">
                <Link className="brand" to="/dashboard">SkillSync AI</Link>
                <Link className="report-back" to="/dashboard">Back to dashboard</Link>
            </header>
            <section className="dashboard-content report-content">
                <p className="eyebrow">Interview results</p>
                <h1>Final interview report</h1>

                {loading && (
                    <section className="report-state" aria-live="polite">
                        <span className="session-check__mark" aria-hidden="true" />
                        <p>Generating your final report…</p>
                    </section>
                )}

                {!loading && error && (
                    <section className="report-state report-state--error" role="alert">
                        <h2>
                            {error.kind === "incomplete" ? "Interview incomplete"
                                : error.kind === "unauthorized" ? "Access denied"
                                    : error.kind === "not-found" ? "Report not found"
                                        : error.kind === "network" ? "Connection problem"
                                            : error.kind === "generation" ? "Report unavailable"
                                                : "Unable to load report"}
                        </h2>
                        <p>{error.message}</p>
                        <div className="report-state__actions">
                            <Link className="auth-submit report-action" to="/dashboard">Back to dashboard</Link>
                            {error.kind === "unauthorized" && <Link className="report-action report-action--secondary" to="/login">Sign in</Link>}
                            {(error.kind === "network" || error.kind === "generation" || error.kind === "unknown") && (
                                <button className="sign-out" type="button" onClick={() => setRetryCount((count) => count + 1)}>Try again</button>
                            )}
                        </div>
                    </section>
                )}

                {!loading && reportData && (
                    <>
                        <section className="report-overview" aria-label="Interview overview">
                            <div>
                                <span className={`report-status report-status--${reportData.interview.status.replace(/[^a-z0-9-]/gi, "-").toLowerCase()}`}>
                                    {reportData.interview.status.replaceAll("_", " ")}
                                </span>
                                <p className="report-completed">Completed {formatCompletionDate(reportData.interview.completed_at)}</p>
                            </div>
                            <div className="report-score" aria-label={`Overall score ${reportData.report.overallScore} out of 100`}>
                                <span>Overall score</span>
                                <strong>{reportData.report.overallScore}<small>/100</small></strong>
                            </div>
                        </section>

                        <section className="report-section report-summary">
                            <p className="eyebrow">Summary</p>
                            <p>{reportData.report.overallSummary}</p>
                        </section>

                        <section className="report-section report-verdict">
                            <p className="eyebrow">Final verdict</p>
                            <p>{reportData.report.finalVerdict}</p>
                        </section>

                        <section className="report-section" aria-labelledby="report-topics-heading">
                            <h2 id="report-topics-heading">Topic performance</h2>
                            {reportData.report.topicPerformance.length ? (
                                <div className="report-topic-grid">
                                    {reportData.report.topicPerformance.map((topic, index) => (
                                        <article className="report-topic" key={`${topic.topic}-${index}`}>
                                            <div className="report-topic__heading">
                                                <h3>{topic.topic}</h3>
                                                <strong>{topic.score}<small>/100</small></strong>
                                            </div>
                                            <div className="report-topic__lists">
                                                <section>
                                                    <h4>Strengths</h4>
                                                    <ReportList items={topic.strengths} emptyMessage="None identified" />
                                                </section>
                                                <section>
                                                    <h4>Weaknesses</h4>
                                                    <ReportList items={topic.weaknesses} emptyMessage="None identified" />
                                                </section>
                                            </div>
                                        </article>
                                    ))}
                                </div>
                            ) : <p className="report-empty">No topic performance was included in this report.</p>}
                        </section>

                        <div className="report-detail-grid">
                            <section className="report-section">
                                <h2>Strengths</h2>
                                <ReportList items={reportData.report.strengths} emptyMessage="No strengths were recorded." />
                            </section>
                            <section className="report-section">
                                <h2>Weaknesses</h2>
                                <ReportList items={reportData.report.weaknesses} emptyMessage="No weaknesses were recorded." />
                            </section>
                        </div>

                        <section className="report-section">
                            <h2>Evidence</h2>
                            <ReportList items={reportData.report.evidence} emptyMessage="No supporting evidence was recorded." />
                        </section>

                        <section className="report-section" aria-labelledby="report-claims-heading">
                            <h2 id="report-claims-heading">Resume-claim verification</h2>
                            {reportData.report.claimVerification.length ? (
                                <ul className="report-claims">
                                    {reportData.report.claimVerification.map((claim, index) => (
                                        <li key={`${claim.claim}-${index}`}>
                                            <span className={`claim-status claim-status--${claim.status}`}>{claim.status}</span>
                                            <strong>{claim.claim}</strong>
                                            <p>{claim.evidence}</p>
                                        </li>
                                    ))}
                                </ul>
                            ) : <p className="report-empty">No resume claims were investigated.</p>}
                        </section>

                        <section className="report-section">
                            <h2>Recommendations</h2>
                            <ReportList items={reportData.report.recommendations} emptyMessage="No additional recommendations." />
                        </section>
                    </>
                )}
            </section>
        </main>
    );
}
