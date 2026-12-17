-- ClickQuest public challenges for hosting on Supabase (Postgres 14+).
-- Mirrors the rules in src/server/rules.ts and the local store in src/server/local-store.ts.
--
-- Access model: only the Next.js server talks to the database, using the service role key
-- (server-side environment variable, never sent to browsers). Row level security is enabled
-- with no policies, and table and function privileges are revoked from anon and authenticated,
-- so the public Supabase API cannot read targets, responses or creator key hashes.

-- ---------- tables ----------

create table public.challenges (
  id               text primary key check (id ~ '^[A-Za-z0-9_-]{22}$'),       -- 128-bit opaque id
  task             text not null check (char_length(task) between 8 and 140),
  target_x         double precision not null,
  target_y         double precision not null,
  target_width     double precision not null,
  target_height    double precision not null,
  image_path       text not null unique,                                      -- object in the challenge-images bucket
  image_mime       text not null check (image_mime in ('image/png', 'image/webp')),
  image_width      integer not null check (image_width between 64 and 8192),
  image_height     integer not null check (image_height between 64 and 8192),
  image_bytes      integer not null check (image_bytes between 1 and 8388608),
  creator_key_hash text not null check (creator_key_hash ~ '^[0-9a-f]{64}$'), -- sha256("creator:" || key)
  salt             text not null check (salt ~ '^[0-9a-f]{32}$'),             -- per-challenge hash salt
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  constraint target_inside_image check (
    target_x >= 0 and target_y >= 0
    and target_width >= 0.02 - 1e-6 and target_height >= 0.02 - 1e-6
    and target_x + target_width <= 1 + 1e-9 and target_y + target_height <= 1 + 1e-9
  ),
  constraint expiry_window check (expires_at > created_at and expires_at <= created_at + interval '30 days')
);
create index challenges_expires_at_idx on public.challenges (expires_at);

create table public.challenge_responses (
  id               bigint generated always as identity primary key,
  challenge_id     text not null references public.challenges (id) on delete cascade,
  participant_hash text not null check (participant_hash ~ '^[0-9a-f]{64}$'),  -- sha256 of salt + browser cookie
  address_hash     text not null check (address_hash ~ '^[0-9a-f]{64}$'),      -- sha256 of salt + network address
  x                double precision not null check (x between 0 and 1),
  y                double precision not null check (y between 0 and 1),
  hit              boolean not null,
  ms               integer not null check (ms between 0 and 600000),
  created_at       timestamptz not null default now(),
  constraint one_response_per_participant unique (challenge_id, participant_hash)
);
create index challenge_responses_address_idx on public.challenge_responses (challenge_id, address_hash);

alter table public.challenges enable row level security;
alter table public.challenge_responses enable row level security;
revoke all on table public.challenges, public.challenge_responses from public, anon, authenticated;

-- Public fields only. Never selects the target or the creator key hash. Like the tables, it is
-- readable only by the service role.
create view public.clickquest_public_challenges as
  select id, task, image_path, image_mime, image_width, image_height, expires_at
  from public.challenges
  where expires_at > now();
revoke all on table public.clickquest_public_challenges from public, anon, authenticated;

-- ---------- functions (service role only) ----------

