-- Assertions for the Supabase migrations. Run by tests/supabase/check-migrations.sh against a
-- throwaway local Postgres. Every failed check raises an exception and stops psql.
\set ON_ERROR_STOP on
\o /dev/null
set client_min_messages = notice;

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'CHECK FAILED: %', what; end if;
  raise notice 'ok - %', what;
end $$;

set role service_role;

insert into public.challenges (id, task, target_x, target_y, target_width, target_height, image_path, image_mime,
  image_width, image_height, image_bytes, creator_key_hash, salt, expires_at)
values ('AAAAAAAAAAAAAAAAAAAAAA', 'Find where to export the invoice', 0.6123, 0.1, 0.2, 0.1, 'a.png', 'image/png',
  640, 400, 1000, repeat('a', 64), repeat('0', 32), now() + interval '7 days');

-- First click is scored in the database; the target comes back only with the response.
select pg_temp.check((public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', repeat('1', 64), repeat('e', 64), 0.7, 0.15, 900)
  ->> 'status') = 'created', 'client A first click is recorded');
select pg_temp.check((public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', repeat('1', 64), repeat('e', 64), 0.7, 0.15, 900)
  #>> '{result,hit}') = 'true', 'hit is computed against the stored target');
select pg_temp.check((public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', repeat('1', 64), repeat('e', 64), 0.1, 0.9, 50)
  ->> 'status') = 'repeat', 'client A second click is a repeat');
select pg_temp.check((public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', repeat('1', 64), repeat('e', 64), 0.1, 0.9, 50)
  #>> '{result,x}')::float = 0.7, 'repeat returns the first click, not the new one');
select pg_temp.check((public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', repeat('2', 64), repeat('e', 64), 0.1, 0.9, 99999999)
  ->> 'status') = 'created', 'client B is recorded independently');
select pg_temp.check((select count(*) from public.challenge_responses) = 2, 'two responses stored');
select pg_temp.check((select ms from public.challenge_responses where participant_hash = repeat('2', 64)) = 600000,
  'response time is capped');
select pg_temp.check((select hit from public.challenge_responses where participant_hash = repeat('2', 64)) = false, 'miss stored');
select pg_temp.check(public.clickquest_own_result('AAAAAAAAAAAAAAAAAAAAAA', repeat('2', 64)) #>> '{target,x}' = '0.6123',
  'own result includes the target after responding');
select pg_temp.check(public.clickquest_own_result('AAAAAAAAAAAAAAAAAAAAAA', repeat('3', 64)) is null,
  'no own result before responding');
select pg_temp.check(not exists (select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'clickquest_public_challenges'
    and (column_name like 'target%' or column_name in ('creator_key_hash', 'salt'))),
  'public view has no target, key or salt columns');
select pg_temp.check((select count(*) from information_schema.columns
  where table_schema = 'public' and table_name = 'clickquest_public_challenges') = 7, 'public view has its 7 columns');

do $$ begin
  perform public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', repeat('4', 64), repeat('e', 64), 1.5, 0.5, 10);
  raise exception 'CHECK FAILED: click outside the image accepted';
exception when sqlstate '22023' then raise notice 'ok - click outside the image is rejected';
end $$;

-- Address cap: 2 responses already came from address e...e; 18 more are allowed, then rate-limited.
do $$ declare i int; s text; begin
  for i in 1..18 loop
    s := public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', md5('p' || i) || md5('q' || i), repeat('e', 64), 0.5, 0.5, 10) ->> 'status';
    if s <> 'created' then raise exception 'CHECK FAILED: response % was %', i, s; end if;
  end loop;
  s := public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', md5('p99') || md5('q99'), repeat('e', 64), 0.5, 0.5, 10) ->> 'status';
  if s <> 'rate-limited' then raise exception 'CHECK FAILED: 21st from one address was %', s; end if;
  raise notice 'ok - 21st response from one address is rate-limited';
end $$;

-- Response cap: fill to 500 from distinct addresses, then the challenge is full.
do $$ declare i int; s text; begin
  for i in 1..480 loop
    s := public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', md5('r' || i) || md5('s' || i), md5('a' || i) || md5('b' || i), 0.5, 0.5, 10) ->> 'status';
    if s <> 'created' then raise exception 'CHECK FAILED: fill % was %', i, s; end if;
  end loop;
  s := public.clickquest_record_response('AAAAAAAAAAAAAAAAAAAAAA', md5('late') || md5('late2'), md5('x') || md5('y'), 0.5, 0.5, 10) ->> 'status';
  if s <> 'full' then raise exception 'CHECK FAILED: 501st was %', s; end if;
  raise notice 'ok - 501st response is rejected as full';
end $$;

-- Expiry.
insert into public.challenges (id, task, target_x, target_y, target_width, target_height, image_path, image_mime,
  image_width, image_height, image_bytes, creator_key_hash, salt, created_at, expires_at)
values ('BBBBBBBBBBBBBBBBBBBBBB', 'Find the old settings page', 0.1, 0.1, 0.2, 0.2, 'b.webp', 'image/webp',
  640, 400, 1000, repeat('b', 64), repeat('0', 32), now() - interval '2 days', now() - interval '1 second');
select pg_temp.check((public.clickquest_record_response('BBBBBBBBBBBBBBBBBBBBBB', repeat('1', 64), repeat('e', 64), 0.2, 0.2, 10)
  ->> 'status') = 'not-found', 'expired challenge does not accept responses');
select pg_temp.check(not exists (select 1 from public.clickquest_public_challenges where id = 'BBBBBBBBBBBBBBBBBBBBBB'),
  'expired challenge is hidden from the public view');
select pg_temp.check((public.clickquest_delete_challenge('BBBBBBBBBBBBBBBBBBBBBB', repeat('b', 64)) ->> 'status') = 'not-found',
  'expired challenge cannot be managed');
select pg_temp.check((select array_agg(p) from public.clickquest_purge_expired() p) = array['b.webp'],
  'purge removes expired challenges and returns their image paths');

-- Creator-only deletion.
select pg_temp.check((public.clickquest_delete_challenge('AAAAAAAAAAAAAAAAAAAAAA', repeat('f', 64)) ->> 'status') = 'forbidden',
  'wrong creator key cannot delete');
select pg_temp.check(exists (select 1 from public.challenges where id = 'AAAAAAAAAAAAAAAAAAAAAA'), 'challenge kept after wrong key');
select pg_temp.check(public.clickquest_delete_challenge('AAAAAAAAAAAAAAAAAAAAAA', repeat('a', 64))
  = '{"status": "deleted", "image_path": "a.png"}'::jsonb, 'creator key deletes and returns the image path');
select pg_temp.check((select count(*) from public.challenge_responses) = 0, 'responses are deleted with the challenge');
select pg_temp.check((public.clickquest_delete_challenge('AAAAAAAAAAAAAAAAAAAAAA', repeat('a', 64)) ->> 'status') = 'not-found',
  'second delete reports not-found');

-- Constraints.
do $$ begin
  insert into public.challenges (id, task, target_x, target_y, target_width, target_height, image_path, image_mime,
    image_width, image_height, image_bytes, creator_key_hash, salt, expires_at)
  values ('CCCCCCCCCCCCCCCCCCCCCC', 'Target outside the image', 0.9, 0.1, 0.2, 0.1, 'c.png', 'image/png',
    640, 400, 1000, repeat('c', 64), repeat('0', 32), now() + interval '1 day');
  raise exception 'CHECK FAILED: target outside image accepted';
exception when check_violation then raise notice 'ok - target outside the image is rejected';
end $$;
do $$ begin
  insert into public.challenges (id, task, target_x, target_y, target_width, target_height, image_path, image_mime,
    image_width, image_height, image_bytes, creator_key_hash, salt, expires_at)
  values ('DDDDDDDDDDDDDDDDDDDDDD', 'Expiry far in the future', 0.1, 0.1, 0.2, 0.1, 'd.png', 'image/png',
    640, 400, 1000, repeat('d', 64), repeat('0', 32), now() + interval '31 days');
  raise exception 'CHECK FAILED: 31-day expiry accepted';
exception when check_violation then raise notice 'ok - expiry over 30 days is rejected';
end $$;
do $$ begin
  insert into public.challenges (id, task, target_x, target_y, target_width, target_height, image_path, image_mime,
    image_width, image_height, image_bytes, creator_key_hash, salt, expires_at)
  values ('../../etc/passwd', 'Path traversal id', 0.1, 0.1, 0.2, 0.1, 'e.png', 'image/png',
    640, 400, 1000, repeat('e', 64), repeat('0', 32), now() + interval '1 day');
  raise exception 'CHECK FAILED: non-opaque id accepted';
exception when check_violation then raise notice 'ok - ids must be 22-character opaque tokens';
end $$;

-- Public API roles see nothing.
insert into public.challenges (id, task, target_x, target_y, target_width, target_height, image_path, image_mime,
  image_width, image_height, image_bytes, creator_key_hash, salt, expires_at)
values ('EEEEEEEEEEEEEEEEEEEEEE', 'Find the billing page', 0.1, 0.1, 0.2, 0.1, 'f.png', 'image/png',
  640, 400, 1000, repeat('e', 64), repeat('0', 32), now() + interval '1 day');
reset role;
set role anon;
do $$ begin
  perform 1 from public.challenges;
  raise exception 'CHECK FAILED: anon can read challenges';
exception when insufficient_privilege then raise notice 'ok - anon cannot read challenges';
end $$;
do $$ begin
  perform 1 from public.clickquest_public_challenges;
  raise exception 'CHECK FAILED: anon can read the public view directly';
exception when insufficient_privilege then raise notice 'ok - anon cannot read the view directly';
end $$;
do $$ begin
  perform public.clickquest_record_response('EEEEEEEEEEEEEEEEEEEEEE', repeat('1', 64), repeat('e', 64), 0.2, 0.2, 10);
  raise exception 'CHECK FAILED: anon can record responses';
exception when insufficient_privilege then raise notice 'ok - anon cannot call the response function';
end $$;
do $$ begin
  perform public.clickquest_delete_challenge('EEEEEEEEEEEEEEEEEEEEEE', repeat('e', 64));
  raise exception 'CHECK FAILED: anon can delete';
exception when insufficient_privilege then raise notice 'ok - anon cannot call the delete function';
end $$;
reset role;
set role authenticated;
do $$ begin
  perform 1 from public.challenge_responses;
  raise exception 'CHECK FAILED: authenticated can read responses';
exception when insufficient_privilege then raise notice 'ok - authenticated cannot read responses';
end $$;
reset role;
select pg_temp.check((select public = false and file_size_limit = 8388608 from storage.buckets where id = 'challenge-images'),
  'private image bucket with an 8 MB limit');
\echo ALL MIGRATION CHECKS PASSED
