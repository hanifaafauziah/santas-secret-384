"use strict";
const $=s=>document.querySelector(s), app=$("#app"), admin=location.pathname.endsWith("admin.html"), demo=new URLSearchParams(location.search).get("demo")==="1";
const URL_BASE="https://uybwxnknvkwtmesgiret.supabase.co", KEY="sb_publishable_O5IIjwjzVHYmD5r-Vfs9rA_WKNuEEvK", EVENT="2026-12-16T10:00:00+07:00";
const TRUTH_AUTH_URL="https://auth.p3mdi.id/application/o/authorize/", TRUTH_END_SESSION_URL="https://auth.p3mdi.id/application/o/p3mdi-core/end-session/", TRUTH_CLIENT_ID="eQnOpRgcnP5q6F29_a4Q4BkxOu-naRUaRqUcmQ8iF04", TRUTH_SCOPES="openid profile core";
let token=sessionStorage.getItem("santaV2Admin")||"", participantToken=sessionStorage.getItem("santaV2TruthToken")||"", current=null, id="", page=1,timer=null, busy=false, adminData=null;
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const art=(name,cls)=>'<svg class="'+cls+'" aria-hidden="true"><use href="#'+name+'"/></svg>';
// Family names verified against the workbook tab names and every enrolled participant's No Helm.
const fosterFamilyNames=["Meteor","Antares","Bulan","Matahari","Neptunus","Komet","Uranus","Andromeda","Bimasakti","Merkurius","Saturnus","Mars","Aries","Jupiter","Aurora","Venus","Orion","Polaris","Bumi","Galaksi"];
function familyName(v){if(v==null||v==="")return "—";return fosterFamilyNames[Number(v)-1]??(fosterFamilyNames.includes(v)?v:"—")}
function displayProfile(p){return p?{...p,fosterFamily:familyName(p.fosterFamily)}:p}
function displayData(action,d){if(!d)return d;if(action==="ssoExchange"&&d.participant)return {...d,participant:displayData("lookup",d.participant)};if(action==="adminList"&&Array.isArray(d.rows))return {...d,rows:d.rows.map(x=>({...x,giver:displayProfile(x.giver),recipient:displayProfile(x.recipient)}))};if(["lookup","confirm","reveal","given"].includes(action)&&(d.self||d.recipient))return {...d,self:displayProfile(d.self),recipient:displayProfile(d.recipient)};return d}
const people=Array.from({length:384},(_,i)=>({nosis:String(i+1),name:"Peserta Demo "+String(i+1).padStart(3,"0"),company:["PT Contoh Nusantara","PT Contoh Energi","PT Contoh Digital"][i%3],group:String(i%8+1),element:String(i%4+1),class:"ABCDEFGH"[i%8],fosterFamily:i%20+1}));
function demoFlags(){try{return JSON.parse(localStorage.getItem("santaV2Demo")||"{}")}catch{return {}}}
function demoAction(action,payload){
 const flags=demoFlags();
 if(action==="status")return {released:true,event:EVENT,server:new Date().toISOString()};
 if(action==="adminList")return {locked:true,released:true,event:EVENT,rows:people.map((p,i)=>({giver:p,recipient:people[(i+137)%384],confirmed:flags[p.nosis]?.confirmed,revealed:flags[p.nosis]?.revealed}))};
 if(["import","randomize","release"].includes(action))throw Error("Mode demo tidak mengubah database asli.");
 const i=people.findIndex(p=>p.nosis===payload.nosis);if(i<0)throw Error("Nomor serdik demo tidak ditemukan.");
 const f=flags[payload.nosis]||{}; const firstReveal=action==="reveal"&&(!f.revealed||(payload.retry_key&&f.retryKey===payload.retry_key&&Date.now()<f.retryUntil));
 if(action==="confirm")f.confirmed=true;
 if(action==="reveal"){if(!f.confirmed)throw Error("Konfirmasi dahulu.");f.revealed=true;if(payload.retry_key){f.retryKey=payload.retry_key;f.retryUntil=Date.now()+300000}}
 flags[payload.nosis]=f;localStorage.setItem("santaV2Demo",JSON.stringify(flags));
 return {self:people[i],recipient:firstReveal?people[(i+137)%384]:null,confirmed:!!f.confirmed,revealed:!!f.revealed,event:EVENT,server:new Date().toISOString()};
}
const loadingCopy={
 lookup:["Mencari data kamu...","Sebentar ya, kami siapkan kejutan kecilmu."],
 confirm:["Menyiapkan kartu rahasiamu...","Satu langkah lagi untuk menemukan penerima kadomu."],
 reveal:["Membuka rahasiamu...","Siapa yang akan menerima kejutan darimu?"],
 status:["Menyiapkan Santa’s Secret...","Sedikit lagi, ya!"],
 ssoExchange:["Masuk dengan P3MDI Truth...","Memverifikasi identitas pesertamu."],
 auth:["Masuk ke dashboard panitia...","Memeriksa akses administrator."],
 adminList:["Memuat dashboard panitia...","Menyiapkan data dan progress peserta."],
 import:["Mengimpor data peserta...","Memeriksa dan menyimpan master data."],
 randomize:["Menyiapkan pasangan kado...","Memastikan setiap peserta mendapat satu penerima."],
 release:["Membuka undian...","Menyiapkan akses untuk seluruh peserta."],
 requestPreview:["Memeriksa request...","Memastikan pasangan tetap unik dan sesuai aturan."],
 requestApply:["Menyimpan request...","Memperbarui pasangan yang terdampak."],
 requestCancel:["Membatalkan request...","Pasangan saat ini tetap sama."],
 categoryPreview:["Memeriksa kategori Kepompong...","Mencari pasangan dalam kategori masing-masing."],
 categoryApply:["Menyimpan kategori...","Memastikan semua pasangan tetap valid."],
 resetIndividual:["Memproses reset peserta...","Memperbarui progress tanpa mengganti penerima."],
 resetProgress:["Memproses reset progress...","Memperbarui status peserta."],
 resetRandomization:["Memproses reset randomisasi...","Mengutamakan beda grup dan elemen, sesuai aturan kelas dan keluarga asuh."],
 logout:["Sampai jumpa!","Menutup sesi panitia."]
};
let loadingDepth=0;
let toastTimer;
function notify(message){let t=$("#uxToast");if(!t){t=document.createElement("div");t.id="uxToast";t.className="ux-toast";t.setAttribute("role","status");document.body.append(t)}t.textContent=message;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{t.hidden=true},6500)}
async function fetchTimed(url,options={},ms=30000){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);try{return await fetch(url,{...options,signal:controller.signal})}catch(e){throw Error(e.name==="AbortError"?"Koneksi terlalu lama. Periksa internet. Untuk perubahan data, refresh dahulu sebelum mengulangi aksi.":"Koneksi gagal. Periksa internet dan coba lagi.")}finally{clearTimeout(timer)}}
function confirmAction({title,description,phrase="",danger=false,accept="Lanjutkan"}){return new Promise(resolve=>{const previous=document.activeElement,d=document.createElement("dialog");d.className="ux-dialog";d.setAttribute("aria-labelledby","uxDialogTitle");d.innerHTML='<form method="dialog"><h2 id="uxDialogTitle">'+esc(title)+'</h2><p>'+esc(description)+'</p>'+(phrase?'<label class="inputlabel" for="uxConfirm">Ketik '+esc(phrase)+' untuk konfirmasi</label><input id="uxConfirm" class="fieldinput" autocomplete="off" spellcheck="false">':'')+'<div class="ux-dialog-actions"><button class="btn secondary" type="button" id="uxCancel">Batal</button><button class="btn '+(danger?"":"green")+'" type="submit" id="uxAccept">'+esc(accept)+'</button></div></form>';document.body.append(d);let result=false;const input=d.querySelector("input"),button=d.querySelector("#uxAccept");if(input){button.disabled=true;input.oninput=()=>button.disabled=input.value.trim()!==phrase}d.querySelector("#uxCancel").onclick=()=>d.close();d.querySelector("form").onsubmit=e=>{e.preventDefault();if(input&&input.value.trim()!==phrase)return;result=true;d.close()};d.addEventListener("close",()=>{d.remove();if(previous?.isConnected&&!previous.disabled)previous.focus();resolve(result)},{once:true});d.showModal();(input||d.querySelector("#uxCancel")).focus()})}

