/** Public source contract only. No provider inference, requests or business writes. */
import type { VideoModel } from '../gateway/types.ts'
export const VIDEO_MODES = ['text', 'first_frame', 'first_last_frame', 'references', 'extend', 'edit'] as const
export type CapabilityMode = typeof VIDEO_MODES[number]
export const SUPPORT_KEYS = ['textToVideo','imageToVideo','firstLastFrame','imageReference','videoReference','audioReference','videoEdit','videoExtend'] as const
const SWITCHES = ['generateAudio','nativeAudio','autoDuration','negativePrompt','watermark','webSearch','seed'] as const
export type VideoSupport = boolean | null
export interface VideoGenerationCapabilities {
  contract: 'popxtv-video-capabilities-v1'
  modes: CapabilityMode[] | null
  blockedModes: CapabilityMode[]
  support: Record<typeof SUPPORT_KEYS[number], VideoSupport>
  parameters: Record<typeof SWITCHES[number], VideoSupport> & {
    durationSeconds: number[] | null; aspectRatios: string[] | null; resolutions: string[] | null
    seedRange: { min: number; max: number } | null; numInferenceSteps: number[] | null
  }
  referenceLimits: Record<'images'|'videos'|'audios', {max:number|null;limitStatus:'known'|'unlimited'|'unknown'}>
  variants: {id:string;modes:CapabilityMode[]|null;resolutions:string[];resolution:string;denoiseSteps:number|null}[]
  defaults: VideoModel['defaults'] & {mode?:CapabilityMode}
}
const object = (v:unknown): Record<string,unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('object')
  return v as Record<string,unknown>
}
const number = (v:unknown):number => { if(typeof v!=='number'||!Number.isFinite(v)||v<0)throw Error('number');return v }
const text = (v:unknown):string => {
  if(typeof v!=='string'||!v.length||v.length>200||/[\u0000-\u001f]|https?:|bearer |skey[_-]|authorization/i.test(v))throw Error('text')
  return v
}
const tri=(v:unknown):VideoSupport=>{if(v==null)return null;if(typeof v!=='boolean')throw Error('support');return v}
const array=<T>(v:unknown,parse:(x:unknown)=>T):T[]=>{if(!Array.isArray(v)||v.length>256)throw Error('array');return v.map(parse)}
const values=<T>(v:unknown,parse:(x:unknown)=>T):T[]|null=>v==null?null:array(v,parse)
const mode=(v:unknown):CapabilityMode=>{if(!VIDEO_MODES.includes(v as CapabilityMode))throw Error('mode');return v as CapabilityMode}
/** Invalid/unknown contracts fail closed. Never pass arbitrary nested source fields onward. */
export function parseVideoCapabilities(raw:unknown):VideoGenerationCapabilities|undefined {
  try {
    const r=object(raw);if(r.contract!=='popxtv-video-capabilities-v1')return undefined
    const s=object(r.support),p=object(r.parameters),limits=object(r.referenceLimits)
    const support=Object.fromEntries(SUPPORT_KEYS.map(k=>[k,tri(s[k])])) as VideoGenerationCapabilities['support']
    const parameters={...Object.fromEntries(SWITCHES.map(k=>[k,tri(p[k])])),
      durationSeconds:values(p.durationSeconds,number),aspectRatios:values(p.aspectRatios,text),resolutions:values(p.resolutions,text),
      numInferenceSteps:values(p.numInferenceSteps,number),seedRange:null as {min:number;max:number}|null,
    } as VideoGenerationCapabilities['parameters']
    if(p.seedRange!=null){const range=object(p.seedRange);if(typeof range.min!=='number'||typeof range.max!=='number'||!Number.isSafeInteger(range.min)||!Number.isSafeInteger(range.max)||range.min>range.max)throw Error('range');parameters.seedRange={min:range.min,max:range.max}}
    const referenceLimits={} as VideoGenerationCapabilities['referenceLimits']
    for(const k of ['images','videos','audios'] as const){
      const l=object(limits[k]),status=l.limitStatus
      if(status!=='known'&&status!=='unlimited'&&status!=='unknown')throw Error('limit status')
      const max=l.max==null?null:number(l.max)
      if(status==='known'?(max===null||!Number.isSafeInteger(max)):max!==null)throw Error('limit')
      referenceLimits[k]={max,limitStatus:status}
    }
    const variants=array(r.variants,v=>{const x=object(v);return {id:text(x.id),modes:values(x.modes,mode),resolutions:array(x.resolutions,text),resolution:text(x.resolution),denoiseSteps:x.denoiseSteps==null?null:number(x.denoiseSteps)}})
    if(new Set(variants.map(v=>v.id)).size!==variants.length)throw Error('duplicate variant')
    const defaults:Record<string,unknown>={},d=object(r.defaults??{})
    if(d.mode!=null)defaults.mode=mode(d.mode)
    for(const k of ['durationSeconds','numInferenceSteps'] as const)if(d[k]!=null)defaults[k]=number(d[k])
    for(const k of ['aspectRatio','resolution','loraVariant'] as const)if(d[k]!=null)defaults[k]=text(d[k])
    for(const k of ['generateAudio','watermark','webSearch'] as const)if(d[k]!=null){if(typeof d[k]!=='boolean')throw Error('default');defaults[k]=d[k]}
    return {contract:'popxtv-video-capabilities-v1',modes:values(r.modes,mode),blockedModes:array(r.blockedModes,mode),support,parameters,referenceLimits,variants,defaults}
  }catch{return undefined}
}
/** Public transport limits, distinct from reference role/count capabilities. */
export function parseSourceVideoLimits(raw:unknown):VideoModel['limits'] {
  try {
    const r=object(raw),out:{sources:string[]}&Record<string,unknown>={sources:[]}
    const numbers=['promptMin','promptMax','channelPromptMax','officialRequestBytes','videoPixelsMin','videoPixelsMax','images','videos','audios','requestBytes','imageBytes','imageWidthMin','imageWidthMax','imageHeightMin','imageHeightMax','imageAspectMin','imageAspectMax','imagePixels','videoBytes','videoWidthMin','videoWidthMax','videoHeightMin','videoHeightMax','videoAspectMin','videoAspectMax','videoFpsMin','videoFpsMax','audioBytes','audioDurationMin','audioDurationMax','audioTotal','timedMin','timedMax','timedTotal']
    for(const k of numbers)if(r[k]!=null)out[k]=number(r[k])
    for(const k of ['audioOnly','imageBytesExclusive','referenceFrameExclusive'])if(r[k]!=null){if(typeof r[k]!=='boolean')throw Error('limit');out[k]=r[k]}
    for(const k of ['imageFormats','videoFormats','videoCodecs','videoAudioCodecs','audioFormats'])if(r[k]!=null)out[k]=array(r[k],text)
    if(Array.isArray(r.sources))out.sources=r.sources.slice(0,32).filter((v):v is string=>typeof v==='string'&&v.length<=4000&&!/https?:|authorization|bearer |skey[_-]/i.test(v))
    if(r.frameAspectRatio!=null)out.frameAspectRatio=text(r.frameAspectRatio)
    if(r.videoAudioCodecsByFormat!=null){const rows=Object.entries(object(r.videoAudioCodecsByFormat));if(rows.length>32)throw Error('codecs');out.videoAudioCodecsByFormat=Object.fromEntries(rows.map(([k,v])=>[text(k),array(v,text)]))}
    return out as VideoModel['limits']
  }catch{return undefined}
}
/** Legacy custom gateway compatibility uses explicit fields only; never applied to source models. */
export function modelVideoCapabilities(m:VideoModel):VideoGenerationCapabilities|undefined {
  if(m.viaSource)return parseVideoCapabilities(m.generationCapabilities)
  if(m.generationCapabilities)return parseVideoCapabilities(m.generationCapabilities)
  const modes=m.modes??[],has=(mode:CapabilityMode)=>modes.includes(mode)
  const refs=(n:number|null|undefined)=>!has('references')?false:n==null?null:n>0
  const limit=(n:number|null|undefined)=>({max:n??null,limitStatus:n==null?'unknown':'known'})
  return parseVideoCapabilities({contract:'popxtv-video-capabilities-v1',modes,blockedModes:[],support:{textToVideo:has('text'),imageToVideo:has('first_frame'),firstLastFrame:has('first_last_frame'),imageReference:refs(m.maxReferenceImages),videoReference:refs(m.maxReferenceVideos),audioReference:refs(m.maxReferenceAudios),videoEdit:null,videoExtend:has('extend')},parameters:{...m.capabilities,durationSeconds:m.durations,aspectRatios:m.aspectRatios,resolutions:m.resolutions,numInferenceSteps:m.inferenceSteps,seedRange:m.seedRange},referenceLimits:{images:limit(m.maxReferenceImages),videos:limit(m.maxReferenceVideos),audios:limit(m.maxReferenceAudios)},variants:(m.loraVariants??[]).map(v=>({...v,modes,resolutions:v.resolutions??[v.resolution],denoiseSteps:v.denoiseSteps??null})),defaults:m.defaults})
}
