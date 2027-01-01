-- Leave old reports unchanged. Unknown historical inputs differ from an empty tape.
ALTER TABLE execution_analytics
    ADD COLUMN tape_window TEXT CHECK (tape_window IN ('LAST_30_MINUTES', 'LAST_10_PRINTS', 'NO_PRINTS')),
    ADD COLUMN tape_print_count BIGINT CHECK (tape_print_count >= 0),
    ADD COLUMN tape_quantity NUMERIC CHECK (tape_quantity >= 0),
    ADD COLUMN last_print_at TIMESTAMPTZ;