async function withChristmasLoading(action,fn){
 const overlay=$("#christmasLoader"), copy=loadingCopy[action]||["Memproses permintaan...","Sedikit lagi, ya!"];
 const started=performance.now();loadingDepth++;
 $("#loaderTitle").textContent=copy[0];$("#loaderText").textContent=copy[1];
 overlay.hidden=false;app.setAttribute("aria-busy","true");app.inert=true;
 document.querySelector(".top").inert=true;
 try{return await fn()}finally{
 const remaining=150-(performance.now()-started);
 if(remaining>0)await new Promise(resolve=>setTimeout(resolve,remaining));
 if(--loadingDepth===0){overlay.hidden=true;app.removeAttribute("aria-busy");app.inert=false;document.querySelector(".top").inert=false}
 }
}
function publicError(message){return String(message||"Koneksi gagal.").replace(/\bNOSIS\b/gi,"nomor serdik").replace(/Jumlah peserta harus 1[–-]384\./g,"Jumlah peserta tidak sesuai master data acara.").replace(/Maksimal 384 peserta\./g,"Jumlah peserta melebihi kapasitas acara.").replace(/Harus tepat 384 peserta sebelum randomisasi\./g,"Lengkapi seluruh master data sebelum randomisasi.")}
async function api(action,payload={},inline=false){
 const run=async()=>{
 if(demo)return displayData(action,demoAction(action,payload));
 const headers={"Content-Type":"application/json",apikey:KEY};
 if(admin&&token)headers.Authorization="Bearer "+token;
 else if(!admin&&participantToken&&action!=="ssoExchange"&&action!=="status")headers.Authorization="Bearer "+participantToken;
 const r=await fetchTimed(URL_BASE+"/functions/v1/santa-v2",{method:"POST",headers,body:JSON.stringify({action,payload}),cache:"no-store"},["randomize","resetRandomization","requestApply","categoryApply","categoryPreview","requestPreview"].includes(action)?90000:30000);
 const j=await r.json();if(!admin&&!demo&&r.status===401)clearParticipantSession();if(!r.ok||j.error)throw Error(publicError(j.error));return displayData(action,j.data);
 };return inline||["activityList","adminList","exportAll","exportFiltered","masterExport","copyPending","adminLogin","adminLogout"].includes(action)?run():withChristmasLoading(action,run);
}
function error(e){const target=$("#error");if(target){target.textContent=publicError(e.message||String(e));target.hidden=false;target.scrollIntoView({block:"nearest"})}}
async function task(fn){if(busy)return;busy=true;const err=$("#error");if(err)err.hidden=true;const buttons=[...document.querySelectorAll("button")].filter(b=>!b.disabled);buttons.forEach(b=>b.disabled=true);try{await fn()}catch(e){error(e)}finally{busy=false;buttons.forEach(b=>b.disabled=false)}}
function btn(id,text,cls=""){return '<button class="btn '+cls+'" id="'+id+'">'+text+'</button>'}
function shell(n,theme,body){clearInterval(timer);page=n;app.innerHTML='<article class="phone '+theme+'">'+art("pine","branch")+art("pine","branch right")+'<div class="content">'+body+'<div id="error" class="error" role="alert" hidden></div></div>'+art("gift","bottomart")+'<div class="steps" aria-label="Tahap '+n+' dari 4">'+Array.from({length:4},(_,i)=>'<i class="'+(i===n-1?"on":"")+'"></i>').join("")+'</div></article>'}
function profile(p){return '<div class="identity panel"><div class="small">NOMOR SERDIK</div><div class="num">'+esc(p.nosis)+'</div><div class="name">'+esc(p.name)+'</div>'+[["Asal Perusahaan",p.company],["Grup",p.group],["Elemen",p.element],["Kelas",p.class],["Keluarga Asuh",p.fosterFamily??"—"]].map(([k,v])=>'<div class="field"><span>'+k+'</span><b>'+esc(v)+'</b></div>').join("")+'</div>'}
function retryKey(n,create=false){const key="santaPendingReveal:"+n;try{let v=sessionStorage.getItem(key);if(v&&/^[a-f0-9]{64}$/.test(v))return v;if(!create)return null;v=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");sessionStorage.setItem(key,v);return v}catch{return create?Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join(""):null}}
function clearRetry(n){try{sessionStorage.removeItem("santaPendingReveal:"+n)}catch{}}
async function restorePending(){const key=retryKey(id);if(!key){alreadyOpened();return}const r=await api("reveal",{nosis:id,retry_key:key});current=r;if(r.recipient){recipient()}else{clearRetry(id);alreadyOpened()}}
function base64url(bytes){return btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")}
function clearParticipantSession(){participantToken="";current=null;id="";try{sessionStorage.removeItem("santaV2TruthToken");sessionStorage.removeItem("santaV2Pkce")}catch{}}
async function startTruthLogin(){
 if(!crypto?.subtle)throw Error("Browser tidak mendukung enkripsi PKCE. Gunakan browser modern.");
 const verifier=base64url(crypto.getRandomValues(new Uint8Array(32)));
 const state=base64url(crypto.getRandomValues(new Uint8Array(16)));
 const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier)));
 const challenge=base64url(digest);
 sessionStorage.setItem("santaV2Pkce",JSON.stringify({state,verifier}));
 const params=new URLSearchParams({response_type:"code",client_id:TRUTH_CLIENT_ID,redirect_uri:location.origin+"/",scope:TRUTH_SCOPES,state,code_challenge:challenge,code_challenge_method:"S256"});
 location.assign(TRUTH_AUTH_URL+"?"+params.toString());
}
async function routeParticipant(data){
 current=data;id=data?.self?.nosis||"";
 if(current?.revealed){await restorePending()}else if(current?.confirmed){scratch()}else{confirm()}
}
async function handleTruthCallback(){
 const params=new URLSearchParams(location.search);
 const code=params.get("code"),state=params.get("state"),oauthError=params.get("error"),oauthDesc=params.get("error_description");
 history.replaceState({},"","/");
 if(oauthError){clearParticipantSession();login();error(Error(oauthDesc||"Login P3MDI Truth dibatalkan atau gagal."));return}
 let pkce=null;try{pkce=JSON.parse(sessionStorage.getItem("santaV2Pkce")||"null");sessionStorage.removeItem("santaV2Pkce")}catch{}
 if(!code||!state||!pkce||pkce.state!==state||!pkce.verifier){clearParticipantSession();login();error(Error("Sesi login tidak valid atau kedaluwarsa. Silakan masuk lagi."));return}
 try{
  const res=await api("ssoExchange",{code,code_verifier:pkce.verifier,redirect_uri:location.origin+"/"});
  participantToken=res.access_token;
  sessionStorage.setItem("santaV2TruthToken",participantToken);
  await routeParticipant(res.participant);
 }catch(e){
  clearParticipantSession();login();error(e);
 }
}
function login(prefill="",switchPrompt=false){current=null;id="";
 if(demo){
  shell(1,"",art("village","village")+'<h1 class="brand">Santa’s<br>Secret</h1><p class="sub">A Little Gift, A New Connection</p><h2 class="headline">Hello, Secret Santa!</h2><p class="desc">Masukkan nomor serdik, konfirmasi identitas, lalu buka dan simpan kartu rahasiamu. Hasil hanya ditampilkan sekali.</p><form id="login"><label class="inputlabel" for="nosis">Nomor Serdik</label><input class="fieldinput" id="nosis" name="nosis" placeholder="Contoh: 127" inputmode="numeric" pattern="[0-9]{1,12}" maxlength="12" required autocomplete="off"><button class="btn">Masuk &nbsp; →</button></form><p class="small">Mode demo · coba nomor 127, 286 atau 302.</p>');
  $("#nosis").value=typeof prefill==="string"?prefill:"";$("#login").insertAdjacentHTML("afterend",helpCard());$("#login").onsubmit=e=>{e.preventDefault();const n=$("#nosis").value.trim();task(async()=>{current=await api("lookup",{nosis:n});id=n;if(current.revealed){await restorePending()}else if(current.confirmed){scratch()}else{confirm()}})};
  return;
 }
 shell(1,"",art("village","village")+'<h1 class="brand">Santa’s<br>Secret</h1><p class="sub">A Little Gift, A New Connection</p><h2 class="headline">Hello, Secret Santa!</h2><p class="desc">'+(switchPrompt?'Sesi lokal telah dibersihkan. Keluar dari P3MDI Truth terlebih dahulu jika ingin berganti akun, lalu masuk kembali.':'Masuk dengan akun P3MDI Truth untuk konfirmasi identitas, lalu buka dan simpan kartu rahasiamu. Hasil hanya ditampilkan sekali.')+'</p><button class="btn" id="truthLogin" type="button">Masuk dengan P3MDI Truth &nbsp; →</button>'+(switchPrompt?'<a class="btn secondary" id="truthSwitch" href="'+TRUTH_END_SESSION_URL+'">Ganti akun P3MDI Truth</a>':'')+'<p class="small">Identitas dan nomor serdikmu terhubung otomatis dengan akun P3MDI Truth.</p>'+helpCard());
 $("#truthLogin").onclick=()=>task(startTruthLogin);
}
function confirm(){shell(2,"",'<div class="eyebrow">Konfirmasi data diri</div><h1 class="headline">Is This You?</h1><p class="desc">Pastikan data di bawah ini sudah sesuai, ya!</p>'+art("bow","bow")+profile(current.self)+btn("yes","Ya, ini saya &nbsp; →")+btn("no","Bukan saya","secondary"));
 $("#no").onclick=()=>{if(demo){const previous=id;login(previous);$("#nosis").focus();$("#nosis").select()}else{clearParticipantSession();login("",true)}};$("#yes").onclick=()=>task(async()=>{current=await api("confirm",{nosis:id});if(current.revealed){await restorePending()}else scratch()})}
