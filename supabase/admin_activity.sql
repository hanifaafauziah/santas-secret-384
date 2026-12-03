create table public.santa_v2_admin_activity (
 id bigint generated always as identity primary key,
 actor uuid not null,
 email text,
 action text not null,
 detail jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default clock_timestamp(),
 source text not null default 'api'
);
alter table public.santa_v2_admin_activity enable row level security;
revoke all on public.santa_v2_admin_activity from public,anon,authenticated,service_role;
grant select,insert on public.santa_v2_admin_activity to service_role;
grant usage on sequence public.santa_v2_admin_activity_id_seq to service_role;
create index santa_v2_activity_recent_idx on public.santa_v2_admin_activity(created_at desc,id desc);
insert into public.santa_v2_admin_activity(actor,email,action,detail,created_at,source)
select l.actor,u.email,l.action,jsonb_strip_nulls(jsonb_build_object('nosis',l.nosis,'affected',l.affected)),l.created_at,'legacy' from public.santa_v2_reset_log l left join auth.users u on u.id=l.actor
union all
select l.actor,u.email,l.action,jsonb_strip_nulls(jsonb_build_object('affected',l.changes->'affected','giver',l.changes->'giver','recipient',l.changes->'recipient')),l.created_at,'legacy' from public.santa_v2_adjust_log l left join auth.users u on u.id=l.actor;
create function public.santa_v2_admin_activity_rpc(action text,payload jsonb,actor uuid,actor_email text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb; details jsonb; q text; filter_action text; pg int; total int; from_day date; to_day date;
begin
 if actor is null or not exists(select 1 from public.santa_admins a where a.user_id=actor and a.active) then raise exception 'Akses khusus panitia.'; end if;
 if actor_email is null or length(actor_email)>320 or position('@' in actor_email)=0 then raise exception 'Email admin tidak tersedia.'; end if;
 if jsonb_typeof(payload) is distinct from 'object' then raise exception 'Permintaan tidak valid.';end if;
 if action='activityList' then
  q:=left(lower(coalesce(payload->>'q','')),200);filter_action:=coalesce(payload->>'filter','');
  begin
   from_day:=nullif(payload->>'dateFrom','')::date;to_day:=nullif(payload->>'dateTo','')::date;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Rentang tanggal tidak valid.';end;
  if from_day is not null and to_day is not null and from_day>to_day then raise exception 'Tanggal awal tidak boleh setelah tanggal akhir.';end if;
  pg:=case when coalesce(payload->>'page','') ~ '^[0-9]{1,6}$' then greatest(1,(payload->>'page')::int) else 1 end;
  select count(*) into total from public.santa_v2_admin_activity h where (filter_action='' or h.action=filter_action) and (from_day is null or h.created_at >= (from_day::timestamp at time zone 'Asia/Jakarta')) and (to_day is null or h.created_at < ((to_day+1)::timestamp at time zone 'Asia/Jakarta')) and (q='' or strpos(lower(coalesce(h.email,'')||' '||h.action||' '||h.detail::text),q)>0);
  pg:=least(pg,greatest(1,(total+19)/20));
  return jsonb_build_object('total',total,'page',pg,'rows',(select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) from (select h.id,h.email,h.action,h.detail,h.created_at,h.source from public.santa_v2_admin_activity h where (filter_action='' or h.action=filter_action) and (from_day is null or h.created_at >= (from_day::timestamp at time zone 'Asia/Jakarta')) and (to_day is null or h.created_at < ((to_day+1)::timestamp at time zone 'Asia/Jakarta')) and (q='' or strpos(lower(coalesce(h.email,'')||' '||h.action||' '||h.detail::text),q)>0) order by h.created_at desc,h.id desc limit 20 offset ((pg-1)*20)) x));
 elsif action='adminList' then return public.santa_v2_rpc(action,payload,actor);
 elsif action in ('randomize','resetRandomization') then result:=public.santa_v2_redraw(action,payload,actor);
 elsif action in ('resetIndividual','resetProgress') then result:=public.santa_v2_reset(action,payload,actor);
 elsif action='requestCancel' then result:=public.santa_v2_cancel_request(action,payload,actor);
 elsif action in ('requestPreview','categoryPreview') then return public.santa_v2_adjust(action,payload,actor);
 elsif action in ('requestApply','categoryApply') then result:=public.santa_v2_adjust(action,payload,actor);
 elsif action in ('import','release') then result:=public.santa_v2_rpc(action,payload,actor);
 elsif action in ('adminLogin','adminLogout','exportAll','exportFiltered','copyPending') then result:=jsonb_build_object('recorded',true);
 else raise exception 'Aksi tidak tersedia.';end if;
 details:=jsonb_strip_nulls(jsonb_build_object('nosis',case when action='resetIndividual' then left(payload->>'nosis',12) end,'giver',case when action in ('requestApply','requestCancel') then left(payload->>'giver',12) end,'recipient',case when action in ('requestApply','requestCancel') then left(payload->>'recipient',12) end,'affected',coalesce(result->'affected',result->'assigned',result->'imported'),'kepompong',result->'kepompong','reguler',result->'reguler','released',result->'released','requested_count',case when action in ('exportAll','exportFiltered','copyPending') and coalesce(payload->>'count','')~'^[0-9]{1,3}$' then (payload->>'count')::int end));
 insert into public.santa_v2_admin_activity(actor,email,action,detail) values(actor,actor_email,action,details);
 return result;
end $$;
revoke execute on function public.santa_v2_admin_activity_rpc(text,jsonb,uuid,text) from public,anon,authenticated;
grant execute on function public.santa_v2_admin_activity_rpc(text,jsonb,uuid,text) to service_role;