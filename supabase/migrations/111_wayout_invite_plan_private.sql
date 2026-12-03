-- A friend who kept it private: the inviter must not see whether they made a
-- plan (the privacy page promises it). 2 Dec 2026. Nobody was affected: 0 referrals.
create or replace function public.wayout_my_invites()
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(x order by x.is_main desc, x.created_at desc), '[]'::json)
  from (
    select i.label is null as is_main, i.label, i.code, i.opened, i.created_at,
      coalesce((
        select json_agg(json_build_object(
          'name', case when r.show_to_inviter then public.wayout_first_name(r.friend_id) end,
          -- Said yes but has not typed a name yet: not "kept private".
          'shared', r.show_to_inviter,
          'plan', coalesce(r.show_to_inviter, false) and exists (select 1 from public.wayout_sessions s where s.user_id = r.friend_id and s.map is not null),
          'paying', false,
          'joined', r.created_at) order by r.created_at desc)
        from public.wayout_referrals r where r.invite_id = i.id
      ), '[]'::json) as friends
    from public.wayout_invites i
    where i.user_id = auth.uid()
  ) x
$$;
grant execute on function public.wayout_my_invites() to authenticated;
