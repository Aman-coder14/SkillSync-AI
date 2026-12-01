BEGIN;

CREATE TABLE IF NOT EXISTS coding_problems (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    constraints TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    topic TEXT NOT NULL,
    difficulty TEXT NOT NULL CHECK (difficulty IN ('introductory', 'intermediate', 'advanced')),
    supported_languages TEXT[] NOT NULL CHECK (
        cardinality(supported_languages) > 0 AND
        supported_languages <@ ARRAY['cpp', 'java', 'python']::TEXT[]
    ),
    starter_code JSONB NOT NULL DEFAULT '{}'::JSONB CHECK (jsonb_typeof(starter_code) = 'object'),
    time_complexity_guidance TEXT,
    space_complexity_guidance TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (slug, version)
);

CREATE TABLE IF NOT EXISTS coding_test_cases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    problem_id UUID NOT NULL REFERENCES coding_problems(id) ON DELETE CASCADE,
    input TEXT NOT NULL,
    expected_output TEXT NOT NULL,
    is_hidden BOOLEAN NOT NULL DEFAULT TRUE,
    display_name TEXT,
    sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
    points INTEGER NOT NULL DEFAULT 1 CHECK (points > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (problem_id, sequence_number)
);

CREATE TABLE IF NOT EXISTS coding_interviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'cancelled')),
    selected_topic TEXT NOT NULL,
    starting_difficulty TEXT NOT NULL CHECK (starting_difficulty IN ('introductory', 'intermediate', 'advanced')),
    current_difficulty TEXT NOT NULL CHECK (current_difficulty IN ('introductory', 'intermediate', 'advanced')),
    language TEXT NOT NULL CHECK (language IN ('cpp', 'java', 'python')),
    session_plan JSONB NOT NULL CHECK (
        jsonb_typeof(session_plan) = 'array' AND jsonb_array_length(session_plan) = 3
    ),
    progress JSONB NOT NULL DEFAULT '{"requiredProblemCount":3,"terminalProblemCount":0,"passedProblemCount":0,"percentage":0,"allHiddenTestsPassed":null}'::JSONB
        CHECK (jsonb_typeof(progress) = 'object'),
    current_problem_id UUID REFERENCES coding_problems(id) ON DELETE SET NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (id, user_id),
    CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS coding_submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coding_interview_id UUID NOT NULL,
    problem_id UUID NOT NULL REFERENCES coding_problems(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    operation TEXT NOT NULL CHECK (operation IN ('run', 'submit')),
    source_code TEXT,
    language TEXT NOT NULL CHECK (language IN ('cpp', 'java', 'python')),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
    execution_outcome TEXT CHECK (execution_outcome IN (
        'accepted',
        'wrong_answer',
        'compilation_error',
        'runtime_error',
        'time_limit_exceeded',
        'memory_limit_exceeded',
        'output_limit_exceeded',
        'infrastructure_error'
    )),
    test_summary JSONB CHECK (test_summary IS NULL OR jsonb_typeof(test_summary) = 'object'),
    ai_evaluation JSONB CHECK (ai_evaluation IS NULL OR jsonb_typeof(ai_evaluation) = 'object'),
    idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128 AND idempotency_key !~ '[[:space:]]'),
    payload_fingerprint TEXT NOT NULL CHECK (payload_fingerprint ~ '^[0-9a-f]{64}$'),
    source_code_retain_until TIMESTAMPTZ,
    source_code_deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    FOREIGN KEY (coding_interview_id, user_id)
        REFERENCES coding_interviews(id, user_id) ON DELETE CASCADE,
    UNIQUE (user_id, coding_interview_id, operation, idempotency_key),
    UNIQUE (coding_interview_id, problem_id, operation, attempt_number),
    UNIQUE (id, coding_interview_id),
    CHECK ((source_code IS NULL) = (source_code_deleted_at IS NOT NULL)),
    CHECK (source_code IS NULL OR length(source_code) > 0),
    CHECK ((status IN ('completed', 'failed', 'cancelled')) = (completed_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS coding_execution_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coding_interview_id UUID NOT NULL,
    submission_id UUID NOT NULL UNIQUE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    provider_job_reference TEXT,
    safe_execution_summary JSONB CHECK (
        safe_execution_summary IS NULL OR jsonb_typeof(safe_execution_summary) = 'object'
    ),
    retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    last_error_category TEXT CHECK (last_error_category IN (
        'validation',
        'authorization',
        'compilation_runtime',
        'resource_limit',
        'infrastructure'
    )),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    queued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    FOREIGN KEY (coding_interview_id, user_id)
        REFERENCES coding_interviews(id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (submission_id, coding_interview_id)
        REFERENCES coding_submissions(id, coding_interview_id) ON DELETE CASCADE,
    CHECK ((status IN ('completed', 'failed', 'cancelled')) = (completed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS coding_problems_active_topic_difficulty_idx
    ON coding_problems (topic, difficulty, slug)
    WHERE is_active;

CREATE INDEX IF NOT EXISTS coding_test_cases_problem_visibility_order_idx
    ON coding_test_cases (problem_id, is_hidden, sequence_number);

CREATE INDEX IF NOT EXISTS coding_interviews_user_created_idx
    ON coding_interviews (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS coding_interviews_user_status_updated_idx
    ON coding_interviews (user_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS coding_submissions_owner_created_idx
    ON coding_submissions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS coding_submissions_interview_problem_attempt_idx
    ON coding_submissions (coding_interview_id, problem_id, operation, attempt_number DESC);

CREATE INDEX IF NOT EXISTS coding_submissions_source_retention_idx
    ON coding_submissions (source_code_retain_until)
    WHERE source_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS coding_execution_jobs_owner_status_created_idx
    ON coding_execution_jobs (user_id, status, created_at);

CREATE INDEX IF NOT EXISTS coding_execution_jobs_queue_idx
    ON coding_execution_jobs (queued_at, id)
    WHERE status = 'queued';

CREATE VIEW coding_problem_public_metadata
WITH (security_barrier = TRUE)
AS
SELECT
    id,
    slug,
    title,
    description,
    constraints,
    topic,
    difficulty,
    supported_languages,
    starter_code,
    time_complexity_guidance,
    space_complexity_guidance,
    version
FROM coding_problems
WHERE is_active;

CREATE VIEW coding_sample_test_cases_public
WITH (security_barrier = TRUE)
AS
SELECT
    id,
    problem_id,
    input,
    expected_output,
    display_name,
    sequence_number,
    points
FROM coding_test_cases
WHERE is_hidden = FALSE;

COMMENT ON TABLE coding_test_cases IS
    'Server-side test data. Frontend-facing problem queries must use the public metadata and sample-case views; never select hidden rows for client responses.';
COMMENT ON COLUMN coding_submissions.source_code IS
    'Candidate source; do not write source code to application logs. Retention and deletion are enforced by a separate application policy.';
COMMENT ON COLUMN coding_submissions.source_code_retain_until IS
    'Retention worker index: 90 days after interview completion, or earlier on user deletion request. Backup deletion within 30 days remains an operational requirement.';
COMMENT ON COLUMN coding_submissions.payload_fingerprint IS
    'SHA-256 of the canonical operation request; do not log source code or fingerprint inputs.';
COMMENT ON COLUMN coding_execution_jobs.safe_execution_summary IS
    'Sanitized, size-bounded execution summary only; do not store credentials or unrestricted stdout/stderr/compiler logs.';

COMMIT;
