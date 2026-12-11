import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const source=readFileSync('src/web/page.ts','utf8'),start=source.indexOf("let trashView='users'")
const code=source.slice(start,source.indexOf('let adminFilms=',start))
const c:any={window:{},me:{sub:'me',name:'管理员',admin:{super:true}},memberList:[],trashList:[{id:'a',title:'雨夜',ownerSub:'u1',owner:{name:'甲'},deletedAt:Date.parse('2026-09-01T12:00:00+08:00'),shots:1,spend:{points:2}},{id:'b',title:'晴天',ownerSub:'u2',owner:{name:'乙'},deletedAt:Date.parse('2026-09-02T12:00:00+08:00'),shots:2,spend:{points:3}}],esc:(s:any)=>String(s??''),ago:()=>'',media:(s:any)=>s,renderMembers:()=>{},adminFade:()=>{},$:()=>null}
runInNewContext(code,c)
let html=runInNewContext('trashPane()',c);assert.ok(html.includes('甲'));assert.ok(html.includes('乙'));assert.ok(!html.includes('永久删除'))
c.window.trashFilter('user','u1');html=runInNewContext('trashPane()',c);assert.ok(html.includes('雨夜'));assert.ok(!html.includes('晴天'));assert.ok(html.includes('返回用户列表'))
c.window.trashFilter('view','projects');c.window.trashFilter('query','乙');html=runInNewContext('trashPane()',c);assert.ok(html.includes('晴天'));assert.ok(!html.includes('雨夜'))
c.window.trashFilter('query','');c.window.trashFilter('to','2026-09-01');html=runInNewContext('trashPane()',c);assert.ok(html.includes('雨夜'));assert.ok(!html.includes('晴天'))
c.window.trashFilter('from','2026-09-03');assert.ok(runInNewContext('trashPane()',c).includes('开始日期不能晚于结束日期'))
console.log('PASS: trash user hierarchy, all projects, search, date boundary and invalid range')
