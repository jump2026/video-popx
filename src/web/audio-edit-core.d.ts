export const SPEED_STOPS:number[];
export function speedFromSlider(value:number):number;
export function sliderFromSpeed(value:number):number;
export function stretchAudio(channels:Float32Array[],speed:number):Float32Array[];
export function wavBytes(channels:Float32Array[],sampleRate:number):ArrayBuffer;
export function parseAudioCuts(text:string,duration:number):[number,number][][];
