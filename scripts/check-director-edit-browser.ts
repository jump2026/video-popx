import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { DIRECTOR_ASSETS } from '../src/web/director-assets.ts'

const dir = mkdtempSync(join(tmpdir(), 'popx-director-edit-browser-'))
const server = createServer((req, res) => {
  const path = req.url || ''
  if (path === '/director/director-edit.js') { res.setHeader('content-type', 'text/javascript'); return res.end(DIRECTOR_ASSETS.get('director-edit.js')) }
  if (path === '/director/editor.css') { res.setHeader('content-type', 'text/css'); return res.end(DIRECTOR_ASSETS.get('editor.css')) }
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end('<!doctype html><div id="director"><div class="dc-view"></div><div class="dc-status"></div></div><script type="module">import {installDirectorEdit} from "/director/director-edit.js";window.calls=[];window.applied=[];window.scene={revision:3,objects:[{id:"cam",kind:"camera",fov:50},{id:"actor",kind:"character",position:[0,0,0]}]};window.host={generateEdit:async input=>{calls.push(input);return {baseRevision:3,commands:[{type:"modifyShot",target:"cam",changes:{fov:38}}],explanation:"推近"}}};window.edit=installDirectorEdit({root:document.querySelector("#director"),host,getScene:()=>structuredClone(scene),getRevision:()=>scene.revision,apply:async result=>{scene={...scene,revision:4,objects:scene.objects.map(o=>o.id==="cam"?{...o,...result.commands[0].changes}:o)};applied.push(result)},status:(message,error)=>{document.querySelector(".dc-status").textContent=message}});window.ready=true;</script>')
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const port = (server.address() as any).port
const check = `(${String.raw`async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),fail=m=>{throw Error(m)},button=document.querySelector('.dc-local-edit');if(!button)fail('local edit button');button.click();const shade=document.querySelector('.dc-local-edit-shade');if(!shade)fail('edit dialog');shade.querySelector('[data-edit-scope]').value='camera';const input=shade.querySelector('[data-edit-prompt]');input.value='只改镜头，推近';input.dispatchEvent(new Event('input',{bubbles:true}));shade.querySelector('[data-edit-submit]').click();for(let i=0;i<40&&!shade.querySelector('[data-edit-apply]');i++)await wait(25);if(!shade.querySelector('[data-edit-apply]'))fail('edit preview');shade.querySelector('[data-edit-apply]').click();for(let i=0;i<40&&!window.applied.length;i++)await wait(25);if(window.applied.length!==1)fail('edit not applied');if(window.scene.objects.find(o=>o.id==='cam').fov!==38)fail('camera unchanged');if(window.scene.objects.find(o=>o.id==='actor').position[0]!==0)fail('actor changed');return JSON.stringify({ok:true,scope:window.calls[0].scope,revision:window.scene.revision})}`})().catch(e=>JSON.stringify({error:e.message}))`
const outputFile = join(dir, 'edit.png')
let output = ''
const child = spawn(process.execPath, ['scripts/shoot.ts', `http://127.0.0.1:${port}`, outputFile, '--wait', '800', '--eval', check], { env: { ...process.env, SHOOT_PORT: String(10000 + Math.floor(Math.random() * 20000)) }, stdio: ['ignore', 'pipe', 'pipe'] })
child.stdout.on('data', chunk => { output += chunk })
child.stderr.on('data', chunk => { output += chunk })
try {
  const code = await new Promise<number>(resolve => child.on('exit', resolve))
  assert.equal(code, 0, output)
  assert.match(output, /"ok":true/, output)
  console.log('PASS: browser local-edit dialog, scope submission, command preview and untouched actor')
} finally { server.close() }