-- Records one first click. Scores against the stored target inside the database, so the target is
-- returned only together with this participant's own response. Statuses match ChallengeError codes:
-- created | repeat | rate-limited | full | not-found.
create function public.clickquest_record_response(
  p_challenge_id text,
  p_participant_hash text,
  p_address_hash text,
  p_x double precision,
  p_y double precision,
  p_ms integer
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  c public.challenges%rowtype;
  r public.challenge_responses%rowtype;
  max_responses constant integer := 500;          -- CHALLENGE_LIMITS.maxResponses
  max_per_address constant integer := 20;         -- CHALLENGE_LIMITS.maxResponsesPerAddress
  max_ms constant integer := 600000;              -- CHALLENGE_LIMITS.maxMs
begin
  if p_x is null or p_y is null or p_ms is null or p_x < 0 or p_x > 1 or p_y < 0 or p_y > 1 or p_ms < 0 then
    raise exception 'The click must be inside the image.' using errcode = '22023';
  end if;

  -- Row lock serializes concurrent responses to one challenge, so the counts below are exact.
  select * into c from public.challenges where id = p_challenge_id and expires_at > now() for update;
  if not found then
    return jsonb_build_object('status', 'not-found');
  end if;

  select * into r from public.challenge_responses
    where challenge_id = c.id and participant_hash = p_participant_hash;
  if not found then
    if (select count(*) from public.challenge_responses
        where challenge_id = c.id and address_hash = p_address_hash) >= max_per_address then
      return jsonb_build_object('status', 'rate-limited');
    end if;
    if (select count(*) from public.challenge_responses where challenge_id = c.id) >= max_responses then
      return jsonb_build_object('status', 'full');
    end if;
    insert into public.challenge_responses (challenge_id, participant_hash, address_hash, x, y, hit, ms)
    values (
      c.id, p_participant_hash, p_address_hash, p_x, p_y,
      p_x >= c.target_x and p_x <= c.target_x + c.target_width
        and p_y >= c.target_y and p_y <= c.target_y + c.target_height,
      least(p_ms, max_ms)
    )
    returning * into r;
    return jsonb_build_object('status', 'created', 'result', jsonb_build_object(
      'x', r.x, 'y', r.y, 'hit', r.hit, 'ms', r.ms,
      'target', jsonb_build_object('x', c.target_x, 'y', c.target_y, 'width', c.target_width, 'height', c.target_height)));
  end if;

  return jsonb_build_object('status', 'repeat', 'result', jsonb_build_object(
    'x', r.x, 'y', r.y, 'hit', r.hit, 'ms', r.ms,
    'target', jsonb_build_object('x', c.target_x, 'y', c.target_y, 'width', c.target_width, 'height', c.target_height)));
end;
$$;

-- Returns this participant's earlier result (for reloads), or null. Never returns the target otherwise.
create function public.clickquest_own_result(p_challenge_id text, p_participant_hash text)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'x', r.x, 'y', r.y, 'hit', r.hit, 'ms', r.ms,
    'target', jsonb_build_object('x', c.target_x, 'y', c.target_y, 'width', c.target_width, 'height', c.target_height))
  from public.challenges c
  join public.challenge_responses r on r.challenge_id = c.id
  where c.id = p_challenge_id and c.expires_at > now() and r.participant_hash = p_participant_hash;
$$;

-- Creator-only delete. The server hashes the presented key; only a matching hash deletes.
-- Returns {status: deleted | forbidden | not-found, image_path} so the server can remove the image object.
create function public.clickquest_delete_challenge(p_challenge_id text, p_creator_key_hash text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  c public.challenges%rowtype;
begin
  select * into c from public.challenges where id = p_challenge_id and expires_at > now() for update;
  if not found then
    return jsonb_build_object('status', 'not-found');
  end if;
  if c.creator_key_hash <> p_creator_key_hash then
    return jsonb_build_object('status', 'forbidden');
  end if;
  delete from public.challenges where id = c.id;   -- responses cascade
  return jsonb_build_object('status', 'deleted', 'image_path', c.image_path);
end;
$$;

-- Deletes expired challenges and their responses. Returns the image paths to remove from storage.
create function public.clickquest_purge_expired()
returns setof text
language sql
set search_path = public
as $$
  delete from public.challenges where expires_at <= now() returning image_path;
$$;

revoke all on function
  public.clickquest_record_response(text, text, text, double precision, double precision, integer),
  public.clickquest_own_result(text, text),
  public.clickquest_delete_challenge(text, text),
  public.clickquest_purge_expired()
from public, anon, authenticated;

-- UPDATE is needed for the SELECT ... FOR UPDATE row locks; rows are never updated.
grant select, insert, update, delete on table public.challenges to service_role;
grant select, insert on table public.challenge_responses to service_role;
grant select on table public.clickquest_public_challenges to service_role;
grant execute on function
  public.clickquest_record_response(text, text, text, double precision, double precision, integer),
  public.clickquest_own_result(text, text),
  public.clickquest_delete_challenge(text, text),
  public.clickquest_purge_expired()
to service_role;
