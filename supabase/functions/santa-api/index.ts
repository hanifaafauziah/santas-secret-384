const url=Deno.env.get("SUPABASE_URL")!;
const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const participants=new Set(["authenticateParticipant","getParticipantDashboard","validateSession","getGiftResult","getEventStatus","assignGiftNumber","revealMysteryGift","logout"]);
const admins=new Set(["getAdminDashboard","importParticipants","generateAccessCodes","setParticipation","verifyGiftSubmission","verifyGiftClaim","generateGiftAssignments","finalizeGiftAssignments","validateRandomization","controlEvent","unlockScratchCards","saveStation","exportData"]);
Deno.serve(async (req:Request)=>{
 const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS, GET","Cache-Control":"no-store","Content-Type":"application/json; charset=utf-8","X-Content-Type-Options":"nosniff"};
 const send=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method==="GET")return send({service:"Santa's Secret 384",status:"ok"});
 if(req.method!=="POST")return send({error:"Metode tidak tersedia."},405);
 try{
 const text=await req.text();if(text.length>300000)return send({error:"Permintaan terlalu besar."},413);
 const {method,args=[]}=JSON.parse(text);
 if(typeof method!=="string"||!Array.isArray(args)||args.length>5||(!participants.has(method)&&!admins.has(method)))return send({error:"Permintaan tidak valid."},400);
 let actor=null;
 if(admins.has(method)){
 const auth=req.headers.get("authorization");if(!auth?.startsWith("Bearer "))return send({error:"Akses khusus panitia."},401);
 const u=await fetch(url+"/auth/v1/user",{headers:{apikey:key,Authorization:auth}});
 if(!u.ok)return send({error:"Sesi berakhir. Silakan masuk kembali."},401);
 actor=(await u.json()).id;if(!actor)return send({error:"Akses khusus panitia."},403);
 }
 const r=await fetch(url+"/rest/v1/rpc/santa_rpc",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({method,args,actor})});
 const j=await r.json();
 if(!r.ok){const msg=j.code==="P0001"?String(j.message).slice(0,300):"Permintaan belum berhasil. Coba kembali atau hubungi panitia.";return send({error:msg},400)}
 if(j?.error)return send({error:String(j.error)},method==="authenticateParticipant"?401:403);
 return send({data:j});
 }catch{return send({error:"Koneksi belum berhasil. Coba kembali."},400)}
});