const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const pool = require("../dist/config/database.js").default;
const authRoutes = require("../dist/routes/auth.routes.js").default;
const { getAllowedFrontendOrigins } = require("../dist/config/cors.js");

const userId = "22222222-2222-4222-8222-222222222222";
const secret = "auth-api-test-secret";

function result(rows = []) {
    return { rows, rowCount: rows.length };
}

async function startAuthServer(t) {
    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(async () => {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    });
    return `http://127.0.0.1:${server.address().port}/api/auth`;
}

test("CORS allowlist normalizes an origin slash without allowing paths or other hosts", () => {
    const origins = getAllowedFrontendOrigins("https://app.example.test/");
    assert.deepEqual([...origins], ["https://app.example.test"]);
    assert.throws(() => getAllowedFrontendOrigins("https://app.example.test/path"), /valid origin/);
    assert.throws(() => getAllowedFrontendOrigins("https://user:password@app.example.test"), /valid origin/);
    assert.throws(() => getAllowedFrontendOrigins(undefined, true), /FRONTEND_URL must be configured/);
    assert.deepEqual([...getAllowedFrontendOrigins(undefined)], [
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ]);
});

test("registration, duplicate handling, login, and /me work with a mocked database", async (t) => {
    const originalSecret = process.env.JWT_SECRET;
    const originalQuery = pool.query;
    const users = new Map();
    process.env.JWT_SECRET = secret;
    pool.query = async (sql, values = []) => {
        if (sql.startsWith("SELECT id FROM users WHERE email = $1")) {
            const user = users.get(values[0]);
            return result(user ? [{ id: user.id }] : []);
        }
        if (sql.startsWith("INSERT INTO users")) {
            const [name, email, passwordHash] = values;
            if (users.has(email)) {
                throw Object.assign(new Error("unique constraint detail"), { code: "23505" });
            }
            const user = { id: userId, name, email, password_hash: passwordHash };
            users.set(email, user);
            return result([{ id: user.id, name: user.name, email: user.email }]);
        }
        if (sql.startsWith("SELECT id, name, email, password_hash FROM users WHERE email = $1")) {
            const user = users.get(values[0]);
            return result(user ? [user] : []);
        }
        if (sql.startsWith("SELECT id, name, email FROM users WHERE id = $1")) {
            const user = [...users.values()].find((candidate) => candidate.id === values[0]);
            return result(user ? [{ id: user.id, name: user.name, email: user.email }] : []);
        }
        throw new Error("Unexpected auth query");
    };
    t.after(() => {
        pool.query = originalQuery;
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    const baseUrl = await startAuthServer(t);
    const registration = await fetch(`${baseUrl}/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Test User", email: "Test@Example.test", password: "valid-password" })
    });
    assert.equal(registration.status, 201);
    const registered = await registration.json();
    assert.deepEqual(registered.user, {
        id: userId,
        name: "Test User",
        email: "test@example.test"
    });
    assert.equal("password_hash" in registered.user, false);

    const duplicate = await fetch(`${baseUrl}/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Other", email: "test@example.test", password: "valid-password" })
    });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(await duplicate.json(), { error: "Email is already registered" });

    const login = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "TEST@example.test", password: "valid-password" })
    });
    assert.equal(login.status, 200);
    const session = await login.json();
    assert.equal(typeof session.token, "string");
    assert.deepEqual(session.user, registered.user);
    assert.equal("password_hash" in session, false);

    const currentUser = await fetch(`${baseUrl}/me`, {
        headers: { authorization: `Bearer ${session.token}` }
    });
    assert.equal(currentUser.status, 200);
    assert.deepEqual(await currentUser.json(), { user: registered.user });

    const invalidPassword = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "test@example.test", password: "wrong-password" })
    });
    assert.equal(invalidPassword.status, 401);
});

test("registration race duplicate returns 409 and internal failures log only operation and SQLSTATE", async (t) => {
    const originalSecret = process.env.JWT_SECRET;
    const originalQuery = pool.query;
    const originalConsoleError = console.error;
    const logs = [];
    process.env.JWT_SECRET = secret;
    pool.query = async (sql) => {
        if (sql.startsWith("SELECT id FROM users WHERE email = $1")) return result();
        if (sql.startsWith("INSERT INTO users")) {
            throw Object.assign(new Error("sensitive password and database details"), { code: "23505" });
        }
        throw Object.assign(new Error("sensitive password and database details"), { code: "08006" });
    };
    t.after(() => {
        pool.query = originalQuery;
        console.error = originalConsoleError;
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    const baseUrl = await startAuthServer(t);
    const raceDuplicate = await fetch(`${baseUrl}/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Race User", email: "race@example.test", password: "sensitive-password" })
    });
    assert.equal(raceDuplicate.status, 409);

    pool.query = async () => {
        throw Object.assign(new Error("sensitive password and database details"), { code: "08006" });
    };
    console.error = (message) => logs.push(message);
    const failed = await fetch(`${baseUrl}/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Failure User", email: "failure@example.test", password: "never-log-this-password" })
    });
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { error: "Internal server error" });
    assert.deepEqual(logs.map((message) => JSON.parse(message)), [
        { operation: "register", sqlState: "08006" }
    ]);
    assert.doesNotMatch(logs.join(" "), /never-log-this-password|sensitive password|failure@example\.test/);
});
