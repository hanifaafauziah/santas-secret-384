alter table public.santa_v2_people add column foster_family smallint check (foster_family between 1 and 20);
-- Seed foster_family from private master mapping before enabling matching.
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
   if giver_row.syndicate_match is null or recipient_row.syndicate_match is null or btrim(giver_row.syndicate_match)='' or btrim(recipient_row.syndicate_match)='' then raise exception 'Data syndicate perlu dilengkapi sebelum request.';end if;
   if string_to_array(giver_row.syndicate_match,'-') && string_to_array(recipient_row.syndicate_match,'-') then raise exception 'Request tidak dapat disimpan: pemberi dan penerima satu syndicate.';end if;
   if exists(select 1 from public.santa_v2_people where recipient=t and nosis<>g and (revealed_at is not null or given_at is not null or manual_request)) then raise exception 'Penerima pilihan sudah terikat pada peserta yang scratch atau memiliki request terkunci.';end if;
 end if;
 with roster as materialized (
 select p.*,row_number() over(order by p.nosis)::int as idx,
 case when is_category then case when p.nosis=any(members) then 'kepompong' else 'reguler' end else p.gift_category end as new_cat,
 case when not is_category and p.nosis=g then t when p.revealed_at is not null or p.given_at is not null or p.manual_request then p.recipient else null end as fixed
 from public.santa_v2_people p
 ), adjacency as (
 select a.idx,a.nosis,a.new_cat,a.gift_category,a.recipient,a.fixed,
 (select b.idx from roster b where b.nosis=a.recipient) as old_idx,
 coalesce((select jsonb_agg((case when a.element_name=b.element_name then 100 else 0 end + case when a.group_name=b.group_name then 20 else 0 end + case when a.group_name='4' and b.group_name='4' then 10 else 0 end + case when a.class_name=b.class_name then 4 else 0 end + case when a.company_match=b.company_match then 2 else 0 end + case when coalesce(string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-'),false) then 1 else 0 end)*1000+b.idx order by (case when a.element_name=b.element_name then 100 else 0 end + case when a.group_name=b.group_name then 20 else 0 end + case when a.group_name='4' and b.group_name='4' then 10 else 0 end + case when a.class_name=b.class_name then 4 else 0 end + case when a.company_match=b.company_match then 2 else 0 end + case when coalesce(string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-'),false) then 1 else 0 end),(b.nosis=a.recipient) desc,b.idx) from roster b
 where a.nosis<>b.nosis and a.new_cat=b.new_cat and a.foster_family is not null and b.foster_family is not null and a.foster_family<>b.foster_family and a.syndicate_match is not null and b.syndicate_match is not null and btrim(a.syndicate_match)<>'' and btrim(b.syndicate_match)<>'' and not (string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-'))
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
 select jsonb_build_object('same_foster_family',count(*) filter(where p.foster_family=q.foster_family),'same_group',count(*) filter(where p.group_name=q.group_name),'same_group4',count(*) filter(where p.group_name='4' and q.group_name='4'),'same_element',count(*) filter(where p.element_name=q.element_name),'same_class',count(*) filter(where p.class_name=q.class_name),'same_company',count(*) filter(where p.company_match=q.company_match),'same_syndicate',count(*) filter(where string_to_array(p.syndicate_match,'-') && string_to_array(q.syndicate_match,'-'))) into quality from generate_subscripts(ids,1) s(k) join public.santa_v2_people p on p.nosis=ids[s.k] join public.santa_v2_people q on q.nosis=ids[match_l[s.k]];
 changed_count:=jsonb_array_length(changes);category_count:=cardinality(array_positions(cats,'kepompong'));
 if is_apply then
  if payload->>'signature' is distinct from signature then raise exception 'Data berubah sejak preview. Periksa ulang sebelum menyimpan.';end if;
  -- A single transaction, only the givers affected by the matching are changed.
  update public.santa_v2_people p set recipient=null,confirmed_at=null,revealed_at=null,given_at=null
  where p.nosis in (select value->>'giver' from jsonb_array_elements(changes));
  update public.santa_v2_people p set recipient=v.value->>'after' from jsonb_array_elements(changes) v where p.nosis=v.value->>'giver';
  update public.santa_v2_people p set gift_category=v.value->>'after' from jsonb_array_elements(cat_changes) v where p.nosis=v.value->>'nosis';
  if not is_category then update public.santa_v2_people set manual_request=true where nosis=g;end if;
  if (select count(distinct recipient) from public.santa_v2_people)<>n or exists(
    select 1 from public.santa_v2_people p join public.santa_v2_people q on q.nosis=p.recipient
    where p.nosis=q.nosis or p.gift_category<>q.gift_category or p.foster_family is null or q.foster_family is null or p.foster_family=q.foster_family or p.syndicate_match is null or q.syndicate_match is null or btrim(p.syndicate_match)='' or btrim(q.syndicate_match)='' or string_to_array(p.syndicate_match,'-') && string_to_array(q.syndicate_match,'-')
  ) then raise exception 'Validasi akhir gagal. Tidak ada perubahan.';end if;
  insert into public.santa_v2_adjust_log(actor,action,changes) values(actor,action,jsonb_build_object('giver',g,'requested',t,'pairs',changes,'categories',cat_changes));
 end if;
 return jsonb_build_object('signature',signature,'changes',changes,'category_changes',cat_changes,'affected',changed_count,'kepompong',category_count,'reguler',n-category_count,'applied',is_apply,'quality',quality);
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

 with roster as materialized (select p.*,row_number() over(order by random())::int as idx from public.santa_v2_people p),
 adjacency as (select a.idx,a.nosis,coalesce((select jsonb_agg((case when a.element_name=b.element_name then 100 else 0 end + case when a.group_name=b.group_name then 20 else 0 end + case when a.group_name='4' and b.group_name='4' then 10 else 0 end + case when a.class_name=b.class_name then 4 else 0 end + case when a.company_match=b.company_match then 2 else 0 end + case when coalesce(string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-'),false) then 1 else 0 end)*1000+b.idx order by (case when a.element_name=b.element_name then 100 else 0 end + case when a.group_name=b.group_name then 20 else 0 end + case when a.group_name='4' and b.group_name='4' then 10 else 0 end + case when a.class_name=b.class_name then 4 else 0 end + case when a.company_match=b.company_match then 2 else 0 end + case when coalesce(string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-'),false) then 1 else 0 end),(b.nosis=a.recipient),random()) from roster b where a.nosis<>b.nosis and a.gift_category=b.gift_category and a.foster_family is not null and b.foster_family is not null and a.foster_family<>b.foster_family and a.syndicate_match is not null and b.syndicate_match is not null and btrim(a.syndicate_match)<>'' and btrim(b.syndicate_match)<>'' and not (string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-')) and (not a.manual_request or b.nosis=a.recipient) and not exists(select 1 from roster z where z.manual_request and z.recipient=b.nosis and z.nosis<>a.nosis)),'[]'::jsonb) as candidates from roster a)
 select array_agg(nosis order by idx),array_agg(candidates order by idx) into ids,edges from adjacency;
 match_l:=public.santa_v2_ranked_match(edges,null,n);
 if existing>0 then
  insert into public.santa_v2_draw_backup(actor,old_rows) select actor,jsonb_agg(jsonb_build_object('nosis',p.nosis,'recipient',p.recipient,'confirmed',p.confirmed_at,'revealed',p.revealed_at,'given',p.given_at)) from public.santa_v2_people p;
 end if;
 update public.santa_v2_people set recipient=null,confirmed_at=null,revealed_at=null,given_at=null where recipient is not null or confirmed_at is not null or revealed_at is not null or given_at is not null;
 for i in 1..n loop update public.santa_v2_people set recipient=ids[match_l[i]] where nosis=ids[i];end loop;
 select jsonb_build_object('affected',count(*),'unique_recipients',count(distinct a.recipient),'same_foster_family',count(*) filter(where a.foster_family=b.foster_family),'same_self',count(*) filter(where a.nosis=a.recipient),'same_group',count(*) filter(where a.group_name=b.group_name),'same_group4',count(*) filter(where a.group_name='4' and b.group_name='4'),'same_element',count(*) filter(where a.element_name=b.element_name),'same_company',count(*) filter(where a.company_match=b.company_match),'same_syndicate',count(*) filter(where string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-')),'same_class',count(*) filter(where a.class_name=b.class_name),'unknown_company',count(*) filter(where a.company_match='unknown' or b.company_match='unknown'),'prior_revealed',prior_revealed) into stats from public.santa_v2_people a join public.santa_v2_people b on b.nosis=a.recipient;
 if exists(select 1 from public.santa_v2_people a join public.santa_v2_people b on b.nosis=a.recipient where a.gift_category<>b.gift_category or a.foster_family is null or b.foster_family is null or a.foster_family=b.foster_family or a.syndicate_match is null or b.syndicate_match is null or btrim(a.syndicate_match)='' or btrim(b.syndicate_match)='' or string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-')) or (stats->>'unique_recipients')::int<>n or (stats->>'same_self')::int<>0 then raise exception 'Validasi pasangan gagal. Tidak ada hasil yang diubah.';end if;
 update public.santa_v2_settings set locked=true,released=true where id;
 if action='resetRandomization' then insert into public.santa_v2_reset_log(actor,action,nosis,affected) values(actor,action,null,n);end if;
 return stats||jsonb_build_object('action',action,'released',true,'assigned',n);
end $function$;
CREATE OR REPLACE FUNCTION public.santa_v2_admin_diagnostics()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select jsonb_build_object('validation',(select jsonb_build_object(
'total',count(*),'assigned',count(a.recipient),'unique',count(distinct a.recipient),'unassigned',count(*) filter(where b.nosis is null),'foster_family',count(*) filter(where a.foster_family=b.foster_family),'unknown_foster_family',count(*) filter(where a.foster_family is null or b.foster_family is null),'self',count(*) filter(where a.nosis=a.recipient),'group',count(*) filter(where a.group_name=b.group_name),'group4',count(*) filter(where a.group_name='4' and b.group_name='4'),'element',count(*) filter(where a.element_name=b.element_name),'company',count(*) filter(where a.company_match=b.company_match),'syndicate',count(*) filter(where string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-')),'class',count(*) filter(where a.class_name=b.class_name),'category',count(*) filter(where a.gift_category<>b.gift_category),'unknown_company',count(*) filter(where a.company_match is null or b.company_match is null or a.company_match='unknown' or b.company_match='unknown'),'unknown_syndicate',count(*) filter(where a.syndicate_match is null or b.syndicate_match is null))
from public.santa_v2_people a left join public.santa_v2_people b on b.nosis=a.recipient),
'history',(select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at desc),'[]'::jsonb) from (select created_at,action,affected,nosis from public.santa_v2_reset_log union all select created_at,action,coalesce(jsonb_array_length(changes->'pairs'),0),changes->>'giver' from public.santa_v2_adjust_log order by created_at desc limit 30) h))
$function$;
CREATE OR REPLACE FUNCTION public.santa_v2_ranked_match(edges jsonb[], old_indices integer[], n integer)
 RETURNS integer[]
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare ml int[]:=array_fill(0,array[n]); mr int[]:=array_fill(0,array[n]); prev int[]; queue int[]; tier int; i int; j int; l int; rr int; pos int; last_r int; raw int; changed bool;
begin
 if n<2 or n>=1000 or cardinality(edges)<>n then raise exception 'Data pencocokan tidak valid.';end if;
 -- At each tier, retain the existing stricter matching and augment until no unmatched giver can be added.
 foreach tier in array array[0,7,37,137] loop
  if old_indices is not null then
   for i in 1..n loop
    j:=old_indices[i];
    if ml[i]=0 and j is not null and mr[j]=0 and exists(select 1 from jsonb_array_elements_text(edges[i]) x where (x.value::int)%1000=j and (x.value::int)/1000<=tier) then ml[i]:=j;mr[j]:=i;end if;
   end loop;
  end if;
  -- Repeat after successful augmentations so every tier reaches maximum cardinality.
  loop
   changed:=false;
   for i in 1..n loop
    if ml[i]<>0 then continue;end if;
    prev:=array_fill(0,array[n]);queue:=array[i];pos:=1;rr:=0;
    while pos<=cardinality(queue) and rr=0 loop
     l:=queue[pos];pos:=pos+1;
     for raw in select value::int from jsonb_array_elements_text(edges[l]) loop
      if raw/1000>tier then exit;end if;
      j:=raw%1000;
      if prev[j]=0 then
       prev[j]:=l;
       if mr[j]=0 then rr:=j;exit;else queue:=array_append(queue,mr[j]);end if;
      end if;
     end loop;
    end loop;
    if rr<>0 then
     changed:=true;
     while rr<>0 loop l:=prev[rr];last_r:=ml[l];ml[l]:=rr;mr[rr]:=l;rr:=last_r;end loop;
    end if;
   end loop;
   exit when not changed or array_position(ml,0) is null;
  end loop;
  if array_position(ml,0) is null then return ml;end if;
 end loop;
 raise exception 'Pasangan beda syndicate dan keluarga asuh belum lengkap. Tambahkan anggota dari syndicate dan keluarga asuh berbeda atau periksa pasangan/request yang terkunci. Data sebelumnya tetap aman.';
end $function$;
revoke execute on function public.santa_v2_adjust(text,jsonb,uuid),public.santa_v2_redraw(text,jsonb,uuid),public.santa_v2_admin_diagnostics(),public.santa_v2_ranked_match(jsonb[],int[],int) from public,anon,authenticated;
grant execute on function public.santa_v2_adjust(text,jsonb,uuid),public.santa_v2_redraw(text,jsonb,uuid),public.santa_v2_admin_diagnostics(),public.santa_v2_ranked_match(jsonb[],int[],int) to service_role;