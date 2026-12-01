export class AIConfigurationError extends Error {}

export class AIProviderError extends Error {
    constructor(message: string, readonly statusCode?: number) {
        super(message);
    }
}

export class AIResponseError extends Error {}
