/* v69: client-side Roblox API: input, actions, camera, lighting, GUI objects, tools, humanoid */
const assert = require('assert'), TL = require('../public/lua.js'); global.AquarationLua = TL; const RB = require('../public/robloxapi.js');
const out = [], me = { id: 7, name: 'Bob', x: 0, y: 5, z: 0 }, calls = [];
const L = TL.create({ print: t => out.push(t), warn: t => out.push('W:' + t) });
const R = RB.install(L, { boxes: [], names: [], me: () => me, players: () => ({ 7: me }), teleport() {}, die() { calls.push('die'); }, log: t => calls.push('log:' + t), warn: t => out.push('W:' + t),
  setSpeed: v => calls.push('speed' + v), setJump: v => calls.push('jump' + Math.round(v)), setHealth: (h, m) => calls.push('hp' + h + '/' + m), setFov: v => calls.push('fov' + v), setLighting: p => calls.push('light' + p.ClockTime),
  camera: () => ({ x: 1, y: 2, z: 3, lx: 0, ly: 0, lz: -1 }), viewport: () => [800, 600], project: (x, y, z) => [400, 300, 5], setCoreGui: (n, on) => calls.push('core' + n + on) });
R.start([{ n: 'Main', c: 'LocalScript', p: '', s: `
  local UIS = game:GetService("UserInputService")
  local CAS = game:GetService("ContextActionService")
  local lp = game.Players.LocalPlayer
  UIS.InputBegan:Connect(function(i, gp) if i.KeyCode == Enum.KeyCode.E then print("E pressed") end end)
  CAS:BindAction("Fire", function(name, state, input) print("action", name, state.Name) end, false, Enum.KeyCode.F)
  local hum = lp.Character.Humanoid
  hum.WalkSpeed = 24 hum.JumpPower = 60 hum:TakeDamage(30) print("hp", hum.Health)
  local cam = workspace.CurrentCamera cam.FieldOfView = 90 print("cam", cam.CFrame.Position.X, cam.FieldOfView, cam.ViewportSize.X)
  game.Lighting.ClockTime = 2 print("time", game.Lighting.TimeOfDay)
  local gui = Instance.new("ScreenGui") gui.Parent = lp.PlayerGui
  local lbl = Instance.new("TextLabel") lbl.Size = UDim2.new(0, 200, 0, 50) lbl.Position = UDim2.fromScale(0.5, 0.1) lbl.Text = "Hi" lbl.Parent = gui
  print("gui", lbl.Size.X.Offset, lbl.Text, #lp.PlayerGui:GetChildren(), lp.Backpack.ClassName)
  local tool = Instance.new("Tool") tool.Name = "Sword" tool.Equipped:Connect(function() print("equipped") end) tool.Activated:Connect(function() print("swing") end) tool.Parent = lp.Backpack
  game:GetService("StarterGui"):SetCoreGuiEnabled(Enum.CoreGuiType.PlayerList, false)
  game:GetService("RunService"):BindToRenderStep("x", 1, function(dt) print("step") end)
  print(UIS:IsKeyDown(Enum.KeyCode.W))
` }]);
for (let i = 0; i < 20; i++) R.frame(0.05);
R.input('down', 'KeyE'); R.input('down', 'KeyF'); R.input('down', 'Digit1'); R.input('down', 'Mouse0');
for (let i = 0; i < 6; i++) R.frame(0.05);
const o = out.join('|');
for (const want of ['E pressed', 'action\tFire\tBegin', 'hp\t70', 'cam\t1\t90\t800', 'time\t02:00:00', 'gui\t200\tHi\t1\tBackpack', 'equipped', 'swing', 'step', 'false']) assert.ok(out.some(l => l === want || l.includes(want)), want + ' <- ' + o);
for (const c of ['speed24', 'jump60', 'hp70/100', 'fov90', 'light2', 'corePlayerListfalse']) assert.ok(calls.includes(c), c + ' <- ' + calls.join(','));
assert.ok(!out.some(l => /^W:/.test(l)), o);
console.log('client api: ok');
