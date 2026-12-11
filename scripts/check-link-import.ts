import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
process.env.DATA_DIR = mkdtempSync('/tmp/popx-link-check-')
const { xiaohongshuItems, resolveLink } = await import('../src/pipeline/link-source.ts')
const { selectLinkItems, previewLink, importLink } = await import('../src/domain/link-import.ts')
const video = (url: string) => ({ media: { stream: { h264: [{ masterUrl: url }], h265: [{ masterUrl: url + '?hevc' }] } } })
const mixed = xiaohongshuItems({ type: 'normal', videoList: [video('https://cdn.example/v1.mp4'), video('https://cdn.example/v2.mp4')], imageList: [
  {urlDefault:'https://cdn.example/1.jpg',stream:{h264:[{masterUrl:'https://cdn.example/live.mp4'}]}},
  {urlDefault:'https://cdn.example/2.jpg'},
]}, 'mixed')
assert.deepEqual(mixed.map(x=>x.kind), ['video','video','image','video','image'])
assert.equal(xiaohongshuItems({type:'video',video:video('https://cdn.example/v.mp4'),imageList:[{urlDefault:'https://cdn.example/cover.jpg'}]},'video').length, 1)
const src = {platform:'xiaohongshu' as const,title:'mixed',items:mixed}
assert.deepEqual(selectLinkItems(src,{indices:[4,1,4]}).map(x=>x.item.kind), ['image','video'])
for(const indices of [[],[-1],[10],[0.5],['0']]) assert.throws(()=>selectLinkItems(src,{indices:indices as number[]}))
const nativeFetch = globalThis.fetch
let requests = 0
globalThis.fetch = async (url: any) => {
  requests++
  const data = String(url).includes('/view?') ? {title:'Bili fixture',cid:1,pages:[{cid:1,duration:1}]} : {
    dash:{duration:1,video:[{id:32,baseUrl:'https://cdn.example/480.mp4',codecs:'avc1'}, {id:120,baseUrl:'https://cdn.example/4k.mp4',codecs:'avc1'}],audio:[]},
  }
  return Response.json({code:0,data})
}
try {
  const parsed = await resolveLink('https://www.bilibili.com/video/BV1GJ411x7h7')
  const chosen = selectLinkItems(parsed,{indices:[0],quality:120})[0]!.item
  assert.ok(chosen.via==='remote' && chosen.url.endsWith('/4k.mp4'))
  assert.throws(()=>selectLinkItems(parsed,{quality:80}), /不可下载/)
  const preview = await previewLink('owner','https://www.bilibili.com/video/BV1GJ411x7h7')
  assert.deepEqual(preview.items[0]?.qualities?.map(q=>q.id),[120,32])
  const count = requests
  await assert.rejects(importLink('other','https://www.bilibili.com/video/BV1GJ411x7h7',{previewId:preview.previewId}),/过期/)
  await assert.rejects(importLink('owner','https://www.bilibili.com/video/BV1GJ411x7h7?p=2',{previewId:preview.previewId}),/链接已改变/)
  await assert.rejects(importLink('owner','https://www.bilibili.com/video/BV1GJ411x7h7',{previewId:preview.previewId,indices:[]}),/请选择/)
  assert.equal(requests,count,'invalid requests must not download')
  globalThis.fetch = async (url: any) => {
    if (String(url).includes('/explore/')) return new Response('<script>window.__INITIAL_STATE__={}</script>')
    return new Response('<script>window.__INITIAL_STATE__=' + JSON.stringify({noteData:{data:{noteData:{noteId:'abcdef123456',title:'mobile',type:'normal',imageList:[{url:'https://cdn.example/mobile.jpg',stream:{h264:[{masterUrl:'https://cdn.example/live.mp4'}]}}]}}}}) + '</script>')
  }
  const mobile = await resolveLink('https://www.xiaohongshu.com/discovery/item/abcdef123456?xsec_token=fixture')
  assert.deepEqual(mobile.items.map(x=>x.kind),['image','video'])
  const yt = await previewLink('owner','https://www.youtube.com/watch?v=abcdefghijk')
  assert.equal(yt.items.length,1)
  assert.equal(requests,count,'YouTube preview must not launch a download')
  // B 站免登录高清：先带 try_look；平台不认就退回不带的那一发；一条链接 2 GB（连声音），默认取放得进的最高档
  const { LINK_MAX_BYTES } = await import('../src/pipeline/link-source.ts')
  assert.equal(LINK_MAX_BYTES, 2147483648)
  const plays: string[] = []
  let refuseTryLook = false
  let hours = 1
  globalThis.fetch = async (url: any) => {
    const s = String(url)
    if (s.includes('/view?')) return Response.json({code:0,data:{title:'Bili long',cid:1,pages:[{cid:1,duration:hours*3600}]}})
    // 访客票（10-28 起每次打 B 站接口前先领）：不算播放请求
    if (s.includes('/finger/spi')) return Response.json({code:0,data:{b_3:'fixture-buvid3',b_4:'fixture-buvid4'}})
    plays.push(s)
    if (refuseTryLook && s.includes('try_look=1')) return Response.json({code:-400,message:'请求错误'})
    return Response.json({code:0,data:{dash:{duration:hours*3600,audio:[{id:30280,baseUrl:'https://cdn.example/a.m4s',codecs:'mp4a',bandwidth:192_000}],video:[
      {id:80,baseUrl:'https://cdn.example/1080.m4s',codecs:'avc1',bandwidth:2_600_000},
      {id:64,baseUrl:'https://cdn.example/720.m4s',codecs:'avc1',bandwidth:900_000},
      {id:32,baseUrl:'https://cdn.example/480.m4s',codecs:'avc1',bandwidth:420_000},
    ]}}})
  }
  const bili = 'https://www.bilibili.com/video/BV1GJ411x7h7'
  const oneHour = (await resolveLink(bili)).items[0]!
  assert.ok(plays[0]?.includes('try_look=1'), 'playurl must ask for the logged-out HD tier')
  assert.ok(oneHour.via==='remote' && oneHour.quality===80, '1 小时 1080P 约 1.2 GB，在 2 GB 里，默认 1080P')
  assert.ok(oneHour.via==='remote' && oneHour.audioMaxBytes! > 64<<20, '一小时 192k 音轨 86 MB，不能按音频那档 64 MB 收')
  assert.ok(oneHour.via==='remote' && oneHour.qualities!.every(q=>!q.tooBig && q.maxBytes!<=LINK_MAX_BYTES))
  hours = 3
  const threeHours = await resolveLink(bili)
  const t3 = threeHours.items[0]!
  assert.ok(t3.via==='remote' && t3.quality===64, '3 小时 1080P 约 3.6 GB 超了，自动降到 720P')
  assert.ok(t3.via==='remote' && t3.qualities![0]!.id===80 && t3.qualities![0]!.tooBig===true, '超了的档列出来、标 tooBig')
  assert.throws(()=>selectLinkItems(threeHours,{quality:80}), /超过一条链接 2 GB/, '点名要超了的档：明说，不静默降档')
  assert.ok(selectLinkItems(threeHours,{quality:32})[0]!.item.via==='remote')
  hours = 10
  await assert.rejects(resolveLink(bili), /太长.*最低一档（480P）/, '降到最低还超才报错')
  hours = 1
  plays.length = 0
  refuseTryLook = true
  const fallback = await resolveLink(bili)
  assert.equal(plays.length,2)
  assert.ok(!plays[1]!.includes('try_look'))
  assert.equal(fallback.items.length,1)
} finally { globalThis.fetch=nativeFetch }
console.log('PASS link parsing, mixed media, exact selection and quality, owner isolation, URL invalidation, preview without download, bilibili try_look + fallback + 2 GB budget')
