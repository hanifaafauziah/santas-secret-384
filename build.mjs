import {mkdirSync,copyFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
execFileSync(process.execPath,['--check','frontend/app.js'],{stdio:'inherit'});
mkdirSync('dist',{recursive:true});
for(const f of ['index.html','style.css','app.js'])copyFileSync('frontend/'+f,'dist/'+f);
copyFileSync('frontend/index.html','dist/admin.html');
console.log('Personal Secret Santa: participant and admin pages built. JavaScript syntax passed.');