function scratch(){shell(3,"greenphone",'<div class="eyebrow">Your gift recipient</div><h1 class="headline">Your Little<br>Secret</h1><p class="desc">Gosok kartu di bawah ini untuk mengetahui siapa penerima kadomu!</p><div class="scratch"><div class="under"><span id="scratchName" class="scratch-name" aria-hidden="true"></span></div><canvas id="foil" aria-label="Gosok kartu dengan jari atau mouse"></canvas></div><div class="progress" id="scratchProgress" role="progressbar" aria-label="Progress menggosok kartu" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span id="progress" style="width:0"></span></div><p id="pct" class="small" style="color:#f5d698">0% terbuka</p><p id="scratchStatus" class="small scratch-status" role="status"></p><button class="btn secondary" id="accessible" style="color:#fff7e6;border-color:#f5d698">Buka kartu tanpa menggosok</button><p class="small" style="color:#f5d698">Gosok lapisan emas hingga nama penerima terlihat. Undian hanya bisa dibuka sekali, jadi simpan hasilnya, ya!</p>');
 const cv=$("#foil"),ctx=cv.getContext("2d",{willReadFrequently:true}),w=640,h=420;cv.width=w;cv.height=h;const g=ctx.createLinearGradient(0,0,w,h);g.addColorStop(0,"#d3a550");g.addColorStop(.42,"#ffedba");g.addColorStop(.68,"#c79842");g.addColorStop(1,"#ffe4a1");ctx.fillStyle=g;ctx.fillRect(0,0,w,h);ctx.strokeStyle="#fff7dc66";for(let i=-400;i<900;i+=20){ctx.beginPath();ctx.moveTo(i,0);ctx.lineTo(i-350,h);ctx.stroke()}ctx.strokeStyle="#8f652b";ctx.lineWidth=3;ctx.strokeRect(16,16,w-32,h-32);ctx.fillStyle="#94323c";ctx.textAlign="center";ctx.font="bold 60px Georgia";ctx.fillText("✦",w/2,125);ctx.font="bold 53px Georgia";ctx.fillText("Gosok di sini!",w/2,221);ctx.font="25px Arial";ctx.fillText("Temukan penerima kadomu",w/2,274);
 let down=false,prev=null,done=false,strokes=0,opening=false,loaded=false,pendingKey=null,coverage=0;
 const status=$("#scratchStatus"),name=$("#scratchName"),alternative=$("#accessible");
 function updateProgress(value){const progress=Math.min(100,Math.round(value/55*100));$("#progress").style.width=progress+"%";$("#scratchProgress").setAttribute("aria-valuenow",String(progress));$("#pct").textContent=progress+"% terbuka"}
 function finish(){if(done||!loaded)return;done=true;down=false;cv.remove();updateProgress(55);name.removeAttribute("aria-hidden");status.textContent="Rahasiamu sudah terbuka!";alternative.textContent="Lihat detail penerima";alternative.classList.remove("secondary");alternative.classList.add("green");alternative.style.removeProperty("color");alternative.style.removeProperty("border-color");alternative.onclick=()=>recipient()}
 function point(e){const r=cv.getBoundingClientRect();return{x:Math.max(0,Math.min(w,(e.clientX-r.left)*w/r.width)),y:Math.max(0,Math.min(h,(e.clientY-r.top)*h/r.height))}}
 function erase(p,forceCheck=false){if(done||opening)return;ctx.globalCompositeOperation="destination-out";ctx.lineCap="round";ctx.lineJoin="round";ctx.lineWidth=78;ctx.beginPath();ctx.moveTo(prev?.x??p.x,prev?.y??p.y);ctx.lineTo(p.x+.01,p.y+.01);ctx.stroke();prev=p;if(++strokes%4!==0&&!forceCheck)return;const pixels=ctx.getImageData(0,0,w,h).data;let cleared=0,total=0;for(let i=3;i<pixels.length;i+=64){total++;if(pixels[i]<30)cleared++}coverage=Math.round(cleared/total*100);updateProgress(coverage);if(loaded&&coverage>=55)finish();else if(!loaded&&coverage>=6)void openCard(false)}
 async function openCard(skip=false){if(done||opening||busy)return;if(loaded){if(skip)finish();return}opening=true;down=false;prev=null;status.textContent="Menyiapkan nama penerima…";await task(async()=>{try{pendingKey=pendingKey||retryKey(id,true);const result=await api("reveal",{nosis:id,retry_key:pendingKey},true);current=result;if(!result.recipient){if(result.revealed){clearRetry(id);done=true;alreadyOpened();return}throw Error("Kartu belum berhasil dibuka. Coba lagi.")}loaded=true;name.textContent=result.recipient.name;alternative.textContent="Buka kartu sepenuhnya";status.textContent="Lanjutkan menggosok untuk melihat namanya!";if(skip||coverage>=55)finish()}catch(e){status.textContent="Nama belum berhasil dimuat. Gosok lagi atau klik coba lagi.";alternative.textContent="Coba buka kartu lagi";throw e}finally{opening=false}})}
 cv.onpointerdown=e=>{if(done||opening||busy)return;down=true;prev=null;cv.setPointerCapture(e.pointerId);erase(point(e),true)};
 cv.onpointermove=e=>{if(down&&!done&&!opening)erase(point(e))};
 cv.onpointerup=cv.onpointercancel=cv.onlostpointercapture=()=>{down=false;prev=null};
 alternative.onclick=()=>void openCard(true);

}
function helpCard(){const message="Halo panitia Santa’s Secret, saya membutuhkan bantuan"+(id?" untuk nomor serdik "+id:"")+". Mohon bantu cek kendalanya.";return '<div class="secret-help"><span>Butuh bantuan atau lupa penerima kadomu?</span><a href="https://wa.me/6282152083489?text='+encodeURIComponent(message)+'" target="_blank" rel="noopener noreferrer"><b>Hani</b> · 0821 5208 3489</a></div>'}
function saveSecretCard(p){
 const canvas=document.createElement("canvas");canvas.width=1080;canvas.height=1440;
 const ctx=canvas.getContext("2d");if(!ctx)return;
 const C={cream:"#fff5e5",paper:"#fffcf4",red:"#a52d3c",dark:"#762536",green:"#244b3e",light:"#e6eddd",gold:"#d6a65b",line:"#e5cba7",pink:"#f5dcd6",muted:"#826d59"};
 const rect=(x,y,w,h,r,fill,stroke,line=2)=>{ctx.beginPath();ctx.roundRect(x,y,w,h,r);if(fill){ctx.fillStyle=fill;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=line;ctx.stroke()}};
 const circle=(x,y,r,fill)=>{ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=fill;ctx.fill()};
 const line=(x1,y1,x2,y2,color,w=2)=>{ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.strokeStyle=color;ctx.lineWidth=w;ctx.lineCap="round";ctx.stroke()};
 const text=(s,x,y,size,color,font="Arial",weight="700",align="center")=>{ctx.font=weight+" "+size+"px "+font;ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline="middle";ctx.fillText(String(s??"—"),x,y)};
 function star(x,y,r,color){ctx.save();ctx.translate(x,y);ctx.beginPath();for(let i=0;i<8;i++){const a=-Math.PI/2+i*Math.PI/4,z=i%2?r*.22:r;const xx=Math.cos(a)*z,yy=Math.sin(a)*z;i?ctx.lineTo(xx,yy):ctx.moveTo(xx,yy)}ctx.closePath();ctx.fillStyle=color;ctx.fill();ctx.restore()}
 function leaf(x,y,a,scale=1){ctx.save();ctx.translate(x,y);ctx.rotate(a);ctx.scale(scale,scale);ctx.beginPath();ctx.moveTo(0,0);ctx.quadraticCurveTo(-24,-9,-9,-52);ctx.quadraticCurveTo(21,-38,0,0);ctx.fillStyle="#426b52";ctx.fill();ctx.restore()}
 function holly(x,y,angle=0,s=1){ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(s,s);leaf(0,0,-.8,1.2);leaf(0,0,.15,1.1);leaf(0,0,1.15,1.1);circle(-10,1,8,C.red);circle(8,3,8,"#b94c4e");circle(0,-11,8,C.red);circle(-12,-1,2,"#f6c7ae");ctx.restore()}
 function bow(x,y,s,color){ctx.save();ctx.translate(x,y);ctx.scale(s,s);ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(0,0);ctx.bezierCurveTo(-49,-53,-76,-35,-58,-9);ctx.bezierCurveTo(-45,12,-18,8,0,0);ctx.bezierCurveTo(49,-53,76,-35,58,-9);ctx.bezierCurveTo(45,12,18,8,0,0);ctx.fill();ctx.beginPath();ctx.moveTo(-8,2);ctx.lineTo(-34,42);ctx.lineTo(-18,37);ctx.lineTo(-5,49);ctx.lineTo(7,5);ctx.lineTo(24,43);ctx.lineTo(34,33);ctx.lineTo(48,38);ctx.lineTo(10,0);ctx.fill();rect(-10,-9,20,19,5,color);ctx.restore()}
 function gift(x,y,w,h,base,ribbon,angle=0){ctx.save();ctx.translate(x,y);ctx.rotate(angle);rect(-w/2,-h/2,w,h,10,base,C.dark,1.5);rect(-w*.55,-h*.54,w*1.1,h*.21,7,base,C.dark,1.5);rect(-w*.095,-h*.54,w*.19,h*1.04,2,ribbon);bow(0,-h*.59,w/170,ribbon);star(-w*.29,h*.10,9,"#fff5d9");star(w*.30,h*.24,7,"#fff5d9");ctx.restore()}
 function fit(value,cx,top,w,h,maxSize,minSize,color,font="Arial",weight="700"){
   const s=String(value??"—").trim()||"—";let size=maxSize,lines=[];
   function wrap(){const output=[];let buf="";for(const word of s.split(/\s+/)){const test=buf?buf+" "+word:word;if(ctx.measureText(test).width<=w){buf=test;continue}if(buf){output.push(buf);buf=""}if(ctx.measureText(word).width<=w){buf=word;continue}for(const ch of word){if(buf&&ctx.measureText(buf+ch).width>w){output.push(buf);buf=""}buf+=ch}}if(buf)output.push(buf);return output}
   while(size>=minSize){ctx.font=weight+" "+size+"px "+font;lines=wrap();if(lines.length*size*1.2<=h)break;size--}
   // Compress only if exceptionally long master data exceeds the ordinary slot.
   size=Math.max(12,Math.min(size,h/(Math.max(1,lines.length)*1.2)));ctx.font=weight+" "+size+"px "+font;lines=wrap();
   const step=Math.min(size*1.2,h/Math.max(1,lines.length));ctx.fillStyle=color;ctx.textAlign="center";ctx.textBaseline="middle";let y=top+(h-lines.length*step)/2+step/2;
   for(const l of lines){ctx.fillText(l,cx,y,w);y+=step}
 }
 // Warm wrapping-paper border, snow and gold sparkles.
 ctx.fillStyle=C.cream;ctx.fillRect(0,0,1080,1440);
 for(let x=28;x<1080;x+=49)for(let y=28;y<1440;y+=49){if(x<85||x>995||y<85||y>1355)circle(x,y,3.1,C.line)}
 rect(42,42,996,1356,48,C.green,C.gold,3);
 rect(60,60,960,1320,40,C.paper,C.gold,3);
 // Rounded Christmas-green illustrated masthead.
 ctx.save();ctx.beginPath();ctx.roundRect(60,60,960,1320,40);ctx.clip();
 ctx.fillStyle=C.green;ctx.fillRect(60,60,960,365);
 for(let i=0;i<12;i++){const x=i%2?975:105,y=160+i*13;circle(x,y,2.5,i%2?"#9bb09a":"#d6a65b")}
 for(const [x,y,r] of [[105,190,10],[975,190,10],[105,250,8],[975,250,8]])star(x,y,r,"#f4d8a5");
 holly(118,120,-.8,.9);holly(955,119,.8,.9);
 gift(135,320,76,72,"#e8ba80",C.red,-.13);gift(945,320,76,72,"#f3e3bd","#b9474a",.13);
 text("A LITTLE GIFT, A NEW CONNECTION",540,108,23,"#f6dca8","Arial","600");
 text("Santa’s Secret",540,197,76,"#fff5e5","Georgia","700");
 text("You’ve got a little secret!",540,271,33,"#fff5e5","Georgia","italic");
 // scalloped transition: ornamental snow at lower edge
 ctx.fillStyle=C.paper;ctx.fillRect(60,397,960,36);for(let x=60;x<=1020;x+=48)circle(x,397,24,C.paper);ctx.restore();
 rect(320,365,440,66,33,C.red,"#f5d6a1",3);
 text("YOUR GIFT RECIPIENT",540,398,25,"#fff9eb","Arial","700");
 // Personal gift tag, dominant recipient name with automatic text fitting.
 rect(114,458,852,355,28,"#f6e9d5",null);rect(104,446,872,355,28,C.paper,C.line,3);
 bow(540,462,.53,C.red);
 text("NOMOR SERDIK",540,516,25,C.muted,"Arial","700");
 rect(396,545,288,73,36,C.pink);
 fit(p.nosis,540,550,260,60,47,23,C.red,"Arial");
 fit(p.name,540,639,754,126,62,24,C.green,"Georgia");
 star(151,505,14,C.gold);star(927,505,14,C.gold);
 // Company, then three equal tiles for compact profile information.
 rect(104,826,872,178,24,"#f4ead9",C.line,2);
 text("ASAL PERUSAHAAN",540,866,23,C.muted,"Arial","700");
 fit(p.company,540,898,778,84,39,20,C.green,"Arial");
 const fields=[["GRUP",p.group],["ELEMEN",p.element],["KELAS",p.class],["KELUARGA ASUH",p.fosterFamily]];
 fields.forEach(([label,val],i)=>{const x=104+i*222;rect(x,1022,206,140,22,i===1?C.pink:C.light,i===1?"#e5b6b1":"#c6d3bd",2);text(label,x+103,1058,18,C.muted,"Arial","700");fit(val,x+103,1081,174,65,45,20,i===1?C.red:C.green)});
 // A private keepsake, without date or extra personal data.
 line(135,1198,395,1198,C.line,2);line(685,1198,945,1198,C.line,2);star(540,1198,15,C.gold);
 holly(115,1328,-.4,.48);holly(965,1328,.4,.48);
 text("Keep it a secret!",540,1244,40,C.red,"Georgia","italic");
 text("Rahasiakan hasil undian sampai Hari H, ya.",540,1298,25,C.green,"Arial","600");
 text("A little surprise is on its way.",540,1343,23,C.muted,"Georgia","italic");
 canvas.toBlob(blob=>{if(!blob){error(Error("Kartu belum berhasil diunduh. Coba lagi atau gunakan screenshot."));return}const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="my-little-secret-"+String(p.nosis).replace(/[^0-9]/g,"")+".png";document.body.append(a);a.click();a.remove();notify("Kartu siap diunduh. Pastikan file tersimpan di perangkatmu.");setTimeout(()=>URL.revokeObjectURL(url),30000)},"image/png");
}
function celebrateSecret(){if(window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;const host=document.createElement("div");host.className="secret-confetti";host.setAttribute("aria-hidden","true");for(let i=0;i<20;i++){const bit=document.createElement("i");bit.style.setProperty("--left",Math.random()*100+"%");bit.style.setProperty("--delay",Math.random()*.5+"s");bit.style.setProperty("--spin",(Math.random()*480-240)+"deg");host.append(bit)}$(".phone")?.append(host);setTimeout(()=>host.remove(),2300)}
function recipient(){if(!current?.recipient){alreadyOpened();return}shell(4,"",'<div class="eyebrow">Your gift recipient</div><h1 class="headline">You’re Giving<br>a Gift to...</h1>'+art("bow","bow")+profile(current.recipient)+'<div class="secret-warning"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="15" rx="3"/><path d="m8 6 2-3h4l2 3"/><circle cx="12" cy="13.5" r="3.5"/></svg><div><strong>Jangan lupa screenshot!</strong><p>Hasil undian ini hanya ditampilkan sekali. Simpan screenshot atau unduh kartu sebelum menutup atau me-refresh halaman, ya. Rahasiakan hasilnya sampai Hari H.</p></div></div>'+helpCard()+btn("saveCard","Unduh kartu rahasia","green")+btn("exit","Saya sudah menyimpan hasil","secondary"));$("#saveCard").onclick=()=>{try{saveSecretCard(current.recipient)}catch{error(Error("Kartu belum berhasil dibuat. Coba lagi atau screenshot halaman ini."))}};celebrateSecret();$("#exit").onclick=async()=>{if(await confirmAction({title:"Sudah menyimpan kartu?",description:"Setelah keluar, hasil tidak dapat ditampilkan kembali. Pastikan screenshot atau file kartu sudah tersimpan.",accept:"Sudah, kembali ke awal"})){clearRetry(id);if(!demo)clearParticipantSession();login()}}}
function alreadyOpened(){shell(4,"opened-phone",art("gift","opened-gift")+'<div class="eyebrow">Your little secret is safe</div><h1 class="headline">Kartu sudah<br>dibuka!</h1><p class="desc">Hasil undian hanya ditampilkan satu kali saat kamu membuka scratch card. Cek kembali screenshot yang sudah kamu simpan, ya.</p>'+helpCard()+btn("exit","Kembali ke awal","secondary"));$("#exit").onclick=()=>{if(!demo)clearParticipantSession();login()}}
window.addEventListener("beforeunload",e=>{if(!admin&&current?.recipient){e.preventDefault();e.returnValue=""}});
window.addEventListener("pageshow",e=>{if(e.persisted&&!admin&&current?.revealed)login()});
function adminShell(body){clearInterval(timer);app.innerHTML='<section class="admin">'+body+'<div class="error" id="error" hidden role="alert"></div></section>'}
function adminLogin(){adminView={page:1,filters:{},advanced:false};activeAdminTab="overview";adminShell('<h1>Panitia · Santa’s Secret</h1><p>Masuk menggunakan akun admin yang telah disetujui.</p><form id="adminLogin"><label class="inputlabel" for="adminEmail">Email</label><input class="fieldinput" id="adminEmail" type="email" name="email" required autocomplete="username"><label class="inputlabel" for="adminPassword">Password</label><div class="password-wrap"><input class="fieldinput" id="adminPassword" name="password" type="password" required autocomplete="current-password"><button type="button" id="togglePassword" class="password-toggle" aria-pressed="false">Lihat</button></div><p class="small">Lupa password atau belum punya akses? Hubungi pengelola akun panitia.</p><button class="btn">Masuk panitia</button></form><a href="/admin.html?demo=1">Lihat dashboard demo tanpa data asli</a>');$("#togglePassword").onclick=()=>{const p=$("#adminPassword"),show=p.type==="password";p.type=show?"text":"password";$("#togglePassword").textContent=show?"Sembunyikan":"Lihat";$("#togglePassword").setAttribute("aria-pressed",String(show))};$("#adminLogin").onsubmit=e=>{e.preventDefault();const f=e.target;task(async()=>{const data=Object.fromEntries(new FormData(f));f.elements.password.value="";const j=await withChristmasLoading("auth",async()=>{const r=await fetchTimed(URL_BASE+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify(data)});return r.json()});if(!j.access_token)throw Error("Email atau password tidak cocok.");token=j.access_token;try{adminData=await api("adminList");await api("adminLogin")}catch(e){token="";throw e}sessionStorage.setItem("santaV2Admin",token);dashboard()})}}
const pill=v=>'<span class="pill '+(v?"":"wait")+'">'+(v?"Sudah":"Belum")+'</span>';
function metric(n,label){return '<div class="metric"><b>'+n+'</b>'+label+'</div>'}
let adminView={page:1,filters:{},advanced:false};
function dashboard(){const d=adminData,rows=[...d.rows].sort((a,b)=>a.giver.nosis.localeCompare(b.giver.nosis,undefined,{numeric:true}));let pageIndex=adminView.page||1,filtered=rows;
 const count=key=>rows.filter(x=>x[key]).length;
 const stat=(label,value,sub,filter="all")=>'<button type="button" class="dash-stat" data-stat="'+filter+'"><span>'+label+'</span><strong>'+value+'</strong><small>'+sub+'</small><small class="stat-link">Lihat peserta →</small></button>';
 const opts=(id,label,values)=>'<label class="dash-filter" for="'+id+'"><span>'+label+'</span><select class="fieldinput" id="'+id+'"><option value="">Semua '+label.toLowerCase()+'</option>'+values.map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join("")+'</select></label>';
 const unique=k=>[...new Set(rows.flatMap(x=>[x.giver?.[k],x.recipient?.[k]]).filter(Boolean))].sort((a,b)=>String(a).localeCompare(String(b),"id",{numeric:true}));
 const manage=demo?'<div class="dash-note">Mode demo · Data dummy. Aksi produksi dinonaktifkan.</div>':!d.locked?'<details class="dash-section"><summary>Import master & randomisasi</summary><p>CSV UTF-8 dengan header Nomor Serdik,Nama,Asal Perusahaan,Grup,Elemen,Kelas.</p><input id="csvfile" type="file" accept=".csv,text/csv"><textarea class="fieldinput" id="csvtext" placeholder="Atau paste CSV"></textarea><div class="actions">'+btn("import","Validasi & import")+btn("randomize","Randomisasi permanen","green")+'</div></details>':"";
 adminShell('<div class="dash-head"><div><div class="eyebrow">Dashboard panitia '+(demo?"· DEMO":"")+'</div><h1>Gift Connections</h1><p>Pantau konfirmasi identitas dan pembukaan scratch card seluruh serdik.</p></div><div class="actions">'+btn("masterExport","Unduh master gabungan","green")+btn("refresh","Refresh","secondary")+btn("logout","Keluar","secondary")+'</div></div><div class="dash-stats">'+stat("Total peserta",rows.length,"Master data")+stat("Pasangan kado",count("recipient"),"Pemberi → penerima")+stat("Sudah konfirmasi",count("confirmed"),"dari "+rows.length+" peserta","confirmed")+stat("Sudah scratch",count("revealed"),"Belum: "+(rows.length-count("revealed")),"revealed")+stat("Belum scratch",rows.length-count("revealed"),"dari "+rows.length+" peserta","pending")+'</div><div class="dash-progress"><div><b>Progress scratch card</b><span>'+count("revealed")+' / '+rows.length+' · '+(rows.length?Math.round(count("revealed")/rows.length*100):0)+'%</span></div><progress value="'+count("revealed")+'" max="'+Math.max(rows.length,1)+'"></progress></div><section class="dash-section"><div class="dash-section-head"><div><h2>Pengaturan acara</h2><p>Randomisasi: <b>'+(d.locked?"Terkunci":"Belum")+'</b> · Akses peserta: <b class="'+(d.released?"dash-open":"dash-closed")+'">'+(d.released?"Dibuka":"Ditutup")+'</b></p></div><div class="actions">'+(!demo&&d.locked&&!d.released?btn("release","Buka undian","green"):"")+btn("showAdjust","Kategori & request kado","green")+btn("showReset","Reset data & recovery","secondary")+btn("export","Export semua CSV","green")+'</div></div><div id="adjustArea" hidden>'+adjustPanel(rows)+'</div><div id="resetArea" hidden>'+resetPanel()+'</div></section>'+manage+'<section class="dash-section"><div class="dash-section-head"><div><h2>Daftar pemberi–penerima</h2><p>20 peserta per halaman · urut nomor serdik</p></div><div class="actions">'+btn("exportFiltered","Export hasil filter","secondary")+'</div></div><div class="dash-filters"><label class="dash-filter wide" for="search"><span>Cari peserta</span><input id="search" class="fieldinput" placeholder="Nama, nomor serdik atau perusahaan"></label><label class="dash-filter" for="filter"><span>Status</span><select id="filter" class="fieldinput"><option value="all">Semua status</option><option value="unconfirmed">Belum konfirmasi</option><option value="confirmed">Sudah konfirmasi</option><option value="pending">Belum scratch</option><option value="revealed">Sudah scratch</option></select></label><label class="dash-filter" for="scope"><span>Filter berdasarkan</span><select id="scope" class="fieldinput"><option value="giver">Pemberi</option><option value="recipient">Penerima</option></select></label>'+opts("groupFilter","Grup",unique("group"))+opts("elementFilter","Elemen",unique("element"))+opts("classFilter","Kelas",unique("class"))+opts("familyFilter","Keluarga Asuh",unique("fosterFamily"))+opts("companyFilter","Perusahaan",unique("company"))+'<label class="dash-filter" for="categoryFilter"><span>Kategori</span><select id="categoryFilter" class="fieldinput"><option value="">Semua kategori</option><option value="reguler">Reguler</option><option value="kepompong">Kepompong</option></select></label></div><div class="dash-table-meta"><span id="count" role="status"></span>'+btn("clearFilters","Hapus filter","secondary")+'</div><div class="tablewrap dash-table"><table><thead><tr><th>No.</th><th>Pemberi</th><th>→ Penerima</th><th>Konfirmasi</th><th>Scratch</th><th>Aksi</th></tr></thead><tbody id="rows"></tbody></table></div><div class="dash-pagination"><span id="pageInfo"></span><div class="actions">'+btn("firstPage","«","secondary")+btn("prevPage","‹ Sebelumnya","secondary")+'<label class="sr" for="jumpPage">Halaman</label><select id="jumpPage" class="fieldinput"></select>'+btn("nextPage","Berikutnya ›","secondary")+btn("lastPage","»","secondary")+'</div></div></section>');
 const filters=["search","filter","scope","groupFilter","elementFilter","classFilter","familyFilter","companyFilter","categoryFilter"];const filterGrid=$("#search").closest(".dash-filters");const advanced=document.createElement("details");advanced.className="advanced-filters";advanced.open=adminView.advanced;advanced.innerHTML='<summary>Filter lanjutan</summary><div class="dash-filters"></div>';filterGrid.after(advanced);for(const k of filters.slice(2))advanced.querySelector(".dash-filters").append($("#"+k).closest("label"));advanced.ontoggle=()=>{adminView.advanced=advanced.open};for(const k of filters){const el=$("#"+k);if(adminView.filters[k]!=null){const old=el.value;el.value=adminView.filters[k];if(el.tagName==="SELECT"&&el.selectedIndex<0)el.value=old}}$("#rows").closest(".tablewrap").classList.add("people-table");
 function render(){const q=$("#search").value.trim().toLowerCase(),f=$("#filter").value,scope=$("#scope").value;
 const criteria=[["group","groupFilter"],["element","elementFilter"],["class","classFilter"],["fosterFamily","familyFilter"],["company","companyFilter"]].map(([key,id])=>[key,$("#"+id).value]);
 filtered=rows.filter(x=>{const p=x[scope];const match=!q||[x.giver,x.recipient].some(v=>v&&(v.nosis===q||(!/^[0-9]+$/.test(q)&&Object.values(v).some(s=>String(s).toLowerCase().includes(q)))));
 return match&&(!$("#categoryFilter").value||(x.category||"reguler")===$("#categoryFilter").value)&&criteria.every(([k,v])=>!v||(p&&String(p[k])===v))&&(f==="all"||f==="unconfirmed"&&!x.confirmed||f==="confirmed"&&x.confirmed||f==="pending"&&!x.revealed||f==="revealed"&&x.revealed)});
 const pages=Math.max(1,Math.ceil(filtered.length/20));pageIndex=Math.min(Math.max(1,pageIndex),pages);adminView.page=pageIndex;adminView.filters=Object.fromEntries(filters.map(k=>[k,$("#"+k).value]));const offset=(pageIndex-1)*20,visible=filtered.slice(offset,offset+20);
 $("#count").textContent=filtered.length+" dari "+rows.length+" peserta";
 $("#pageInfo").textContent=filtered.length?"Menampilkan "+(offset+1)+"–"+(offset+visible.length)+" dari "+filtered.length:"Tidak ada hasil";
 $("#jumpPage").innerHTML=Array.from({length:pages},(_,i)=>'<option value="'+(i+1)+'">Halaman '+(i+1)+' / '+pages+'</option>').join("");$("#jumpPage").value=String(pageIndex);
 $("#firstPage").disabled=$("#prevPage").disabled=pageIndex===1;$("#nextPage").disabled=$("#lastPage").disabled=pageIndex===pages;
 $("#rows").innerHTML=visible.length?visible.map((x,i)=>'<tr><td class="dash-num">'+(offset+i+1)+'</td><td>'+personCell(x.giver)+'<div class="adjust-tags"><span class="adjust-tag '+(x.category==='kepompong'?'kepompong':'')+'">'+(x.category==='kepompong'?'Kepompong':'Reguler')+'</span>'+(x.manualRequest?'<span class="adjust-tag request">Request</span>':'')+'</div></td><td>'+personCell(x.recipient)+'</td><td>'+pill(x.confirmed)+'</td><td>'+pill(x.revealed)+'</td><td><button class="row-reset" data-nosis="'+esc(x.giver.nosis)+'" '+(demo?"disabled":"")+'>Reset</button></td></tr>').join(""):'<tr><td colspan="6" class="dash-empty">Tidak ada peserta yang cocok dengan filter.</td></tr>';
 document.querySelectorAll(".row-reset").forEach(b=>b.onclick=()=>{if(typeof selectAdminTab==="function")selectAdminTab("settings");$("#resetArea").hidden=false;$("#resetNosis").value=b.dataset.nosis;$("#showReset").setAttribute("aria-expanded","true");$("#resetNosis").scrollIntoView({block:"center"});$("#resetNosis").focus()});
 }
 filters.forEach(k=>$("#"+k)[k==="search"?"oninput":"onchange"]=()=>{pageIndex=1;render()});
 $("#clearFilters").onclick=()=>{filters.forEach(k=>{const el=$("#"+k);el.value=k==="filter"?"all":k==="scope"?"giver":""});pageIndex=1;render()};
 $("#firstPage").onclick=()=>{pageIndex=1;render()};$("#prevPage").onclick=()=>{pageIndex--;render()};$("#nextPage").onclick=()=>{pageIndex++;render()};$("#lastPage").onclick=()=>{pageIndex=Math.max(1,Math.ceil(filtered.length/20));render()};$("#jumpPage").onchange=e=>{pageIndex=Number(e.target.value);render()};
 $("#showReset").setAttribute("aria-expanded","false");$("#showReset").onclick=()=>{const panel=$("#resetArea");panel.hidden=!panel.hidden;$("#showReset").setAttribute("aria-expanded",String(!panel.hidden));if(!panel.hidden)panel.scrollIntoView({block:"nearest"})};
 wireReset();wireAdjust(rows,d.locked);render();setupAdminTabs(rows,d);document.querySelectorAll("[data-stat]").forEach(b=>b.onclick=()=>{$("#clearFilters").click();$("#filter").value=b.dataset.stat;pageIndex=1;render();selectAdminTab("people");$("#search").focus()});$("#refresh").onclick=()=>task(async()=>{const b=$("#refresh");b.textContent="Memuat…";try{await loadAdmin();notify("Data terbaru berhasil dimuat.")}finally{if(b.isConnected)b.textContent="Refresh"}});$("#masterExport").disabled=demo;$("#masterExport").onclick=()=>task(async()=>{const data=await api("masterExport");if(!Array.isArray(data.rows)||data.rows.length!==data.count)throw Error("Master data belum lengkap.");const headers=["Nomor Serdik","Nama","Asal Perusahaan","Grup","Elemen","Kelas","Keluarga Asuh","Kategori","Request Khusus","Nomor Serdik Penerima","Nama Penerima","Perusahaan Penerima","Grup Penerima","Elemen Penerima","Kelas Penerima","Keluarga Asuh Penerima","Kategori Penerima","Status Konfirmasi","Waktu Konfirmasi WIB","Status Scratch","Waktu Scratch WIB","Status Pemberian","Waktu Pemberian WIB"];download("master-gabungan-santas-secret.csv",[headers,...data.rows.map(row=>{const clean=row.length===25?row.filter((_,i)=>i!==6&&i!==16):row;if(clean.length!==23)throw Error("Format master belum sesuai.");return clean.map((v,i)=>(i===6||i===15)?familyName(v):v)})])});$("#export").onclick=()=>task(async()=>{if(!demo)await api("exportAll",{count:rows.length});download("santa-tracking.csv",exportRows(rows))});$("#exportFiltered").onclick=()=>task(async()=>{if(!demo)await api("exportFiltered",{count:filtered.length});download("santa-tracking-filtered.csv",exportRows(filtered))});
 $("#logout").onclick=()=>task(async()=>{if(demo){location.href="/admin.html";return}try{if(token){try{await api("adminLogout")}catch{}await withChristmasLoading("logout",()=>fetch(URL_BASE+"/auth/v1/logout?scope=local",{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+token}}))}}finally{token="";sessionStorage.removeItem("santaV2Admin");adminLogin()}});
 if($("#csvfile"))$("#csvfile").onchange=async e=>{const file=e.target.files[0];if(file){if(file.size>300000){error(Error("File terlalu besar."));return}$("#csvtext").value=await file.text()}};
 if($("#import"))$("#import").onclick=()=>task(async()=>{const rows=parseCSV($("#csvtext").value);if(!await confirmAction({title:"Import master peserta?",description:"Sebanyak "+rows.length+" baris akan ditambahkan ke master data.",accept:"Import"}))return;await api("import",{rows});await loadAdmin()});
 if($("#randomize"))$("#randomize").onclick=()=>task(async()=>{if(rows.length!==384)throw Error("Jumlah peserta belum sesuai dengan master data acara.");if(!await confirmAction({title:"Kunci pasangan kado?",description:"Sistem akan membuat pasangan untuk seluruh peserta.",phrase:"ACAK",danger:true,accept:"Acak pasangan"}))return;await api("randomize");await loadAdmin()});
 if($("#release"))$("#release").onclick=()=>task(async()=>{if(!await confirmAction({title:"Buka undian?",description:"Seluruh peserta dapat membuka hasil undian.",accept:"Buka akses"}))return;await api("release");await loadAdmin()});
}



