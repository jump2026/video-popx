/** Only loaded by the isolated browser test via node --import. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
const dir = process.env.LINK_TEST_FIXTURE_PATH!
const nativeFetch = globalThis.fetch
const stream = (n: number) => ({ media: {stream:{h264:[{masterUrl:`https://example.com/link-fixture/${n}.mp4`}]}} })
globalThis.fetch = async (input: any, init?: any) => {
  const url = String(input)
  if(url.startsWith('https://www.xiaohongshu.com/explore/')) {
    const note = {title:'多图多视频测试',type:'normal',videoList:[stream(4),stream(5)],imageList:[1,2,3].map(n=>({urlDefault:`https://example.com/link-fixture/${n}.png`}))}
    return new Response('<script>window.__INITIAL_STATE__='+JSON.stringify({note:{noteDetailMap:{abcdef123456:{note}}}})+'</script>')
  }
  if(url.startsWith('https://api.bilibili.com/')) return Response.json({code:0,data:url.includes('/view?') ? {title:'清晰度测试',cid:1,pages:[{cid:1,duration:1}]} : {dash:{video:[{id:32,codecs:'avc1',baseUrl:'https://example.com/link-fixture/480.mp4'},{id:120,codecs:'avc1',baseUrl:'https://example.com/link-fixture/4k.mp4'}],audio:[]}}})
  if(url.startsWith('https://example.com/link-fixture/')) {
    const video = url.endsWith('.mp4')
    const bytes = readFileSync(join(dir,video?'source.mp4':'source.png'))
    return new Response(bytes,{headers:{'content-type':video?'video/mp4':'image/png','content-length':String(bytes.length)}})
  }
  return nativeFetch(input,init)
}
