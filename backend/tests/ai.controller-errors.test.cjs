const assert = require("node:assert/strict");
const test = require("node:test");
const pool = require("../dist/config/database.js").default;
const aiService = require("../dist/services/ai.service.js");
const { AIConfigurationError } = aiService;
const { parseUploadedResume } = require("../dist/controllers/resume.controller.js");

test("resume parsing reports provider configuration failures as 503", async (t) => {
    const originalQuery = pool.query;
    const originalParseResume = aiService.parseResume;
    pool.query = async () => ({
        rows: [{ id: "resume-id", file_name: "test.pdf", raw_text: "Resume text" }]
    });
    aiService.parseResume = async () => {
        throw new AIConfigurationError("No AI provider configured");
    };
    t.after(() => {
        pool.query = originalQuery;
        aiService.parseResume = originalParseResume;
    });

    const response = {
        statusCode: 200,
        body: undefined,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        }
    };

    await parseUploadedResume(
        { userId: "user-id", params: { id: "resume-id" } },
        response,
        () => {}
    );

    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.body, { error: "AI resume parsing is not configured" });
});
