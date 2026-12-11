/** Explicit local-history migration. Preview has no network writes; apply keeps all originals. */
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { config } from '../config.ts'
import { db, storedFiles } from '../db/index.ts'
import { localFiles, archive } from '../archive.ts'
import { hashFile, localOf, OBJECT_BYTES, storageStatus } from '../gateway/storage.ts'
import { publicStatus, storageConnectionIdentity } from './config.ts'
import { SourceError } from './errors.ts'

export async function previewStorageMigration() {
  const files = []
  for (const path of await localFiles()) {
    const file = localOf(path), st = await stat(file), sha256 = await hashFile(file), row = storedFiles.get(path)
    files.push({path,size:st.size,sha256,action:st.size > OBJECT_BYTES ? 'too_large' : row?.sha256 === sha256 ? 'already_mapped' : 'upload'})
  }
  return { preview:true, files, upload:files.filter(f=>f.action==='upload').length, bytes:files.filter(f=>f.action==='upload').reduce((n,f)=>n+f.size,0),
    note:'仅预览。执行需 storage migrate --apply；不会删除本地原文件或旧云副本。请同时备份源站数据库与对象元数据。' }
}
export async function applyStorageMigration(onEach?: (path:string,ok:boolean,i:number,total:number)=>void) {
  const status = await storageStatus()
  if (!status.supported) throw new SourceError('storage_unavailable',503,status.reason)
  const identity = storageConnectionIdentity()
  const plan = await previewStorageMigration()
  const dir = resolve(config.dataDir,'backups');await mkdir(dir,{recursive:true,mode:0o700})
  const backup = resolve(dir,'source-storage-'+Date.now()+'-'+randomBytes(4).toString('hex')+'.json')
  await writeFile(backup,JSON.stringify({format:1,createdAt:Date.now(),source:publicStatus(),
    mappings:db.prepare('SELECT * FROM source_storage_objects').all(),queue:db.prepare('SELECT * FROM source_archive_queue').all(),plan},null,2),{mode:0o600,flag:'wx'})
  let uploaded=0,failed=0
  const todo=plan.files.filter(f=>f.action==='upload')
  for (const [i,file] of todo.entries()) {
    if (storageConnectionIdentity()!==identity) throw new SourceError('source_connection_changed',409,'迁移中连接发生变化，已停止；原文件和备份保留')
    // Preview is not a file lock. A changed file requires a new explicit preview/apply.
    const unchanged = await hashFile(localOf(file.path))===file.sha256
    const ok=unchanged && await archive(file.path)
    ok ? uploaded++ : failed++
    onEach?.(file.path,ok,i+1,todo.length)
  }
  return {preview:false,uploaded,failed,skipped:plan.files.length-todo.length,backup,originalsDeleted:0}
}
