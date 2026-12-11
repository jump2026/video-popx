/** Director imports are self-contained GLB 2.0 files; external resources are rejected. */
export function validateDirectorGlb(data: Uint8Array): void {
  const fail = (message: string): never => { throw new Error('GLB：' + message) }
  if (data.byteLength < 20 || data.byteLength > 20 * 1024 * 1024) fail('文件须在 20 MB 以内且包含有效文件头')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== data.byteLength) fail('文件头或长度无效')
  let offset = 12, document: any = null
  while (offset < data.byteLength) {
    if (offset + 8 > data.byteLength) fail('数据块不完整')
    const length = view.getUint32(offset, true), type = view.getUint32(offset + 4, true)
    if (length % 4 || offset + 8 + length > data.byteLength) fail('数据块长度无效')
    if (offset === 12) {
      if (type !== 0x4e4f534a || length > 2 * 1024 * 1024) fail('首块必须为有效 JSON')
      try { document = JSON.parse(new TextDecoder().decode(data.subarray(offset + 8, offset + 8 + length))) } catch { fail('JSON 无效') }
    }
    offset += 8 + length
  }
  if (document?.asset?.version !== '2.0') fail('仅支持 glTF 2.0')
  for (const key of ['buffers', 'images']) {
    if (document[key] !== undefined && !Array.isArray(document[key])) fail('资源列表无效')
    for (const resource of document[key] || []) if (!resource || resource.uri !== undefined) fail('请将纹理和缓冲区嵌入 GLB，暂不支持外部文件')
  }
  if (!Array.isArray(document.nodes) || document.nodes.length > 2000) fail('模型须包含节点且最多 2000 个节点')
  if (document.extensionsRequired?.some((name: string) => ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_texture_basisu'].includes(name))) fail('请先导出为不带 Draco、Meshopt 或 KTX2 压缩的 GLB')
}
