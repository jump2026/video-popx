import assert from 'node:assert/strict'

const { directorTransitionOverlay } = await import('../src/web/director-video.js')

const transition = (type: string, duration: number) => ({ id: `tr_${type}`, fromVersionId: 'v_a', toVersionId: 'v_b', type, duration })

assert.equal(directorTransitionOverlay([], 5, 10), null)
assert.equal(directorTransitionOverlay([transition('dissolve', 0)], 5, 10), null)
assert.equal(directorTransitionOverlay([transition('cut', 1)], 5, 10), null)
assert.equal(directorTransitionOverlay([{ type: 'unknown', duration: 1 }, transition('fadeblack', 1)], 4, 10), null)

// One 1-second transition occupies the middle slot of a 10-second scene.
assert.equal(directorTransitionOverlay([transition('fadeblack', 1)], 4.49, 10), null)
const black = directorTransitionOverlay([transition('fadeblack', 1)], 5, 10)
assert.equal(black?.type, 'fadeblack')
assert.equal(black?.color, '#000')
assert.equal(black?.opacity, 1)
assert.equal(directorTransitionOverlay([transition('fadeblack', 1)], 5.51, 10), null)

// Multiple records retain order and use their own effect colors. Dissolve is
// a restrained neutral wash because this export still renders one scene.
const transitions = [transition('cut', 0), transition('dissolve', 2), transition('fadewhite', 2)]
const dissolve = directorTransitionOverlay(transitions, 4.5, 9)
assert.equal(dissolve?.type, 'dissolve')
assert.equal(dissolve?.color, '#888')
assert.equal(dissolve?.opacity, 0.35)
const white = directorTransitionOverlay(transitions, 6.75, 9)
assert.equal(white?.type, 'fadewhite')
assert.equal(white?.color, '#fff')
assert.equal(white?.opacity, 1)

console.log('director export transition checks passed')
