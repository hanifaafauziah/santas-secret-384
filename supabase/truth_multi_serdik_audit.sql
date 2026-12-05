-- Allow multiple audited targets per authenticated Truth account. Production still enforces one reveal per serdik; recovery keys stay session-bound by the API.
CREATE OR REPLACE FUNCTION public.santa_truth_audit_participant(operation text, session_hash text, target_nosis text DEFAULT NULL::text, retry_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare sess public.santa_truth_login_sessions%rowtype; p public.santa_v2_people%rowtype; settings public.santa_v2_settings%rowtype; prior text; outcome text; data jsonb; recipient text; recipient_label text;
begin
 if operation not in ('me','logout','lookup','reveal') then return jsonb_build_object('error','unknown');end if;
 if operation in ('lookup','reveal','logout') then perform pg_advisory_xact_lock(3842026);end if;
 select * into sess from public.santa_truth_login_sessions where token_hash=session_hash and expires_at>now();
 if sess.token_hash is null then return null;end if;
 if operation='logout' then delete from public.santa_truth_login_sessions where token_hash=session_hash;return jsonb_build_object('signedOut',true);end if;
 select * into settings from public.santa_v2_settings where id;
 select opened_nosis into prior from public.santa_truth_open_audit where issuer=sess.issuer and subject=sess.subject and action='reveal' and status='success' order by id desc limit 1;
 if operation='me' then return jsonb_build_object('email',sess.email,'canReveal',settings.locked and settings.released,'openedNosis',prior);end if;
 if target_nosis is null or target_nosis!~'^[0-9]{1,12}$' then return jsonb_build_object('error','invalid');end if;
 select * into p from public.santa_v2_people where nosis=target_nosis;
 if not coalesce(settings.locked and settings.released,false) then outcome:='closed';
 elsif p.nosis is null then outcome:='not_found';
 elsif operation='lookup' then
   if p.revealed_at is not null then outcome:='already_opened';
   else outcome:='success';data:=jsonb_build_object('self',public.santa_v2_profile(p),'canReveal',true);end if;
 elsif retry_key is null or retry_key!~'^[a-f0-9]{64}$' then outcome:='invalid';
 elsif p.revealed_at is not null and (p.reveal_retry_hash is distinct from encode(sha256(convert_to(retry_key,'UTF8')),'hex') or p.reveal_retry_until is null or p.reveal_retry_until<=now()) then outcome:='already_opened';
 else
   begin
     perform public.santa_v2_rpc('confirm',jsonb_build_object('nosis',target_nosis),null);
     data:=public.santa_v2_rpc('reveal',jsonb_build_object('nosis',target_nosis,'retry_key',retry_key),null);
     if data->'recipient' is null or data->'recipient'='null'::jsonb then outcome:='already_opened';data:=null;
     else
       recipient:=data->'recipient'->>'nosis'; recipient_label:=data->'recipient'->>'name';
       if recipient is null then raise exception 'Missing recipient';end if;
       outcome:=case when p.revealed_at is not null then 'retry' else 'success' end;
     end if;
   exception when raise_exception then outcome:='pairing_invalid';data:=null;recipient:=null;recipient_label:=null;
   end;
 end if;
 insert into public.santa_truth_open_audit(issuer,subject,opener_email,action,opened_nosis,recipient_nosis,recipient_name,status)
 values(sess.issuer,sess.subject,sess.email,operation,target_nosis,recipient,recipient_label,outcome);
 if outcome in ('success','retry') then return data;end if;
 return jsonb_build_object('error',outcome);
end $function$
;
CREATE OR REPLACE FUNCTION public.santa_truth_demo_participant(operation text, session_hash text, target_nosis text DEFAULT NULL::text, retry_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s public.santa_truth_demo_sessions%rowtype; was_opened boolean; outcome text; data jsonb; rn text; label text; profile jsonb; recipient jsonb;
begin
 select * into s from public.santa_truth_demo_sessions where token_hash=session_hash and expires_at>now() for update;
 if not found then return null;end if;
 if operation='me' then return jsonb_build_object('email',s.email,'account',s.account_label,'canReveal',true,'openedNosis',s.opened_nosis,'demo',true);end if;
 if operation='logout' then
  insert into public.santa_truth_demo_audit(issuer,subject,opener_email,account_label,action,status) values(s.issuer,s.subject,s.email,s.account_label,'logout','success');
  delete from public.santa_truth_demo_sessions where token_hash=session_hash;return jsonb_build_object('signedOut',true);
 end if;
 if operation not in ('lookup','reveal') or target_nosis is null or target_nosis!~'^[0-9]{1,12}$' then return jsonb_build_object('error','invalid');end if;
 profile:=jsonb_build_object('nosis',target_nosis,'name','Peserta Demo '||target_nosis,'company','PT Contoh','group','2','element','3','class','H','fosterFamily','1');
 select exists(select 1 from public.santa_truth_demo_audit a where a.issuer=s.issuer and a.subject=s.subject and a.opened_nosis=target_nosis and a.action='reveal' and a.status='success') into was_opened;
 if operation='lookup' then
  if was_opened then outcome:='already_opened';
  else outcome:='success';data:=jsonb_build_object('self',profile,'canReveal',true,'demo',true);end if;
 elsif retry_key is null or retry_key!~'^[a-f0-9]{64}$' then outcome:='invalid';
 elsif was_opened and (s.opened_nosis is distinct from target_nosis or s.retry_hash is distinct from retry_key or s.retry_until is null or s.retry_until<=now()) then outcome:='already_opened';
 else
  rn:=case when target_nosis='286' then '127' else '286' end;
  label:='Penerima Demo '||rn;
  recipient:=jsonb_build_object('nosis',rn,'name',label,'company','PT Contoh B','group','3','element','2','class','G','fosterFamily','2');
  outcome:=case when was_opened then 'retry' else 'success' end;
  if not was_opened then update public.santa_truth_demo_sessions set opened_nosis=target_nosis,retry_hash=retry_key,retry_until=now()+interval '5 minutes' where token_hash=session_hash;end if;
  data:=jsonb_build_object('self',profile,'recipient',recipient,'confirmed',true,'revealed',true,'demo',true);
 end if;
 insert into public.santa_truth_demo_audit(issuer,subject,opener_email,account_label,action,opened_nosis,recipient_nosis,recipient_name,status) values(s.issuer,s.subject,s.email,s.account_label,operation,target_nosis,rn,label,outcome);
 if outcome in ('success','retry') then return data;end if;
 return jsonb_build_object('error',outcome);
end $function$
;
revoke execute on function public.santa_truth_audit_participant(text,text,text,text),public.santa_truth_demo_participant(text,text,text,text) from public,anon,authenticated;
grant execute on function public.santa_truth_audit_participant(text,text,text,text),public.santa_truth_demo_participant(text,text,text,text) to service_role;
notify pgrst, 'reload schema';