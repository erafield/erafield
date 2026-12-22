BEGIN;

CREATE ROLE erafield_contact_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_contact_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_contact_writer TO erafield_contact_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE ROLE erafield_qa_contact_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_announcement_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE SCHEMA erafield_contact AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_contact FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE erafield_contact.preferences (
  email text PRIMARY KEY CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email)),
  qa_outreach boolean NOT NULL,
  announcements boolean NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  notice_version text NOT NULL,
  CHECK (qa_outreach OR announcements)
);
CREATE TABLE erafield_contact.pending (
  email text PRIMARY KEY,
  token_digest text UNIQUE NOT NULL CHECK (token_digest ~ '^[0-9a-f]{64}$'),
  qa_outreach boolean NOT NULL,
  announcements boolean NOT NULL,
  requested_at timestamptz NOT NULL,
  notice_version text NOT NULL
);
CREATE TABLE erafield_contact.mail_budget (
  singleton boolean PRIMARY KEY CHECK (singleton),
  window_start timestamptz NOT NULL,
  used int NOT NULL CHECK (used BETWEEN 0 AND 30)
);
INSERT INTO erafield_contact.mail_budget VALUES (true, date_trunc('hour', now()), 0);
ALTER TABLE erafield_contact.preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_contact.pending ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_contact.mail_budget ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA erafield_contact FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION erafield_contact.request_change(address text, digest text, qa boolean, news boolean, notice text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $body$
DECLARE
  t timestamptz := statement_timestamp();
  budget_window timestamptz;
  budget_used int;
BEGIN
  IF address IS NULL OR length(address) NOT BETWEEN 3 AND 254
    OR address <> lower(address) OR address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    OR digest IS NULL OR digest !~ '^[0-9a-f]{64}$' OR qa IS NULL OR news IS NULL
    OR notice IS NULL OR notice !~ '^contact-v[1-9][0-9]{0,3}$' THEN
    RETURN false;
  END IF;

  -- Serialize confirmation-email admissions before checking a recipient's cooldown.
  SELECT window_start, used INTO STRICT budget_window, budget_used
    FROM erafield_contact.mail_budget WHERE singleton FOR UPDATE;
  DELETE FROM erafield_contact.pending WHERE requested_at <= t - interval '1 hour';
  IF (budget_window = date_trunc('hour', t) AND budget_used >= 30)
    OR EXISTS (SELECT FROM erafield_contact.pending WHERE email = address
      AND requested_at > t - interval '10 minutes')
    OR (NOT qa AND NOT news AND NOT EXISTS
      (SELECT FROM erafield_contact.preferences WHERE email = address)) THEN
    RETURN false;
  END IF;

  INSERT INTO erafield_contact.pending VALUES (address, digest, qa, news, t, notice)
    ON CONFLICT (email) DO UPDATE SET token_digest = EXCLUDED.token_digest,
      qa_outreach = EXCLUDED.qa_outreach, announcements = EXCLUDED.announcements,
      requested_at = EXCLUDED.requested_at, notice_version = EXCLUDED.notice_version;
  UPDATE erafield_contact.mail_budget SET
    used = CASE WHEN budget_window = date_trunc('hour', t) THEN budget_used + 1 ELSE 1 END,
    window_start = date_trunc('hour', t)
    WHERE singleton;
  RETURN true;
END;
$body$;

CREATE FUNCTION erafield_contact.confirm_change(digest text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $body$
DECLARE
  preference erafield_contact.pending%ROWTYPE;
BEGIN
  IF digest IS NULL OR digest !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
  -- Share the admission lock so a replacement and a confirmation have a single order.
  PERFORM 1 FROM erafield_contact.mail_budget WHERE singleton FOR UPDATE;
  DELETE FROM erafield_contact.pending WHERE token_digest = digest
    RETURNING * INTO preference;
  IF NOT FOUND OR preference.requested_at <= statement_timestamp() - interval '1 hour' THEN
    RETURN false;
  END IF;
  IF NOT preference.qa_outreach AND NOT preference.announcements THEN
    DELETE FROM erafield_contact.preferences WHERE email = preference.email;
    RETURN true;
  END IF;
  INSERT INTO erafield_contact.preferences (email, qa_outreach, announcements, notice_version)
    VALUES (preference.email, preference.qa_outreach, preference.announcements, preference.notice_version)
    ON CONFLICT (email) DO UPDATE SET qa_outreach = EXCLUDED.qa_outreach,
      announcements = EXCLUDED.announcements, notice_version = EXCLUDED.notice_version,
      confirmed_at = EXCLUDED.confirmed_at;
  RETURN true;
END;
$body$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_contact FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA erafield_contact TO erafield_contact_writer, erafield_qa_contact_reader, erafield_announcement_reader;
GRANT EXECUTE ON FUNCTION erafield_contact.request_change(text,text,boolean,boolean,text),
  erafield_contact.confirm_change(text) TO erafield_contact_writer;
GRANT SELECT (email, confirmed_at) ON erafield_contact.preferences TO erafield_qa_contact_reader, erafield_announcement_reader;
CREATE POLICY qa_contacts ON erafield_contact.preferences FOR SELECT TO erafield_qa_contact_reader USING (qa_outreach);
CREATE POLICY announcement_contacts ON erafield_contact.preferences FOR SELECT TO erafield_announcement_reader USING (announcements);
COMMIT;
