/** Offline retirement regression. No application listener or provider request. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import vm from 'node:vm'
import { DatabaseSync } from 'node:sqlite'

const dir = mkdtempSync('/tmp/popxtv-provider-billing-')
process.env.DATA_DIR = dir
process.env.POPX_LLM_CHANNEL = 'custom'
process.env.LLM_API_KEY = 'offline-key'
process.env.POINTS_PER_YUAN = '10'
process.env.POINT_COST_YUAN = '0.1'
// Rehearse the additive migration against the old schema, never the real DB.
const oldDb = new DatabaseSync(dir + '/popxtv.db')
oldDb.exec(`CREATE TABLE llm_spend (
  id TEXT PRIMARY KEY,sub TEXT NOT NULL,kind TEXT NOT NULL,ref TEXT,model TEXT NOT NULL,
  inputTokens INTEGER NOT NULL DEFAULT 0,outputTokens INTEGER NOT NULL DEFAULT 0,
  cachedTokens INTEGER NOT NULL DEFAULT 0,cacheWriteTokens INTEGER NOT NULL DEFAULT 0,
  yuan REAL NOT NULL DEFAULT 0,points REAL NOT NULL DEFAULT 0,createdAt INTEGER NOT NULL
);
INSERT INTO llm_spend VALUES ('legacy-cost','legacy-user','agent','old-session','old-model',100,20,0,0,1.25,12.5,1);`)
oldDb.close()
const nativeFetch = globalThis.fetch
globalThis.fetch = async () => { throw Error('No HTTP is permitted in this test') }
const { db, users, films, nodes, artifacts, modelBilling, creditTransaction } = await import('../src/db/index.ts')
const { agentCharges, billedConverse, agentRateCard } = await import('../src/domain/agent-billing.ts')
const { settle, refund, toolStamp, toolCharged } = await import('../src/pipeline/generate.ts')
const { toolPrice } = await import('../src/domain/tool-pricing.ts')
const { toolPriceRule } = await import('../src/domain/canvas-tools.ts')
const { failMoney } = await import('../src/domain/failure.ts')
const { config } = await import('../src/config.ts')

try {
  const legacyCost = db.prepare("SELECT * FROM llm_spend WHERE id='legacy-cost'").get()!
  assert.equal(legacyCost.costKnown, 1)
  assert.equal(legacyCost.yuan, 1.25)
  assert.equal(legacyCost.points, 12.5)
  assert.equal(legacyCost.inputTokens, 100)
  users.upsert({ sub: 'owner', username: 'owner', name: '离线所有者', picture: '' }, 'owner')
  users.upsert({ sub: 'member', username: 'member', name: '离线成员', picture: '' }, 'owner')
  users.setCap('member', 1)
  const film = films.create({ title: '渠道结算验收', ownerSub: 'member' })
  modelBilling.patch('offline-model', true, 3, 0, 'owner')
  const pricing = {
    model: 'offline-model', modelRatio: 1, completionRatio: 1, cacheRatio: 1, createCacheRatio: 1,
    billingExpr: null, groupName: 'auto', groupRatio: 1, quotaPerUnit: 500000,
    yuanPerUnit: 1, contextWindow: 256000, fetchedAt: Date.now(),
  }
  const result = {
    text: '离线答复', output: [], calls: [], usage: { inputTokens: 100, outputTokens: 20, cachedTokens: 0, cacheWriteTokens: 0 },
    unbilled: false, pricing, yuan: 0.00024, timing: { latencyMs: 1, attempts: 1, routeGroup: 'auto' },
  }
  let calls = 0
  const deps = { pricing: async () => pricing, converse: async () => { calls++; return result } }
  const ctx = { sub: 'member', filmId: film.id, sessionId: 'offline-session', assistant: '离线助手' }
  const input = { model: pricing.model, groupName: 'auto', input: [{ role: 'user', content: '离线验证' }] }
  const countLedger = () => Number(db.prepare('SELECT COUNT(*) n FROM credit_ledger').get()!.n)
  const initialLedger = countLedger()
  assert.equal(users.get('member')!.credits, 0)
  await billedConverse(ctx, input, 'provider-only', deps)
  await billedConverse(ctx, input, 'provider-only', deps)
  assert.equal(calls, 1, 'A successful saved request cannot be resubmitted')
  assert.equal(users.get('member')!.credits, 0)
  assert.equal(countLedger(), initialLedger)
  const saved = db.prepare('SELECT * FROM agent_charges WHERE id=?').get('provider-only')!
  assert.equal(saved.points, 0)
  assert.equal(saved.reserved, 0)
  assert.equal(saved.actualPoints, 0)
  assert.equal(saved.yuan, result.yuan)
  assert.equal(JSON.parse(String(saved.snapshot)).billingMode, 'provider')
  assert.equal(agentRateCard(pricing.model), null, 'Do not turn custom provider currency prices into local points')
  await assert.rejects(billedConverse(ctx, input, 'failure', { ...deps, converse: async () => { throw Error('offline failure') } }), /offline failure/)
  assert.equal(countLedger(), initialLedger, 'A failed provider call must not issue a fabricated local refund')
  assert.equal(agentCharges.refund('failure', 'again'), false)

  // Previously settled history is immutable. A real old reservation is released
  // once when resolved, without a new price calculation or an additional debit.
  const oldRow = JSON.stringify(saved)
  assert.equal(agentCharges.settle('provider-only', result), false)
  assert.equal(agentCharges.refund('provider-only', 'again'), false)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM agent_charges WHERE id=?').get('provider-only')), oldRow)
  users.addCredits('member', 10)
  agentCharges.reserve('legacy-reservation', ctx, pricing, 0, 0)
  db.prepare('UPDATE agent_charges SET reserved=5,snapshot=? WHERE id=?')
    .run(JSON.stringify({ charge: true, pointsPerYuan: 10, kind: 'agent', policy: { markup: 3 } }), 'legacy-reservation')
  users.addCredits('member', -5, 'agent_reserve', 'legacy-reservation')
  assert.equal(agentCharges.settle('legacy-reservation', result), true)
  assert.equal(users.get('member')!.credits, 10)
  assert.equal(agentCharges.settle('legacy-reservation', result), false)
  assert.equal(agentCharges.refund('legacy-reservation', 'again'), false)
  assert.equal(users.get('member')!.credits, 10)

  for (const kind of ['image', 'video', 'audio'] as const) {
    const node = nodes.create(film.id, { type: kind })
    const artifact = artifacts.create({ filmId: film.id, nodeId: node.id, kind, userId: 'member', model: 'offline-model', prompt: 'fixture', params: { toolPrice: { mode: 'x', value: 9 } } })
    artifacts.patch(artifact.id, { status: 'failed', points: 7 })
    const before = countLedger()
    const record = artifacts.get(artifact.id)!
    settle(record)
    assert.equal(refund(artifacts.get(artifact.id)!), 0)
    assert.equal(countLedger(), before)
    assert.equal(users.get('member')!.credits, 10)
    assert.equal(toolCharged(record, 7), 7)
    assert.equal(toolCharged(record, null), null)
    assert.match(failMoney(record), /本站未扣点.*渠道/)
  }
  assert.equal(toolPrice({ mode: 'x', value: 9 }, 7), 7)
  assert.equal(toolPrice({ mode: 'flat', value: 999 }, null), null)
  assert.equal(toolPriceRule('breakdown'), null)
  assert.deepEqual(toolStamp('breakdown'), { tool: 'breakdown' })
  const legacyNode = nodes.create(film.id, { type: 'image' })
  const legacy = artifacts.create({ filmId: film.id, nodeId: legacyNode.id, kind: 'image', userId: 'member', model: 'old-model', prompt: 'history', params: {} })
  artifacts.patch(legacy.id, { status: 'failed', points: 2 })
  creditTransaction(() => artifacts.claimSettle(legacy.id), 'member', -2, 'generation', legacy.id)
  assert.equal(refund(artifacts.get(legacy.id)!), 2)
  assert.equal(refund(artifacts.get(legacy.id)!), 0)
  assert.equal(users.get('member')!.credits, 10)
  assert.equal(config.payReady, false, 'Old payment credentials and exchange rates cannot enable point sales')

  // Execute the actual entry gates and retired routes without importing the server.
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8')
  const between = (start: string, end: string) => {
    const a = server.indexOf(start)
    const b = server.indexOf(end, a + start.length)
    assert.ok(a >= 0 && b > a, start)
    return server.slice(a, b)
  }
  const gateCode = between('function canSpend(', '\n/**')
  const sandbox = vm.createContext({})
  vm.runInContext(stripTypeScriptTypes(gateCode + '\nglobalThis.gate=canSpend'), sandbox)
  assert.equal(sandbox.gate(null).ok, false)
  for (const billing of ['credits', 'popx']) for (const kind of ['llm', 'generation']) {
    assert.equal(sandbox.gate({ sub: 'member', credits: 0, dailyCap: 1, billing }, 999999, kind).ok, true)
  }
  const execute = async (code: string, values: Record<string, unknown>) => {
    const context = vm.createContext({ ...values, req: {}, res: {}, json: (_res: unknown, body: unknown, status = 200) => ({ body, status }) })
    return await vm.runInContext(stripTypeScriptTypes('(async()=>{' + code + '})()'), context)
  }
  const billingRoute = between("    if (path === '/api/admin/model-billing') {", '\n    /**')
  for (const method of ['PATCH', 'POST']) {
    const response = await execute(billingRoute, { path: '/api/admin/model-billing', method, me: { sub: 'owner' }, isSuper: () => true })
    assert.equal(response.status, 410)
    assert.equal(response.body.code, 'local_billing_disabled')
  }
  const denied = await execute(billingRoute, { path: '/api/admin/model-billing', method: 'GET', me: {}, isSuper: () => false })
  assert.equal(denied.status, 403, 'Authentication/management authorization remain enforced')
  const retired = between("    if (path === '/api/topup' ||", '\n    // Read-only compatibility')
  for (const path of ['/api/topup', '/api/topup-quote', '/api/topup/old/qr.svg']) {
    const response = await execute(retired, { path, seg: path.split('/').filter(Boolean) })
    assert.equal(response.status, 410)
  }
  const toolsRoute = between("    if (path === '/api/admin/canvas-tools') {", '\n    /**')
  let writes = 0
  for (const price of [{ priceMode: 'x', priceValue: 2 }, { priceValue: 99 }]) {
    const response = await execute(toolsRoute, {
      path: '/api/admin/canvas-tools', method: 'PATCH', me: {}, canPage: () => true,
      readJson: async () => ({ group: 'image', toolId: 'hd', ...price }),
      isToolGroup: () => true, hasTool: () => true, canvasToolPrefs: { patch: () => { writes++ } },
    })
    assert.equal(response.status, 410)
  }
  assert.equal(writes, 0)
  assert.ok(!server.includes('modelBilling.get(') && !server.includes('users.setCap('))
  assert.ok(!server.includes('createOrder(') && !server.includes("background('payment-reconcile'"))
  assert.ok(!server.includes('ensureRechargeCatalog('), 'Retiring billing must not rewrite old pricing during startup')
  const { PAGE } = await import('../src/web/page.ts')
  const { ACCOUNT_PANEL_JS } = await import('../src/web/account-panel.ts')
  const { SHOP_JS, SHOP_MAIN } = await import('../src/web/shop.ts')
  assert.ok(!PAGE.includes('agBillingControl') && !PAGE.includes('cvtPriceMode'))
  assert.ok(!PAGE.includes('window.askPopxBaseline') && !PAGE.includes('let shopTab'))
  assert.ok(!PAGE.includes('pop user credit') && !PAGE.includes('pop user cap'))
  assert.ok(!SHOP_JS.includes('/topup') && SHOP_MAIN.includes('历史账单'))
  const { billingReport } = await import('../src/domain/billing.ts')
  db.prepare('INSERT INTO orders(orderId,sub,outTradeNo,amountYuan,points,status,credited,createdAt,updatedAt,qrUrl) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run('legacy-pending', 'member', 'old-trade', 10, 100, 'pending', 0, Date.now(), Date.now(), 'https://payment.offline.invalid/old')
  assert.equal(billingReport('member', new URLSearchParams()).orders[0]?.qrUrl, undefined, 'Historical pending orders cannot expose active payment links')
  const menuContext = vm.createContext({ window: {}, document: { querySelectorAll: () => [] } })
  // Only invoke the pure menu renderer, without event binding or DOM dependencies.
  const menuStart = ACCOUNT_PANEL_JS.indexOf('function apPanelHtml(')
  const menuEnd = ACCOUNT_PANEL_JS.indexOf('\n/*', ACCOUNT_PANEL_JS.indexOf('function apPanelHtml('))
  vm.runInContext('const apEsc=String,AP_ICO={admin:"",pen:"",cli:"",theme:"",out:""};' + ACCOUNT_PANEL_JS.slice(menuStart, menuEnd) + '\nglobalThis.menu=apPanelHtml', menuContext)
  const menu = menuContext.menu({ sub: 'member', role: 'member' }, {})
  assert.ok(!menu.includes('/shop') && !menu.includes('点数余额'))
  assert.ok(!menu.includes('ap-channels') && !menu.includes('模型费用由所选渠道结算'), '头像菜单移除渠道与计费摘要')
  console.log('PASS: provider-only model usage, no local balance gates or markups, retired payment routes/UI, preserved history and idempotent legacy reservation release')
} finally {
  globalThis.fetch = nativeFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