let activeAdminTab="overview",selectAdminTab=null;

const activityLabels={masterExport:"Unduh master gabungan",adminLogin:"Masuk dashboard",adminLogout:"Permintaan keluar",import:"Import master",randomize:"Randomisasi",release:"Buka undian",resetIndividual:"Reset individu",resetProgress:"Reset semua progress",resetRandomization:"Reset & acak ulang",requestApply:"Simpan request",requestCancel:"Batalkan request",categoryApply:"Simpan kategori",exportAll:"Permintaan export semua CSV",exportFiltered:"Permintaan export hasil filter",copyPending:"Permintaan salin daftar belum scratch"};
let loadActivityHistory=()=>{};
function setupActivityHistory(panel){
 let page=1,serial=0;
 panel.innerHTML='<section class="dash-section"><div class="dash-section-head"><div><div class="eyebrow">Audit trail</div><h2>Riwayat aktivitas admin</h2><p>Siapa melakukan apa dan kapan. Waktu ditampilkan dalam WIB (UTC+7).</p></div>'+btn("activityRefresh","Refresh riwayat","secondary")+'</div><div class="dash-filters"><label class="dash-filter wide"><span>Cari email atau nomor serdik</span><input id="activitySearch" class="fieldinput" type="search" maxlength="200" placeholder="Cari email, aksi, nomor serdik"></label><label class="dash-filter"><span>Jenis aksi</span><select id="activityFilter" class="fieldinput"><option value="">Semua aksi</option>'+Object.entries(activityLabels).map(([k,v])=>'<option value="'+esc(k)+'">'+esc(v)+'</option>').join("")+'</select></label>'+'<label class="dash-filter"><span>Tanggal mulai (WIB)</span><input id="activityFrom" type="date" class="fieldinput"></label><label class="dash-filter"><span>Tanggal akhir (WIB)</span><input id="activityTo" type="date" class="fieldinput"></label>'+btn("activityFind","Cari","secondary")+btn("activityClear","Hapus filter","secondary")+'</div><p id="activityStatus" class="small" role="status"></p><div class="tablewrap dash-table"><table><thead><tr><th>Tanggal &amp; jam (WIB)</th><th>Email admin</th><th>Aksi</th><th>Detail</th></tr></thead><tbody id="activityRows"></tbody></table></div><div class="dash-pagination"><span id="activityPage"></span><div class="actions">'+btn("activityPrev","‹ Sebelumnya","secondary")+btn("activityNext","Berikutnya ›","secondary")+'</div></div><p class="small">Perubahan yang berhasil disimpan dicatat oleh server. Riwayat lama diambil dari log yang tersedia; email lama mungkin tidak dapat diketahui. Aktivitas export, salin dan keluar menunjukkan permintaan, bukan konfirmasi selesai di perangkat.</p></section>';
 const detail=h=>{const d=h.detail||{},p=[];if(d.nosis)p.push("Serdik "+d.nosis);if(d.giver)p.push("Pemberi "+d.giver);if(d.recipient)p.push("Penerima "+d.recipient);if(d.affected!=null)p.push(d.affected+" peserta/pasangan terdampak");if(d.requested_count!=null)p.push(d.requested_count+" peserta");if(d.kepompong!=null)p.push("Kepompong: "+d.kepompong);if(d.reguler!=null)p.push("Reguler: "+d.reguler);if(d.released===true)p.push("Akses dibuka");if(h.source==="legacy")p.push("Log sebelumnya");return p.join(" · ")||"—"};
 const date=v=>new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(new Date(v))+" WIB";
 loadActivityHistory=async()=>{const seq=++serial;if(!panel.isConnected)return;const status=panel.querySelector("#activityStatus");status.textContent="Memuat riwayat…";panel.querySelector("#activityRows").closest(".tablewrap").classList.add("activity-table");try{const dateFrom=panel.querySelector("#activityFrom").value,dateTo=panel.querySelector("#activityTo").value;if(dateFrom&&dateTo&&dateFrom>dateTo){status.textContent="Tanggal mulai tidak boleh setelah tanggal akhir.";return}let d;if(demo){const examples=[{email:"admin.demo@example.com",action:"categoryApply",detail:{kepompong:20,reguler:364,affected:24},created_at:"2026-12-03T09:15:00+07:00"},{email:"panitia.demo@example.com",action:"resetIndividual",detail:{nosis:"127",affected:1},created_at:"2026-12-03T08:45:00+07:00"},{email:"admin.demo@example.com",action:"adminLogin",detail:{},created_at:"2026-12-03T08:30:00+07:00"}];const q=panel.querySelector("#activitySearch").value.toLowerCase(),f=panel.querySelector("#activityFilter").value;const rows=examples.filter(x=>(!f||x.action===f)&&(!q||JSON.stringify(x).toLowerCase().includes(q))&&(!dateFrom||x.created_at.slice(0,10)>=dateFrom)&&(!dateTo||x.created_at.slice(0,10)<=dateTo));d={rows,total:rows.length,page:1}}else{d=await api("activityList",{page,q:panel.querySelector("#activitySearch").value.trim(),filter:panel.querySelector("#activityFilter").value,dateFrom,dateTo})}if(seq!==serial||!panel.isConnected)return;
 page=d.page;const pages=Math.max(1,Math.ceil(d.total/20));
 panel.querySelector("#activityRows").innerHTML=d.rows.length?d.rows.map(h=>'<tr><td>'+esc(date(h.created_at))+'</td><td>'+esc(h.email||"Email tidak tersedia")+'</td><td><b>'+esc(activityLabels[h.action]||h.action)+'</b></td><td>'+esc(detail(h))+'</td></tr>').join(""):'<tr><td colspan="4">Belum ada aktivitas yang sesuai.</td></tr>';
 panel.querySelector("#activityPage").textContent="Halaman "+page+" dari "+pages;
 panel.querySelector("#activityPrev").disabled=page<=1;panel.querySelector("#activityNext").disabled=page>=pages;status.textContent=(demo?"Contoh data demo · ":"")+d.total+" aktivitas · 20 per halaman";
 }catch(e){if(seq===serial&&panel.isConnected)status.textContent="Riwayat belum berhasil dimuat. Klik Refresh riwayat."}};
 const search=()=>{page=1;loadActivityHistory()};panel.querySelector("#activityFind").onclick=search;panel.querySelector("#activitySearch").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();search()}};panel.querySelector("#activityFilter").onchange=search;panel.querySelector("#activityFrom").onchange=search;panel.querySelector("#activityTo").onchange=search;panel.querySelector("#activityClear").onclick=()=>{for(const k of ["activitySearch","activityFilter","activityFrom","activityTo"])panel.querySelector("#"+k).value="";search()};panel.querySelector("#activityRefresh").onclick=()=>loadActivityHistory();panel.querySelector("#activityPrev").onclick=()=>{if(page>1){page--;loadActivityHistory()}};panel.querySelector("#activityNext").onclick=()=>{page++;loadActivityHistory()};
}

