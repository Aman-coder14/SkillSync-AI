import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useSpeechRecognition } from "../hooks/useSpeechRecognition";
import { useTextToSpeech } from "../hooks/useTextToSpeech";
import { getAuthErrorMessage } from "../services/auth";
import { listJobs, type SavedJob } from "../services/jobs";
import { createInterview, getNextQuestion, submitInterviewAnswer, type AnswerEvaluation, type InterviewQuestion, type InterviewRecord } from "../services/interviews";
import { listResumes, type ResumeOption } from "../services/resumes";

type DeviceStatus = "requesting" | "active" | "off" | "error";
type SessionStatus = "ready" | "active" | "paused" | "reconnecting" | "completed" | "ended";
const VIDEO_INTERVIEW_SESSION_KEY = "skillsync.videoInterviewId";
const INTERVIEW_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getStoredInterviewId(): string | null {
    try {
        const id = window.sessionStorage.getItem(VIDEO_INTERVIEW_SESSION_KEY);
        if (id && INTERVIEW_ID_PATTERN.test(id)) return id;
        if (id) window.sessionStorage.removeItem(VIDEO_INTERVIEW_SESSION_KEY);
    } catch {
        return null;
    }
    return null;
}

function storeInterviewId(id: string): boolean {
    try {
        window.sessionStorage.setItem(VIDEO_INTERVIEW_SESSION_KEY, id);
        return true;
    } catch {
        return false;
    }
}

function clearStoredInterviewId(): boolean {
    try {
        window.sessionStorage.removeItem(VIDEO_INTERVIEW_SESSION_KEY);
        return true;
    } catch {
        return false;
    }
}

function isAlreadyCompletedResponse(error: unknown): boolean {
    if (typeof error !== "object" || error === null || !("response" in error)) return false;
    const response = error.response;
    if (typeof response !== "object" || response === null || !("status" in response) || response.status !== 409) return false;
    if (!("data" in response) || typeof response.data !== "object" || response.data === null || !("error" in response.data)) return false;
    return typeof response.data.error === "string" && response.data.error.toLowerCase().includes("already complete");
}

function getDeviceErrorMessage(error: unknown, device: "camera" | "microphone"): string {
    const errorName = error && typeof error === "object" && "name" in error && typeof error.name === "string"
        ? error.name
        : "";

    if (errorName === "NotAllowedError" || errorName === "PermissionDeniedError" || errorName === "SecurityError") {
        return `Permission to use your ${device} was denied. Allow access in your browser settings, then try again.`;
    }
    if (errorName === "NotFoundError" || errorName === "DevicesNotFoundError") {
        return `No ${device} was found. Connect a ${device} and try again.`;
    }
    if (errorName === "NotReadableError" || errorName === "TrackStartError") {
        return `Your ${device} could not start. It may already be in use by another application.`;
    }
    return `The ${device} could not be started. Check your device and browser permissions, then try again.`;
}

