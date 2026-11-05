import { useCallback, useRef, useState } from "react";

interface SpeechRecognitionAlternativeLike {
    transcript: string;
}

interface SpeechRecognitionResultLike {
    isFinal: boolean;
    length: number;
    [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
    resultIndex: number;
    results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike extends Event {
    error: string;
}

interface SpeechRecognitionLike {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onstart: (() => void) | null;
    onresult: ((event: SpeechRecognitionEventLike) => void) | null;
    onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
    onend: (() => void) | null;
    start(): void;
    stop(): void;
    abort(): void;
}

interface SpeechWindow extends Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
}

function getSpeechRecognitionConstructor(): SpeechWindow["SpeechRecognition"] {
    if (typeof window === "undefined") return undefined;
    const speechWindow = window as SpeechWindow;
    return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
}

function messageForSpeechError(error: string): string {
    switch (error) {
        case "not-allowed":
        case "service-not-allowed":
            return "Microphone access was denied. Allow microphone access in your browser settings and try again.";
        case "audio-capture":
            return "No microphone was found. Connect a microphone and try again.";
        case "network":
            return "Speech recognition could not connect. Check your connection and try again.";
        case "no-speech":
            return "No speech was detected. Try speaking closer to your microphone.";
        case "language-not-supported":
            return "Speech recognition is not available for your browser language.";
        case "aborted":
            return "";
        default:
            return "Speech recognition could not start. Check your microphone permissions and try again.";
    }
}

export interface SpeechRecognitionState {
    supported: boolean;
    isListening: boolean;
    transcript: string;
    finalTranscript: string;
    interimTranscript: string;
    error: string | null;
    startListening: () => void;
    stopListening: (discardResults?: boolean) => void;
    clearTranscript: () => void;
}

export function useSpeechRecognition(): SpeechRecognitionState {
    const [supported] = useState(() => Boolean(getSpeechRecognitionConstructor()));
    const [isListening, setIsListening] = useState(false);
    const [finalTranscript, setFinalTranscript] = useState("");
    const [interimTranscript, setInterimTranscript] = useState("");
    const [error, setError] = useState<string | null>(null);
    const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
    const discardResultsRef = useRef(false);

    const clearTranscript = useCallback(() => {
        setFinalTranscript("");
        setInterimTranscript("");
        setError(null);
    }, []);

    const stopListening = useCallback((discardResults = false) => {
        if (discardResults) discardResultsRef.current = true;
        try {
            recognitionRef.current?.stop();
        } catch {
            setIsListening(false);
            recognitionRef.current = null;
        }
    }, []);

    const startListening = useCallback(() => {
        const Recognition = getSpeechRecognitionConstructor();
        if (!Recognition) {
            setError("Speech recognition is not supported in this browser. You can still type your answer.");
            return;
        }
        if (recognitionRef.current) return;

        clearTranscript();
        discardResultsRef.current = false;
        setError(null);
        try {
            const recognition = new Recognition();
            recognition.continuous = true;
            recognition.interimResults = true;
            recognition.lang = navigator.language || "en-US";
            recognition.onstart = () => setIsListening(true);
            recognition.onresult = (event) => {
                if (discardResultsRef.current) return;
                let final = "";
                let interim = "";
                for (let index = 0; index < event.results.length; index += 1) {
                    const result = event.results[index];
                    const text = result[0]?.transcript ?? "";
                    if (result.isFinal) final += text;
                    else interim += text;
                }
                setFinalTranscript(final);
                setInterimTranscript(interim);
            };
            recognition.onerror = (event) => {
                const message = messageForSpeechError(event.error);
                if (message) setError(message);
                if (event.error === "not-allowed" || event.error === "service-not-allowed" ||
                    event.error === "audio-capture" || event.error === "language-not-supported") {
                    setIsListening(false);
                }
            };
            recognition.onend = () => {
                setIsListening(false);
                recognitionRef.current = null;
            };
            recognitionRef.current = recognition;
            recognition.start();
        } catch {
            recognitionRef.current = null;
            setIsListening(false);
            setError("Speech recognition could not start. Check your microphone permissions and try again.");
        }
    }, [clearTranscript]);

    return {
        supported,
        isListening,
        finalTranscript,
        interimTranscript,
        transcript: `${finalTranscript}${interimTranscript}`,
        error,
        startListening,
        stopListening,
        clearTranscript
    };
}