function setupAdminTabs(rows,d){
 const root=document.querySelector(".admin"),head=root.querySelector(".dash-head"),stats=root.querySelector(".dash-stats"),progress=root.querySelector(".dash-progress");
 const settings=$("#resetArea").closest(".dash-section"),table=$("#rows").closest(".dash-section"),adjust=$("#adjustArea"),reset=$("#resetArea");
 const extras=[...root.querySelectorAll(":scope > .dash-section")].filter(x=>x!==settings&&x!==table);
 const tabs=[["overview","Ringkasan"],["people","Peserta"],["request","Request"],["category","Kategori"],["settings","Pengaturan"],["activity","Riwayat aktivitas"]];
 const nav=document.createElement("nav");nav.className="admin-tabs";nav.setAttribute("aria-label","Navigasi dashboard");
 nav.innerHTML=tabs.map(([k,v])=>'<button type="button" data-tab="'+k+'">'+v+'</button>').join("");
 head.after(nav);
 const panels={};for(const [k] of tabs){if(k==="category")continue;const el=document.createElement("div");el.className="admin-tab-panel";el.dataset.panel=k;nav.after(el);panels[k]=el}
 panels.overview.append(stats,progress);panels.people.append(table);panels.settings.append(settings,...extras);panels.request.append(adjust);
 const cards=adjust.querySelectorAll(".adjust-card");const title=adjust.querySelector(".adjust-panel h2");
 const label=x=>esc(x.giver.nosis+" · "+x.giver.name);
 const overview=document.createElement("section");overview.className="dash-section";
 const groupStats=(title,key)=>{const map=new Map();for(const x of rows){const label=key==="category"?(x.category==="kepompong"?"Kepompong":"Reguler"):String(x.giver[key]||"—");if(!map.has(label))map.set(label,{total:0,revealed:0,confirmed:0});const a=map.get(label);a.total++;a.revealed+=!!x.revealed;a.confirmed+=!!x.confirmed}return '<div class="summary-group"><h3>'+esc(title)+'</h3>'+[...map].sort((a,b)=>a[0].localeCompare(b[0],"id",{numeric:true})).map(([k,x])=>'<div class="summary-line"><div><b>'+esc(k)+'</b><span>'+x.revealed+'/'+x.total+' scratch · '+(x.total-x.revealed)+' belum</span></div><progress value="'+x.revealed+'" max="'+x.total+'"></progress><small>'+x.confirmed+' terkonfirmasi · '+Math.round(x.revealed/x.total*100)+'%</small></div>').join("")+'</div>'};
 overview.innerHTML='<div class="dash-section-head"><div><h2>Progress per kelompok</h2><p>Monitoring berdasarkan identitas pemberi kado.</p></div>'+btn("copyPending","Salin daftar belum scratch","secondary")+'</div><div class="summary-grid">'+groupStats("Grup","group")+groupStats("Elemen","element")+groupStats("Kategori","category")+'</div><p id="copyPendingMsg" class="small" role="status"></p>';panels.overview.append(overview);
 async function copyList(list,msg){const str=list.length?list.map(x=>x.giver.nosis+" - "+x.giver.name+" (Grup "+x.giver.group+", Elemen "+x.giver.element+")").join("\n"):"Semua peserta dalam daftar sudah scratch.";try{await navigator.clipboard.writeText(str);msg.textContent="Daftar disalin. "+list.length+" peserta."}catch{const ta=document.createElement("textarea");ta.value=str;ta.readOnly=true;ta.className="fieldinput";msg.replaceChildren(ta);ta.select();msg.prepend(document.createTextNode("Salin teks berikut: "))}}
 $("#copyPending").onclick=()=>task(async()=>{const list=rows.filter(x=>!x.revealed);if(!demo)await api("copyPending",{count:list.length});await copyList(list,$("#copyPendingMsg"))});
 const diag=document.createElement("section");diag.className="dash-section validation-section";const v=d.diagnostics?.validation,detailIds=d.diagnostics?.details;
 const checks=v?[
 ["unassigned","Penerima belum terisi",v.unassigned,true,"Peserta belum mempunyai penerima."],
 ["duplicate","Penerima duplikat",v.assigned-v.unique,true,"Semua pemberi yang terhubung ke penerima yang sama. Angka ringkasan menghitung penugasan berlebih."],
 ["self","Diri sendiri",v.self,true,"Pemberi dan penerima adalah orang yang sama."],
 ["category","Lintas kategori",v.category,true,"Kategori pemberi dan penerima berbeda."],
 ["group_element","Satu grup & elemen",v.group_element,true,"Grup dan elemen pemberi sama dengan penerima."],
 ["class","Satu kelas (Reguler)",v.class,true,"Pemberi Reguler tanpa request mendapatkan penerima satu kelas."],
 ["foster_family","Satu keluarga asuh",v.foster_family,true,"Pemberi dan penerima satu keluarga asuh."],
 ["unknown_foster_family","Data keluarga asuh belum lengkap",v.unknown_foster_family,true,"Keluarga asuh salah satu peserta belum tersedia."],
 ["cross_group_same_element","Beda grup, elemen sama",Math.max(0,v.element-v.group_element),false,"Nomor elemen sama, tetapi grup berbeda. Diizinkan."],
 ["group","Satu grup",v.group,false,"Pasangan satu grup. Hanya diizinkan jika elemennya berbeda dan aturan wajib lain terpenuhi."],
 ["group4","Sesama Grup 4",v.group4,false,"Pasangan sesama Grup 4 diperbolehkan jika elemen berbeda dan memenuhi aturan wajib lainnya. Termasuk dalam jumlah satu grup."],
 ["class_exceptions","Pengecualian kelas",v.class_exceptions??0,false,"Satu kelas diperbolehkan untuk Kepompong atau pemberi dengan request khusus."],
 ["company","Satu perusahaan",v.company,false,"Perusahaan sama menurut pencocokan database; beda perusahaan diutamakan."],
 ["unknown_company","Data perusahaan belum lengkap",v.unknown_company,false,"Perusahaan pemberi atau penerima belum terisi. Perlu dilengkapi bila tersedia."]
 ]:[];
 const hardCount=checks.filter(x=>x[3]&&x[2]>0).length;
 const hasHard=hardCount>0;const countsAvailable=!!detailIds;
 const card=([key,label,n,hard,desc])=>'<button type="button" class="validation-item '+(n>0?(hard?'validation-danger':'validation-review'):'validation-clear')+'" data-check="'+key+'" aria-label="'+esc(label+', '+n+', lihat detail')+'"><span>'+esc(label)+'</span><b>'+esc(n??"—")+'</b><small>'+esc(n===0?"Tidak ada temuan":hard?"Perlu diperiksa":key.startsWith("unknown_")?"Data belum lengkap":"Diizinkan")+'</small><span class="validation-link">Lihat detail →</span></button>';
 diag.innerHTML='<div class="validation-heading"><div class="eyebrow">Kontrol kualitas</div><h2>Validasi integritas undian</h2><p class="small">Cek aturan wajib dan pengecualian tanpa mengubah hasil undian. Pilih kartu untuk melihat pasangan terkait.</p></div>'+(v?'<div class="validation-summary '+(hasHard?'has-issues':'')+'"><strong>'+esc(hasHard?hardCount+' jenis aturan perlu diperiksa':'Semua aturan wajib terpenuhi')+'</strong><span>'+v.assigned+' / '+v.total+' peserta memiliki penerima · '+v.unique+' penerima unik</span></div><h3 class="validation-label">Aturan wajib</h3><div class="validation-grid">'+checks.filter(x=>x[3]).map(card).join("")+'</div><details class="validation-more" '+(checks.some(x=>!x[3]&&x[2]>0)?'open':'')+'><summary>Pengecualian & kelengkapan data</summary><p class="small">Tidak semuanya merupakan pelanggaran. Beda grup dan elemen diutamakan; pengecualian kelas hanya berlaku untuk Kepompong dan request khusus.</p><div class="validation-grid">'+checks.filter(x=>!x[3]).map(card).join("")+'</div></details>':'<p class="small">Validasi database belum tersedia dalam mode ini.</p>');
 panels.overview.append(diag);
 diag.querySelectorAll("[data-check]").forEach(button=>button.onclick=()=>{
 const entry=checks.find(x=>x[0]===button.dataset.check);if(!entry)return;
 const [key,label,n,hard,desc]=entry,ids=detailIds?.[key];const available=Array.isArray(ids);
 const related=available?ids.map(id=>rows.find(x=>String(x.giver.nosis)===String(id))).filter(Boolean):[];
 const modal=document.createElement("dialog");modal.className="ux-dialog validation-dialog";modal.setAttribute("aria-labelledby","validationDialogTitle");
 const categories=x=>'<div class="validation-tags"><span class="adjust-tag">'+(x.category==="kepompong"?"Kepompong":"Reguler")+'</span>'+(x.manualRequest?'<span class="adjust-tag request">Request khusus</span>':'')+'</div>';
 modal.innerHTML='<div class="validation-dialog-head"><div class="eyebrow">Detail validasi</div><h2 id="validationDialogTitle">'+esc(label)+'</h2><p>'+esc(desc)+'</p><strong class="'+(n&&hard?'dash-closed':n?'dash-preference':'dash-open')+'">'+esc(n)+' '+(n&&key==="duplicate"?"penugasan berlebih":"temuan")+'</strong></div><div class="validation-dialog-list">'+(!available?'<p>Detail belum tersedia. Refresh dashboard untuk memuat data terbaru.</p>':!related.length?'<p class="validation-empty">Tidak ada pasangan yang termasuk dalam pemeriksaan ini.</p>':related.map((x,i)=>'<article class="validation-pair"><div class="validation-pair-number">Pasangan '+(i+1)+'</div><div class="validation-pair-grid"><div><span class="validation-role">Pemberi kado</span>'+personCell(x.giver)+categories(x)+'</div><span class="validation-arrow" aria-hidden="true">→</span><div><span class="validation-role">Penerima kado</span>'+personCell(x.recipient)+'</div></div></article>').join(""))+'</div><div class="validation-dialog-actions">'+(related.length?'<button type="button" class="btn secondary" id="copyValidation">Salin nomor serdik pemberi</button>':'')+'<button type="button" class="btn green" id="closeValidation">Tutup</button></div><p class="small validation-copy-status" role="status"></p>';
 document.body.append(modal);modal.querySelector("#closeValidation").onclick=()=>modal.close();modal.addEventListener("close",()=>{modal.remove();if(button.isConnected)button.focus()},{once:true});
 const copy=modal.querySelector("#copyValidation");if(copy)copy.onclick=async()=>{const value=related.map(x=>x.giver.nosis+" - "+x.giver.name+(x.recipient?" → "+x.recipient.nosis+" - "+x.recipient.name:"")).join("\n");try{await navigator.clipboard.writeText(value);modal.querySelector(".validation-copy-status").textContent="Daftar pasangan disalin."}catch{const area=document.createElement("textarea");area.className="fieldinput";area.readOnly=true;area.value=value;modal.querySelector(".validation-copy-status").replaceChildren(area);area.select()}};
 modal.showModal();modal.querySelector("#closeValidation").focus();
 });
 setupActivityHistory(panels.activity);
 const requests=document.createElement("section");requests.className="dash-section";requests.id="activeRequests";const special=rows.filter(x=>x.manualRequest);
 requests.innerHTML='<h2>Request tersimpan</h2><p class="small">'+special.length+' request aktif. Edit melalui preview, atau batalkan kunci request tanpa mengganti pasangan saat ini.</p>'+special.map(x=>'<div class="history-line"><div><b>'+label(x)+'</b><span>→ '+esc(x.recipient?.nosis+" · "+x.recipient?.name)+'</span></div><div class="actions">'+(x.revealed?'<span>Sudah scratch · terkunci</span>':'<button type="button" class="row-reset edit-request" data-nosis="'+esc(x.giver.nosis)+'" '+(demo?"disabled":"")+'>Edit</button><button type="button" class="row-reset cancel-request" data-nosis="'+esc(x.giver.nosis)+'" '+(demo?"disabled":"")+'>Batalkan request</button>')+'</div></div>').join("");panels.request.append(requests);
 requests.querySelectorAll(".edit-request").forEach(b=>b.onclick=()=>{const row=special.find(x=>x.giver.nosis===b.dataset.nosis);if(!row)return;selectAdminTab("request");for(const [field,n] of [["requestGiver",row.giver.nosis],["requestRecipient",row.recipient?.nosis]]){if(!n)continue;const input=$("#"+field+"Search");input.value=n;input.dispatchEvent(new Event("input",{bubbles:true}));$("#"+field+"Results").querySelector(".request-result")?.click()}$("#requestRecipientSearch").focus();adjust.scrollIntoView({block:"nearest"})});
 requests.querySelectorAll(".cancel-request").forEach(b=>b.onclick=()=>task(async()=>{const row=special.find(x=>x.giver.nosis===b.dataset.nosis);if(!row||row.revealed)return;if(!await confirmAction({title:"Batalkan request?",description:"Request "+row.giver.name+" tidak lagi dikunci. Penerima saat ini tetap sama.",phrase:"BATAL REQUEST",danger:true,accept:"Batalkan request"}))return;const typed="BATAL REQUEST";await api("requestCancel",{giver:row.giver.nosis,recipient:row.recipient.nosis,confirmation:typed});await loadAdmin();selectAdminTab("request");const status=$("#adjustMessage");status.hidden=false;status.textContent="Request dibatalkan. Pasangan saat ini tetap sama."}));

 selectAdminTab=k=>{if(!tabs.some(x=>x[0]===k))k="overview";activeAdminTab=k;for(const [key,el] of Object.entries(panels))el.hidden=key!==(k==="category"?"request":k);nav.querySelectorAll("button").forEach(b=>{b.classList.toggle("is-active",b.dataset.tab===k);b.setAttribute("aria-current",b.dataset.tab===k?"page":"false")});if(k==="request"||k==="category"){adjust.hidden=false;cards[0].hidden=k!=="category";cards[1].hidden=k!=="request";title.textContent=k==="category"?"Kategori Kepompong":"Request penerima kado";requests.hidden=k!=="request";if($("#adjustPreview"))$("#adjustPreview").hidden=true;$("#adjustConfirm").value="";$("#adjustMessage").hidden=true}if(k==="settings"){reset.hidden=false;$("#showReset").setAttribute("aria-expanded","true")}if(k==="activity")loadActivityHistory()};
 nav.querySelectorAll("button").forEach(b=>b.onclick=()=>selectAdminTab(b.dataset.tab));
 $("#showAdjust").onclick=()=>selectAdminTab("request");$("#showReset").onclick=()=>{reset.hidden=!reset.hidden;$("#showReset").setAttribute("aria-expanded",String(!reset.hidden))};
 selectAdminTab(activeAdminTab);
}

