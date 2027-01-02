import { MigrationInterface, QueryRunner } from 'typeorm';

/** Coordinated offline cutover. User approved discarding old messaging records. */
export class UnifiedInboxOutbox1798894900000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE IF EXISTS sync_issue');
    await runner.query('DROP TABLE IF EXISTS inbox_event, outbox_event');
    await runner.query(`CREATE TABLE inbox_event (
  event_uuid uuid PRIMARY KEY, position bigint NOT NULL,
  producer text NOT NULL, event_type text NOT NULL, schema_version integer NOT NULL,
  occurred_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL, status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz, last_error text,
  processed_at timestamptz,
  CONSTRAINT inbox_event_position_uq UNIQUE(position),
  CONSTRAINT inbox_event_status_ck CHECK(status IN ('pending','processed')),
  CONSTRAINT inbox_event_attempts_ck CHECK(attempts>=0),
  CONSTRAINT inbox_event_schema_ck CHECK(schema_version>0),
  CONSTRAINT inbox_event_payload_ck CHECK(jsonb_typeof(payload)='object')
);
CREATE SEQUENCE inbox_event_position_seq AS bigint CACHE 1 OWNED BY inbox_event.position;
ALTER TABLE inbox_event ALTER COLUMN position SET DEFAULT nextval('inbox_event_position_seq');
CREATE INDEX inbox_event_pending_idx ON inbox_event(position) WHERE status='pending';
CREATE TABLE outbox_event (
  event_uuid uuid PRIMARY KEY, position bigint NOT NULL,
  producer text NOT NULL, event_type text NOT NULL, schema_version integer NOT NULL,
  occurred_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL, status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz, last_error text,
  published_at timestamptz,
  CONSTRAINT outbox_event_position_uq UNIQUE(position),
  CONSTRAINT outbox_event_status_ck CHECK(status IN ('pending','published')),
  CONSTRAINT outbox_event_attempts_ck CHECK(attempts>=0),
  CONSTRAINT outbox_event_schema_ck CHECK(schema_version>0),
  CONSTRAINT outbox_event_payload_ck CHECK(jsonb_typeof(payload)='object')
);
CREATE SEQUENCE outbox_event_position_seq AS bigint CACHE 1 OWNED BY outbox_event.position;
ALTER TABLE outbox_event ALTER COLUMN position SET DEFAULT nextval('outbox_event_position_seq');
CREATE INDEX outbox_event_pending_idx ON outbox_event(position) WHERE status='pending';
`);
  }

  async down(): Promise<void> {
    throw new Error('Event-contract cutover is forward only; discarded event history cannot be recovered');
  }
}
