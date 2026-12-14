/* extracts parseRbxlx from server.js source and checks scripts + textures */
const fs = require('fs'), assert = require('assert');
const src = fs.readFileSync(__dirname + '/../server.js', 'utf8');
const a = src.indexOf('function parseRbxlx'), b = src.indexOf('/* Roblox .mesh');
const code = 'const PLACE_MAX_BOXES = 15000;' + src.slice(a, b);
const parseRbxlx = new Function(code + '; return parseRbxlx;')();
const xml = `<roblox><Item class="Part"><Properties><string name="Name">Floor</string><Vector3 name="size"><X>10</X><Y>2</Y><Z>10</Z></Vector3><CoordinateFrame name="CFrame"><X>5</X><Y>1</Y><Z>7</Z></CoordinateFrame></Properties>
<Item class="Decal"><Properties><token name="Face">3</token><Content name="Texture"><url>rbxassetid://99</url></Content></Properties></Item></Item>
<Item class="Script"><Properties><string name="Name">Hello</string><ProtectedString name="Source"><![CDATA[print("a < b")]]></ProtectedString></Properties></Item></roblox>`;
const r = parseRbxlx(xml);
assert.strictEqual(r.boxes.length, 1); assert.deepStrictEqual(r.names, ['Floor']);
assert.deepStrictEqual(r.textures, [{ b: 0, u: 'rbxassetid://99', f: 'decal', fc: 3 }]);
assert.strictEqual(r.scripts.length, 1); assert.strictEqual(r.scripts[0].s, 'print("a < b")'); assert.strictEqual(r.scripts[0].n, 'Hello');
console.log('rbxlx scripts + textures: ok');

/* v67: rotation, shape, CanCollide, transparency */
const xml2 = `<roblox><Item class="Part"><Properties><string name="Name">Ramp</string><token name="shape">0</token><bool name="CanCollide">false</bool><float name="Transparency">0.5</float><Vector3 name="size"><X>10</X><Y>2</Y><Z>4</Z></Vector3><CoordinateFrame name="CFrame"><X>0</X><Y>5</Y><Z>0</Z><R00>0</R00><R01>-1</R01><R02>0</R02><R10>1</R10><R11>0</R11><R12>0</R12><R20>0</R20><R21>0</R21><R22>1</R22></CoordinateFrame></Properties></Item><Item class="WedgePart"><Properties><Vector3 name="size"><X>2</X><Y>2</Y><Z>2</Z></Vector3><CoordinateFrame name="CFrame"><X>1</X><Y>1</Y><Z>1</Z></CoordinateFrame></Properties></Item></roblox>`;
const r3 = parseRbxlx(xml2);
assert.strictEqual(r3.boxes.length, 2); assert.strictEqual(r3.ext.length, 2);
assert.deepStrictEqual(r3.boxes[0].slice(3, 6), [2, 10, 4]);          // 90 degree turn: bounds swap X and Y
assert.strictEqual(r3.ext[0][1], 1); assert.strictEqual(r3.ext[0][2], 0.5); assert.strictEqual(r3.ext[0][3], 0); assert.deepStrictEqual(r3.ext[0].slice(4), [10, 2, 4]);
assert.strictEqual(r3.ext[0][0].length, 9); assert.strictEqual(r3.ext[1][0], 0); assert.strictEqual(r3.ext[1][1], 3);
console.log('rbxlx rotation + shape + collide + transparency: ok');

/* v68: objects, SpecialMesh, GUI text */
const xml3 = `<roblox><Item class="Folder"><Properties><string name="Name">Cfg</string></Properties><Item class="IntValue"><Properties><string name="Name">Coins</string><int name="Value">7</int></Properties></Item></Item>
<Item class="Part"><Properties><string name="Name">Sign</string><Vector3 name="size"><X>4</X><Y>4</Y><Z>1</Z></Vector3><CoordinateFrame name="CFrame"><X>0</X><Y>3</Y><Z>0</Z></CoordinateFrame></Properties>
<Item class="SpecialMesh"><Properties><Content name="MeshId"><url>rbxassetid://555</url></Content><Content name="TextureId"><url>rbxassetid://556</url></Content></Properties></Item>
<Item class="SurfaceGui"><Properties></Properties><Item class="TextLabel"><Properties><string name="Text">Welcome!</string></Properties></Item></Item></Item>
<Item class="ScreenGui"><Properties></Properties><Item class="TextLabel"><Properties><string name="Text">Score board</string></Properties></Item></Item>
<Item class="Animation"><Properties><string name="Name">Wave</string><Content name="AnimationId"><url>rbxassetid://77</url></Content></Properties></Item></roblox>`;
const r4 = parseRbxlx(xml3);
const iv = r4.objs.find(o => o.n === 'Coins'); assert.ok(iv && iv.v === 7 && iv.p === 'Cfg');
assert.ok(r4.objs.find(o => o.c === 'Animation' && o.a === 'rbxassetid://77'));
assert.deepStrictEqual(r4.models, [{ b: 0, u: 'rbxassetid://555' }]);
assert.deepStrictEqual(r4.texts, [{ t: 'Welcome!', b: 0 }, { t: 'Score board', b: -1 }]);
console.log('rbxlx objects + specialmesh + text: ok');
