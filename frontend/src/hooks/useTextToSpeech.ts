import { useCallback, useEffect, useRef, useState } from "react";

function isSpeechSynthesisSupported(): boolean {
    return typeof window !== "undefined" &&
        "speechSynthesis" in window &&
        typeof window.SpeechSynthesisUtterance === "function";
}

function speechErrorMessage(error: SpeechSynthesisErrorEvent["error"]): string {
    switch (error) {
        case "canceled":
        case "interrupted":
            return "";
        case "voice-unavailable":
            return "The selected voice is unavailable. Try another browser voice.";
        case "language-unavailable":
            return "A voice for this language is unavailable in your browser.";
        case "network":
            return "Speech playback could not connect. Please try again.";
        default:
            return "The question could not be read aloud. Please try again.";
    }
}

export interface TextToSpeechState {
    supported: boolean;
    isSpeaking: boolean;
    error: string | null;
    speak: (text: string) => void;
    stop: () => void;
}

export function useTextToSpeech(): TextToSpeechState {
    const [supported] = useState(isSpeechSynthesisSupported);
    const [isSpeaking, setIsSpeaking] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

    const stop = useCallback(() => {
        const utterance = utteranceRef.current;
        utteranceRef.current = null;
        if (utterance) {
            utterance.onstart = null;
            utterance.onend = null;
            utterance.onerror = null;
        }
        if (typeof window !== "undefined" && window.speechSynthesis && typeof window.speechSynthesis.cancel === "function") {
            window.speechSynthesis.cancel();
        }
        setIsSpeaking(false);
    }, []);

    const speak = useCallback((text: string) => {
        if (!isSpeechSynthesisSupported()) {
            setError("Speech playback is not supported in this browser. You can continue reading the question.");
            return;
        }
        const content = text.trim();
        if (!content) return;

        stop();
        setError(null);
        const utterance = new window.SpeechSynthesisUtterance(content);
        utteranceRef.current = utterance;
        utterance.onstart = () => {
            if (utteranceRef.current === utterance) setIsSpeaking(true);
        };
        utterance.onend = () => {
            if (utteranceRef.current === utterance) {
                utteranceRef.current = null;
                setIsSpeaking(false);
            }
        };
        utterance.onerror = (event) => {
            if (utteranceRef.current === utterance) {
                utteranceRef.current = null;
                setIsSpeaking(false);
                const message = speechErrorMessage(event.error);
                if (message) setError(message);
            }
        };

        try {
            window.speechSynthesis.speak(utterance);
        } catch {
            utteranceRef.current = null;
            setIsSpeaking(false);
            setError("Speech playback could not start. Please try again.");
        }
    }, [stop]);

    useEffect(() => stop, [stop]);

    return { supported, isSpeaking, error, speak, stop };
}
