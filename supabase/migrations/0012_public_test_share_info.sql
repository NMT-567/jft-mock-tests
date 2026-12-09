-- 0012_public_test_share_info.sql
--
-- Lets the link-preview Worker (cloudflare/share-worker.js) show a test's
-- NAME when its share link is pasted into WhatsApp/Messenger/etc.
-- Previewer bots can't log in and can't run JS, so they can only ever see
-- what a public endpoint returns.
--
-- Deliberately tiny: returns ONLY title + category for a PUBLISHED test,
-- looked up by its (unguessable) uuid. No content, no questions, no answer
-- key. Drafts/archived tests return no row at all.

create or replace function public.get_test_share_info(p_test_id uuid)
returns table (title text, category_name text)
language sql
security definer
set search_path = public
stable
as $$
  select t.title, t.category_name
  from public.tests t
  where t.id = p_test_id
    and t.status = 'published';
$$;

revoke all on function public.get_test_share_info(uuid) from public;
grant execute on function public.get_test_share_info(uuid) to anon, authenticated;