function adjustPanel(rows){
 const picker=(id,label)=>'<div class="request-picker"><label class="inputlabel" for="'+id+'Search">'+label+'</label><input id="'+id+'" type="hidden" value=""><input class="fieldinput" type="search" id="'+id+'Search" placeholder="Ketik nomor serdik atau nama" autocomplete="off" aria-controls="'+id+'Results" aria-expanded="false"><div id="'+id+'Results" class="request-results" aria-label="Hasil pencarian peserta" hidden></div><div id="'+id+'Selected" class="request-selected" hidden></div></div>';
 const members=rows.filter(x=>x.category==="kepompong").map(x=>x.giver.nosis).join(", ");
 return '<section class="adjust-panel"><div class="eyebrow">Administrator only</div><h2>Kategori &amp; request penerima kado</h2><p class="small">Periksa preview dampak perubahan kategori atau request sebelum menyimpan. Pasangan yang sudah scratch tetap terkunci.</p><div class="adjust-grid"><div class="adjust-card"><h3>1. Kategori Kepompong</h3><p class="small">Peserta Kepompong hanya bertukar kado sesama Kepompong. Peserta lainnya masuk kategori reguler. Cari nama atau nomor serdik, klik peserta, lalu tinjau dampak perubahan sebelum menyimpan. Klik Hapus untuk memvalidasi dan mengonfirmasi perpindahan anggota tersimpan ke Reguler. Untuk perubahan beberapa anggota sekaligus, gunakan daftar nomor serdik dan tinjau perubahan kategori. Sistem mencari pasangan terbaik dalam kategori masing-masing. Keluarga asuh wajib berbeda. Kepompong boleh satu kelas. Beda grup dan beda elemen diutamakan. Satu grup boleh jika elemen berbeda, termasuk Grup 4.</p>'+picker("categoryMember","Cari dan tambahkan anggota Kepompong")+'<div class="member-list" id="categoryMembers" aria-label="Anggota Kepompong"></div><details class="member-bulk"><summary>Masukkan beberapa nomor serdik sekaligus</summary><label class="inputlabel" for="kepompongList">Daftar nomor serdik (pisahkan koma, spasi, atau baris baru)</label><textarea id="kepompongList" class="fieldinput" placeholder="Contoh: 12, 45, 127">'+esc(members)+'</textarea></details><p class="small" id="categoryCount">Kepompong: '+rows.filter(x=>x.category==="kepompong").length+' · Reguler: '+rows.filter(x=>x.category!=="kepompong").length+'</p>'+btn("previewCategory","Tinjau perubahan kategori","green")+'</div><div class="adjust-card"><h3>2. Request penerima tertentu</h3><p class="small">Pilih siapa yang ingin memberi kado dan siapa penerima pilihannya. Request harus dalam kategori yang sama dan beda keluarga asuh. Satu grup boleh jika elemen berbeda. Request khusus boleh satu kelas. Nomor elemen boleh sama jika grup berbeda. Penerima tidak boleh ganda.</p>'+picker("requestGiver","Pemberi kado")+picker("requestRecipient","Penerima yang diminta")+''+btn("previewRequest","Preview request","green")+'</div></div><div id="adjustPreview" hidden class="adjust-preview"><h3>Preview perubahan</h3><p id="adjustSummary" class="small"></p><div id="adjustChanges" class="adjust-changes"></div><label class="inputlabel" for="adjustConfirm">Ketik SIMPAN untuk menyetujui perubahan</label><input class="fieldinput" id="adjustConfirm" placeholder="SIMPAN" autocomplete="off"><div class="actions">'+btn("applyAdjust","Simpan perubahan","green")+btn("cancelAdjust","Batal","secondary")+'</div></div><p id="adjustMessage" role="status" class="adjust-message" hidden></p></section>';
}
function wireRequestPicker(id,rows,onChange,onPick=null){
 const search=$("#"+id+"Search"),value=$("#"+id),results=$("#"+id+"Results"),selected=$("#"+id+"Selected");
 let matches=[],active=-1;
 const category=x=>x.category==="kepompong"?"Kepompong":"Reguler";
 const normalized=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
 function close(){results.hidden=true;search.setAttribute("aria-expanded","false");active=-1}
 function choose(x){
  if(id==="requestGiver"&&x.revealed){onChange();const msg=$("#adjustMessage");msg.hidden=false;msg.textContent="Peserta ini sudah membuka undian. Pilih pemberi lain.";msg.classList.add("is-error");return}
  if(onPick){onPick(x);value.value="";search.value="";selected.hidden=true;close();search.focus();return}
  value.value=x.giver.nosis;search.value=x.giver.nosis+" · "+x.giver.name;
  selected.innerHTML='<div><strong>'+esc(x.giver.name)+'</strong><span>Nomor Serdik '+esc(x.giver.nosis)+' · '+esc(category(x))+'</span><span>'+esc(x.giver.company)+' · Kelas '+esc(x.giver.class)+'</span></div><button type="button" class="request-clear" aria-label="Hapus pilihan">Ganti</button>';
  selected.hidden=false;close();onChange();
  selected.querySelector("button").onclick=()=>{value.value="";search.value="";selected.hidden=true;onChange();search.focus()};
 }
 function render(){
  const q=normalized(search.value);if(!q||value.value){close();return}
  const numeric=/^\d+$/.test(q);
  const rank=x=>numeric?(x.giver.nosis===q?0:x.giver.nosis.startsWith(q)?1:2):normalized(x.giver.name).startsWith(q)?0:1;
  matches=rows.filter(x=>numeric?x.giver.nosis.includes(q):normalized(x.giver.name).includes(q)||normalized(x.giver.nosis+" · "+x.giver.name).includes(q)).sort((a,b)=>rank(a)-rank(b)||a.giver.nosis.localeCompare(b.giver.nosis,undefined,{numeric:true}));
  const total=matches.length;matches=matches.slice(0,10);active=-1;
  results.innerHTML=matches.length?'<p class="request-result-count">'+(total>10?"10 dari "+total+" hasil. Perjelas pencarian.":total+" hasil ditemukan")+'</p>'+matches.map((x,i)=>'<button type="button" class="request-result" data-index="'+i+'"><strong>'+esc(x.giver.nosis+" · "+x.giver.name)+'</strong><span>'+esc(x.giver.company)+' · Kelas '+esc(x.giver.class)+' · '+esc(category(x))+(x.revealed?' · Sudah scratch':'')+'</span></button>').join(""):'<p class="request-result-count">Peserta tidak ditemukan.</p>';
  results.hidden=false;search.setAttribute("aria-expanded","true");
  results.querySelectorAll(".request-result").forEach((button,i)=>{button.onclick=()=>choose(matches[i])});
 }
 search.oninput=()=>{value.value="";selected.hidden=true;onChange();render()};
 search.onfocus=()=>{if(!value.value)render()};
 search.onkeydown=e=>{
  if(e.key==="Escape"){close();return}
  if(results.hidden||!matches.length)return;
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();active=e.key==="ArrowDown"?(active+1)%matches.length:(active<=0?matches.length-1:active-1);results.querySelectorAll(".request-result").forEach((b,i)=>b.classList.toggle("is-active",i===active));results.querySelectorAll(".request-result")[active]?.scrollIntoView({block:"nearest"})}
  else if(e.key==="Enter"){e.preventDefault();choose(matches[active<0?0:active])}
 };
}

