import type {
    CodeExecutionLimits,
    CodeExecutionProvider,
    CodeExecutionProviderResult,
    CodeExecutionProviderSubmission,
    CodingLanguage,
    CodingExecutionOutcome
} from "../types/coding-interview";
import { CodeExecutionProviderError } from "./code-execution-provider";

const LANGUAGE_IDS: Readonly<Record<CodingLanguage, number>> = Object.freeze({
    cpp: 105,
    java: 91,
    python: 109
});

const SUBMISSION_FIELDS = "token,status_id,stdout,stderr,compile_output,time,memory,message";
const MAX_PROVIDER_RESPONSE_BYTES = 32 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;

interface Judge0Status {
    id: number;
    description: string;
}

interface Judge0Submission {
    token?: string;
    status_id?: number;
    status?: Judge0Status;
    stdout?: string | null;
    stderr?: string | null;
    compile_output?: string | null;
    time?: string | number | null;
    memory?: number | null;
    message?: string | null;
}

export interface Judge0ProviderConfiguration {
    baseUrl?: string;
    apiKey?: string;
    rapidApiHost?: string;
}

function providerConfiguration(configuration: Judge0ProviderConfiguration) {
    const baseUrl = configuration.baseUrl ?? process.env.JUDGE0_BASE_URL;
    if (!baseUrl) {
        throw new TypeError("JUDGE0_BASE_URL must be explicitly configured.");
    }
    let url: URL;
    try {
        url = new URL(baseUrl);
    } catch {
        throw new TypeError("JUDGE0_BASE_URL must be a valid HTTPS URL.");
    }
    if (url.protocol !== "https:") {
        throw new TypeError("JUDGE0_BASE_URL must use HTTPS.");
    }
    if (url.username || url.password || url.search || url.hash) {
        throw new TypeError("JUDGE0_BASE_URL must be an HTTPS origin or path without credentials or query parameters.");
    }

    const apiKey = configuration.apiKey ?? process.env.JUDGE0_API_KEY;
    const rapidApiHost = configuration.rapidApiHost ?? process.env.JUDGE0_RAPIDAPI_HOST;
    if (apiKey && (!rapidApiHost ||
        !/^[a-z0-9.-]+$/i.test(rapidApiHost) ||
        rapidApiHost.toLowerCase() !== url.hostname.toLowerCase())) {
        throw new TypeError("JUDGE0_RAPIDAPI_HOST must match the configured Judge0 host when an API key is used.");
    }
    return {
        baseUrl: url.toString().replace(/\/+$/, ""),
        apiKey,
        rapidApiHost
    };
}

function decodeBase64(value: string | null | undefined, maxBytes?: number): string | null {
    if (!value) return null;
    const decoded = Buffer.from(value, "base64");
    if (maxBytes !== undefined && decoded.byteLength > maxBytes) return null;
    return decoded.toString("utf8");
}

function decodeBoundedBase64(value: string | null | undefined, maxBytes: number): string | null {
    if (!value) return null;
    const decoded = Buffer.from(value, "base64");
    if (decoded.byteLength <= maxBytes) return decoded.toString("utf8");
    let end = maxBytes;
    while (end > 0 && (decoded[end] & 0xc0) === 0x80) end -= 1;
    return decoded.subarray(0, end).toString("utf8");
}

function numericValue(value: unknown): number | null {
    if (typeof value !== "number" && typeof value !== "string") return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
}

function mapStatus(submission: Judge0Submission): CodeExecutionProviderResult {
    const statusId = submission.status_id ?? submission.status?.id;
    if (submission.stdout !== undefined && submission.stdout !== null && typeof submission.stdout !== "string") {
        throw new CodeExecutionProviderError("Execution provider returned an invalid output.", true);
    }
    const description = `${submission.status?.description ?? ""} ${decodeBase64(submission.message, 4096) ?? ""}`;
    if (statusId === 1) return pendingResult("queued");
    if (statusId === 2) return pendingResult("processing");

    let outcome: CodingExecutionOutcome | null = null;
    if (statusId === 3) outcome = "accepted";
    else if (statusId === 4) outcome = "wrong_answer";
    else if (statusId === 5 || /time limit/i.test(description)) outcome = "time_limit_exceeded";
    else if (/memory limit/i.test(description)) outcome = "memory_limit_exceeded";
    else if (statusId === 8 || /file size|output limit/i.test(description)) outcome = "output_limit_exceeded";
    else if (statusId === 6) outcome = "compilation_error";
    else if (statusId !== undefined && statusId >= 7 && statusId <= 12) outcome = "runtime_error";
    else if (statusId === 13 || statusId === 14) outcome = "infrastructure_error";

    if (!outcome) {
        throw new CodeExecutionProviderError("Execution provider returned an unknown status.", true);
    }
    return {
        state: "completed",
        outcome,
        stdout: submission.stdout ?? null,
        stderr: decodeBoundedBase64(submission.stderr, 8192),
        compilerOutput: decodeBoundedBase64(submission.compile_output, 8192),
        executionTimeMs: numericValue(submission.time) === null ? null : numericValue(submission.time)! * 1000,
        memoryUsedMb: numericValue(submission.memory) === null ? null : numericValue(submission.memory)! / 1024
    };
}

function pendingResult(state: "queued" | "processing"): CodeExecutionProviderResult {
    return {
        state,
        outcome: null,
        stdout: null,
        executionTimeMs: null,
        memoryUsedMb: null
    };
}

export class Judge0CodeExecutionProvider implements CodeExecutionProvider {
    private readonly config: ReturnType<typeof providerConfiguration>;

