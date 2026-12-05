-- Demo: trust authenticated OIDC issuer/subject, not email domain.
alter table public.santa_truth_demo_sessions alter column email drop not null, add column account_label text;
alter table public.santa_truth_demo_audit alter column opener_email drop not null, add column account_label text;
create function public.santa_truth_demo_account_login(identity_issuer text,identity_subject text,identity_account text,identity_email text,session_hash text)
returns boolean language plpgsql set search_path='' as $$
begin
 if identity_issuer is null or length(identity_issuer) not between 1 and 1024 or identity_subject is null or length(identity_subject) not between 1 and 512 or identity_account is null or length(identity_account) not between 1 and 512 or (identity_email is not null and (length(identity_email)>254 or identity_email !~ '^[^[:space:]@]+@[^[:space:]@]+$')) or session_hash is null or session_hash!~'^[a-f0-9]{64}$' then return false;end if;
 delete from public.santa_truth_demo_sessions where expires_at<=now();
 insert into public.santa_truth_demo_sessions(token_hash,issuer,subject,account_label,email) values(session_hash,identity_issuer,identity_subject,identity_account,identity_email);
 insert into public.santa_truth_demo_audit(issuer,subject,account_label,opener_email,action,status) values(identity_issuer,identity_subject,identity_account,identity_email,'login','success');
 return true;
end $$;
revoke execute on function public.santa_truth_demo_account_login(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.santa_truth_demo_account_login(text,text,text,text,text) to service_role;
CREATE OR REPLACE FUNCTION public.santa_truth_demo_participant(operation text, session_hash text, target_nosis text DEFAULT NULL::text, retry_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s public.santa_truth_demo_sessions%rowtype; outcome text; data jsonb; rn text; label text; profile jsonb; recipient jsonb;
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
 if s.opened_nosis is not null and s.opened_nosis<>target_nosis then outcome:='account_used';
 elsif operation='lookup' then
  if s.opened_nosis is not null then outcome:='already_opened';
  else outcome:='success';data:=jsonb_build_object('self',profile,'canReveal',true,'demo',true);end if;
 elsif retry_key is null or retry_key!~'^[a-f0-9]{64}$' then outcome:='invalid';
 elsif s.opened_nosis is not null and (s.retry_hash is distinct from retry_key or s.retry_until<=now()) then outcome:='already_opened';
 else
  rn:=case when target_nosis='286' then '127' else '286' end;
  label:='Penerima Demo '||rn;
  recipient:=jsonb_build_object('nosis',rn,'name',label,'company','PT Contoh B','group','3','element','2','class','G','fosterFamily','2');
  outcome:=case when s.opened_nosis is null then 'success' else 'retry' end;
  if s.opened_nosis is null then update public.santa_truth_demo_sessions set opened_nosis=target_nosis,retry_hash=retry_key,retry_until=now()+interval '5 minutes' where token_hash=session_hash;end if;
  data:=jsonb_build_object('self',profile,'recipient',recipient,'confirmed',true,'revealed',true,'demo',true);
 end if;
 insert into public.santa_truth_demo_audit(issuer,subject,opener_email,account_label,action,opened_nosis,recipient_nosis,recipient_name,status) values(s.issuer,s.subject,s.email,s.account_label,operation,target_nosis,rn,label,outcome);
 if outcome in ('success','retry') then return data;end if;
 return jsonb_build_object('error',outcome);
end $function$
;
