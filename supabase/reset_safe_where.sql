CREATE OR REPLACE FUNCTION public.santa_v2_reset(action text, payload jsonb, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  update public.santa_v2_people set confirmed_at=null,revealed_at=null,given_at=null where confirmed_at is not null or revealed_at is not null or given_at is not null;
  get diagnostics n=row_count;
 elsif action='resetRandomization' then
  if payload->>'confirmation' is distinct from 'RESET RANDOMISASI' then raise exception 'Konfirmasi RESET RANDOMISASI wajib.';end if;
  update public.santa_v2_settings set released=false,locked=false where id;
  update public.santa_v2_people set recipient=null,confirmed_at=null,revealed_at=null,given_at=null where recipient is not null or confirmed_at is not null or revealed_at is not null or given_at is not null;
  get diagnostics n=row_count;
 else raise exception 'Reset tidak tersedia.';end if;
 insert into public.santa_v2_reset_log(actor,action,nosis,affected) values(actor,action,target,n);
 return jsonb_build_object('affected',n,'action',action);
end $function$;
CREATE OR REPLACE FUNCTION public.santa_v2_redraw(action text, payload jsonb, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare n int; i int; j int; l int; rr int; prev_r int; pos int; ids text[]; edges jsonb[]; match_l int[]; match_r int[]; prev int[]; queue int[]; stats jsonb; existing int; prior_revealed int; prior_given int;
begin
 if actor is null or not exists(select 1 from public.santa_admins a where a.user_id=actor and a.active) then raise exception 'Akses khusus panitia.';end if;
 if action not in ('randomize','resetRandomization') then raise exception 'Aksi tidak tersedia.';end if;
 if action='resetRandomization' and payload->>'confirmation' is distinct from 'RESET RANDOMISASI' then raise exception 'Konfirmasi RESET RANDOMISASI wajib.';end if;
 perform pg_advisory_xact_lock(3842026);
 if action='randomize' and (select locked from public.santa_v2_settings where id) then raise exception 'Pasangan sudah terkunci. Gunakan menu acak ulang.';end if;
 select count(*),count(recipient),count(*) filter(where revealed_at is not null),count(*) filter(where given_at is not null) into n,existing,prior_revealed,prior_given from public.santa_v2_people;
 if n<>384 then raise exception 'Master data acara belum lengkap.';end if;
 if prior_given>0 then raise exception 'Acak ulang tidak tersedia setelah pemberian kado tercatat.';end if;
 if exists(select 1 from public.santa_v2_people where syndicate_match is null or company_match is null) then raise exception 'Data pencocokan syndicate atau perusahaan belum lengkap.';end if;
 with roster as materialized (select p.*,row_number() over(order by random())::int as idx from public.santa_v2_people p),
 adjacency as (select a.idx,a.nosis,coalesce((select jsonb_agg(b.idx order by random()) from roster b where a.nosis<>b.nosis and a.element_name<>b.element_name and a.company_match<>b.company_match and a.class_name<>b.class_name and not (string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-')) and (a.recipient is null or a.recipient<>b.nosis)),'[]'::jsonb) as candidates from roster a)
 select array_agg(nosis order by idx),array_agg(candidates order by idx) into ids,edges from adjacency;
 match_l:=array_fill(0,array[n]); match_r:=array_fill(0,array[n]);
 for i in 1..n loop
  prev:=array_fill(0,array[n]);queue:=array[i];pos:=1;rr:=0;
  while pos<=cardinality(queue) and rr=0 loop
   l:=queue[pos];pos:=pos+1;
   for j in select value::int from jsonb_array_elements_text(edges[l]) loop
    if prev[j]=0 then
     prev[j]:=l;
     if match_r[j]=0 then rr:=j;exit;
     else queue:=array_append(queue,match_r[j]);end if;
    end if;
   end loop;
  end loop;
  if rr=0 then raise exception 'Tidak ditemukan pasangan lengkap yang memenuhi semua aturan. Hasil sebelumnya tetap aman.';end if;
  while rr<>0 loop
   l:=prev[rr];prev_r:=match_l[l];match_l[l]:=rr;match_r[rr]:=l;rr:=prev_r;
  end loop;
 end loop;
 if existing>0 then
  insert into public.santa_v2_draw_backup(actor,old_rows) select actor,jsonb_agg(jsonb_build_object('nosis',p.nosis,'recipient',p.recipient,'confirmed',p.confirmed_at,'revealed',p.revealed_at,'given',p.given_at)) from public.santa_v2_people p;
 end if;
 update public.santa_v2_people set recipient=null,confirmed_at=null,revealed_at=null,given_at=null where recipient is not null or confirmed_at is not null or revealed_at is not null or given_at is not null;
 for i in 1..n loop update public.santa_v2_people set recipient=ids[match_l[i]] where nosis=ids[i];end loop;
 select jsonb_build_object('affected',count(*),'unique_recipients',count(distinct a.recipient),'same_self',count(*) filter(where a.nosis=a.recipient),'same_element',count(*) filter(where a.element_name=b.element_name),'same_company',count(*) filter(where a.company_match=b.company_match),'same_syndicate',count(*) filter(where string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-')),'same_class',count(*) filter(where a.class_name=b.class_name),'unknown_company',count(*) filter(where a.company_match='unknown' or b.company_match='unknown'),'prior_revealed',prior_revealed) into stats from public.santa_v2_people a join public.santa_v2_people b on b.nosis=a.recipient;
 if (stats->>'unique_recipients')::int<>n or (stats->>'same_self')::int+(stats->>'same_element')::int+(stats->>'same_company')::int+(stats->>'same_syndicate')::int+(stats->>'same_class')::int<>0 then raise exception 'Validasi pasangan gagal. Tidak ada hasil yang diubah.';end if;
 update public.santa_v2_settings set locked=true,released=true where id;
 if action='resetRandomization' then insert into public.santa_v2_reset_log(actor,action,nosis,affected) values(actor,action,null,n);end if;
 return stats||jsonb_build_object('action',action,'released',true,'assigned',n);
end $function$;
revoke execute on function public.santa_v2_reset(text,jsonb,uuid),public.santa_v2_redraw(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.santa_v2_reset(text,jsonb,uuid),public.santa_v2_redraw(text,jsonb,uuid) to service_role;