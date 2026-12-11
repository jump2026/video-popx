export type ModelClipSegment={id:string;clip:number;start:number;end:number;in:number;out:number;speed:number;loop:boolean;weight:number;fadeIn:number;fadeOut:number}
export function clipSample(segment:ModelClipSegment,time:number):{time:number;weight:number}|null
