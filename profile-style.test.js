const {spawn}=require('child_process');const path=require('path'),os=require('os'),fs=require('fs');const assert=require('assert');
const port=20000+Math.floor(Math.random()*20000),dir=fs.mkdtempSync(path.join(os.tmpdir(),'ps-'));
const srv=spawn(process.execPath,[path.join(__dirname,'..','server.js')],{env:{...process.env,PG_DISABLED:'1',DATA_DIR:dir,PORT:String(port),NO_OPEN:'1'},stdio:'ignore'});
const jar={};
async function call(who,m,u,b){const r=await fetch('http://127.0.0.1:'+port+u,{method:m,headers:{'content-type':'application/json',cookie:jar[who]||''},body:b?JSON.stringify(b):undefined});const c=r.headers.get('set-cookie');if(c)jar[who]=c.split(';')[0];let j={};try{j=await r.json()}catch(e){}return{s:r.status,...j}}
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
(async()=>{try{
  for(let i=0;i<50;i++){try{await fetch('http://127.0.0.1:'+port+'/api/me');break}catch(e){await new Promise(r=>setTimeout(r,200))}}
  let r=await call('e','POST','/api/signup',{username:'ego',password:'password123'});
  r=await call('e','GET','/api/me');assert.strictEqual(r.user.role,'owner','ego is owner');
  await call('n','POST','/api/signup',{username:'Null',password:'password123'});
  r=await call('u','POST','/api/signup',{username:'buyer1',password:'password123'});
  const me=(await call('u','GET','/api/me')).user;const id=me.id;
  r=await call('u','GET','/api/frames');assert.strictEqual(r.frames.length,15);
  assert(r.frames.some(f=>f.cur==='robux')&&r.frames.some(f=>f.cur==='tix'));
  const rb=me.balance;
  r=await call('u','POST','/api/frames/cat/buy',{});console.log('buy cat',r.s,r.error||'');
  // background
  r=await call('u','POST','/api/me/background',{image:PNG});assert.strictEqual(r.s,200,JSON.stringify(r));
  r=await call('u','GET','/api/me');assert(r.user.bgPending,'pending');assert.strictEqual(r.user.balance,rb-10);
  const after=r.user.balance;
  r=await call('u','POST','/api/me/background',{image:PNG});assert.notStrictEqual(r.s,200,'second pending refused');
  r=await call('e','GET','/api/admin/backgrounds');assert.strictEqual(r.s,200);assert(JSON.stringify(r).includes('buyer1'));
  r=await call('e','POST','/api/admin/backgrounds/'+id+'/reject',{});assert.strictEqual(r.s,200,JSON.stringify(r));
  r=await call('u','GET','/api/me');assert.strictEqual(r.user.balance,after+10,'refund 10');assert(!r.user.bgPending);
  await call('u','POST','/api/me/background',{image:PNG});
  r=await call('e','POST','/api/admin/backgrounds/'+id+'/approve',{});assert.strictEqual(r.s,200);
  r=await call('u','GET','/api/users/'+id);assert(r.user.bgUrl,'bg visible on profile');
  r=await call('u','POST','/api/daily',{});console.log('daily',r.s,r.error||r.amount);
  r=await call('u','POST','/api/daily',{});assert.notStrictEqual(r.s,200,'daily cooldown');
  await call('e','GET','/api/users/'+id);r=await call('u','GET','/api/users/'+id);assert(r.user.views>=1,'views');
  r=await call('u','POST','/api/admin/backgrounds/'+id+'/approve',{});assert.notStrictEqual(r.s,200,'user cannot moderate');
  console.log('profile-style: ok');
}catch(e){console.error('FAIL',e.message);process.exitCode=1}finally{srv.kill();try{fs.rmSync(dir,{recursive:true,force:true})}catch(e){}}})();
