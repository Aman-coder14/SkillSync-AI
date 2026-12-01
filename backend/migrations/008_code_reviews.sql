BEGIN;

CREATE TABLE IF NOT EXISTS code_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL CHECK (language IN ('cpp', 'java', 'python', 'javascript', 'typescript')),
    review_mode TEXT NOT NULL CHECK (
        review_mode IN ('general', 'bugs', 'security', 'performance', 'code_quality')
    ),
    source_code TEXT NOT NULL CHECK (
        length(source_code) > 0 AND octet_length(source_code) <= 51200
    ),
    review JSONB NOT NULL CHECK (jsonb_typeof(review) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS code_reviews_owner_created_idx
    ON code_reviews (user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS code_review_rate_limits (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    window_started_at TIMESTAMPTZ NOT NULL,
    request_count INTEGER NOT NULL CHECK (request_count > 0)
);

COMMIT;
