import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { InterviewReportPage } from "./pages/InterviewReportPage";
import { VideoInterviewPage } from "./pages/VideoInterviewPage";
import { CodingInterviewPage } from "./pages/CodingInterviewPage";

const CodeReviewWorkspacePage = lazy(() =>
    import("./pages/CodeReviewPage").then((module) => ({ default: module.CodeReviewWorkspacePage }))
);
const CodeReviewHistoryPage = lazy(() =>
    import("./pages/CodeReviewPage").then((module) => ({ default: module.CodeReviewHistoryPage }))
);
const CodeReviewDetailPage = lazy(() =>
    import("./pages/CodeReviewPage").then((module) => ({ default: module.CodeReviewDetailPage }))
);

function CodeReviewFallback() {
    return <main className="coding-workspace-state" role="status">Loading code review…</main>;
}

function SessionCheck() {
    return (
        <main className="session-check" aria-live="polite">
            <span className="session-check__mark" aria-hidden="true" />
            <p>Checking your session...</p>
        </main>
    );
}

function ProtectedRoute({ children }: { children: ReactNode }) {
    const { status } = useAuth();

    if (status === "loading") {
        return <SessionCheck />;
    }
    if (status !== "authenticated") {
        return <Navigate to="/login" replace />;
    }
    return children;
}

function GuestRoute({ children }: { children: ReactNode }) {
    const { status } = useAuth();

    if (status === "loading") {
        return <SessionCheck />;
    }
    if (status === "authenticated") {
        return <Navigate to="/dashboard" replace />;
    }
    return children;
}

function HomeRedirect() {
    const { status } = useAuth();
    if (status === "loading") {
        return <SessionCheck />;
    }
    return <Navigate to={status === "authenticated" ? "/dashboard" : "/login"} replace />;
}

function App() {
    return (
        <Routes>
            <Route path="/" element={<HomeRedirect />} />
            <Route path="/login" element={<GuestRoute><LoginPage /></GuestRoute>} />
            <Route path="/register" element={<GuestRoute><RegisterPage /></GuestRoute>} />
            <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
            <Route path="/video-interview" element={<ProtectedRoute><VideoInterviewPage /></ProtectedRoute>} />
            <Route path="/coding-interview" element={<ProtectedRoute><CodingInterviewPage /></ProtectedRoute>} />
            <Route path="/coding-interview/:id" element={<ProtectedRoute><CodingInterviewPage /></ProtectedRoute>} />
            <Route path="/code-review" element={<ProtectedRoute><Suspense fallback={<CodeReviewFallback />}><CodeReviewWorkspacePage /></Suspense></ProtectedRoute>} />
            <Route path="/code-review/history" element={<ProtectedRoute><Suspense fallback={<CodeReviewFallback />}><CodeReviewHistoryPage /></Suspense></ProtectedRoute>} />
            <Route path="/code-review/:id" element={<ProtectedRoute><Suspense fallback={<CodeReviewFallback />}><CodeReviewDetailPage /></Suspense></ProtectedRoute>} />
            <Route path="/interviews/:id/report" element={<ProtectedRoute><InterviewReportPage /></ProtectedRoute>} />
            <Route path="*" element={<HomeRedirect />} />
        </Routes>
    );
}

export default App;
