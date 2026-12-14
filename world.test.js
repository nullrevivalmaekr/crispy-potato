/* v68: leaderstats, place objects, animation tracks */
const assert = require('assert'), TL = require('../public/lua.js'); global.AquarationLua = TL; const RB = require('../public/robloxapi.js');
const out = [], me = { id: 7, name: 'Bob', x: 0, y: 5, z: 0 }, other = { id: 8, name: 'Amy', x: 3, y: 5, z: 3 };
const L = TL.create({ print: t => out.push(t), warn: t => out.push('W:' + t) });
const R = RB.install(L, { boxes: [], objs: [{ c: 'Folder', n: 'Cfg', p: 'ReplicatedStorage' }, { c: 'IntValue', n: 'Bonus', p: 'Cfg', v: 5 }, { c: 'RemoteEvent', n: 'Ping', p: 'ReplicatedStorage' }, { c: 'Animation', n: 'Wave', p: 'Cfg', a: 'rbxassetid://77' }], names: [], me: () => me, players: () => ({ 7: me, 8: other }), teleport() {}, warn: t => out.push('W:' + t) });
R.start([{ n: 'Main', c: 'Script', p: '', s: `
  local rs = game:GetService("ReplicatedStorage")
  print("bonus", rs.Cfg.Bonus.Value, rs.Ping.ClassName)
  game.Players.PlayerAdded:Connect(function(pl)
    local ls = Instance.new("Folder") ls.Name = "leaderstats" ls.Parent = pl
    local c = Instance.new("IntValue") c.Name = "Coins" c.Value = 3 c.Parent = ls
  end)
  wait(0.1)
  local hum = game.Players.LocalPlayer.Character:FindFirstChildOfClass("Humanoid")
  local track = hum:LoadAnimation(rs.Cfg.Wave)
  track.Stopped:Connect(function() print("anim stopped") end)
  track:Play() print("playing", track.IsPlaying)
` }]);
for (let i = 0; i < 80; i++) R.frame(0.05);
assert.ok(out.includes('bonus\t5\tRemoteEvent') || out.some(l => /^bonus/.test(l) && /5/.test(l)), out.join('|'));
assert.ok(out.some(l => /playing/.test(l)) && out.some(l => /anim stopped/.test(l)), out.join('|'));
const st = R.stats(); assert.deepStrictEqual(st, { Coins: 3 });
R.setStats(8, { Coins: 9, Kills: 2 });
console.log('world objects + leaderstats + animations: ok');
