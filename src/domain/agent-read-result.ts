import {createHash} from 'node:crypto'
import {estimateContextTokens} from './agent-compaction.ts'

export function readResultBudget(basis:number,maxOutput:number,occupied:number,readCalls:number,otherCalls:number){
  const available=Math.max(0,basis-maxOutput-occupied)
  // Other outputs still have a 30k character cap. Do not divide equally with tiny status calls.
  const otherReserve=Math.min(available*.5,otherCalls*30_000*1.7)
  return Math.max(1024,Math.floor((available-otherReserve)*.8/Math.max(1,readCalls)))
}

/** Ordinary reads remain the same object. Oversized reads have explicit, versioned continuation. */
export function completeReadResult(value: Record<string, unknown>, budget: number, cursor?: unknown): Record<string, unknown> {
  const serialized = JSON.stringify(value)
  const version = createHash('sha256').update(serialized).digest('hex').slice(0,24)
  const limit = Math.max(1024, Math.floor(budget))
  let offset = 0
  if(cursor != null && cursor !== '') {
    if(typeof cursor !== 'string') throw Error('cursor 必须是上次 read_node 返回的续读游标')
    try {
      const parsed = JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'))
      if(parsed.version !== version) return {未读全:true,内容已变化:true,说明:'卡片内容已变化，旧续读游标失效。请用相同 nodeIds、cursor=null 重新读取，不要拼接不同版本。'}
      if(!Number.isInteger(parsed.offset)||parsed.offset<=0||parsed.offset>=serialized.length)throw Error('offset')
      offset=parsed.offset
    } catch {throw Error('续读游标无效，请使用上次 read_node 返回的 cursor')}
  }
  if(!offset && estimateContextTokens(serialized)<=limit) return value
  // Leave room for JSON escaping and continuation metadata; never split a surrogate pair.
  let low=offset+1,high=serialized.length,end=low
  while(low<=high){const mid=Math.floor((low+high)/2)
    if(estimateContextTokens(JSON.stringify(serialized.slice(offset,mid)))<=limit-700){end=mid;low=mid+1}else high=mid-1
  }
  if(end<serialized.length && /[\uD800-\uDBFF]/.test(serialized[end-1]!))end--
  const next=end<serialized.length?Buffer.from(JSON.stringify({version,offset:end})).toString('base64url'):null
  return {
    分段读取:true,版本:version,起点:offset,终点:end,总字符:serialized.length,
    原文片段:serialized.slice(offset,end),cursor:next,
    说明:next?'这是完整 JSON 原文的一段，尚未读全。用相同 nodeIds 和此 cursor 继续 read_node，按起点拼接原文片段后再判断；没有删减提示词。'
      :'这是最后一段。按起点拼接同版本的全部原文片段，即为完整 JSON；不要把单段当作完整卡片。',
  }
}
