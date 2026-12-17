-- Private bucket for challenge screenshots. Objects are served only through the Next.js server
-- (GET /api/challenges/:id/image), which checks expiry first. No storage policies are created,
-- so anon and authenticated users cannot list or read objects directly.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('challenge-images', 'challenge-images', false, 8388608, array['image/png', 'image/webp'])
on conflict (id) do nothing;
