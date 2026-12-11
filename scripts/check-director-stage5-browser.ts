import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'

// Exercise the actual editor export and decode its output. The middle frame
// must contain the configured black transition, not just transition metadata.
const dir = mkdtempSync(join(tmpdir(), 'popx-director-stage5-browser-'))
process.env.DATA_DIR = dir
process.env.HOST = '127.0.0.1'
process.env.PORT = String(28500 + Math.floor(Math.random() * 1000))
delete process.env.LLM_API_KEY
const { users, sessions, films, nodes } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const scene: any = {
  version: 1, sceneId: 'stage5', revision: 0, duration: 1, ratio: '16:9',
  environment: { sky: '#eeeeee', ground: false, grid: false },
  objects: [{ id: 'camera', kind: 'camera', name: '机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] }],
  shots: [],
}
scene.versions = ['a', 'b'].map((id, index) => ({
  id: 'v_' + id, label: '方案 ' + id, createdAt: Date.now() + index, revision: 0,
  scene: structuredClone(scene),
}))
scene.transitions = [{ id: 'tr_black', fromVersionId: 'v_a', toVersionId: 'v_b', type: 'fadeblack', duration: 0.4 }]
const sub = 'stage5-test'
users.upsert({ sub, username: sub, name: '阶段5验证', picture: '' }, '')
const sid = sessions.create(sub)
const film = films.create({ title: '阶段5转场导出验证', ownerSub: sub })
const nodeId = 'director-stage5'
applyOps(film.id, [{ op: 'addNode', node: { id: nodeId, type: 'director', name: '阶段5导演台', data: { directorScene: scene } } }])
const canvasId = nodes.get(nodeId)!.canvasId
const base = 'http://127.0.0.1:' + process.env.PORT
const server = spawn('node', ['src/server.ts'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
server.stdout.on('data', chunk => { log += chunk })
server.stderr.on('data', chunk => { log += chunk })
const shoot = join(dir, 'shoot.ts')
writeFileSync(shoot, readFileSync(new URL('./shoot.ts', import.meta.url), 'utf8').replace("'--disable-gpu',", "'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).status) break } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const evalScript = String.raw`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms)),check=(ok,message)=>{if(!ok)throw Error(message)};
    document.querySelector('#welcome .btn')?.click();await wait(700);
    document.querySelector('[data-director-open]')?.click();
    for(let i=0;i<100&&!document.querySelector('#director');i++)await wait(100);
    const root=document.querySelector('#director');check(root,'editor opened');await wait(1200);
    root.querySelector('[data-action=timeline]').click();await wait(100);
    root.querySelector('[data-action=export]').click();
    for(let i=0;i<100&&!root.querySelector('[data-action=export].dc-busy');i++)await wait(100);
    check(root.querySelector('[data-action=export].dc-busy')&&root.querySelector('.dc-toast')?.textContent.includes('正在导出'),'export started');
    for(let i=0;i<600&&root.querySelector('[data-action=export].dc-busy');i++)await wait(100);
    check(!root.querySelector('[data-action=export].dc-busy')&&!root.querySelector('.dc-modal'),'export completed without a modal');
    check(!root.querySelector('.dc-status')?.textContent?.includes('失败')&&!root.querySelector('.dc-toast.dc-error'),'export has no failure');
    return JSON.stringify({ok:true});
  })().catch(error=>JSON.stringify({error:error.message,stack:error.stack}))`
  let output = ''
  const child = spawn('node', [shoot, `${base}/canvas?film=${film.id}&canvas=${canvasId}`, join(dir, 'stage5.png'), '--cookie', 'pop_sid=' + sid, '--wait', '1200', '--eval-timeout', '120000', '--eval', evalScript], {
    env: { ...process.env, SHOOT_PORT: String(41000 + Math.floor(Math.random() * 2000)) }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const code = await new Promise<number>(resolve => child.on('exit', resolve))
  assert.equal(code, 0, output + '\n' + log)
  assert.match(output, /"ok":true/, output)
  const video = nodes.list(film.id, canvasId).find(node => node.type === 'upload' && /\.mp4$/i.test(node.name))
  assert.ok(video, 'exported video node')
  const path = join(dir, String(video.params.path))
  assert.ok(existsSync(path), path)
  const stream = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', path], { encoding: 'utf8' })).streams[0]
  assert.equal(stream.codec_name, 'h264')
  assert.equal(stream.duration, '1.000000')
  assert.equal(stream.nb_read_frames, '30')
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-vf', 'select=eq(n\\,0)+eq(n\\,15),scale=1:1:flags=area', '-vsync', '0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
  assert.equal(pixels.length, 6, 'two decoded RGB samples')
  assert.ok([...pixels.subarray(0, 3)].every(value => value > 150), 'opening frame remains bright')
  assert.ok([...pixels.subarray(3, 6)].every(value => value < 8), 'middle frame is the black transition')
  console.log(`PASS: Chromium stage5 export decoded 30 H264 frames; first=${[...pixels.subarray(0, 3)]}, middle=${[...pixels.subarray(3, 6)]}; ${path}`)
} finally {
  server.kill()
}
