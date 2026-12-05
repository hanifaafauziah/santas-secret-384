import {mkdirSync,copyFileSync,rmSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
execFileSync(process.execPath,['--check','frontend/app.js'],{stdio:'inherit'});
mkdirSync('dist',{recursive:true});
rmSync('dist/index.html',{force:true});
for(const f of ['style.css','app.js'])copyFileSync('frontend/'+f,'dist/'+f);
copyFileSync('frontend/index.html','dist/admin.html');
writeFileSync('dist/404.html','<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>404 — Not Found</title><body style="font-family:system-ui;display:grid;place-items:center;min-height:95vh;text-align:center"><main><h1>404 | Not Found</h1><p>Halaman peserta sementara tidak tersedia.</p></main></body></html>');
console.log('Temporary participant closure. Admin remains available.');
