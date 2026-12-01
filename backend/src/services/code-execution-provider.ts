import type {
    CodeExecutionProvider,
    CodeExecutionProviderResult,
    CodeExecutionProviderSubmission,
    CodeExecutionProviderState
} from "../types/coding-interview";

export class CodeExecutionProviderError extends Error {
    constructor(
        message: string,
        readonly retryable: boolean,
        readonly state: Extract<CodeExecutionProviderState, "timeout" | "unavailable"> = "unavailable",
        readonly outputLimitExceeded = false
    ) {
        super(message);
        this.name = "CodeExecutionProviderError";
    }
}

export type {
    CodeExecutionProvider,
    CodeExecutionProviderResult,
    CodeExecutionProviderSubmission,
    CodeExecutionProviderState
};
