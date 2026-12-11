/**
 * 给 ffmpeg / ffprobe 的环境变量：输入是 http(s) 地址时去掉代理变量（2026-10-15）。
 *
 * 本机只做临时中转之后，抽首帧、缩略图、量尺寸会让 ffmpeg 直接读云存储的签名地址。
 * 而这台机器的环境里有带口令的 HTTP(S)_PROXY，ffmpeg 会照着走代理、被回 407（「4XX Client Error」），
 * 一帧都抽不出来；去掉就直连通了（同一个地址实测：带代理失败、不带 15.08 秒时长量得出来）。
 * Node 自己的 fetch 不读这些变量，所以 /media 转发那条一直是好的，只有子进程会撞上。
 * 本地文件不动环境 —— 本来就用不到网络。
 */
const PROXY_VARS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']
export function mediaToolEnv(...inputs: string[]): NodeJS.ProcessEnv | undefined {
  if (!inputs.some((x) => /^https?:\/\//i.test(x))) return undefined
  const env = { ...process.env }
  for (const k of PROXY_VARS) delete env[k]
  return env
}
