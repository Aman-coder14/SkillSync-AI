class MockCodeExecutionProvider {
    constructor(results = []) {
        this.results = results;
        this.submissions = [];
        this.getBatchCalls = 0;
        this.submitError = null;
        this.getError = null;
    }

    async submitBatch(submissions) {
        this.submissions.push(submissions);
        if (this.submitError) throw this.submitError;
        return submissions.map((_, index) => ({ reference: `mock-token-${this.submissions.length}-${index}` }));
    }

    async getBatch(references) {
        this.getBatchCalls += 1;
        if (this.getError) throw this.getError;
        if (this.results.length === 0) {
            return references.map(() => ({
                state: "completed",
                outcome: "accepted",
                stdout: "",
                executionTimeMs: 1,
                memoryUsedMb: 1
            }));
        }
        return references.map((_, index) => structuredClone(this.results[index % this.results.length]));
    }
}

module.exports = { MockCodeExecutionProvider };