function wireAdjust(rows,locked){
 const panel=$("#adjustArea"),toggle=$("#showAdjust"),msg=$("#adjustMessage");let pending=null;
 const setMessage=(s,err=false)=>{const el=$("#adjustMessage");el.hidden=false;el.textContent=s;el.classList.toggle("is-error",err)};
 const reset=()=>{pending=null;$("#adjustPreview").hidden=true;$("#adjustConfirm").value="";$("#adjustChanges").innerHTML=""};
 const label=n=>{const x=rows.find(r=>r.giver.nosis===n);return x?x.giver.nosis+" · "+x.giver.name:n};
 const members=()=>[...new Set($("#kepompongList").value.trim().split(/[\s,;]+/).filter(Boolean))];
 const savedMembers=rows.filter(x=>x.category==="kepompong").map(x=>x.giver.nosis).sort();
 const hasCategoryChanges=()=>JSON.stringify([...members()].sort())!==JSON.stringify(savedMembers);
 const updateCount=()=>{$("#categoryCount").textContent="Kepompong: "+members().length+" · Reguler: "+Math.max(0,rows.length-members().length)+(hasCategoryChanges()?" · Perubahan belum disimpan":" · Tersimpan")};
 toggle.setAttribute("aria-expanded","false");
 toggle.onclick=()=>{panel.hidden=!panel.hidden;toggle.setAttribute("aria-expanded",String(!panel.hidden));if(!panel.hidden)panel.scrollIntoView({block:"nearest"})};
 function renderMembers(){
 const ids=members(),target=$("#categoryMembers");
 target.innerHTML='<div class="member-heading"><b>Daftar anggota Kepompong</b><span>'+ids.length+' peserta</span></div>'+(ids.length?ids.map(n=>{const x=rows.find(r=>r.giver.nosis===n);return '<div class="member-row"><div><strong>'+esc(n+' · '+(x?x.giver.name:"Nomor tidak ditemukan"))+'</strong><span>'+esc(x?(x.giver.company+" · Kelas "+x.giver.class+(x.revealed?" · Sudah scratch":"")):"Periksa kembali nomor serdik.")+'</span></div><button type="button" class="request-clear member-remove" data-nosis="'+esc(n)+'" aria-label="Hapus anggota '+esc(n)+'">Hapus</button></div>'}).join(""):'<p class="small member-empty">Belum ada anggota yang dipilih.</p>');
 target.querySelectorAll(".member-remove").forEach(b=>b.onclick=()=>removeMember(b.dataset.nosis));
 updateCount();
 }
 async function removeMember(n){
  if(demo||!locked){setMessage("Perubahan hanya tersedia di dashboard asli setelah randomisasi.",true);return}
  if(!savedMembers.includes(n)){setMembers(members().filter(id=>id!==n));return}
  if(hasCategoryChanges()){setMessage("Simpan atau batalkan draft terlebih dahulu. Refresh dashboard untuk membatalkan draft.",true);return}
  await task(async()=>{
   let stage="Validasi",submitted=false,saved=false;
   const notice=(message,isError=false)=>{
    const el=document.querySelector("#adjustMessage")||document.querySelector("#error");
    if(el){el.hidden=false;el.textContent=message;el.classList.toggle("is-error",isError);el.scrollIntoView?.({block:"nearest"})}
    else window.alert(message);
   };
   try{
    reset();if(msg)msg.hidden=true;
    const latest=await api("adminList",{},true);
    if(!Array.isArray(latest?.rows))throw Error("Data peserta belum berhasil diperiksa.");
    const valid=latest.rows.filter(x=>x?.giver?.nosis!=null);
    if(valid.length!==latest.rows.length)throw Error("Data peserta tidak lengkap. Refresh dashboard.");
    const current=valid.filter(x=>x.category==="kepompong").map(x=>String(x.giver.nosis)).sort();
    if(JSON.stringify(current)!==JSON.stringify(savedMembers.map(String).sort()))throw Error("Kategori sudah berubah. Refresh dashboard terlebih dahulu.");
    const person=valid.find(x=>String(x.giver.nosis)===String(n));
    if(!person||person.category!=="kepompong")throw Error("Peserta tidak lagi berada dalam kategori Kepompong.");
    if(person.revealed)throw Error("Peserta sudah scratch. Kategori tidak dapat diubah.");
    if(valid.some(x=>String(x.recipient?.nosis)===String(n)&&x.revealed))throw Error("Peserta sudah menjadi penerima yang diketahui pemberi. Kategori tidak dapat diubah.");
    const ids=current.filter(id=>id!==String(n));
    if(ids.length===1)throw Error("Kepompong tidak boleh tersisa satu anggota. Gunakan daftar nomor serdik untuk perubahan beberapa anggota sekaligus.");
    const payload={members:ids};
    let checked;
    try{checked=await api("categoryPreview",payload,true)}
    catch(e){if(/tidak ditemukan pasangan lengkap/i.test(e?.message||""))throw Error("Satu anggota belum dapat dipindahkan: komposisi Kepompong yang tersisa tidak memiliki pasangan lengkap sesuai aturan wajib. Tidak ada peserta lain yang dipindahkan. Tambahkan anggota yang kompatibel terlebih dahulu.");throw e}
    if(!checked?.signature||!Array.isArray(checked.category_changes)||checked.category_changes.length!==1||!checked.category_changes.some(x=>String(x?.nosis)===String(n)&&x?.before==="kepompong"&&x?.after==="reguler"))throw Error("Validasi penghapusan satu anggota belum berhasil.");
    const description=label(n)+". Kepompong → Reguler. Hanya satu peserta berubah kategori. "+checked.affected+" pasangan akan disesuaikan. Peserta ikut randomisasi Reguler berikutnya.";
    if(!await confirmAction({title:"Pindahkan ke Reguler?",description,accept:"Pindah ke Reguler"}))return;
    stage="Penyimpanan";submitted=true;
    const data=await api("categoryApply",{...payload,signature:checked.signature},true);
    if(!data?.applied)throw Error("Server belum mengonfirmasi penyimpanan.");
    saved=true;stage="Refresh dashboard";
    activeAdminTab="category";
    await loadAdmin();
    notice(label(n)+" berhasil dipindahkan ke Reguler. "+data.affected+" pasangan disesuaikan. Peserta yang sudah scratch tetap terlindungi.");
   }catch(e){
    if(saved){notice("Kategori berhasil disimpan menjadi Reguler, tetapi dashboard gagal dimuat ulang. Refresh halaman; jangan ulangi penghapusan.",true);return}
    if(submitted){
     try{const check=await api("adminList",{},true);const p=check?.rows?.find(x=>String(x?.giver?.nosis)===String(n));if(p?.category==="reguler"){activeAdminTab="category";try{await loadAdmin()}catch{}notice("Peserta sudah berstatus Reguler. Refresh bila tampilan belum berubah.");return}}catch{}
     notice("Status penyimpanan belum terverifikasi. Refresh dan periksa kategori sebelum mencoba lagi. "+publicError(e?.message||String(e)),true);return;
    }
    notice(stage+": "+publicError(e?.message||String(e)),true);
   }
  });
 }
 function setMembers(ids){$("#kepompongList").value=[...new Set(ids)].join(", ");reset();msg.hidden=true;renderMembers()}
 $("#kepompongList").oninput=()=>{reset();msg.hidden=true;renderMembers()};
 wireRequestPicker("categoryMember",rows,()=>{},x=>{
  const n=x.giver.nosis;if(members().includes(n)){setMessage("Peserta "+n+" sudah ada dalam daftar Kepompong.",true);return}
  setMembers([...members(),n]);
 });
 renderMembers();
 const selectionChanged=()=>{reset();msg.hidden=true};
 wireRequestPicker("requestGiver",rows,selectionChanged);wireRequestPicker("requestRecipient",rows,selectionChanged);
 const preview=(kind,payload)=>task(async()=>{reset();msg.hidden=true;try{
 if(demo)throw Error("Fitur perubahan hanya tersedia pada dashboard asli.");
 if(!locked)throw Error("Randomisasi belum tersedia.");
 const data=await api(kind+"Preview",payload);
 if(!data||!data.signature||!Array.isArray(data.changes)||!Array.isArray(data.category_changes))throw Error("Preview belum berhasil. Muat ulang dashboard.");
 pending={kind,payload,signature:data.signature};
 $("#adjustSummary").textContent="Kepompong: "+data.kepompong+" · Reguler: "+data.reguler+" · "+data.affected+" pasangan berubah · "+data.category_changes.length+" perubahan kategori."+(data.quality?" Hasil keseluruhan: "+data.quality.same_group+" satu grup, "+data.quality.same_element+" satu elemen, "+data.quality.same_class+" satu kelas (pengecualian yang diizinkan).":"");
 const changed=data.changes.map(x=>'<div class="adjust-change"><b>'+esc(label(x.giver))+'</b><span>Sebelumnya: '+esc(label(x.before))+'</span><span>Menjadi: '+esc(label(x.after))+'</span></div>').join("");
 const categories=data.category_changes.map(x=>'<div class="adjust-change"><b>'+esc(label(x.nosis))+'</b><span>Kategori: '+esc(x.before)+' → '+esc(x.after)+'</span></div>').join("");
 $("#adjustChanges").innerHTML=(changed||categories)?changed+categories:'<p class="small">Tidak ada perubahan pasangan atau kategori. Request dapat tetap dicatat.</p>';
 $("#adjustPreview").hidden=false;$("#adjustPreview").scrollIntoView({block:"nearest"});
 }catch(e){setMessage(publicError(e.message||String(e)),true)}});
 $("#previewCategory").onclick=()=>task(async()=>{
 reset();msg.hidden=true;
 try{
  if(demo)throw Error("Fitur perubahan hanya tersedia pada dashboard asli.");
  if(!locked)throw Error("Randomisasi belum tersedia.");
  if(!hasCategoryChanges()){setMessage("Kategori sudah sesuai. Tidak ada perubahan untuk disimpan.");return}
  const ids=members();
  if(ids.length===1||rows.length-ids.length===1)throw Error("Kategori tidak boleh hanya berisi satu peserta. Tambahkan anggota lain sebelum menyimpan.");
  if(ids.some(n=>!rows.some(x=>x.giver.nosis===n)))throw Error("Ada nomor serdik yang tidak ditemukan. Periksa daftar anggota.");
  const latest=await api("adminList");
  if(!Array.isArray(latest?.rows))throw Error("Data kategori belum berhasil diperiksa.");
  const latestMembers=latest.rows.filter(x=>x.category==="kepompong").map(x=>x.giver.nosis).sort();
  if(JSON.stringify(latestMembers)!==JSON.stringify(savedMembers))throw Error("Kategori telah diperbarui oleh admin lain. Refresh dashboard sebelum menyimpan.");
  const payload={members:ids};
  const checked=await api("categoryPreview",payload);
  if(!checked?.signature||!Array.isArray(checked.category_changes))throw Error("Validasi kategori belum berhasil.");
  pending={kind:"category",payload,signature:checked.signature};
  $("#adjustSummary").textContent=checked.affected+" pasangan akan berubah · "+checked.category_changes.length+" perubahan kategori. Periksa sebelum menyimpan.";
  $("#adjustChanges").innerHTML=(checked.changes||[]).map(x=>'<div class="adjust-change"><b>'+esc(label(x.giver))+'</b><span>Sebelumnya: '+esc(label(x.before))+'</span><span>Menjadi: '+esc(label(x.after))+'</span></div>').join("")+checked.category_changes.map(x=>'<div class="adjust-change"><b>'+esc(label(x.nosis))+'</b><span>Kategori: '+esc(x.before)+' → '+esc(x.after)+'</span></div>').join("");
  $("#adjustPreview").hidden=false;$("#adjustPreview").scrollIntoView({block:"nearest"});$("#adjustConfirm").focus();

 }catch(e){setMessage(publicError(e.message||String(e)),true);$("#adjustMessage").scrollIntoView({block:"nearest"})}
 });
 $("#previewRequest").onclick=()=>{const giver=$("#requestGiver").value,recipient=$("#requestRecipient").value;if(!giver||!recipient||giver===recipient){setMessage("Pilih pemberi dan penerima yang berbeda.",true);return}const g=rows.find(x=>x.giver.nosis===giver);if(g?.revealed){setMessage("Pemberi sudah membuka hasil undian; pasangan tidak dapat diubah melalui request.",true);return}preview("request",{giver,recipient})};
 $("#cancelAdjust").onclick=()=>{reset();msg.hidden=true};
 $("#applyAdjust").onclick=()=>task(async()=>{if(!pending||$("#adjustConfirm").value.trim()!=="SIMPAN"){setMessage("Ketik SIMPAN untuk menyetujui preview.",true);return}try{
 const kind=pending.kind;const data=await api(kind+"Apply",{...pending.payload,signature:pending.signature});
 if(!data?.applied)throw Error("Perubahan belum berhasil disimpan.");
 const note="Berhasil disimpan. "+data.affected+" pasangan diperbarui. Pasangan yang sudah scratch tidak berubah.";
 await loadAdmin();selectAdminTab(kind==="category"?"category":"request");$("#adjustArea").hidden=false;$("#showAdjust").setAttribute("aria-expanded","true");const status=$("#adjustMessage");status.hidden=false;status.textContent=note;
 }catch(e){reset();setMessage(publicError(e.message||String(e)),true)}});
 if(demo||!locked){for(const id of ["previewCategory","previewRequest","applyAdjust"])$("#"+id).disabled=true;setMessage(demo?"Mode demo: perubahan dinonaktifkan.":"Randomisasi belum tersedia.",true)}
}

