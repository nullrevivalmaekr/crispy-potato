const assert = require('assert'), TL = require('../public/lua.js'); global.AquarationLua = TL; const RB = require('../public/robloxapi.js');
const out = [], boxes = [{ x: 0, y: 0, z: 0, w: 10, h: 2, d: 10, c: [.5, .5, .5] }, { x: 20, y: 0, z: 0, w: 4, h: 4, d: 4, c: [1, 0, 0] }];
const me = { id: 7, name: 'Bob', x: 100, y: 5, z: 100 };
const L = TL.create({ print: t => out.push(t), warn: t => out.push('W:' + t) });
const world = { boxes, names: ['Floor', 'Lava'], me: () => me, players: () => ({ 7: me }), teleport: (x, y, z) => { me.x = x; me.y = y; me.z = z; }, warn: t => out.push('W:' + t) };
const R = RB.install(L, world);
R.start([
  { n: 'Main', c: 'Script', p: '', s: `
    local lava = workspace:FindFirstChild("Lava")
    print(lava.Name, lava.Size.X, lava.Position)
    lava.Color = Color3.fromRGB(0, 255, 0)
    lava.Touched:Connect(function(hit)
      local plr = game.Players:GetPlayerFromCharacter(hit.Parent)
      print("touched by", plr and plr.Name)
      lava.Transparency = 1
    end)
    local p = Instance.new("Part") p.Name = "Made" p.Size = Vector3.new(2,2,2) p.Position = Vector3.new(1,2,3) p.Parent = workspace
    print(#workspace:GetChildren() >= 3, workspace.Made.Position.Y)
    game.Players.PlayerAdded:Connect(function(pl) print("joined", pl.Name) end)
    local m = require(workspace.Floor.Util) print(m.add(2,3))
    wait(0.2) print("after wait", game:GetService("Players").LocalPlayer.Name)
    local ok, err = pcall(function() return nil + 1 end) print(ok)
  ` },
  { n: 'Util', c: 'ModuleScript', p: 'Floor', s: 'return { add = function(a,b) return a+b end }' }
]);
for (let i = 0; i < 12; i++) R.frame(0.05);
me.x = 20; me.y = 1; me.z = 0; R.frame(0.05); R.frame(0.05);
assert.ok(out.includes('Lava\t4\t20, 0, 0'), out.join('|'));
assert.deepStrictEqual(boxes[1].c, [0, 1, 0]);
assert.ok(out.includes('true\t2'));
assert.ok(out.includes('5'));
assert.ok(out.includes('joined\tBob'));
assert.ok(out.includes('after wait\tBob'), out.join('|'));
assert.ok(out.includes('touched by\tBob'));
assert.strictEqual(boxes[1].hidden, true);
assert.ok(boxes.some(b => b.w === 2 && b.y === 2));
console.log('roblox api: ok');