    constructor(configuration: Judge0ProviderConfiguration = {}) {
        this.config = providerConfiguration(configuration);
    }

    async submitBatch(
        submissions: CodeExecutionProviderSubmission[]
    ): Promise<{ reference: string }[]> {
        if (submissions.length === 0) return [];
        const body = {
            submissions: submissions.map((submission) => ({
                language_id: LANGUAGE_IDS[submission.language],
                source_code: Buffer.from(submission.sourceCode, "utf8").toString("base64"),
                stdin: Buffer.from(submission.stdin, "utf8").toString("base64"),
                cpu_time_limit: submission.limits.cpuTimeLimitSeconds,
                wall_time_limit: submission.limits.wallTimeLimitSeconds,
                memory_limit: submission.limits.memoryLimitKb,
                max_processes_and_or_threads: submission.limits.processLimit,
                max_file_size: submission.limits.maxFileSizeKb,
                enable_network: false
            }))
        };
        const response = await this.request(
            "/submissions/batch?base64_encoded=true",
            { method: "POST", body: JSON.stringify(body) }
        );
        if (!Array.isArray(response) || response.length !== submissions.length) {
            throw new CodeExecutionProviderError("Execution provider returned an invalid batch response.", true);
        }
        const references = response.map((item) =>
            item && typeof item === "object" && typeof (item as Judge0Submission).token === "string"
                ? (item as Judge0Submission).token!
                : null
        );
        if (references.some((reference) => !reference || reference.length > 256)) {
            throw new CodeExecutionProviderError("Execution provider returned invalid submission references.", true);
        }
        return references.map((reference) => ({ reference: reference! }));
    }

    async getBatch(references: string[], maxOutputBytes = 1_048_576): Promise<CodeExecutionProviderResult[]> {
        if (references.length === 0) return [];
        const query = new URLSearchParams({
            tokens: references.join(","),
            base64_encoded: "true",
            fields: SUBMISSION_FIELDS
        });
        let response: unknown;
        try {
            response = await this.request(`/submissions/batch?${query.toString()}`, { method: "GET" });
        } catch (error) {
            if (error instanceof CodeExecutionProviderError && error.outputLimitExceeded) {
                return references.map(() => ({
                    state: "completed",
                    outcome: "output_limit_exceeded",
                    stdout: null,
                    executionTimeMs: null,
                    memoryUsedMb: null
                }));
            }
            throw error;
        }
        const submissions = response && typeof response === "object" &&
            Array.isArray((response as { submissions?: unknown }).submissions)
            ? (response as { submissions: Judge0Submission[] }).submissions
            : null;
        if (!submissions || submissions.length !== references.length) {
            throw new CodeExecutionProviderError("Execution provider returned an invalid status response.", true);
        }
        const submissionsByToken = new Map(
            submissions
                .filter((submission) => typeof submission.token === "string")
                .map((submission) => [submission.token!, submission])
        );
        if (submissionsByToken.size !== references.length ||
            references.some((reference) => !submissionsByToken.has(reference))) {
            throw new CodeExecutionProviderError("Execution provider returned mismatched status references.", true);
        }
        return references.map((reference) => {
            const submission = submissionsByToken.get(reference)!;
            const result = mapStatus(submission);
            if (result.stdout) {
                const outputBuffer = Buffer.from(result.stdout, "base64");
                if (outputBuffer.byteLength > maxOutputBytes) {
                    return { ...result, outcome: "output_limit_exceeded", stdout: null };
                }
                const decodedOutput = decodeBase64(result.stdout);
                return { ...result, stdout: decodedOutput };
            }
            return result;
        });
    }

    private async request(path: string, init: { method: "GET" | "POST"; body?: string }): Promise<unknown> {
        const headers = new Headers({ accept: "application/json" });
        if (init.body) headers.set("content-type", "application/json");
        if (this.config.apiKey && this.config.rapidApiHost) {
            headers.set("X-RapidAPI-Key", this.config.apiKey);
            headers.set("X-RapidAPI-Host", this.config.rapidApiHost);
        }

        let response: Response;
        try {
            response = await fetch(`${this.config.baseUrl}${path}`, {
                method: init.method,
                headers,
                body: init.body,
                redirect: "error",
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
            });
        } catch {
            throw new CodeExecutionProviderError(
                "Execution provider timed out or is unavailable.",
                true,
                "timeout"
            );
        }

        if (!response.ok) {
            const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
            throw new CodeExecutionProviderError(
                retryable
                    ? "Execution provider is temporarily unavailable."
                    : "Execution provider rejected the request.",
                retryable
            );
        }

        try {
            const payload = await this.readBoundedJson(response);
            return payload;
        } catch (error) {
            if (error instanceof CodeExecutionProviderError) throw error;
            throw new CodeExecutionProviderError("Execution provider returned an invalid response.", true);
        }
    }

    private async readBoundedJson(response: Response): Promise<unknown> {
        const declaredLength = Number(response.headers.get("content-length"));
        if (Number.isFinite(declaredLength) && declaredLength > MAX_PROVIDER_RESPONSE_BYTES) {
            await response.body?.cancel();
            throw new CodeExecutionProviderError(
                "Execution provider response exceeded the size limit.",
                false,
                "unavailable",
                true
            );
        }
        if (!response.body) return response.json();

        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_PROVIDER_RESPONSE_BYTES) {
                await reader.cancel();
                throw new CodeExecutionProviderError(
                    "Execution provider response exceeded the size limit.",
                    false,
                    "unavailable",
                    true
                );
            }
            chunks.push(value);
        }
        const text = Buffer.concat(chunks).toString("utf8");
        return JSON.parse(text) as unknown;
    }
}
