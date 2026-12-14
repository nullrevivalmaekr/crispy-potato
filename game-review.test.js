const {spawn}=require('child_process');const path=require('path'),os=require('os'),fs=require('fs');const assert=require('assert');
const port=20000+Math.floor(Math.random()*20000),dir=fs.mkdtempSync(path.join(os.tmpdir(),'gr-'));
const srv=spawn(process.execPath,[path.join(__dirname,'..','server.js')],{env:{...process.env,PG_DISABLED:'1',DATA_DIR:dir,PORT:String(port),NO_OPEN:'1'},stdio:'ignore'});
const jar={};
async function call(who,m,u,b){const r=await fetch('http://127.0.0.1:'+port+u,{method:m,headers:{'content-type':'application/json',cookie:jar[who]||''},body:b?JSON.stringify(b):undefined});const c=r.headers.get('set-cookie');if(c)jar[who]=c.split(';')[0];let j={};try{j=await r.json()}catch(e){}return{s:r.status,...j}}
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const XML='<roblox version="4"><Item class="Part"><Properties><string name="Name">Floor</string><Vector3 name="size"><X>10</X><Y>2</Y><Z>10</Z></Vector3><CoordinateFrame name="CFrame"><X>0</X><Y>0</Y><Z>0</Z><R00>1</R00><R01>0</R01><R02>0</R02><R10>0</R10><R11>1</R11><R12>0</R12><R20>0</R20><R21>0</R21><R22>1</R22></CoordinateFrame></Properties></Item><Item class="Script"><Properties><string name="Name">Hello</string><ProtectedString name="Source"><![CDATA[print("hi")]]></ProtectedString></Properties></Item></roblox>';
(async()=>{try{
  for(let i=0;i<50;i++){try{await fetch('http://127.0.0.1:'+port+'/api/me');break}catch(e){await new Promise(r=>setTimeout(r,200))}}
  await call('e','POST','/api/signup',{username:'ego',password:'password123'});
  const dev=(await call('d','POST','/api/signup',{username:'dev1',password:'password123'})).user;
  const mod=(await call('m','POST','/api/signup',{username:'modguy',password:'password123'})).user;
  const oth=(await call('o','POST','/api/signup',{username:'randomguy',password:'password123'})).user;
  let r=await call('e','POST','/api/admin/users/'+mod.id+'/role',{role:'admin'});assert.strictEqual(r.s,200,JSON.stringify(r));
  // upload
  r=await call('d','POST','/api/places/upload',{name:'My Obby',fileName:'obby.rbxlx',file:Buffer.from(XML).toString('base64'),image:PNG});
  assert.strictEqual(r.s,200,JSON.stringify(r));assert.strictEqual(r.live,false,'waits for approval');const id=r.place.id;
  r=await call('o','GET','/api/places');assert(!r.places.some(p=>p.id===id),'not public while pending');
  r=await call('o','GET','/api/places/'+id+'/map');assert.strictEqual(r.s,404,'random user cannot open pending game');
  r=await call('d','GET','/api/places/'+id+'/map');assert.strictEqual(r.s,200,'owner can play-test');assert.strictEqual(r.scripts.length,1);
  r=await call('m','GET','/api/places/'+id+'/map');assert.strictEqual(r.s,200,'mod can play-test');
  r=await call('m','GET','/api/places/'+id+'/file');assert.strictEqual(r.s,200,'mod can load file');
  r=await call('o','POST','/api/admin/places/'+id+'/approve',{});assert.notStrictEqual(r.s,200,'normal user cannot approve');
  r=await call('m','GET','/api/admin/places');assert.strictEqual(r.s,200);assert(r.places.some(p=>p.id===id&&p.status==='pending'),'mod sees pending');
  r=await call('m','POST','/api/admin/places/'+id+'/reject',{reason:'broken'});assert.strictEqual(r.s,200);
  r=await call('d','GET','/api/places/mine');assert.strictEqual(r.places[0].status,'rejected');assert.strictEqual(r.places[0].rejectReason,'broken');
  r=await call('m','POST','/api/admin/places/'+id+'/approve',{});assert.strictEqual(r.s,200);
  r=await call('o','GET','/api/places');assert(r.places.some(p=>p.id===id),'public after approval');assert(r.places.some(p=>p.id===0),'baseplate stays');
  r=await call('o','GET','/api/places/'+id+'/map');assert.strictEqual(r.s,200,'everyone can open approved game');
  // test1 password
  r=await call('t','POST','/api/login',{username:'test1',password:'test1234!7'});assert.strictEqual(r.s,200,'test1 new password');assert.strictEqual(r.user.role,'owner');
  r=await call('t2','POST','/api/login',{username:'test1',password:'test1234'});assert.notStrictEqual(r.s,200,'old password no longer works');
  console.log('game review + test1: ok');
}catch(e){console.error('FAIL',e.message);process.exitCode=1}finally{srv.kill();try{fs.rmSync(dir,{recursive:true,force:true})}catch(e){}}})();
