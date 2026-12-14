const {spawn}=require('child_process');const path=require('path'),os=require('os'),fs=require('fs');const assert=require('assert');
const port=20000+Math.floor(Math.random()*20000),dir=fs.mkdtempSync(path.join(os.tmpdir(),'vl-'));
const srv=spawn(process.execPath,[path.join(__dirname,'..','server.js')],{env:{...process.env,PG_DISABLED:'1',DATA_DIR:dir,PORT:String(port),NO_OPEN:'1'},stdio:'ignore'});
const jar={};
async function call(who,m,u,b){const r=await fetch('http://127.0.0.1:'+port+u,{method:m,headers:{'content-type':'application/json',cookie:jar[who]||''},body:b?JSON.stringify(b):undefined});const c=r.headers.get('set-cookie');if(c)jar[who]=c.split(';')[0];let j={};try{j=await r.json()}catch(e){}return{s:r.status,...j}}
(async()=>{try{
  for(let i=0;i<50;i++){try{await fetch('http://127.0.0.1:'+port+'/api/me');break}catch(e){await new Promise(r=>setTimeout(r,200))}}
  await call('e','POST','/api/signup',{username:'ego',password:'password123'});
  // name filter
  let r=await call('x','POST','/api/signup',{username:'sh1thead',password:'password123'});assert.strictEqual(r.s,400,'leet bad name blocked');
  r=await call('x','POST','/api/signup',{username:'Fuck_you',password:'password123'});assert.strictEqual(r.s,400);
  r=await call('x','POST','/api/signup',{username:'documentary',password:'password123'});assert.strictEqual(r.s,200,'normal name with "cum" substring is fine');
  r=await call('e','POST','/api/admin/names/words',{word:'zorbo'});assert.strictEqual(r.s,200);
  r=await call('y','POST','/api/signup',{username:'zorbo99',password:'password123'});assert.strictEqual(r.s,400,'custom word blocked');
  r=await call('x','POST','/api/me/username',{username:'zorbo_man'});assert.strictEqual(r.s,400,'rename to bad name blocked');
  r=await call('e','GET','/api/admin/names');assert.strictEqual(r.s,200);assert(r.words.includes('zorbo'));
  r=await call('x','GET','/api/admin/names');assert.notStrictEqual(r.s,200,'users cannot open moderation');
  // values
  const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  r=await call('e','POST','/api/admin/items',{name:'Test Hat',type:'Hat',price:50,image:PNG});assert.strictEqual(r.s,200,JSON.stringify(r));
  r=await call('','GET','/api/values/items');assert.strictEqual(r.s,200);assert(Array.isArray(r.items));
  const items=r.items;
  r=await call('','GET','/api/values/players');assert.strictEqual(r.s,200);assert(Array.isArray(r.players));
  if(items.length){
    const id=items[0].id,me=(await call('x','GET','/api/me')).user;
    r=await call('e','POST','/api/admin/give',{user:'documentary',itemId:id});assert.strictEqual(r.s,200,JSON.stringify(r));
    r=await call('','GET','/api/values/players?q=docu');assert.strictEqual(r.players.length,1);assert(r.players[0].items>=1);
    r=await call('','GET','/api/values/item/'+id);assert(r.owners.some(o=>o.id===me.id),'owner listed');
    r=await call('','GET','/api/values/player/'+me.id);assert(r.items.some(i=>i.id===id));
    r=await call('e','POST','/api/admin/items/'+id+'/update',{value:12345});assert.strictEqual(r.s,200);
    r=await call('','GET','/api/values/items?q=');assert.strictEqual(r.items.find(i=>i.id===id).value,12345,'custom value used');
  }else console.log('(no catalog items in fresh db - skipped item checks)');
  r=await call('e','POST','/api/admin/names/'+(await call('x','GET','/api/me')).user.id+'/rename',{});assert.strictEqual(r.s,200);assert(/^User\d+x\d+$/.test(r.username));
  console.log('values + name moderation: ok');
}catch(e){console.error('FAIL',e.message);process.exitCode=1}finally{srv.kill();try{fs.rmSync(dir,{recursive:true,force:true})}catch(e){}}})();
