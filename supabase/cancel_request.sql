
create function public.santa_v2_cancel_request(action text,payload jsonb,actor uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare g text:=trim(payload->>'giver'); p public.santa_v2_people%rowtype;
begin
 if actor is null or not exists(select 1 from public.santa_admins a where a.user_id=actor and a.active) then raise exception 'Akses khusus panitia.';end if;
 if action<>'requestCancel' or payload->>'confirmation' is distinct from 'BATAL REQUEST' then raise exception 'Konfirmasi pembatalan wajib.';end if;
 perform pg_advisory_xact_lock(3842026);
 select * into p from public.santa_v2_people where nosis=g;
 if p.nosis is null or not p.manual_request then raise exception 'Request tidak ditemukan atau sudah dibatalkan.';end if;
 if p.recipient is distinct from payload->>'recipient' then raise exception 'Pasangan telah berubah. Refresh dashboard.';end if;
 if p.revealed_at is not null or p.given_at is not null then raise exception 'Peserta sudah scratch. Request tetap terkunci.';end if;
 update public.santa_v2_people set manual_request=false where nosis=g;
 insert into public.santa_v2_adjust_log(actor,action,changes) values(actor,action,jsonb_build_object('giver',g,'requested',p.recipient,'pairs','[]'::jsonb,'categories','[]'::jsonb));
 return jsonb_build_object('cancelled',true,'affected',0);
end $$;
revoke execute on function public.santa_v2_cancel_request(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.santa_v2_cancel_request(text,jsonb,uuid) to service_role;
