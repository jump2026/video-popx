import {createHmac} from 'node:crypto'
export function directorIceServers(subject: string, now=Date.now()): {urls:string|string[];username?:string;credential?:string}[] {
 const servers:{urls:string|string[];username?:string;credential?:string}[]=[{urls:'stun:stun.l.google.com:19302'}]
 const urls=(process.env.DIRECTOR_TURN_URLS||'').split(',').map(s=>s.trim()).filter(Boolean)
 if(!urls.length)return servers
 if(urls.some(url=>!(url.startsWith(`turn:`)||url.startsWith(`turns:`))||[...url].some(c=>c.charCodeAt(0)<=32)))throw Error('TURN 地址配置无效')
 const secret=process.env.DIRECTOR_TURN_SECRET
 if(secret){const username=Math.floor(now/1000+600)+':'+subject;servers.push({urls,username,credential:createHmac('sha1',secret).update(username).digest('base64')});}
 else if(process.env.DIRECTOR_TURN_USERNAME&&process.env.DIRECTOR_TURN_PASSWORD)servers.push({urls,username:process.env.DIRECTOR_TURN_USERNAME,credential:process.env.DIRECTOR_TURN_PASSWORD})
 else throw Error('TURN 凭证未配置')
 return servers
}
