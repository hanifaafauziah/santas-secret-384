-- Allow the administrator-only matching RPC to finish without widening public timeouts.
alter function public.santa_v2_admin_activity_rpc(text,jsonb,uuid,text) set statement_timeout = '30s';
notify pgrst, 'reload schema';
