import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'popx-director-route-'))
process.env.LLM_AGENTS = '莎莎:model-a,媞米:model-b'
process.env.LLM_AGENT_GROUP = 'director-test'

const { agentPersonas } = await import('../src/db/index.ts')
const { directorAgentRoute } = await import('../src/domain/director-route.ts')

assert.deepEqual(
  { name: directorAgentRoute().name, model: directorAgentRoute().model, groupName: directorAgentRoute().groupName },
  { name: '莎莎', model: 'model-a', groupName: 'director-test' },
)

agentPersonas.save([
  { id: 'sasha', name: '莎莎', groupName: 'new-route', model: 'model-c', wire: '' },
  { id: 'timi', name: '媞米', groupName: 'director-test', model: 'model-b', wire: '' },
])
assert.deepEqual(
  { name: directorAgentRoute().name, model: directorAgentRoute().model, groupName: directorAgentRoute().groupName },
  { name: '莎莎', model: 'model-c', groupName: 'new-route' },
)

console.log('PASS: Director draft and edit route follows the current primary assistant after admin model migration')
