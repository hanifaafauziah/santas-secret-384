create table if not exists public.santa_v2_sso_audit (
  id bigint generated always as identity primary key,
  core_member_id uuid not null,
  nosis text not null,
  action text not null check (action in ('confirm', 'reveal', 'given')),
  created_at timestamptz not null default clock_timestamp()
);

alter table public.santa_v2_sso_audit enable row level security;

revoke all on public.santa_v2_sso_audit from public, anon, authenticated, service_role;
grant select, insert on public.santa_v2_sso_audit to service_role;
grant usage on sequence public.santa_v2_sso_audit_id_seq to service_role;

create index if not exists santa_v2_sso_audit_nosis_idx
  on public.santa_v2_sso_audit (nosis, created_at desc);
