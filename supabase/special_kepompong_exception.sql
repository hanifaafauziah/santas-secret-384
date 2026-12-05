CREATE OR REPLACE FUNCTION public.santa_v2_adjust(action text, payload jsonb, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare n int; i int; j int; l int; rr int; prev_r int; pos int; k int;
 ids text[]; cats text[]; old_cats text[]; old_ids text[]; fixed_ids text[]; old_indices int[]; edges jsonb[]; match_l int[]; match_r int[]; prev int[]; queue int[];
 g text:=trim(payload->>'giver'); t text:=trim(payload->>'recipient'); members text[]; giver_row public.santa_v2_people%rowtype; recipient_row public.santa_v2_people%rowtype;
 changes jsonb; cat_changes jsonb; signature text; is_category boolean; is_apply boolean; fixed_bad int; actual int; changed_count int; category_count int; locked_count int; quality jsonb;
begin
 if actor is null or not exists(select 1 from public.santa_admins ad where ad.user_id=actor and ad.active) then raise exception 'Akses khusus panitia.';end if;
 if action not in ('requestPreview','requestApply','categoryPreview','categoryApply') or jsonb_typeof(payload)<>'object' then raise exception 'Permintaan tidak valid.';end if;
 is_category:=action in ('categoryPreview','categoryApply'); is_apply:=action in ('requestApply','categoryApply');
 perform pg_advisory_xact_lock(3842026);
 if not exists(select 1 from public.santa_v2_settings where id and locked) then raise exception 'Randomisasi belum tersedia.';end if;
 select count(*) into n from public.santa_v2_people;
 if n<>384 or (select count(distinct recipient) from public.santa_v2_people)<>n then raise exception 'Pasangan master belum lengkap.';end if;
 if is_category then
   if jsonb_typeof(payload->'members') is distinct from 'array' or jsonb_array_length(payload->'members')>n then raise exception 'Daftar kategori tidak valid.';end if;
   select coalesce(array_agg(distinct trim(value)),'{}'::text[]) into members from jsonb_array_elements_text(payload->'members');
   if exists(select 1 from unnest(members) m where m is null or m !~ '^[0-9]{1,12}$' or not exists(select 1 from public.santa_v2_people p where p.nosis=m)) then raise exception 'Ada nomor serdik Kepompong yang tidak ditemukan.';end if;
   if cardinality(members)=1 or n-cardinality(members)=1 then raise exception 'Satu kategori tidak boleh hanya berisi satu peserta.';end if;
 else
   if g is null or t is null or g !~ '^[0-9]{1,12}$' or t !~ '^[0-9]{1,12}$' or g=t then raise exception 'Pilih dua peserta yang berbeda.';end if;
   select * into giver_row from public.santa_v2_people where nosis=g;
   select * into recipient_row from public.santa_v2_people where nosis=t;
   if giver_row.nosis is null or recipient_row.nosis is null then raise exception 'Peserta tidak ditemukan.';end if;
   if giver_row.revealed_at is not null or giver_row.given_at is not null then raise exception 'Pemberi sudah scratch. Penerima tidak boleh diubah.';end if;
   if giver_row.gift_category<>recipient_row.gift_category then raise exception 'Request ditolak: kategori harus sama.';end if;
   if giver_row.foster_family is null or recipient_row.foster_family is null then raise exception 'Data keluarga asuh belum lengkap.';end if;
   if giver_row.foster_family=recipient_row.foster_family then raise exception 'Request tidak dapat disimpan: pemberi dan penerima satu keluarga asuh.';end if;
   if giver_row.group_name=recipient_row.group_name and giver_row.element_name=recipient_row.element_name then raise exception 'Request ditolak: peserta satu grup wajib berbeda elemen.';end if;
   if exists(select 1 from public.santa_v2_people where recipient=t and nosis<>g and (revealed_at is not null or given_at is not null or manual_request)) then raise exception 'Penerima pilihan sudah terikat pada peserta yang scratch atau memiliki request terkunci.';end if;
 end if;
 with roster as materialized (
 select p.*,row_number() over(order by p.nosis)::int as idx,
 case when is_category then case when p.nosis=any(members) then 'kepompong' else 'reguler' end else p.gift_category end as new_cat,
 case when not is_category and p.nosis=g then t when p.revealed_at is not null or p.given_at is not null or (p.manual_request and not (is_category and p.gift_category='kepompong' and (not (p.nosis=any(members)) or not (p.recipient=any(members))))) then p.recipient else null end as fixed
 from public.santa_v2_people p
 ), adjacency as (
 select a.idx,a.nosis,a.new_cat,a.gift_category,a.recipient,a.fixed,
 (select b.idx from roster b where b.nosis=a.recipient) as old_idx,
 coalesce((select jsonb_agg(b.idx order by (case when a.group_name=b.group_name then 1000 else 0 end + case when a.element_name=b.element_name then 100 else 0 end + case when a.company_match=b.company_match then 2 else 0 end),(b.nosis=a.recipient) desc,b.idx) from roster b
 where a.nosis<>b.nosis and a.new_cat=b.new_cat and a.foster_family is not null and b.foster_family is not null and (a.foster_family<>b.foster_family or (a.new_cat='kepompong' and b.new_cat='kepompong' and ((a.nosis='358' and b.nosis='384') or (a.nosis='384' and b.nosis='358')))) and (a.class_name<>b.class_name or a.new_cat='kepompong' or (a.manual_request and a.fixed is not null) or a.revealed_at is not null or a.given_at is not null or (not is_category and a.nosis=g and b.nosis=t)) and (a.group_name<>b.group_name or a.element_name<>b.element_name)
 and (a.fixed is null or b.nosis=a.fixed)
 and not exists(select 1 from roster z where z.fixed=b.nosis and z.nosis<>a.nosis)),'[]'::jsonb) as candidates
 from roster a
 )
 select array_agg(nosis order by idx),array_agg(new_cat order by idx),array_agg(gift_category order by idx),array_agg(recipient order by idx),array_agg(fixed order by idx),array_agg(old_idx order by idx),array_agg(candidates order by idx)
 into ids,cats,old_cats,old_ids,fixed_ids,old_indices,edges from adjacency;
 for i in 1..n loop
  if fixed_ids[i] is not null and jsonb_array_length(edges[i])=0 then raise exception 'Ada pasangan yang sudah scratch atau memiliki request terkunci dan bertentangan dengan pengaturan baru. Tidak ada perubahan.';end if;
 end loop;
 match_l:=public.santa_v2_ranked_match(edges,old_indices,n);
 changes:='[]'::jsonb;cat_changes:='[]'::jsonb;
 for i in 1..n loop
  if old_ids[i] is distinct from ids[match_l[i]] then
   changes:=changes||jsonb_build_array(jsonb_build_object('giver',ids[i],'before',old_ids[i],'after',ids[match_l[i]]));
  end if;
  if old_cats[i]<>cats[i] then cat_changes:=cat_changes||jsonb_build_array(jsonb_build_object('nosis',ids[i],'before',old_cats[i],'after',cats[i]));end if;
 end loop;
 signature:=md5(jsonb_build_object('changes',changes,'categories',cat_changes,'giver',case when is_category then null else g end,'recipient',case when is_category then null else t end,'fixed',to_jsonb(fixed_ids),'old',to_jsonb(old_ids),'old_categories',to_jsonb(old_cats))::text);
 select jsonb_build_object('same_foster_family',count(*) filter(where (p.foster_family=q.foster_family and not (p.gift_category='kepompong' and q.gift_category='kepompong' and ((p.nosis='358' and q.nosis='384') or (p.nosis='384' and q.nosis='358'))))),'same_group',count(*) filter(where p.group_name=q.group_name),'same_group4',count(*) filter(where p.group_name='4' and q.group_name='4'),'same_element',count(*) filter(where p.element_name=q.element_name),'same_class',count(*) filter(where p.class_name=q.class_name),'same_company',count(*) filter(where p.company_match=q.company_match)) into quality from generate_subscripts(ids,1) s(k) join public.santa_v2_people p on p.nosis=ids[s.k] join public.santa_v2_people q on q.nosis=ids[match_l[s.k]];
 changed_count:=jsonb_array_length(changes);category_count:=cardinality(array_positions(cats,'kepompong'));
 if is_apply then
  if payload->>'signature' is distinct from signature then raise exception 'Data berubah sejak preview. Periksa ulang sebelum menyimpan.';end if;
  -- A single transaction, only the givers affected by the matching are changed.
  if is_category then update public.santa_v2_people p set manual_request=false where p.manual_request and p.revealed_at is null and p.given_at is null and p.gift_category='kepompong' and (not (p.nosis=any(members)) or not (p.recipient=any(members)));end if;
  update public.santa_v2_people p set recipient=null,confirmed_at=null,reveal_retry_hash=null,reveal_retry_until=null
  where p.nosis in (select value->>'giver' from jsonb_array_elements(changes)) and p.revealed_at is null and p.given_at is null;
  update public.santa_v2_people p set recipient=v.value->>'after' from jsonb_array_elements(changes) v where p.nosis=v.value->>'giver';
  update public.santa_v2_people p set gift_category=v.value->>'after' from jsonb_array_elements(cat_changes) v where p.nosis=v.value->>'nosis';
  if not is_category then update public.santa_v2_people set manual_request=true where nosis=g;end if;
  if (select count(distinct recipient) from public.santa_v2_people)<>n or exists(
    select 1 from public.santa_v2_people p join public.santa_v2_people q on q.nosis=p.recipient
    where p.nosis=q.nosis or p.gift_category<>q.gift_category or p.foster_family is null or q.foster_family is null or (p.foster_family=q.foster_family and not (p.gift_category='kepompong' and q.gift_category='kepompong' and ((p.nosis='358' and q.nosis='384') or (p.nosis='384' and q.nosis='358')))) or (p.class_name=q.class_name and p.gift_category<>'kepompong' and not p.manual_request and p.revealed_at is null and p.given_at is null) or (p.group_name=q.group_name and p.element_name=q.element_name)
  ) then raise exception 'Validasi akhir gagal. Tidak ada perubahan.';end if;
  insert into public.santa_v2_adjust_log(actor,action,changes) values(actor,action,jsonb_build_object('giver',g,'requested',t,'pairs',changes,'categories',cat_changes));
 end if;
 return jsonb_build_object('signature',signature,'changes',changes,'category_changes',cat_changes,'affected',changed_count,'kepompong',category_count,'reguler',n-category_count,'applied',is_apply,'quality',quality);
end $function$
;
CREATE OR REPLACE FUNCTION public.santa_v2_admin_diagnostics()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select jsonb_build_object('validation',(select jsonb_build_object(
'total',count(*),'assigned',count(a.recipient),'unique',count(distinct a.recipient),'unassigned',count(*) filter(where b.nosis is null),'foster_family',count(*) filter(where a.foster_family=b.foster_family and not (a.gift_category='kepompong' and b.gift_category='kepompong' and ((a.nosis='358' and b.nosis='384') or (a.nosis='384' and b.nosis='358')))),'unknown_foster_family',count(*) filter(where a.foster_family is null or b.foster_family is null),'self',count(*) filter(where a.nosis=a.recipient),'group',count(*) filter(where a.group_name=b.group_name),'group4',count(*) filter(where a.group_name='4' and b.group_name='4'),'element',count(*) filter(where a.element_name=b.element_name),'group_element',count(*) filter(where a.group_name=b.group_name and a.element_name=b.element_name),'company',count(*) filter(where a.company_match=b.company_match),'class',count(*) filter(where (a.class_name=b.class_name and a.gift_category<>'kepompong' and not a.manual_request)),'class_exceptions',count(*) filter(where a.class_name=b.class_name and (a.gift_category='kepompong' or a.manual_request)),'category',count(*) filter(where a.gift_category<>b.gift_category),'unknown_company',count(*) filter(where a.company_match is null or b.company_match is null or a.company_match='unknown' or b.company_match='unknown'))
from public.santa_v2_people a left join public.santa_v2_people b on b.nosis=a.recipient),
'details',(select jsonb_build_object('unassigned',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where b.nosis is null),'[]'::jsonb),'duplicate',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.recipient is not null and a.recipient in (select recipient from public.santa_v2_people where recipient is not null group by recipient having count(*)>1)),'[]'::jsonb),'self',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.nosis=a.recipient),'[]'::jsonb),'category',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.gift_category<>b.gift_category),'[]'::jsonb),'group_element',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.group_name=b.group_name and a.element_name=b.element_name),'[]'::jsonb),'cross_group_same_element',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.group_name<>b.group_name and a.element_name=b.element_name),'[]'::jsonb),'group',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.group_name=b.group_name),'[]'::jsonb),'group4',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.group_name='4' and b.group_name='4'),'[]'::jsonb),'class',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.class_name=b.class_name and a.gift_category<>'kepompong' and not a.manual_request),'[]'::jsonb),'class_exceptions',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.class_name=b.class_name and (a.gift_category='kepompong' or a.manual_request)),'[]'::jsonb),'company',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.company_match=b.company_match),'[]'::jsonb),'foster_family',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.foster_family=b.foster_family and not (a.gift_category='kepompong' and b.gift_category='kepompong' and ((a.nosis='358' and b.nosis='384') or (a.nosis='384' and b.nosis='358')))),'[]'::jsonb),'unknown_company',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.company_match is null or b.company_match is null or a.company_match='unknown' or b.company_match='unknown'),'[]'::jsonb),'unknown_foster_family',coalesce(jsonb_agg(a.nosis order by a.nosis::int) filter(where a.foster_family is null or b.foster_family is null),'[]'::jsonb)) from public.santa_v2_people a left join public.santa_v2_people b on b.nosis=a.recipient),
'history',(select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at desc),'[]'::jsonb) from (select created_at,action,affected,nosis from public.santa_v2_reset_log union all select created_at,action,coalesce(jsonb_array_length(changes->'pairs'),0),changes->>'giver' from public.santa_v2_adjust_log order by created_at desc limit 30) h))
$function$
;
CREATE OR REPLACE FUNCTION public.santa_v2_redraw(action text, payload jsonb, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare n int; i int; j int; l int; rr int; prev_r int; pos int; ids text[]; edges jsonb[]; match_l int[]; match_r int[]; prev int[]; queue int[]; stats jsonb; existing int; prior_revealed int; prior_given int; frozen jsonb; mutable_count int; changed_count int; old_ids text[];
begin
 if actor is null or not exists(select 1 from public.santa_admins a where a.user_id=actor and a.active) then raise exception 'Akses khusus panitia.';end if;
 if action not in ('randomize','resetRandomization') then raise exception 'Aksi tidak tersedia.';end if;
 if action='resetRandomization' and payload->>'confirmation' is distinct from 'RESET RANDOMISASI' then raise exception 'Konfirmasi RESET RANDOMISASI wajib.';end if;
 perform pg_advisory_xact_lock(3842026);
 if action='randomize' and (select locked from public.santa_v2_settings where id) then raise exception 'Pasangan sudah terkunci. Gunakan menu acak ulang.';end if;
 select count(*),count(recipient),count(*) filter(where revealed_at is not null),count(*) filter(where given_at is not null) into n,existing,prior_revealed,prior_given from public.santa_v2_people;
 if n<>384 then raise exception 'Master data acara belum lengkap.';end if;
 select coalesce(jsonb_object_agg(nosis,jsonb_build_object('recipient',recipient,'confirmed',confirmed_at,'revealed',revealed_at,'given',given_at,'retry_hash',reveal_retry_hash,'retry_until',reveal_retry_until)) filter(where revealed_at is not null or given_at is not null or manual_request),'{}'::jsonb),count(*) filter(where revealed_at is null and given_at is null and not manual_request) into frozen,mutable_count from public.santa_v2_people;
 if exists(select 1 from public.santa_v2_people a join public.santa_v2_people b on b.nosis=a.recipient where (a.manual_request or a.revealed_at is not null or a.given_at is not null) and (a.foster_family is null or b.foster_family is null or (a.foster_family=b.foster_family and not (a.gift_category='kepompong' and b.gift_category='kepompong' and ((a.nosis='358' and b.nosis='384') or (a.nosis='384' and b.nosis='358')))) or (a.class_name=b.class_name and a.gift_category<>'kepompong' and not a.manual_request and a.revealed_at is null and a.given_at is null) or (a.group_name=b.group_name and a.element_name=b.element_name))) then raise exception 'Ada pasangan terkunci yang bertentangan dengan aturan saat ini. Tidak ada pasangan yang diubah.';end if;

 with roster as materialized (select p.*,row_number() over(order by random())::int as idx from public.santa_v2_people p),
 adjacency as (select a.idx,a.nosis,coalesce((select jsonb_agg(b.idx order by (-ln(greatest(1-random(),0.000000000001)) / ((case when a.group_name<>b.group_name and a.element_name<>b.element_name then 4.0 when a.group_name<>b.group_name then 2.5 when a.group_name='4' then 1.8 else 1.0 end) * (case when a.company_match=b.company_match then 0.65 else 1.0 end))),b.idx) from roster b where a.nosis<>b.nosis and a.gift_category=b.gift_category and a.foster_family is not null and b.foster_family is not null and (a.foster_family<>b.foster_family or (a.gift_category='kepompong' and b.gift_category='kepompong' and ((a.nosis='358' and b.nosis='384') or (a.nosis='384' and b.nosis='358')))) and (a.class_name<>b.class_name or a.gift_category='kepompong' or a.manual_request or a.revealed_at is not null or a.given_at is not null) and (a.group_name<>b.group_name or a.element_name<>b.element_name) and ((not a.manual_request and a.revealed_at is null and a.given_at is null) or b.nosis=a.recipient) and not exists(select 1 from roster z where (z.manual_request or z.revealed_at is not null or z.given_at is not null) and z.recipient=b.nosis and z.nosis<>a.nosis)),'[]'::jsonb) as candidates from roster a)
 select array_agg(nosis order by idx),array_agg(candidates order by idx) into ids,edges from adjacency;
 select array_agg(p.recipient order by s.i) into old_ids from generate_subscripts(ids,1) s(i) join public.santa_v2_people p on p.nosis=ids[s.i];
 match_l:=public.santa_v2_ranked_match(edges,null,n);
 if existing>0 then
  insert into public.santa_v2_draw_backup(actor,old_rows) select actor,jsonb_agg(jsonb_build_object('nosis',p.nosis,'recipient',p.recipient,'confirmed',p.confirmed_at,'revealed',p.revealed_at,'given',p.given_at)) from public.santa_v2_people p;
 end if;
 select count(*) into changed_count from generate_subscripts(ids,1) s(i) where old_ids[s.i] is distinct from ids[match_l[s.i]];
 update public.santa_v2_people set recipient=null,confirmed_at=null,reveal_retry_hash=null,reveal_retry_until=null where revealed_at is null and given_at is null and not manual_request;
 for i in 1..n loop
  if not (frozen ? ids[i]) then update public.santa_v2_people set recipient=ids[match_l[i]] where nosis=ids[i] and revealed_at is null and given_at is null and not manual_request;end if;
 end loop;
 if exists(select 1 from public.santa_v2_people p where frozen ? p.nosis and frozen->p.nosis is distinct from jsonb_build_object('recipient',p.recipient,'confirmed',p.confirmed_at,'revealed',p.revealed_at,'given',p.given_at,'retry_hash',p.reveal_retry_hash,'retry_until',p.reveal_retry_until)) then raise exception 'Validasi pasangan terkunci gagal.';end if;
 select jsonb_build_object('affected',count(*),'unique_recipients',count(distinct a.recipient),'same_foster_family',count(*) filter(where a.foster_family=b.foster_family),'same_self',count(*) filter(where a.nosis=a.recipient),'same_group',count(*) filter(where a.group_name=b.group_name),'same_group4',count(*) filter(where a.group_name='4' and b.group_name='4'),'same_element',count(*) filter(where a.element_name=b.element_name),'same_company',count(*) filter(where a.company_match=b.company_match),'same_class',count(*) filter(where a.class_name=b.class_name),'unknown_company',count(*) filter(where a.company_match='unknown' or b.company_match='unknown'),'prior_revealed',prior_revealed) into stats from public.santa_v2_people a join public.santa_v2_people b on b.nosis=a.recipient;
 if exists(select 1 from public.santa_v2_people a join public.santa_v2_people b on b.nosis=a.recipient where a.gift_category<>b.gift_category or a.foster_family is null or b.foster_family is null or (a.foster_family=b.foster_family and not (a.gift_category='kepompong' and b.gift_category='kepompong' and ((a.nosis='358' and b.nosis='384') or (a.nosis='384' and b.nosis='358')))) or (a.class_name=b.class_name and a.gift_category<>'kepompong' and not a.manual_request and a.revealed_at is null and a.given_at is null) or (a.group_name=b.group_name and a.element_name=b.element_name)) or (stats->>'unique_recipients')::int<>n or (stats->>'same_self')::int<>0 then raise exception 'Validasi pasangan gagal. Tidak ada hasil yang diubah.';end if;
 update public.santa_v2_settings set locked=true,released=true where id;
 if action='resetRandomization' then insert into public.santa_v2_reset_log(actor,action,nosis,affected) values(actor,action,null,mutable_count);end if;
 return stats||jsonb_build_object('action',action,'released',true,'assigned',n,'affected',mutable_count,'changed',changed_count,'protected',n-mutable_count);
end $function$
;
CREATE OR REPLACE FUNCTION public.santa_v2_rpc(action text, payload jsonb DEFAULT '{}'::jsonb, actor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s public.santa_v2_settings%rowtype; p public.santa_v2_people%rowtype; r public.santa_v2_people%rowtype; n int; ids text[]; shuffled text[]; item jsonb; ids_import text[]:='{}'; idx int; who text; output jsonb; first_reveal boolean := false; retry_key text; retry_hash text;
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
     if exists(select 1 from public.santa_v2_people b where b.nosis=p.recipient and (p.foster_family is null or b.foster_family is null or (p.foster_family=b.foster_family and not (p.gift_category='kepompong' and b.gift_category='kepompong' and ((p.nosis='358' and b.nosis='384') or (p.nosis='384' and b.nosis='358')))) or (p.class_name=b.class_name and p.gift_category<>'kepompong' and not p.manual_request) or (p.group_name=b.group_name and p.element_name=b.element_name))) then raise exception 'Pasangan kamu sedang diperiksa panitia. Hubungi panitia sebelum membuka kartu.';end if;
     retry_key:=payload->>'retry_key';
     if retry_key is not null then
       if retry_key !~ '^[a-f0-9]{64}$' then raise exception 'Token pemulihan tidak valid.';end if;
       retry_hash:=encode(sha256(convert_to(retry_key,'UTF8')),'hex');
     end if;
     first_reveal := p.revealed_at is null;
     if first_reveal then
       update public.santa_v2_people set revealed_at=now(),reveal_retry_hash=retry_hash,reveal_retry_until=case when retry_hash is not null then now()+interval '5 minutes' else null end where nosis=p.nosis returning * into p;
     elsif retry_hash is not null and p.reveal_retry_hash=retry_hash and p.reveal_retry_until>now() then
       first_reveal:=true;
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
   return jsonb_build_object('locked',s.locked,'released',s.released,'event',s.event_at,'diagnostics',public.santa_v2_admin_diagnostics(),'rows',(select coalesce(jsonb_agg(jsonb_build_object('giver',public.santa_v2_profile(a),'category',a.gift_category,'manualRequest',a.manual_request,'recipient',case when b.nosis is not null then public.santa_v2_profile(b) else null end,'confirmed',a.confirmed_at,'revealed',a.revealed_at,'given',a.given_at) order by a.nosis),'[]') from public.santa_v2_people a left join public.santa_v2_people b on b.nosis=a.recipient));
 else raise exception 'Aksi tidak tersedia.';end if;
end$function$
;