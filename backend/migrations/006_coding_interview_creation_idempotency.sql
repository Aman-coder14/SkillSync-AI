BEGIN;

ALTER TABLE coding_interviews
    ADD COLUMN IF NOT EXISTS creation_idempotency_key TEXT,
    ADD COLUMN IF NOT EXISTS creation_request_fingerprint TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'coding_interviews_creation_idempotency_pair_check'
          AND conrelid = 'coding_interviews'::REGCLASS
    ) THEN
        ALTER TABLE coding_interviews
            ADD CONSTRAINT coding_interviews_creation_idempotency_pair_check
            CHECK (
                (creation_idempotency_key IS NULL AND creation_request_fingerprint IS NULL)
                OR (
                    creation_idempotency_key IS NOT NULL
                    AND length(creation_idempotency_key) BETWEEN 16 AND 128
                    AND creation_idempotency_key !~ '[[:space:]]'
                    AND creation_request_fingerprint ~ '^[0-9a-f]{64}$'
                )
            );
    END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS coding_interviews_user_creation_idempotency_idx
    ON coding_interviews (user_id, creation_idempotency_key)
    WHERE creation_idempotency_key IS NOT NULL;

COMMIT;
