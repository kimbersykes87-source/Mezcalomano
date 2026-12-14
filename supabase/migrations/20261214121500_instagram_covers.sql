-- Instagram image links expire, so the nightly job keeps a copy of each new post's cover.
insert into storage.buckets (id, name, public)
values ('instagram-covers', 'instagram-covers', true)
on conflict (id) do nothing;
