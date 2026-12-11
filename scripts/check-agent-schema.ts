/**
 * Strict-tool schema regression.
 *
 * The relay validates the complete tool list before it executes any call. A
 * missing `additionalProperties: false` (including several levels down in an
 * `items`/`anyOf` object) therefore blocks an otherwise unrelated user turn.
 * Keep this check close to the real AGENT_TOOLS export so a new nested object
 * cannot silently take every Agent model back to the retry loop.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'

const dir = mkdtempSync('/tmp/popxtv-agent-schema-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-test'
process.env.LLM_DEFAULT_API_KEY = 'local-test'

const { AGENT_TOOLS } = await import('../src/domain/agent.ts')

type Schema = Record<string, any>
const errors: string[] = []

function walk(value: unknown, path: string, strict: boolean): void {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, `${path}[${index}]`, strict))
    return
  }
  const schema = value as Schema
  const type = schema.type
  const isObject = type === 'object' || (Array.isArray(type) && type.includes('object'))
  if (isObject && strict) {
    if (schema.additionalProperties !== false) {
      errors.push(`${path}: object must set additionalProperties:false`)
    }
    const properties = Object.keys(schema.properties ?? {})
    const required = new Set(Array.isArray(schema.required) ? schema.required : [])
    for (const key of properties) {
      if (!required.has(key)) errors.push(`${path}: ${key} is missing from required`)
    }
  }
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    walk(child, `${path}.properties.${key}`, strict)
  }
  if (schema.items) walk(schema.items, `${path}.items`, strict)
  for (const key of ['anyOf', 'oneOf', 'allOf', 'not', 'if', 'then', 'else']) {
    if (schema[key]) walk(schema[key], `${path}.${key}`, strict)
  }
}

try {
  for (const tool of AGENT_TOOLS) walk(tool.parameters, tool.name, tool.strict !== false)
  assert.deepEqual(errors, [], errors.join('\n'))

  const director = AGENT_TOOLS.find((tool) => tool.name === 'director_pipeline')
  assert.ok(director, 'director_pipeline must remain discoverable')
  const options = (director.parameters as Schema).properties.options
  assert.equal(options.additionalProperties, false)
  assert.deepEqual(Object.keys(options.properties).sort(), [
    'fillGaps', 'footLock', 'rootMotion', 'sceneStart', 'smooth', 'speed', 'unitScale',
  ])

  console.log(`PASS Agent strict schemas (${AGENT_TOOLS.length} tools, ${errors.length} violations)`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
