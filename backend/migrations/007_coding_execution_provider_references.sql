BEGIN;

ALTER TABLE coding_execution_jobs
    ADD COLUMN IF NOT EXISTS provider_submission_references JSONB NOT NULL DEFAULT '[]'::JSONB;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'coding_execution_jobs_provider_refs_array_check'
          AND conrelid = 'coding_execution_jobs'::REGCLASS
    ) THEN
        ALTER TABLE coding_execution_jobs
            ADD CONSTRAINT coding_execution_jobs_provider_refs_array_check
            CHECK (jsonb_typeof(provider_submission_references) = 'array');
    END IF;
END;
$$;

COMMENT ON COLUMN coding_execution_jobs.provider_submission_references IS
    'Private provider references keyed to test-case rows. Never expose this column through API responses.';

COMMIT;
