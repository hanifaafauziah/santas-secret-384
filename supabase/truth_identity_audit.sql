
create table public.santa_truth_login_sessions (
 token_hash text primary key, issuer text not null, subject text not null, email text not null,
 expires_at timestamptz not null default now()+interval '2 hours'
);
create table public.santa_truth_open_audit (
 id bigint generated always as identity primary key, issuer text not null, subject text not null,
 opener_email text not null, action text not null, opened_nosis text, recipient_nosis text, recipient_name text,
 status text not null, occurred_at timestamptz not null default clock_timestamp()
);
create index santa_truth_login_sessions_expiry on public.santa_truth_login_sessions(expires_at);
create index santa_truth_open_audit_identity on public.santa_truth_open_audit(issuer,subject,occurred_at);
create index santa_truth_open_audit_target on public.santa_truth_open_audit(opened_nosis);
alter table public.santa_truth_login_sessions enable row level security;
alter table public.santa_truth_open_audit enable row level security;
revoke all on public.santa_truth_login_sessions,public.santa_truth_open_audit from public,anon,authenticated;
grant select,insert,update,delete on public.santa_truth_login_sessions to service_role;
grant select,insert on public.santa_truth_open_audit to service_role;
create function public.santa_truth_audit_login(identity_issuer text,identity_subject text,identity_email text,session_hash text)
returns boolean language plpgsql set search_path='' as $$
begin
 if identity_issuer is null or length(identity_issuer)>1024 or identity_subject is null or length(identity_subject) not between 1 and 512 or identity_email is null or length(identity_email)>254 or lower(identity_email)!~'^[^[:space:]@]+@p3md[.]sbm-itb[.]ac[.]id$' or session_hash is null or session_hash!~'^[a-f0-9]{64}$' then return false;end if;
 delete from public.santa_truth_login_sessions where expires_at<=now();
 insert into public.santa_truth_login_sessions(token_hash,issuer,subject,email) values(session_hash,identity_issuer,identity_subject,lower(identity_email));
 insert into public.santa_truth_open_audit(issuer,subject,opener_email,action,status) values(identity_issuer,identity_subject,lower(identity_email),'login','success');
 return true;
end $$;
create function public.santa_truth_audit_participant(operation text,session_hash text,target_nosis text default null,retry_key text default null)
returns jsonb language plpgsql set search_path='' as $$
declare sess public.santa_truth_login_sessions%rowtype; p public.santa_v2_people%rowtype; settings public.santa_v2_settings%rowtype; prior text; outcome text; data jsonb; recipient text; recipient_label text;
begin
 if operation not in ('me','logout','lookup','reveal') then return jsonb_build_object('error','unknown');end if;
 if operation in ('lookup','reveal','logout') then perform pg_advisory_xact_lock(3842026);end if;
 select * into sess from public.santa_truth_login_sessions where token_hash=session_hash and expires_at>now();
 if sess.token_hash is null then return null;end if;
 if operation='logout' then delete from public.santa_truth_login_sessions where token_hash=session_hash;return jsonb_build_object('signedOut',true);end if;
 select * into settings from public.santa_v2_settings where id;
 select opened_nosis into prior from public.santa_truth_open_audit where issuer=sess.issuer and subject=sess.subject and action='reveal' and status='success' order by id limit 1;
 if operation='me' then return jsonb_build_object('email',sess.email,'canReveal',settings.locked and settings.released,'openedNosis',prior);end if;
 if target_nosis is null or target_nosis!~'^[0-9]{1,12}$' then return jsonb_build_object('error','invalid');end if;
 select * into p from public.santa_v2_people where nosis=target_nosis;
 if not coalesce(settings.locked and settings.released,false) then outcome:='closed';
 elsif prior is not null and prior<>target_nosis then outcome:='account_used';
 elsif p.nosis is null then outcome:='not_found';
 elsif operation='lookup' then
   if p.revealed_at is not null then outcome:='already_opened';
   else outcome:='success';data:=jsonb_build_object('self',public.santa_v2_profile(p),'canReveal',true);end if;
 elsif retry_key is null or retry_key!~'^[a-f0-9]{64}$' then outcome:='invalid';
 elsif p.revealed_at is not null and prior is distinct from target_nosis then outcome:='already_opened';
 else
   begin
     perform public.santa_v2_rpc('confirm',jsonb_build_object('nosis',target_nosis),null);
     data:=public.santa_v2_rpc('reveal',jsonb_build_object('nosis',target_nosis,'retry_key',retry_key),null);
     if data->'recipient' is null or data->'recipient'='null'::jsonb then outcome:='already_opened';data:=null;
     else
       recipient:=data->'recipient'->>'nosis'; recipient_label:=data->'recipient'->>'name';
       if recipient is null then raise exception 'Missing recipient';end if;
       outcome:=case when prior=target_nosis then 'retry' else 'success' end;
     end if;
   exception when raise_exception then outcome:='pairing_invalid';data:=null;recipient:=null;recipient_label:=null;
   end;
 end if;
 insert into public.santa_truth_open_audit(issuer,subject,opener_email,action,opened_nosis,recipient_nosis,recipient_name,status)
 values(sess.issuer,sess.subject,sess.email,operation,target_nosis,recipient,recipient_label,outcome);
 if outcome in ('success','retry') then return data;end if;
 return jsonb_build_object('error',outcome);
end $$;
revoke execute on function public.santa_truth_audit_login(text,text,text,text),public.santa_truth_audit_participant(text,text,text,text) from public,anon,authenticated;
grant execute on function public.santa_truth_audit_login(text,text,text,text),public.santa_truth_audit_participant(text,text,text,text) to service_role;