function resetPanel(){return '<section class="panel" style="text-align:left;margin-top:24px"><div class="eyebrow">Administrator only</div><h2>Reset &amp; Recovery</h2><p class="small">Reset hanya tersedia untuk panitia. Semua tindakan dicatat. Unduh CSV cadangan sebelum reset randomisasi.</p><label for="resetNosis" class="inputlabel">Reset individu — nomor serdik</label><div class="actions"><input id="resetNosis" class="fieldinput" style="max-width:210px" inputmode="numeric" maxlength="12" placeholder="Contoh: 127">'+btn("resetOne","Reset individu","secondary")+'</div><p class="small">Konfirmasi dan status scratch peserta kembali ke awal. Penerima tetap sama.</p><hr style="border:0;border-top:1px solid #e6d2bc"><h2>Reset semua progress</h2><p class="small">Seluruh peserta kembali ke tahap awal. Semua pasangan kado tetap sama.</p>'+btn("resetProgress","Reset semua progress","secondary")+'<div style="border:1px solid #b94b51;border-radius:12px;padding:16px;margin-top:20px;background:#fff0ec"><div class="eyebrow">Danger zone</div><h2 style="color:#a52d3c">Reset randomisasi</h2><p>Mengacak ulang pasangan dalam kategori masing-masing. Keluarga asuh wajib berbeda. Beda kelas wajib untuk Reguler tanpa request; Kepompong dan request khusus boleh satu kelas. Sistem menggunakan randomisasi berbobot yang mengutamakan beda grup, beda elemen, dan beda perusahaan. Satu grup boleh jika elemen berbeda, termasuk sesama Grup 4. Progress kembali ke awal; master data tetap utuh. Hasil lama dicadangkan dan akses undian langsung aktif jika pencocokan berhasil. Peserta yang sudah scratch harus mengecek ulang penerimanya.</p><p class="small">Konfirmasi tertulis diperlukan sebelum tindakan dijalankan.</p>'+btn("resetDraw","Reset & acak ulang sekarang")+'</div><p id="resetMsg" role="status" class="small"></p>'+(demo?'<p class="note">Mode demo: tombol reset hanya diperlihatkan, tidak dapat mengubah data asli.</p>':'')+'</section>'}
function wireReset(){
 const controls=["resetOne","resetProgress","resetDraw"];
 if(demo){controls.forEach(k=>$("#"+k).disabled=true);return}
 const run=(action,confirmation,nosis)=>task(async()=>{
  const description=action==="resetRandomization"?"Semua pasangan dan progress akan diganti. Peserta yang sudah melihat hasil harus mengecek kembali.":action==="resetProgress"?"Seluruh peserta harus membuka kartu kembali. Pasangan tetap sama.":"Reset progress "+(adminData.rows.find(x=>x.giver.nosis===nosis)?.giver.name||"peserta")+" (serdik "+nosis+"). Penerima tetap sama.";if(!await confirmAction({title:action==="resetRandomization"?"Acak ulang semua pasangan?":action==="resetProgress"?"Reset semua progress?":"Reset peserta?",description,phrase:confirmation,danger:true,accept:"Ya, lakukan reset"}))return;const typed=confirmation;
  const result=await api(action,{confirmation:typed,...(nosis?{nosis}:{})});
  await loadAdmin();
  $("#resetArea").hidden=false;$("#showReset").setAttribute("aria-expanded","true");$("#resetMsg").textContent="Reset berhasil: "+result.affected+" peserta. "+(action==="resetRandomization"?"Pasangan baru berhasil dibuat dan undian langsung aktif. Semua peserta perlu login kembali.":"Pasangan kado tetap sama.");
 });
 $("#resetOne").onclick=()=>{const n=$("#resetNosis").value.trim();if(!/^[0-9]{1,12}$/.test(n)){error(Error("Masukkan nomor serdik yang valid."));return}const p=adminData.rows.find(r=>r.giver.nosis===n);if(!p){error(Error("Nomor serdik tidak ditemukan."));return}run("resetIndividual","RESET",n)};
 $("#resetProgress").onclick=()=>run("resetProgress","RESET SEMUA");
 $("#resetDraw").onclick=()=>run("resetRandomization","RESET RANDOMISASI");
}

function personCell(p){return p?'<b>'+esc(p.nosis)+' · '+esc(p.name)+'</b><br><span class="small">'+esc(p.company)+' · Kelas '+esc(p.class)+'<br>Grup '+esc(p.group)+' · Elemen '+esc(p.element)+'<br>Keluarga Asuh '+esc(p.fosterFamily??'—')+'</span>':'<span class="small">Belum diundi</span>'}
async function loadAdmin(){adminData=await api("adminList");dashboard()}
function parseCSV(text){text=text.replace(/^\uFEFF/,"");const first=text.split(/\r?\n/)[0],delim=first.includes(";")&&!first.includes(",")?";":",";let cells=[],row=[],v="",quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){v+='"';i++}else quoted=!quoted}else if(c===delim&&!quoted){row.push(v.trim());v=""}else if((c==="\n"||c==="\r")&&!quoted){if(c==="\r"&&text[i+1]==="\n")i++;row.push(v.trim());if(row.some(Boolean))cells.push(row);row=[];v=""}else v+=c}if(quoted)throw Error("CSV memiliki kutip yang belum ditutup.");row.push(v.trim());if(row.some(Boolean))cells.push(row);const h=cells.shift()||[];const aliases=[["nosis","no serdik","nomor serdik","noserdik"],["nama","nama lengkap"],["asal perusahaan","perusahaan","company"],["grup","group"],["elemen","element"],["kelas","class"]];const ix=aliases.map(a=>h.findIndex(x=>a.includes(x.toLowerCase().trim())));if(ix.includes(-1)||!cells.length||cells.length>384)throw Error("Periksa enam header dan jumlah peserta sesuai master data acara.");const ids=new Set();return cells.map((r,i)=>{const [nosis,name,company,group,element,cls]=ix.map(j=>r[j]||"");if(!/^[0-9]{1,12}$/.test(nosis)||ids.has(nosis)||![name,company,group,element,cls].every(Boolean))throw Error("Data tidak lengkap atau duplikat pada baris "+(i+2));ids.add(nosis);return {nosis,name,company,group,element,class:cls}})}
function exportRows(rows){const cols=["nosis","name","company","group","element","class","fosterFamily"];return [["Nomor Serdik pemberi","Nama pemberi","Perusahaan pemberi","Grup pemberi","Elemen pemberi","Kelas pemberi","Keluarga Asuh pemberi","Nomor Serdik penerima","Nama penerima","Perusahaan penerima","Grup penerima","Elemen penerima","Kelas penerima","Keluarga Asuh penerima","Konfirmasi","Scratch","Kategori","Request khusus"],...rows.map(x=>[...cols.map(k=>x.giver[k]),...cols.map(k=>x.recipient?.[k]??""),x.confirmed||"",x.revealed||"",x.category||"reguler",x.manualRequest?"Ya":"Tidak"])]}
function download(name,rows){const q=v=>{let s=String(v??"");if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};const url=URL.createObjectURL(new Blob(["\uFEFF"+rows.map(r=>r.map(q).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();notify("Unduhan disiapkan: "+Math.max(0,rows.length-1)+" baris data.");setTimeout(()=>URL.revokeObjectURL(url),30000)}
$("#mode").textContent=demo?"DEMO · DATA DUMMY":"";if(admin){document.querySelector(".top nav").hidden=false;if(demo){$("#demoLink").textContent="Keluar demo";$("#demoLink").href="/admin.html";document.querySelector('a[href="/admin.html"]').href="/admin.html?demo=1"}}else{document.querySelector(".top nav").remove()}
if(admin){if(demo||token){adminShell("<p>Memuat dashboard...</p>");loadAdmin().catch(()=>{token="";sessionStorage.removeItem("santaV2Admin");adminLogin()})}else adminLogin()}else if(demo){login()}else{const q=new URLSearchParams(location.search);if(q.has("code")||q.has("error"))handleTruthCallback();else if(participantToken){api("lookup").then(routeParticipant).catch(e=>{clearParticipantSession();login();error(e)})}else login()}