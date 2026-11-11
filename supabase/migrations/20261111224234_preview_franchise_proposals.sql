-- Master previews use the reviewer branch of proposal_role_select. A role
-- preview has no franchise-user identity for private drafts or named shares.
create function public.preview_franchise_proposals(
  p_franchise_id text,
  p_role text,
  p_proposal_number text default null
)
returns table (
  proposal_json jsonb,
  franchise_id text,
  designer_auth_user_id uuid,
  designer_name text,
  designer_role text,
  designer_code text,
  status text,
  owner_auth_user_id uuid,
  content_revision bigint,
  collaboration_enabled boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.proposal_json, p.franchise_id, p.designer_auth_user_id,
    p.designer_name::text, p.designer_role::text, p.designer_code::text,
    p.status::text, p.owner_auth_user_id, p.content_revision::bigint,
    p.collaboration_enabled
  from public.franchise_proposals p
  join public.franchises f on f.id = p.franchise_id
  where (select public.current_user_is_master())
    and p_role in ('owner', 'admin', 'bookkeeper')
    and f.id = p_franchise_id
    and coalesce(f.is_active, true)
    and f.deleted_at is null
    and lower(coalesce(p.status, p.proposal_json->>'status', 'draft')) <> 'draft'
    and (p_proposal_number is null or p.proposal_number = p_proposal_number)
  order by p.updated_at desc, p.proposal_number;
$$;

revoke all on function public.preview_franchise_proposals(text, text, text) from public, anon;
grant execute on function public.preview_franchise_proposals(text, text, text) to authenticated;
