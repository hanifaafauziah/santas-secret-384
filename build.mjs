import {mkdirSync,copyFileSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
execFileSync(process.execPath,['--check','frontend/app.js'],{stdio:'inherit'});
mkdirSync('dist',{recursive:true});
rmSync('dist/index.html',{force:true});
for(const f of ['style.css','app.js'])copyFileSync('frontend/'+f,'dist/'+f);
copyFileSync('frontend/index.html','dist/admin.html');
writeFileSync('dist/404.html','<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>404 — Not Found</title><body style="font-family:system-ui;display:grid;place-items:center;min-height:95vh;text-align:center"><main><h1>404 | Not Found</h1><p>Halaman peserta sementara tidak tersedia.</p></main></body></html>');
console.log('Temporary participant closure. Admin remains available.');

 // Publish isolated mock prototype without weakening the production CSP.
const prototype=readFileSync('prototype/index.html','utf8');
const script=prototype.match(/<script>([\s\S]*?)<\/script>/);
if(!script||!script[1].includes('mockAPI'))throw Error('Expected standalone mock prototype');
writeFileSync('dist/demo.js',script[1]);
execFileSync(process.execPath,['--check','dist/demo.js'],{stdio:'inherit'});
writeFileSync('dist/demo.html',prototype.replace(script[0],'<script src="/demo.js"></script>'));
console.log('Isolated dummy demo published; participant root stays closed.');
