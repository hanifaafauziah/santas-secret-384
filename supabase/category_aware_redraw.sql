CREATE OR REPLACE FUNCTION public.santa_v2_rpc(action text, payload jsonb DEFAULT '{}'::jsonb, actor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s public.santa_v2_settings%rowtype; p public.santa_v2_people%rowtype; r public.santa_v2_people%rowtype; n int; ids text[]; shuffled text[]; item jsonb; ids_import text[]:='{}'; idx int; who text; output jsonb; first_reveal boolean := false;
begin
 if jsonb_typeof(payload)<>'object' then raise exception 'Permintaan tidak valid.';end if;
 if action not in ('lookup','status','adminList') then perform pg_advisory_xact_lock(3842026);end if;
 select * into s from public.santa_v2_settings where id;
 if action='status' then return jsonb_build_object('released',s.released,'event',s.event_at,'server',now());end if;
 if action in ('lookup','confirm','reveal','given') then
   if not s.released then raise exception 'Undian belum dibuka panitia.';end if;
   select * into p from public.santa_v2_people where nosis=trim(payload->>'nosis');
   if p.nosis is null then raise exception 'Nomor serdik tidak ditemukan.';end if;
   if action='confirm' then update public.santa_v2_people set confirmed_at=coalesce(confirmed_at,now()) where nosis=p.nosis returning * into p;
   elsif action='reveal' then
     if p.confirmed_at is null or p.recipient is null then raise exception 'Konfirmasi data terlebih dahulu.';end if;
     first_reveal := p.revealed_at is null;
     if first_reveal then
       update public.santa_v2_people set revealed_at=now() where nosis=p.nosis returning * into p;
     end if;
   elsif action='given' then
     if now()<s.event_at or p.revealed_at is null then raise exception 'Belum waktunya pemberian kado.';end if;
     update public.santa_v2_people set given_at=coalesce(given_at,now()) where nosis=p.nosis returning * into p;
   end if;
   if first_reveal then select * into r from public.santa_v2_people where nosis=p.recipient;end if;
   return jsonb_build_object('self',public.santa_v2_profile(p),'recipient',case when r.nosis is not null then public.santa_v2_profile(r) else null end,'confirmed',p.confirmed_at is not null,'revealed',p.revealed_at is not null,'given',p.given_at is not null,'event',s.event_at,'server',now());
 end if;
 if actor is null or not exists(select 1 from public.santa_admins where user_id=actor and active) then raise exception 'Akses khusus panitia.';end if;
 if action='import' then
   if s.locked then raise exception 'Data terkunci setelah randomisasi.';end if;
   if jsonb_typeof(payload->'rows')<>'array' or jsonb_array_length(payload->'rows') not between 1 and 384 then raise exception 'Jumlah peserta harus 1–384.';end if;
   for item in select value from jsonb_array_elements(payload->'rows') loop
     who:=trim(item->>'nosis');
     if who is null or who !~ '^[0-9]{1,12}$' or who=any(ids_import) or exists(select 1 from public.santa_v2_people where nosis=who) then raise exception 'NOSIS tidak valid atau duplikat: %',coalesce(who,'kosong');end if;
     ids_import:=array_append(ids_import,who);
     insert into public.santa_v2_people(nosis,name,company,group_name,element_name,class_name) values(who,trim(item->>'name'),trim(item->>'company'),trim(item->>'group'),trim(item->>'element'),trim(item->>'class'));
   end loop;
   if (select count(*) from public.santa_v2_people)>384 then raise exception 'Maksimal 384 peserta.';end if;
   return jsonb_build_object('imported',cardinality(ids_import));
 elsif action='randomize' then
   if s.locked then raise exception 'Pasangan sudah permanen.';end if;
   select array_agg(nosis order by nosis),count(*) into ids,n from public.santa_v2_people;
   if n<>384 then raise exception 'Harus tepat 384 peserta sebelum randomisasi.';end if;
   for idx in 1..1000 loop
      select array_agg(v order by random()) into shuffled from unnest(ids) v;
      exit when not exists(select 1 from generate_subscripts(ids,1) j where ids[j]=shuffled[j]);
   end loop;
   if exists(select 1 from generate_subscripts(ids,1) j where ids[j]=shuffled[j]) then raise exception 'Randomisasi belum berhasil.';end if;
   for idx in 1..n loop update public.santa_v2_people set recipient=shuffled[idx] where nosis=ids[idx];end loop;
   update public.santa_v2_settings set locked=true where id;
   return jsonb_build_object('assigned',n);
 elsif action='release' then
   if not s.locked then raise exception 'Randomisasi terlebih dahulu.';end if;
   update public.santa_v2_settings set released=true where id;
   return jsonb_build_object('released',true);
 elsif action='adminList' then
   return jsonb_build_object('locked',s.locked,'released',s.released,'event',s.event_at,'rows',(select coalesce(jsonb_agg(jsonb_build_object('giver',public.santa_v2_profile(a),'category',a.gift_category,'manualRequest',a.manual_request,'recipient',case when b.nosis is not null then public.santa_v2_profile(b) else null end,'confirmed',a.confirmed_at,'revealed',a.revealed_at,'given',a.given_at) order by a.nosis),'[]') from public.santa_v2_people a left join public.santa_v2_people b on b.nosis=a.recipient));
 else raise exception 'Aksi tidak tersedia.';end if;
end$function$;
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
 adjacency as (select a.idx,a.nosis,coalesce((select jsonb_agg(b.idx order by random()) from roster b where a.nosis<>b.nosis and a.gift_category=b.gift_category and (not a.manual_request or b.nosis=a.recipient) and not exists(select 1 from roster z where z.manual_request and z.recipient=b.nosis and z.nosis<>a.nosis) and a.element_name<>b.element_name and a.company_match<>b.company_match and a.class_name<>b.class_name and not (string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-')) and (a.manual_request or a.recipient is null or a.recipient<>b.nosis)),'[]'::jsonb) as candidates from roster a)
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
 if exists(select 1 from public.santa_v2_people a join public.santa_v2_people b on b.nosis=a.recipient where a.gift_category<>b.gift_category) or (stats->>'unique_recipients')::int<>n or (stats->>'same_self')::int+(stats->>'same_element')::int+(stats->>'same_company')::int+(stats->>'same_syndicate')::int+(stats->>'same_class')::int<>0 then raise exception 'Validasi pasangan gagal. Tidak ada hasil yang diubah.';end if;
 update public.santa_v2_settings set locked=true,released=true where id;
 if action='resetRandomization' then insert into public.santa_v2_reset_log(actor,action,nosis,affected) values(actor,action,null,n);end if;
 return stats||jsonb_build_object('action',action,'released',true,'assigned',n);
end $function$;
revoke execute on function public.santa_v2_rpc(text,jsonb,uuid),public.santa_v2_redraw(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.santa_v2_rpc(text,jsonb,uuid),public.santa_v2_redraw(text,jsonb,uuid) to service_role;