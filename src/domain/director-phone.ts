import { randomBytes } from 'node:crypto'
type Sample = { seq: number; alpha: number; beta: number; gamma: number; at: number; quaternion?:number[] }
type Pair = { id: string; owner: string; token: string; expires: number; sample: Sample | null; offer?: string; answer?: string; frame?:string; frameAt?:number; signalVersion:number }
export class DirectorPhoneSessions {
  pairs = new Map<string, Pair>()
  create(owner: string, now = Date.now()) {
    for(const [id,pair] of this.pairs) if(pair.expires<=now || pair.owner===owner)this.pairs.delete(id)
    if(this.pairs.size>=100)throw Error('连接数量已满，请稍后重试')
    const pair: Pair={id:randomBytes(16).toString('hex'),owner,token:randomBytes(32).toString('hex'),expires:now+30*60*1000,sample:null,signalVersion:0}
    this.pairs.set(pair.id,pair);return pair
  }
  get(id: string, now = Date.now()) { const pair=this.pairs.get(id);if(!pair||pair.expires<=now){this.pairs.delete(id);throw Error('连接已过期，请重新扫码')}return pair }
  read(id: string, owner: string) { const pair=this.get(id);if(pair.owner!==owner)throw Error('无权访问该连接');return {expires:pair.expires,sample:pair.sample,answer:pair.answer,version:pair.signalVersion} }
  offer(id: string, owner: string, sdp: string){this.read(id,owner);if(typeof sdp!=='string'||sdp.length>100000)throw Error('信令无效');const pair=this.get(id);pair.offer=sdp;pair.signalVersion++;delete pair.answer;}
  frame(id:string,owner:string,frame:string){this.read(id,owner);if(typeof frame!=='string'||frame.length>100000||!frame.startsWith('data:image/jpeg;base64,'))throw Error('预览帧无效');const pair=this.get(id);pair.frame=frame;pair.frameAt=Date.now();}
  signal(id: string, token: string, answer?: string, version?:number){const pair=this.get(id);if(pair.token!==token)throw Error('配对凭证无效');if(answer!==undefined){if(typeof answer!=='string'||answer.length>100000||version!==pair.signalVersion)throw Error('信令无效或已过期');pair.answer=answer;}return {offer:pair.offer,version:pair.signalVersion};}
  preview(id:string,token:string){const pair=this.get(id);if(pair.token!==token)throw Error('配对凭证无效');return {frame:pair.frameAt&&Date.now()-pair.frameAt<3000?pair.frame:null,at:pair.frameAt};}
  remove(id: string, owner: string) {this.read(id,owner);this.pairs.delete(id)}
  update(id: string, token: string, data: any) {
    const pair=this.get(id);if(token!==pair.token)throw Error('配对凭证无效')
    if(!data||!Number.isSafeInteger(data.seq)||data.seq<0||!['alpha','beta','gamma'].every(k=>typeof data[k]==='number'&&Number.isFinite(data[k])&&Math.abs(data[k])<=360))throw Error('传感器数据无效')
    if(pair.sample&&data.seq<=pair.sample.seq)return
    if(data.quaternion!==undefined&&(!Array.isArray(data.quaternion)||data.quaternion.length!==4||!data.quaternion.every(Number.isFinite)||Math.abs(Math.hypot(...data.quaternion)-1)>.01))throw Error('方向四元数无效')
    pair.sample={seq:data.seq,alpha:data.alpha,beta:data.beta,gamma:data.gamma,quaternion:data.quaternion,at:Date.now()}
  }
}
export const directorPhones=new DirectorPhoneSessions()
