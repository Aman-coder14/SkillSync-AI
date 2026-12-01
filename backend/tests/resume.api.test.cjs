const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const jwt = require("jsonwebtoken");
const pool = require("../dist/config/database.js").default;
const aiService = require("../dist/services/ai.service.js");
const mammoth = require("mammoth");

const userId = "22222222-2222-4222-8222-222222222222";
const secret = "resume-api-test-secret";
const pdfParserPath = require.resolve("pdf-parse");
require(pdfParserPath);
const originalPdfParser = require.cache[pdfParserPath].exports;
const originalExtractRawText = mammoth.extractRawText;
const pdfParserState = { parse: async () => ({ text: "  extracted PDF text  " }) };
require.cache[pdfParserPath].exports = (...args) => pdfParserState.parse(...args);
mammoth.extractRawText = async () => ({ value: "  extracted DOCX text  " });
const resumeRoutes = require("../dist/routes/resume.routes.js").default;

function uploadForm(file, filename) {
    const form = new FormData();
    form.append("resume", new Blob([file]), filename);
    return form;
}

test("resume upload validates files, extracts PDF/DOCX text, and parses the saved resume", async (t) => {
    const originalSecret = process.env.JWT_SECRET;
    const originalQuery = pool.query;
    const originalParseResume = aiService.parseResume;
    const originalPdfParserHandler = pdfParserState.parse;
    const records = new Map();
    const inserted = [];
    let pdfParseCalls = 0;
    let docxParseCalls = 0;
    let parsedText;
    const profile = {
        summary: "Experienced developer",
        skills: [],
        education: [],
        experience: [],
        projects: [],
        certifications: [],
        achievements: [],
        languages: [],
        resumeClaims: []
    };

    process.env.JWT_SECRET = secret;
    pdfParserState.parse = async (buffer) => {
        pdfParseCalls += 1;
        assert.ok(buffer.subarray(0, 5).equals(Buffer.from("%PDF-")));
        return { text: "  extracted PDF text  " };
    };
    mammoth.extractRawText = async ({ buffer }) => {
        docxParseCalls += 1;
        assert.deepEqual([...buffer.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
        return { value: "  extracted DOCX text  " };
    };
    aiService.parseResume = async (text) => {
        parsedText = text;
        return profile;
    };
    pool.query = async (sql, values = []) => {
        const query = sql.trimStart();
        if (query.startsWith("INSERT INTO resumes")) {
            const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(inserted.length + 1).padStart(12, "0")}`;
            const [ownerId, fileName, rawText] = values;
            const record = {
                id,
                user_id: ownerId,
                file_name: fileName,
                raw_text: rawText,
                parsed_data: null,
                created_at: "2026-01-01T00:00:00.000Z",
                updated_at: "2026-01-01T00:00:00.000Z"
            };
            records.set(id, record);
            inserted.push(record);
            return { rows: [{ id, file_name: fileName, created_at: record.created_at }] };
        }
        if (query.startsWith("SELECT id, file_name, raw_text FROM resumes")) {
            const record = records.get(values[0]);
            return { rows: record?.user_id === values[1] ? [record] : [] };
        }
        if (query.startsWith("SELECT id, file_name, created_at, parsed_data IS NOT NULL AS is_parsed")) {
            return {
                rows: [...records.values()]
                    .filter((record) => record.user_id === values[0])
                    .map(({ id, file_name, created_at, parsed_data }) => ({
                        id,
                        file_name,
                        created_at,
                        is_parsed: parsed_data !== null
                    }))
            };
        }
        if (query.startsWith("UPDATE resumes")) {
            const [serializedProfile, id, ownerId] = values;
            const record = records.get(id);
            if (!record || record.user_id !== ownerId) return { rows: [] };
            record.parsed_data = JSON.parse(serializedProfile);
            record.updated_at = "2026-01-02T00:00:00.000Z";
            return { rows: [record] };
        }
        throw new Error("Unexpected resume query");
    };

    const app = express();
    app.use("/api/resumes", resumeRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/resumes`;
    const token = jwt.sign({}, secret, { subject: userId, algorithm: "HS256" });
    const headers = { authorization: `Bearer ${token}` };

    t.after(async () => {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        pool.query = originalQuery;
        aiService.parseResume = originalParseResume;
        pdfParserState.parse = originalPdfParserHandler;
        mammoth.extractRawText = originalExtractRawText;
        require.cache[pdfParserPath].exports = originalPdfParser;
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    const invalidSignature = await fetch(`${baseUrl}/upload`, {
        method: "POST",
        headers,
        body: uploadForm(Buffer.from("not a PDF"), "invalid.pdf")
    });
    assert.equal(invalidSignature.status, 400);
    assert.deepEqual(await invalidSignature.json(), { error: "The uploaded file is not a valid PDF or DOCX" });

    const emptyFile = await fetch(`${baseUrl}/upload`, {
        method: "POST",
        headers,
        body: uploadForm(Buffer.alloc(0), "empty.pdf")
    });
    assert.equal(emptyFile.status, 400);

    const invalidType = await fetch(`${baseUrl}/upload`, {
        method: "POST",
        headers,
        body: uploadForm(Buffer.from("text"), "resume.txt")
    });
    assert.equal(invalidType.status, 400);
    assert.equal(inserted.length, 0);

    const oversized = await fetch(`${baseUrl}/upload`, {
        method: "POST",
        headers,
        body: uploadForm(Buffer.alloc(10 * 1024 * 1024 + 1), "oversized.pdf")
    });
    assert.equal(oversized.status, 413);
    assert.deepEqual(await oversized.json(), { error: "File must be 10 MB or smaller" });
    assert.equal(inserted.length, 0);

    const pdfUpload = await fetch(`${baseUrl}/upload`, {
        method: "POST",
        headers,
        body: uploadForm(Buffer.from("%PDF-1.7 synthetic fixture"), "resume.pdf")
    });
    assert.equal(pdfUpload.status, 201);
    const pdfResume = await pdfUpload.json();
    assert.equal(inserted[0].raw_text, "extracted PDF text");
    assert.equal(pdfParseCalls, 1);

    const docxUpload = await fetch(`${baseUrl}/upload`, {
        method: "POST",
        headers,
        body: uploadForm(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]), "resume.docx")
    });
    assert.equal(docxUpload.status, 201);
    assert.equal(inserted[1].raw_text, "extracted DOCX text");
    assert.equal(docxParseCalls, 1);

    const otherUserToken = jwt.sign({}, secret, {
        subject: "33333333-3333-4333-8333-333333333333",
        algorithm: "HS256"
    });
    const otherUserHeaders = { authorization: `Bearer ${otherUserToken}` };
    const foreignParse = await fetch(`${baseUrl}/${encodeURIComponent(pdfResume.id)}/parse`, {
        method: "POST",
        headers: otherUserHeaders
    });
    assert.equal(foreignParse.status, 404);
    assert.equal(parsedText, undefined);

    const foreignList = await fetch(baseUrl, { headers: otherUserHeaders });
    assert.deepEqual((await foreignList.json()).resumes, []);
    const ownerList = await fetch(baseUrl, { headers });
    assert.equal((await ownerList.json()).resumes.length, 2);

    const parseResponse = await fetch(`${baseUrl}/${encodeURIComponent(pdfResume.id)}/parse`, {
        method: "POST",
        headers
    });
    assert.equal(parseResponse.status, 200);
    const parsedResume = await parseResponse.json();
    assert.deepEqual(parsedResume.resume.parsed_data, profile);
    assert.equal(parsedText, "extracted PDF text");
});