function mediaDevicesAvailable(): boolean {
    return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

function getUnsupportedDeviceMessage(device: "camera" | "microphone"): string {
    return `${device === "camera" ? "Camera" : "Microphone"} access is not supported by this browser or connection. Use a current browser over HTTPS or localhost.`;
}

async function getInterviewOptions(): Promise<[ResumeOption[], SavedJob[]]> {
    return Promise.all([listResumes(), listJobs()]);
}

export function VideoInterviewPage() {
    const navigate = useNavigate();
    const [storedInterviewId] = useState(getStoredInterviewId);
    const [resumes, setResumes] = useState<ResumeOption[]>([]);
    const [jobs, setJobs] = useState<SavedJob[]>([]);
    const [selectedResumeId, setSelectedResumeId] = useState("");
    const [selectedJobId, setSelectedJobId] = useState("");
    const [areOptionsLoading, setAreOptionsLoading] = useState(true);
    const [optionsError, setOptionsError] = useState<string | null>(null);
    const [isStartingInterview, setIsStartingInterview] = useState(false);
    const [interviewNotice, setInterviewNotice] = useState<{ type: "error" | "success"; text: string } | null>(null);
    const [activeInterviewId, setActiveInterviewId] = useState<string | null>(storedInterviewId);
    const [sessionStatus, setSessionStatus] = useState<SessionStatus>(() => storedInterviewId ? "reconnecting" : "ready");
    const [activeInterview, setActiveInterview] = useState<InterviewRecord | null>(null);
    const [currentQuestion, setCurrentQuestion] = useState<InterviewQuestion | null>(null);
    const [answerText, setAnswerText] = useState("");
    const [evaluation, setEvaluation] = useState<AnswerEvaluation | null>(null);
    const [isSubmittingAnswer, setIsSubmittingAnswer] = useState(false);
    const [isLoadingQuestion, setIsLoadingQuestion] = useState(false);
    const [answerNotice, setAnswerNotice] = useState<string | null>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const cameraStreamRef = useRef<MediaStream | null>(null);
    const microphoneStreamRef = useRef<MediaStream | null>(null);
    const cameraRequestRef = useRef(0);
    const microphoneRequestRef = useRef(0);
    const mountedRef = useRef(false);
    const interviewStartRef = useRef(false);
    const questionRequestRef = useRef(false);
    const answerSubmissionRef = useRef(false);
    const restoreStartedRef = useRef(false);
    const transcriptBaseRef = useRef("");
    const speech = useSpeechRecognition();
    const questionAudio = useTextToSpeech();
    const { clearTranscript: clearSpeechTranscript, startListening: startSpeechRecognition } = speech;
    const { stopListening: stopSpeechRecognition } = speech;
    const { speak: speakQuestion, stop: stopQuestionAudio } = questionAudio;
    const [cameraStatus, setCameraStatus] = useState<DeviceStatus>(() => mediaDevicesAvailable() ? "requesting" : "error");
    const [cameraMessage, setCameraMessage] = useState<string | null>(() => mediaDevicesAvailable() ? null : getUnsupportedDeviceMessage("camera"));
    const [microphoneStatus, setMicrophoneStatus] = useState<DeviceStatus>("off");
    const [microphoneMessage, setMicrophoneMessage] = useState<string | null>(null);
    const parsedResumes = resumes.filter((resume) => resume.is_parsed);
    const analyzedJobs = jobs.filter((job) => Boolean(job.parsed_data));

    function stopAllMediaDevices() {
        cameraRequestRef.current += 1;
        microphoneRequestRef.current += 1;
        cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
        microphoneStreamRef.current?.getTracks().forEach((track) => track.stop());
        cameraStreamRef.current = null;
        microphoneStreamRef.current = null;
        if (videoRef.current) videoRef.current.srcObject = null;
        setCameraStatus("off");
        setMicrophoneStatus("off");
        setCameraMessage(null);
        setMicrophoneMessage(null);
    }

    useEffect(() => {
        if (!speech.transcript) return;
        const separator = transcriptBaseRef.current && !/\s$/.test(transcriptBaseRef.current) ? " " : "";
        setAnswerText(`${transcriptBaseRef.current}${separator}${speech.transcript}`);
    }, [speech.transcript]);

    const loadInterviewOptions = useCallback(async () => {
        setAreOptionsLoading(true);
        setOptionsError(null);
        try {
            const [resumeOptions, jobOptions] = await getInterviewOptions();
            setResumes(resumeOptions);
            setJobs(jobOptions);
            setSelectedResumeId((current) => current && resumeOptions.some((resume) => resume.id === current && resume.is_parsed)
                ? current
                : resumeOptions.find((resume) => resume.is_parsed)?.id ?? "");
            setSelectedJobId((current) => current && jobOptions.some((job) => job.id === current && Boolean(job.parsed_data))
                ? current
                : jobOptions.find((job) => Boolean(job.parsed_data))?.id ?? "");
        } catch (error) {
            setOptionsError(getAuthErrorMessage(error, "Saved resumes and analyzed jobs could not be loaded."));
        } finally {
            setAreOptionsLoading(false);
        }
    }, []);

    useEffect(() => {
        let isMounted = true;
        getInterviewOptions().then(([resumeOptions, jobOptions]) => {
            if (!isMounted) return;
            setResumes(resumeOptions);
            setJobs(jobOptions);
            setSelectedResumeId(resumeOptions.find((resume) => resume.is_parsed)?.id ?? "");
            setSelectedJobId(jobOptions.find((job) => Boolean(job.parsed_data))?.id ?? "");
        }).catch((error: unknown) => {
            if (isMounted) setOptionsError(getAuthErrorMessage(error, "Saved resumes and analyzed jobs could not be loaded."));
        }).finally(() => {
            if (isMounted) setAreOptionsLoading(false);
        });
        return () => { isMounted = false; };
    }, []);

    const presentQuestion = useCallback((question: InterviewQuestion, shouldSpeak = true) => {
        stopSpeechRecognition(true);
        clearSpeechTranscript();
        transcriptBaseRef.current = "";
        setAnswerText("");
        setCurrentQuestion(question);
        answerSubmissionRef.current = false;
        if (shouldSpeak) speakQuestion(question.questionText);
    }, [clearSpeechTranscript, speakQuestion, stopSpeechRecognition]);

    const loadNextQuestion = useCallback(async (interviewId: string): Promise<void> => {
        if (questionRequestRef.current) return;
        questionRequestRef.current = true;
        setIsLoadingQuestion(true);
        setSessionStatus("reconnecting");
        setInterviewNotice(null);
        try {
            const nextTurn = await getNextQuestion(interviewId);
            const shouldResume = document.visibilityState !== "hidden";
            setActiveInterview((current) => current
                ? { ...current, interview_state: nextTurn.state }
                : { id: interviewId, status: "in_progress", interview_state: nextTurn.state });
            presentQuestion(nextTurn.question, shouldResume);
            setSessionStatus(shouldResume ? "active" : "paused");
        } catch (error) {
            if (isAlreadyCompletedResponse(error)) {
                setActiveInterview((current) => current ? { ...current, status: "completed" } : current);
                setSessionStatus("completed");
                setInterviewNotice({ type: "success", text: "The backend confirmed that this interview is complete." });
                clearStoredInterviewId();
                stopSpeechRecognition(true);
                stopQuestionAudio();
                stopAllMediaDevices();
                return;
            }
            setInterviewNotice({ type: "error", text: getAuthErrorMessage(error, "The next question could not be loaded. Please try again.") });
            setSessionStatus("reconnecting");
        } finally {
            questionRequestRef.current = false;
            setIsLoadingQuestion(false);
        }
    }, [presentQuestion, stopQuestionAudio, stopSpeechRecognition]);

    useEffect(() => {
        if (!storedInterviewId || restoreStartedRef.current) return;
        restoreStartedRef.current = true;
        void loadNextQuestion(storedInterviewId);
    }, [loadNextQuestion, storedInterviewId]);

    async function handleStartVideoInterview() {
        if (interviewStartRef.current || isStartingInterview || activeInterviewId || sessionStatus !== "ready") return;
        const resume = parsedResumes.find((item) => item.id === selectedResumeId);
        const job = analyzedJobs.find((item) => item.id === selectedJobId);
        if (!resume || !job) {
            setInterviewNotice({
                type: "error",
                text: !resume && !job
                    ? "Select a parsed resume and an analyzed job to start the interview."
                    : !resume
                        ? "Parse a resume before starting the interview."
                        : "Analyze a job before starting the interview."
            });
            return;
        }

        interviewStartRef.current = true;
        setIsStartingInterview(true);
        setSessionStatus("reconnecting");
        setInterviewNotice(null);
        setCurrentQuestion(null);
        try {
            const interview = await createInterview({ resumeId: resume.id, jobId: job.id });
            const stored = storeInterviewId(interview.id);
            setActiveInterview(interview);
            setActiveInterviewId(interview.id);
            if (!stored) {
                setInterviewNotice({ type: "error", text: "The interview started, but this tab could not save its session ID for refresh recovery." });
            } else {
                setInterviewNotice({ type: "success", text: "Video interview started." });
            }
            await loadNextQuestion(interview.id);
        } catch (error) {
            setInterviewNotice({ type: "error", text: getAuthErrorMessage(error, "Video interview could not be started. Please try again.") });
            setSessionStatus("ready");
        } finally {
            interviewStartRef.current = false;
            setIsStartingInterview(false);
        }
    }

    async function handleRetryFirstQuestion() {
        if (!activeInterviewId || isLoadingQuestion || sessionStatus === "paused" || sessionStatus === "ended" || sessionStatus === "completed") return;
        await loadNextQuestion(activeInterviewId);
    }

    function handlePauseInterview() {
        if (sessionStatus !== "active" || isSubmittingAnswer || isLoadingQuestion) return;
        stopSpeechRecognition(true);
        stopQuestionAudio();
        setSessionStatus("paused");
    }

    async function handleResumeInterview() {
        if (sessionStatus !== "paused" || !activeInterviewId) return;
        if (currentQuestion) {
            setSessionStatus("active");
            speakQuestion(currentQuestion.questionText);
            return;
        }
        await loadNextQuestion(activeInterviewId);
    }

    function handleEndInterview() {
        if (sessionStatus === "completed" || sessionStatus === "ended" || isStartingInterview || isSubmittingAnswer || isLoadingQuestion) return;
        if (!window.confirm("End this interview session? Your progress will remain saved, but this session will not be marked complete.")) return;
        stopSpeechRecognition(true);
        stopQuestionAudio();
        stopCamera();
        stopMicrophone();
        clearStoredInterviewId();
        setSessionStatus("ended");
        setInterviewNotice({ type: "success", text: "This video interview session has ended. The server-side interview was not marked complete." });
    }

    async function handleSubmitAnswer(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (sessionStatus !== "active" || !activeInterviewId || !currentQuestion || !answerText.trim() || answerSubmissionRef.current) return;
        answerSubmissionRef.current = true;
        setIsSubmittingAnswer(true);
        setAnswerNotice(null);
        setInterviewNotice(null);
        speech.stopListening();
        questionAudio.stop();
        try {
            const result = await submitInterviewAnswer(activeInterviewId, {
                questionId: currentQuestion.id,
                answerText: answerText.trim()
            });
            setEvaluation(result.evaluation);
            setActiveInterview((current) => current ? {
                ...current,
                status: result.status,
                interview_state: result.state
            } : current);
            setCurrentQuestion(null);
            setSessionStatus("reconnecting");
            if (result.status === "completed") {
                answerSubmissionRef.current = false;
                setSessionStatus("completed");
                clearStoredInterviewId();
                    stopSpeechRecognition(true);
                    stopQuestionAudio();
                    stopAllMediaDevices();
                    setInterviewNotice({ type: "success", text: "Interview complete. Your answer evaluation is shown below." });
                return;
            }
            await loadNextQuestion(activeInterviewId);
        } catch (error) {
            answerSubmissionRef.current = false;
            setSessionStatus("active");
            setAnswerNotice(getAuthErrorMessage(error, "Your answer could not be submitted. Your transcript is preserved; try again."));
        } finally {
            setIsSubmittingAnswer(false);
        }
    }

    function handleStartListening() {
        if (sessionStatus !== "active" || questionAudio.isSpeaking || !speech.supported) return;
        if (questionAudio.isSpeaking) questionAudio.stop();
        transcriptBaseRef.current = answerText;
        startSpeechRecognition();
    }

    function handleAnswerEdit(value: string) {
        if (speech.isListening) speech.stopListening(true);
        transcriptBaseRef.current = value;
        speech.clearTranscript();
        setAnswerText(value);
    }

    function handleQuestionAudio() {
        if (sessionStatus !== "active" || !currentQuestion) return;
        if (questionAudio.isSpeaking) {
            questionAudio.stop();
            return;
        }
        if (!questionAudio.supported) return;
        if (speech.isListening) speech.stopListening(true);
        questionAudio.speak(currentQuestion.questionText);
    }

    const stopCamera = useCallback((paused = false) => {
        cameraRequestRef.current += 1;
        cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
        cameraStreamRef.current = null;
        if (videoRef.current) videoRef.current.srcObject = null;
        setCameraStatus("off");
        setCameraMessage(paused ? "Camera turned off while this tab was in the background. Turn it on again when you return." : null);
    }, []);

    const stopMicrophone = useCallback((paused = false) => {
        microphoneRequestRef.current += 1;
        microphoneStreamRef.current?.getTracks().forEach((track) => track.stop());
        microphoneStreamRef.current = null;
        setMicrophoneStatus("off");
        setMicrophoneMessage(paused ? "Microphone turned off while this tab was in the background." : null);
    }, []);

    const startCamera = useCallback(async () => {
        if (!mediaDevicesAvailable()) {
            setCameraStatus("error");
            setCameraMessage(getUnsupportedDeviceMessage("camera"));
            return;
        }

        const requestId = ++cameraRequestRef.current;
        setCameraStatus("requesting");
        setCameraMessage(null);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true });
            if (!mountedRef.current || requestId !== cameraRequestRef.current) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
            cameraStreamRef.current = stream;
            if (videoRef.current) videoRef.current.srcObject = stream;
            setCameraStatus("active");
        } catch (error) {
            if (!mountedRef.current || requestId !== cameraRequestRef.current) return;
            setCameraStatus("error");
            setCameraMessage(getDeviceErrorMessage(error, "camera"));
        }
    }, []);

    const startMicrophone = useCallback(async () => {
        if (!mediaDevicesAvailable()) {
            setMicrophoneStatus("error");
            setMicrophoneMessage(getUnsupportedDeviceMessage("microphone"));
            return;
        }

        const requestId = ++microphoneRequestRef.current;
        setMicrophoneStatus("requesting");
        setMicrophoneMessage(null);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (!mountedRef.current || requestId !== microphoneRequestRef.current) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
            microphoneStreamRef.current = stream;
            setMicrophoneStatus("active");
        } catch (error) {
            if (!mountedRef.current || requestId !== microphoneRequestRef.current) return;
            setMicrophoneStatus("error");
            setMicrophoneMessage(getDeviceErrorMessage(error, "microphone"));
        }
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        if (mediaDevicesAvailable()) {
            const requestId = ++cameraRequestRef.current;
            void navigator.mediaDevices.getUserMedia({ video: true }).then((stream) => {
                if (!mountedRef.current || requestId !== cameraRequestRef.current) {
                    stream.getTracks().forEach((track) => track.stop());
                    return;
                }
                cameraStreamRef.current = stream;
                if (videoRef.current) videoRef.current.srcObject = stream;
                setCameraStatus("active");
            }).catch((error: unknown) => {
                if (!mountedRef.current || requestId !== cameraRequestRef.current) return;
                setCameraStatus("error");
                setCameraMessage(getDeviceErrorMessage(error, "camera"));
            });
        }

        function stopDevicesWhenHidden() {
            if (document.visibilityState === "hidden") {
                stopCamera(true);
                stopMicrophone(true);
                stopSpeechRecognition(true);
                stopQuestionAudio();
                setSessionStatus((current) => current === "active" ? "paused" : current);
            }
        }

        document.addEventListener("visibilitychange", stopDevicesWhenHidden);
        return () => {
            mountedRef.current = false;
            stopSpeechRecognition(true);
            stopQuestionAudio();
            cameraRequestRef.current += 1;
            microphoneRequestRef.current += 1;
            cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
            microphoneStreamRef.current?.getTracks().forEach((track) => track.stop());
            cameraStreamRef.current = null;
            microphoneStreamRef.current = null;
            document.removeEventListener("visibilitychange", stopDevicesWhenHidden);
        };
    }, [stopQuestionAudio, stopSpeechRecognition, stopCamera, stopMicrophone]);

    function handleCameraToggle() {
        if (cameraStatus === "active" || cameraStatus === "requesting") {
            stopCamera();
        } else {
            void startCamera();
        }
    }

    function handleMicrophoneToggle() {
        if (microphoneStatus === "active" || microphoneStatus === "requesting") {
            stopMicrophone();
        } else {
            void startMicrophone();
        }
    }

    return (
        <main className="video-interview-page">
            <header className="video-interview-header">
                <Link className="brand" to="/dashboard">SkillSync AI</Link>
                <Link className="video-interview-header__back" to="/dashboard">Back to dashboard</Link>
            </header>
            <section className="video-interview-content" aria-labelledby="video-interview-heading">
                <div className="video-interview-intro">
                    <div>
                        <p className="eyebrow">Practice session</p>
                        <h1 id="video-interview-heading">Video interview</h1>
                        <p className="video-interview-intro__description">Check your camera and microphone before your interview.</p>
                    </div>
                    <div className="video-interview-status" role="status" aria-live="polite">
                        <span className={`video-interview-status__dot${cameraStatus === "active" ? " video-interview-status__dot--active" : ""}`} aria-hidden="true" />
                        <span>{cameraStatus === "active" ? "Camera ready · Preview only" : cameraStatus === "requesting" ? "Setting up camera…" : "Camera off"}</span>
                    </div>
                </div>

                <section className="video-interview-setup" aria-labelledby="video-interview-setup-heading">
                    <div className="video-interview-setup__heading">
                        <div>
                            <h2 id="video-interview-setup-heading">Prepare your interview</h2>
                            <p>Choose a parsed resume and an analyzed job for this session.</p>
                        </div>
                    </div>
                    {areOptionsLoading ? (
                        <p className="video-interview-setup__message" role="status">Loading your saved resumes and analyzed jobs…</p>
                    ) : optionsError ? (
                        <div className="video-interview-setup__message" role="alert">
                            <p>{optionsError}</p>
                            <button className="video-interview-retry" type="button" onClick={() => void loadInterviewOptions()}>Try again</button>
                        </div>
                    ) : (
                        <>
                            <div className="video-interview-selects">
                                <div className="form-field">
                                    <label htmlFor="video-interview-resume">Parsed resume</label>
                                    <select
                                        id="video-interview-resume"
                                        value={selectedResumeId}
                                        onChange={(event) => setSelectedResumeId(event.target.value)}
                                        disabled={isStartingInterview || Boolean(activeInterviewId) || parsedResumes.length === 0}
                                    >
                                        <option value="">{parsedResumes.length ? "Choose a parsed resume" : "No parsed resumes available"}</option>
                                        {parsedResumes.map((resume) => <option key={resume.id} value={resume.id}>{resume.file_name}</option>)}
                                    </select>
                                    {parsedResumes.length === 0 && <span className="video-interview-setup__hint">Upload and parse a resume on your <Link to="/dashboard">dashboard</Link> first.</span>}
                                </div>
                                <div className="form-field">
                                    <label htmlFor="video-interview-job">Analyzed job</label>
                                    <select
                                        id="video-interview-job"
                                        value={selectedJobId}
                                        onChange={(event) => setSelectedJobId(event.target.value)}
                                        disabled={isStartingInterview || Boolean(activeInterviewId) || analyzedJobs.length === 0}
                                    >
                                        <option value="">{analyzedJobs.length ? "Choose an analyzed job" : "No analyzed jobs available"}</option>
                                        {analyzedJobs.map((job) => <option key={job.id} value={job.id}>{job.title}{job.company ? ` · ${job.company}` : ""}</option>)}
                                    </select>
                                    {analyzedJobs.length === 0 && <span className="video-interview-setup__hint">Analyze a job on your <Link to="/dashboard">dashboard</Link> first.</span>}
                                </div>
                                {!activeInterviewId && (
                                    <button
                                        className="auth-submit video-interview-start"
                                        type="button"
                                        onClick={handleStartVideoInterview}
                                        disabled={isStartingInterview || !selectedResumeId || !selectedJobId || !parsedResumes.length || !analyzedJobs.length}
                                    >
                                        {isStartingInterview ? "Starting video interview…" : "Start Video Interview"}
                                    </button>
                                )}
                            </div>
                            {interviewNotice && <p className={`video-interview-notice video-interview-notice--${interviewNotice.type}`} role={interviewNotice.type === "error" ? "alert" : "status"}>{interviewNotice.text}</p>}
                            {activeInterviewId && !currentQuestion && !isStartingInterview && !isLoadingQuestion && sessionStatus === "reconnecting" && (
                                <button className="video-interview-retry" type="button" onClick={() => void handleRetryFirstQuestion()}>
                                    Retry connection / load question
                                </button>
                            )}
                        </>
                    )}
                </section>

                <div className="video-interview-panels">
                    <section className="video-interview-panel video-interview-panel--candidate" aria-labelledby="candidate-video-heading">
                        <div className="video-interview-panel__heading">
                            <h2 id="candidate-video-heading">Your camera</h2>
                            <span>{cameraStatus === "active" ? "Live preview" : "Camera preview"}</span>
                        </div>
                        <div className="video-interview-video">
                            <video ref={videoRef} autoPlay muted playsInline aria-label="Your live webcam preview" />
                            {cameraStatus !== "active" && (
                                <div className="video-interview-video__placeholder" role={cameraStatus === "error" ? "alert" : "status"}>
                                    {cameraStatus === "requesting" ? (
                                        <>
                                            <span className="video-interview-spinner" aria-hidden="true" />
                                            <p>Starting your camera…</p>
                                        </>
                                    ) : cameraStatus === "error" ? (
                                        <>
                                            <span className="video-interview-video__icon" aria-hidden="true">!</span>
                                            <p>{cameraMessage}</p>
                                        </>
                                    ) : (
                                        <>
                                            <span className="video-interview-video__icon" aria-hidden="true">◉</span>
                                            <p>Camera is off</p>
                                        </>
                                    )}
                                </div>
                            )}
                            {cameraStatus === "active" && <span className="video-interview-video__live"><span aria-hidden="true" /> LIVE PREVIEW</span>}
                        </div>
                        {cameraMessage && cameraStatus !== "error" && <p className="video-interview-device-note" role="status">{cameraMessage}</p>}
                    </section>

                    <section className="video-interview-panel video-interview-panel--interviewer" aria-labelledby="ai-interviewer-heading">
                        <div className="video-interview-panel__heading">
                            <h2 id="ai-interviewer-heading">AI interviewer</h2>
                            <span>{activeInterviewId ? "Interview question" : "Preview"}</span>
                        </div>
                        <div className={`video-interview-avatar-panel${currentQuestion ? " video-interview-avatar-panel--question" : ""}`}>
                            <div className="video-interview-avatar" aria-hidden="true">AI</div>
                            {currentQuestion ? (
                                <div className="video-interview-question">
                                    <span>{currentQuestion.topic} · {currentQuestion.difficulty}</span>
                                    <h3>{currentQuestion.questionText}</h3>
                                    {currentQuestion.objective && <p>{currentQuestion.objective}</p>}
                                    <button
                                        className="video-interview-retry video-interview-question__audio"
                                        type="button"
                                        onClick={handleQuestionAudio}
                                        disabled={!questionAudio.supported || speech.isListening || sessionStatus !== "active"}
                                        aria-pressed={questionAudio.isSpeaking}
                                    >
                                        {questionAudio.isSpeaking ? "Stop question audio" : "Read question aloud"}
                                    </button>
                                </div>
                            ) : (
                                <>
                                    <h3>Interviewer</h3>
                                    <p>{activeInterviewId ? "Your interview is ready. Loading your first question…" : "Start your video interview to receive your first question."}</p>
                                </>
                            )}
                        </div>
                    </section>
                </div>

                {currentQuestion && (
                    <form className="video-interview-answer" onSubmit={handleSubmitAnswer}>
                        <div className="video-interview-answer__heading">
                            <div>
                                <h2>Your answer</h2>
                                <p>Speak your answer or type it below. You can edit the transcript before submitting.</p>
                            </div>
                            <span className={`video-interview-listening${speech.isListening ? " video-interview-listening--active" : ""}`} role="status" aria-live="polite">
                                <span aria-hidden="true" />
                                {speech.isListening ? "Listening" : questionAudio.isSpeaking ? "Interviewer speaking" : "Microphone idle"}
                            </span>
                        </div>
                        <label className="video-interview-answer__label" htmlFor="video-interview-answer">Live transcript and answer</label>
                        <textarea
                            id="video-interview-answer"
                            value={answerText}
                            onChange={(event) => handleAnswerEdit(event.target.value)}
                            maxLength={20_000}
                            rows={6}
                            disabled={isSubmittingAnswer || isLoadingQuestion || sessionStatus !== "active"}
                            placeholder="Your live transcript will appear here. You can also type or edit your answer."
                        />
                        <div className="video-interview-answer__actions">
                            <button
                                className={`video-interview-control${speech.isListening ? " video-interview-control--enabled" : ""}`}
                                type="button"
                                onClick={() => speech.isListening ? speech.stopListening() : handleStartListening()}
                                disabled={!speech.supported || questionAudio.isSpeaking || isSubmittingAnswer || isLoadingQuestion || sessionStatus !== "active"}
                                aria-pressed={speech.isListening}
                            >
                                {speech.isListening ? "Stop listening" : "Start listening"}
                            </button>
                            {!speech.supported && <span className="video-interview-answer__hint">Speech recognition is not supported in this browser. You can type your answer.</span>}
                            <span className="video-interview-answer__count">{answerText.length.toLocaleString()} / 20,000</span>
                            <button
                                className="auth-submit"
                                type="submit"
                                disabled={!answerText.trim() || isSubmittingAnswer || isLoadingQuestion || sessionStatus !== "active"}
                            >
                                {isSubmittingAnswer ? "Evaluating answer…" : "Submit answer"}
                            </button>
                        </div>
                        {speech.error && <p className="video-interview-notice video-interview-notice--error" role="alert">{speech.error}</p>}
                        {answerNotice && (
                            <div className="video-interview-notice video-interview-notice--error" role="alert">
                                <p>{answerNotice}</p>
                                <button className="video-interview-retry" type="submit" disabled={isSubmittingAnswer}>
                                    Retry answer submission
                                </button>
                            </div>
                        )}
                        {questionAudio.error && <p className="video-interview-notice video-interview-notice--error" role="status">{questionAudio.error}</p>}
                        {isLoadingQuestion && <p className="video-interview-setup__message" role="status">Loading the next adaptive question…</p>}
                    </form>
                )}

                {evaluation && (
                    <section className="video-interview-evaluation" aria-labelledby="video-interview-evaluation-heading">
                        <div className="video-interview-evaluation__score">
                            <div>
                                <p className="eyebrow">Answer feedback</p>
                                <h2 id="video-interview-evaluation-heading">AI evaluation</h2>
                            </div>
                            <strong>{evaluation.score}<span>/100</span></strong>
                        </div>
                        <p className="video-interview-evaluation__summary">{evaluation.reasoningSummary}</p>
                        <dl className="video-interview-evaluation__dimensions">
                            <div><dt>Technical accuracy</dt><dd>{evaluation.technicalAccuracy}</dd></div>
                            <div><dt>Relevance</dt><dd>{evaluation.relevance}</dd></div>
                            <div><dt>Depth</dt><dd>{evaluation.depth}</dd></div>
                            <div><dt>Communication</dt><dd>{evaluation.communication}</dd></div>
                        </dl>
                        <div className="video-interview-evaluation__details">
                            <section><h3>Evidence</h3>{evaluation.evidence.length ? <ul>{evaluation.evidence.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul> : <p>No specific evidence identified.</p>}</section>
                            <section><h3>Strengths</h3>{evaluation.strengths.length ? <ul>{evaluation.strengths.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul> : <p>None identified.</p>}</section>
                            <section><h3>Areas to develop</h3>{evaluation.weaknesses.length ? <ul>{evaluation.weaknesses.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul> : <p>None identified.</p>}</section>
                            <section><h3>Missing evidence</h3>{evaluation.missingEvidence.length ? <ul>{evaluation.missingEvidence.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul> : <p>None identified.</p>}</section>
                            {evaluation.claimEvidence.length > 0 && (
                                <section><h3>Resume claim evidence</h3><ul>{evaluation.claimEvidence.map((item, index) => <li key={`${item.claim}-${index}`}><strong>{item.status.replaceAll("_", " ")}</strong> — {item.claim}: {item.evidence}</li>)}</ul></section>
                            )}
                        </div>
                        {activeInterview?.status === "completed" && (
                            <Link className="video-interview-report-link" to={`/interviews/${encodeURIComponent(activeInterview.id)}/report`}>View final interview report</Link>
                        )}
                    </section>
                )}

                <section className="video-interview-controls" aria-label="Interview controls">
                    <div className="video-interview-controls__status">
                        <span className="eyebrow">Interview status</span>
                        <strong>{sessionStatus === "reconnecting" && !isLoadingQuestion && !isSubmittingAnswer ? "Reconnecting" : sessionStatus === "completed" ? "Interview complete" : sessionStatus === "ended" ? "Interview ended" : sessionStatus === "active" ? "Interview active" : sessionStatus === "paused" ? "Interview paused" : "Ready to interview"}</strong>
                        <span>{activeInterviewId ? `Session ${activeInterviewId} · ${isLoadingQuestion ? "Loading next question" : currentQuestion ? "Question ready" : activeInterview?.status === "completed" ? "All questions complete" : "Question pending"}. This preview is not recorded.` : "Camera and controls are ready to test. Start an interview when you are ready. This preview is not recorded."}</span>
                        {sessionStatus === "completed" ? (
                            <span role="status">The backend confirmed completion. Your final report is available below.</span>
                        ) : activeInterviewId && sessionStatus === "ended" ? (
                            <span role="status">This session ended before backend-confirmed completion, so a final report is not available.</span>
                        ) : activeInterviewId ? (
                            <span role="status">The final report is not available yet. It will be available when the backend confirms the interview is complete.</span>
                        ) : null}
                    </div>
                    <div className="video-interview-controls__buttons">
                        {sessionStatus === "active" && (
                            <button className="video-interview-control" type="button" onClick={handlePauseInterview} disabled={isSubmittingAnswer || isLoadingQuestion}>
                                Pause interview
                            </button>
                        )}
                        {sessionStatus === "paused" && (
                            <button className="video-interview-control video-interview-control--enabled" type="button" onClick={() => void handleResumeInterview()}>
                                Resume interview
                            </button>
                        )}
                        <button
                            className={`video-interview-control${cameraStatus === "active" ? " video-interview-control--enabled" : ""}`}
                            type="button"
                            onClick={handleCameraToggle}
                            disabled={sessionStatus === "ended" || sessionStatus === "completed"}
                            aria-pressed={cameraStatus === "active"}
                        >
                            <span aria-hidden="true">{cameraStatus === "active" ? "◉" : "○"}</span>
                            {cameraStatus === "requesting" ? "Cancel camera" : cameraStatus === "active" ? "Turn camera off" : "Turn camera on"}
                        </button>
                        <button
                            className={`video-interview-control${microphoneStatus === "active" ? " video-interview-control--enabled" : ""}`}
                            type="button"
                            onClick={handleMicrophoneToggle}
                            disabled={sessionStatus === "ended" || sessionStatus === "completed"}
                            aria-pressed={microphoneStatus === "active"}
                        >
                            <span aria-hidden="true">{microphoneStatus === "active" ? "●" : "○"}</span>
                            {microphoneStatus === "requesting" ? "Cancel microphone" : microphoneStatus === "active" ? "Turn microphone off" : "Turn microphone on"}
                        </button>
                        {sessionStatus !== "completed" && sessionStatus !== "ended" && sessionStatus !== "ready" && (
                            <button className="video-interview-end" type="button" onClick={handleEndInterview} disabled={isStartingInterview || isSubmittingAnswer || isLoadingQuestion}>
                                End interview
                            </button>
                        )}
                        {sessionStatus === "ended" && <button className="video-interview-end" type="button" onClick={() => navigate("/dashboard")}>Back to dashboard</button>}
                        {sessionStatus === "completed" && <Link className="video-interview-report-link" to={`/interviews/${encodeURIComponent(activeInterviewId ?? "")}/report`}>View final report</Link>}
                    </div>
                    {microphoneMessage && (
                        <p className={`video-interview-device-note${microphoneStatus === "error" ? " video-interview-device-note--error" : ""}`} role={microphoneStatus === "error" ? "alert" : "status"}>
                            {microphoneMessage}
                        </p>
                    )}
                </section>
            </section>
        </main>
    );
}
