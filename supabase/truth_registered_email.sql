-- Registered provider email is mandatory; domain is not an authorization attribute.
create or replace function public.santa_truth_audit_login(identity_issuer text,identity_subject text,identity_email text,session_hash text)
returns boolean language plpgsql set search_path='' as $$
begin
 if identity_issuer is null or length(identity_issuer) not between 1 and 1024 or identity_subject is null or length(identity_subject) not between 1 and 512 or identity_email is null or length(identity_email)>254 or identity_email !~ '^[^[:space:]@]+@[^[:space:]@.]+([.][^[:space:]@.]+)+$' or session_hash is null or session_hash!~'^[a-f0-9]{64}$' then return false;end if;
 delete from public.santa_truth_login_sessions where expires_at<=now();
 insert into public.santa_truth_login_sessions(token_hash,issuer,subject,email) values(session_hash,identity_issuer,identity_subject,lower(identity_email));
 insert into public.santa_truth_open_audit(issuer,subject,opener_email,action,status) values(identity_issuer,identity_subject,lower(identity_email),'login','success');
 return true;
end $$;
create or replace function public.santa_truth_demo_login(identity_issuer text,identity_subject text,identity_email text,session_hash text)
returns boolean language plpgsql set search_path='' as $$
begin
 if identity_issuer is null or length(identity_issuer) not between 1 and 1024 or identity_subject is null or length(identity_subject) not between 1 and 512 or identity_email is null or length(identity_email)>254 or identity_email !~ '^[^[:space:]@]+@[^[:space:]@.]+([.][^[:space:]@.]+)+$' or session_hash is null or session_hash!~'^[a-f0-9]{64}$' then return false;end if;
 delete from public.santa_truth_demo_sessions where expires_at<=now();
 insert into public.santa_truth_demo_sessions(token_hash,issuer,subject,email,account_label) values(session_hash,identity_issuer,identity_subject,lower(identity_email),lower(identity_email));
 insert into public.santa_truth_demo_audit(issuer,subject,opener_email,account_label,action,status) values(identity_issuer,identity_subject,lower(identity_email),lower(identity_email),'login','success');
 return true;
end $$;
revoke execute on function public.santa_truth_audit_login(text,text,text,text),public.santa_truth_demo_login(text,text,text,text) from public,anon,authenticated;
grant execute on function public.santa_truth_audit_login(text,text,text,text),public.santa_truth_demo_login(text,text,text,text) to service_role;
revoke execute on function public.santa_truth_demo_account_login(text,text,text,text,text) from public,anon,authenticated,service_role;
