/** Upgrade legacy scenes without replacing authored IDs. Child IDs are scoped to their owner. */
export function ensureDirectorIdentity(scene, sceneId) {
  scene.sceneId ??= sceneId;
  const fill = (items, prefix) => {
    const used = new Set(items.map(item => item.id).filter(Boolean));
    let counter = 0;
    for (const item of items) if (item.id === undefined) {
      let id; do { id = prefix + (++counter); } while (used.has(id));
      item.id = id; used.add(id);
    }
  };
  for (const object of scene.objects || []) {
    fill(object.keys || [], 'key_');
    fill(object.motionClips || [], 'motion_');
  }
  return scene;
}
