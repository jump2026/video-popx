import { assets, db, films, nodes, shots } from '../db/index.ts'
import { syncShotAssetEdges } from './graph.ts'

/**
 * 只解除一部片对资产的引用。这里绝不调用 assets.update：纠错的对象是当前项目的
 * 连线和分镜，不是来源项目那条资产记录。三种入口共用这一份，避免再出现 Agent
 * 清空 refImages、HTTP 却只删卡的分叉。
 */
export function detachAssetFromFilm(filmId: string, assetId: string): {
  shots: number
  cards: number
  style: boolean
} {
  const film = films.get(filmId)
  if (!film) throw new Error('影片不存在')
  if (!assets.get(assetId)) throw new Error('资产不存在')

  const changed: string[] = []
  const cards = nodes.list(filmId).filter((n) => n.refKind === 'asset' && n.refId === assetId)
  const style = film.styleAssetId === assetId
  db.exec('BEGIN')
  try {
    for (const s of shots.list(filmId)) {
      const hit = s.characterIds.includes(assetId) || s.locationId === assetId || s.propIds.includes(assetId)
        || s.plotDescriptionEntityRefs.some((r) => r.assetId === assetId)
        || s.finalImagePromptEntityRefs.some((r) => r.assetId === assetId)
        || s.finalVideoPromptEntityRefs.some((r) => r.assetId === assetId)
        || s.dialogueLines.some((r) => r.characterRef === assetId)
      if (!hit) continue
      shots.update(s.id, {
        characterIds: s.characterIds.filter((id) => id !== assetId),
        locationId: s.locationId === assetId ? null : s.locationId,
        propIds: s.propIds.filter((id) => id !== assetId),
        plotDescriptionEntityRefs: s.plotDescriptionEntityRefs.filter((r) => r.assetId !== assetId),
        finalImagePromptEntityRefs: s.finalImagePromptEntityRefs.filter((r) => r.assetId !== assetId),
        finalVideoPromptEntityRefs: s.finalVideoPromptEntityRefs.filter((r) => r.assetId !== assetId),
        dialogueLines: s.dialogueLines.filter((r) => r.characterRef !== assetId),
      })
      changed.push(s.id)
    }
    if (style) films.update(filmId, { styleAssetId: null })
    for (const n of cards) nodes.remove(n.id)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }

  // 旧资产卡已删、旧边已随节点级联消失；把同镜剩余资产缺的边补齐。
  for (const id of changed) syncShotAssetEdges(id)
  return { shots: changed.length, cards: cards.length, style }
}
