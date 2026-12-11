import type { SourceVideoInput } from '../source/video-input.ts'
import type { RecommendInput } from './video-recommend.ts'

/** Read-only adapter for resolved artifacts, NOT graph edge counts or guessed roles.
 * Callers resolve active artifacts/permissions first, then provide explicit requirements.
 * UI/film defaults must not be passed as requirements unless the user asked to preserve them.
 */
export function requirementsFromVideoInputs(task:string,input:SourceVideoInput,explicit:RecommendInput={}):RecommendInput {
  const refs=[input.referenceImages??[],input.referenceVideos??[],input.referenceAudios??[]]
  for(const list of refs)if(list.some(value=>typeof value!=='string'||!value.trim()))throw Error('参考素材未解析，请先核对有效产物')
  const images=refs[0]!.length,videos=refs[1]!.length,audios=refs[2]!.length
  const first=Boolean(input.firstFrame),last=Boolean(input.lastFrame),frames=Number(first)+Number(last)
  if(last&&!first)throw Error('尾帧需要首帧')
  if(frames&&(images||videos||audios))throw Error('首尾帧与内容参考不能混用')
  if((frames||images||videos||audios)&&!input.mode)throw Error('素材角色未确认，不能猜测首帧或内容参考')
  const mode=input.mode??'text'
  if(mode==='text'&&(frames||images||videos||audios))throw Error('文生视频不能携带素材')
  if(mode==='first_frame'&&(!first||last||images||videos||audios))throw Error('首帧模式需要一张首帧')
  if(mode==='first_last_frame'&&(!first||!last||images||videos||audios))throw Error('首尾帧模式需要各一张')
  if(mode==='references'&&(frames||!(images||videos||audios)))throw Error('内容参考模式需要已解析素材')
  if((mode==='edit'||mode==='extend')&&!input.sourceJobId)throw Error('旧续写/编辑模式需要原源站任务身份，不能以参考 URL 替代')
  if(input.sourceJobId&&mode!=='edit'&&mode!=='extend')throw Error('原任务身份与输入模式冲突')
  return {...explicit,task,mode,referenceImageCount:frames+images,referenceVideoCount:videos,referenceAudioCount:audios}
}
