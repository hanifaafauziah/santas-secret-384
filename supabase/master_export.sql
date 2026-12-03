create function public.santa_v2_master_export(action text,payload jsonb,actor uuid,actor_email text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r jsonb;
begin
 if action is distinct from 'masterExport' or actor is null or not exists(select 1 from public.santa_admins a where a.user_id=actor and a.active) then raise exception 'Akses khusus panitia.'; end if;
 if actor_email is null or length(actor_email)>320 or position('@' in actor_email)=0 then raise exception 'Email admin tidak tersedia.'; end if;
 select coalesce(jsonb_agg(jsonb_build_array(p.nosis,p.name,p.company,p.group_name,p.element_name,p.class_name,p.syndicate_match,p.foster_family,p.gift_category,case when p.manual_request then 'Ya' else 'Tidak' end,r.nosis,r.name,r.company,r.group_name,r.element_name,r.class_name,r.syndicate_match,r.foster_family,r.gift_category,case when p.confirmed_at is not null then 'Sudah' else 'Belum' end,to_char(p.confirmed_at at time zone 'Asia/Jakarta','YYYY-MM-DD HH24:MI:SS'),case when p.revealed_at is not null then 'Sudah' else 'Belum' end,to_char(p.revealed_at at time zone 'Asia/Jakarta','YYYY-MM-DD HH24:MI:SS'),case when p.given_at is not null then 'Sudah' else 'Belum' end,to_char(p.given_at at time zone 'Asia/Jakarta','YYYY-MM-DD HH24:MI:SS')) order by p.nosis::integer),'[]'::jsonb)
 into r from public.santa_v2_people p left join public.santa_v2_people r on r.nosis=p.recipient;
 insert into public.santa_v2_admin_activity(actor,email,action,detail) values(actor,actor_email,'masterExport',jsonb_build_object('requested_count',jsonb_array_length(r)));
 return jsonb_build_object('rows',r,'count',jsonb_array_length(r));
end $$;
revoke execute on function public.santa_v2_master_export(text,jsonb,uuid,text) from public,anon,authenticated;
grant execute on function public.santa_v2_master_export(text,jsonb,uuid,text) to service_role;