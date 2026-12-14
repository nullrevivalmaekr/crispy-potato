const {spawn}=require('child_process');const path=require('path'),os=require('os'),fs=require('fs');const assert=require('assert');
const port=20000+Math.floor(Math.random()*20000),dir=fs.mkdtempSync(path.join(os.tmpdir(),'s21-'));
const srv=spawn(process.execPath,[path.join(__dirname,'..','server.js')],{env:{...process.env,PG_DISABLED:'1',DATA_DIR:dir,PORT:String(port),NO_OPEN:'1'},stdio:'ignore'});
const jar={};
async function call(who,m,u,b){const r=await fetch('http://127.0.0.1:'+port+u,{method:m,headers:{'content-type':'application/json',cookie:jar[who]||''},body:b?JSON.stringify(b):undefined});const c=r.headers.get('set-cookie');if(c)jar[who]=c.split(';')[0];let j={};try{j=await r.json()}catch(e){}return{s:r.status,...j}}
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
(async()=>{try{
  for(let i=0;i<50;i++){try{await fetch('http://127.0.0.1:'+port+'/api/me');break}catch(e){await new Promise(r=>setTimeout(r,200))}}
  await call('e','POST','/api/signup',{username:'ego',password:'password123'});
  const a=(await call('a','POST','/api/signup',{username:'alice',password:'password123'})).user;
  let r=await call('a','GET','/api/site-status');assert.strictEqual(r.closed,false);
  // site close: owner only
  r=await call('a','POST','/api/admin/site/close',{});assert.notStrictEqual(r.s,200,'normal user cannot close');
  r=await call('e','POST','/api/admin/site/close',{});assert.strictEqual(r.s,200,JSON.stringify(r));
  r=await call('a','GET','/api/places');assert.strictEqual(r.s,503,'closed for normal users');
  r=await call('e','GET','/api/places');assert.strictEqual(r.s,200,'owner still gets in');
  const pg=await fetch('http://127.0.0.1:'+port+'/');assert.strictEqual(pg.status,503);assert((await pg.text()).includes('shut down'));
  r=await call('e','POST','/api/admin/site/reopen',{});assert.strictEqual(r.s,200);
  r=await call('a','GET','/api/places');assert.strictEqual(r.s,200,'open again');
  // auto name moderation
  r=await call('e','GET','/api/admin/names');assert.strictEqual(r.auto,true,'auto name moderation on by default');
  r=await call('e','POST','/api/admin/names/auto',{on:false});assert.strictEqual(r.s,200);
  r=await call('e','POST','/api/admin/names/auto',{on:true});assert.strictEqual(r.s,200);
  // rooms lobby (fullest first)
  r=await call('a','POST','/api/rooms/advertise',{place:0,code:'AAAAAA',count:2});assert.strictEqual(r.s,200);
  const b=(await call('b','POST','/api/signup',{username:'bobby',password:'password123'})).user;
  r=await call('b','POST','/api/rooms/advertise',{place:0,code:'BBBBBB',count:5});assert.strictEqual(r.s,200);
  r=await call('a','GET','/api/rooms?place=0');assert.deepStrictEqual(r.rooms.map(x=>x.code),['BBBBBB','AAAAAA']);
  r=await call('b','POST','/api/rooms/advertise',{place:0,code:'BBBBBB',close:true});
  r=await call('a','GET','/api/rooms?place=0');assert.deepStrictEqual(r.rooms.map(x=>x.code),['AAAAAA']);
  // place info for the loading screen
  r=await call('a','GET','/api/places/0/info');assert.strictEqual(r.name,'Baseplate');assert.strictEqual(r.creator,'Null');
  // memorial music (admin) + public
  r=await call('e','GET','/api/admin/memorial');assert.strictEqual(r.s,200);
  r=await call('a','POST','/api/admin/memorial/music',{remove:true});assert.notStrictEqual(r.s,200,'normal user cannot change');
  const mp3='data:audio/mpeg;base64,'+Buffer.concat([Buffer.from('ID3'),Buffer.alloc(2000,1)]).toString('base64');
  r=await call('e','POST','/api/admin/memorial/music',{audio:mp3});assert.strictEqual(r.s,200,JSON.stringify(r));
  r=await call('a','GET','/api/memorial');assert(/^\/uploads\/[a-f0-9]{32}\.mp3$/.test(r.musicUrl),JSON.stringify(r));
  const url=r.musicUrl;
  let f=await fetch('http://127.0.0.1:'+port+url,{headers:{range:'bytes=0-9'}});assert.strictEqual(f.status,206);assert.strictEqual((await f.arrayBuffer()).byteLength,10);
  // default menu mp3 is served with ranges
  f=await fetch('http://127.0.0.1:'+port+'/audio/menu.mp3',{headers:{range:'bytes=0-99'}});assert.strictEqual(f.status,206);
  // user menu music
  r=await call('a','POST','/api/me/music',{audio:mp3});assert.strictEqual(r.s,200,JSON.stringify(r));
  r=await call('a','POST','/api/me/music',{audio:'data:audio/mpeg;base64,'+Buffer.from('not an mp3 at all').toString('base64')});assert.strictEqual(r.s,400);
  r=await call('a','GET','/api/me');assert(r.user.musicUrl);
  r=await call('a','POST','/api/me/music/remove',{});assert.strictEqual(r.s,200);
  // frames
  r=await call('a','GET','/api/frames');const fr=r.frames||r;assert(JSON.stringify(fr).includes('crown')&&JSON.stringify(fr).includes('bunny'),'new frames listed');
  console.log('session 21 features: ok');
}catch(e){console.error('FAIL',e.message);process.exitCode=1}finally{srv.kill();try{fs.rmSync(dir,{recursive:true,force:true})}catch(e){}}})();
