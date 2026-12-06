-- Questions the assistant could not answer from the documents.
-- The owner answers them in the admin page; the answer is saved as a new document (document_id),
-- so the assistant knows it from then on.
CREATE TABLE unanswered_questions (
    id                BIGSERIAL PRIMARY KEY,
    -- Random id the customer's browser keeps to check for the owner's answer later.
    -- Random (not 1, 2, 3...) so nobody can guess other people's ids.
    token             UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    question          TEXT NOT NULL,          -- standalone version (follow-ups rewritten), shown to the owner
    original_question TEXT NOT NULL,          -- exactly what the customer typed the first time
    ask_count         INT NOT NULL DEFAULT 1, -- how many times it was asked while still open
    status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'dismissed')),
    answer            TEXT,
    document_id       BIGINT REFERENCES documents(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_asked_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    answered_at       TIMESTAMPTZ
);

-- Only one OPEN row per question (ignoring upper/lower case): asking again bumps ask_count instead
CREATE UNIQUE INDEX unanswered_questions_open_unique
    ON unanswered_questions (lower(question))
    WHERE status = 'open';
