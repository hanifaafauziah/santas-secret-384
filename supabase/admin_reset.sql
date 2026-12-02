create table public.santa_v2_reset_log (
 id bigint generated always as identity primary key,
 actor uuid not null,
 action text not null check(action in ('resetIndividual','resetProgress','resetRandomization')),
 nosis text,
 affected integer not null,
 created_at timestamptz not null default now()
);
alter table public.santa_v2_reset_log enable row level security;
revoke all on public.santa_v2_reset_log from public,anon,authenticated;
grant select,insert on public.santa_v2_reset_log to service_role;
grant usage on sequence public.santa_v2_reset_log_id_seq to service_role;
create function public.santa_v2_reset(action text,payload jsonb,actor uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare n integer; target text;
begin
 if actor is null or not exists(select 1 from public.santa_admins a where a.user_id=actor and a.active) then raise exception 'Akses khusus panitia.';end if;
 perform pg_advisory_xact_lock(3842026);
 if action='resetIndividual' then
  target:=trim(payload->>'nosis');
  if payload->>'confirmation' is distinct from 'RESET' or target is null or target !~ '^[0-9]{1,12}$' then raise exception 'NOSIS dan konfirmasi RESET wajib.';end if;
  update public.santa_v2_people set confirmed_at=null,revealed_at=null,given_at=null where nosis=target;
  get diagnostics n=row_count;
  if n<>1 then raise exception 'Nomor serdik tidak ditemukan.';end if;
 elsif action='resetProgress' then
  if payload->>'confirmation' is distinct from 'RESET SEMUA' then raise exception 'Konfirmasi RESET SEMUA wajib.';end if;
  update public.santa_v2_people set confirmed_at=null,revealed_at=null,given_at=null;
  get diagnostics n=row_count;
 elsif action='resetRandomization' then
  if payload->>'confirmation' is distinct from 'RESET RANDOMISASI' then raise exception 'Konfirmasi RESET RANDOMISASI wajib.';end if;
  update public.santa_v2_settings set released=false,locked=false where id;
  update public.santa_v2_people set recipient=null,confirmed_at=null,revealed_at=null,given_at=null;
  get diagnostics n=row_count;
 else raise exception 'Reset tidak tersedia.';end if;
 insert into public.santa_v2_reset_log(actor,action,nosis,affected) values(actor,action,target,n);
 return jsonb_build_object('affected',n,'action',action);
end $$;
revoke execute on function public.santa_v2_reset(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.santa_v2_reset(text,jsonb,uuid) to service_role;