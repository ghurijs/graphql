// 64-bit integers beyond Number.MAX_SAFE_INTEGER (ORM fields in mode 'bigint' / 'string') and unbounded decimals
// through ModelType output, a ModelMutation and the relay Node id: no precision lost, no BigInt serialization errors.
import { BigAutoField, BigIntegerField, DecimalField, type Manager, Model } from '@ghuri/orm'
import { describe, expect, it } from 'vitest'
import { List, ModelMutation, ModelType, Mutation, Node, Query, Schema } from '../src/index'
import { backends, fakeUser, useDatabase } from './helpers'
import { allModels } from './models'

const BIG = 9_007_199_254_740_993n
const INT64_MAX = 9_223_372_036_854_775_807n

class Ledger extends Model({
  id: new BigAutoField({ mode: 'bigint' }),
  balance: new BigIntegerField({ mode: 'bigint', default: 0 }),
  ref: new BigIntegerField({ mode: 'string', null: true, blank: true }),
  total: new DecimalField({ maxDigits: null, decimalPlaces: null, default: '0' }),
}) {
  declare static objects: Manager<Ledger>
  static Meta = { appLabel: 'blog' }
}

class LedgerType extends ModelType {
  static override Meta = { model: Ledger }
}
class LedgerNode extends ModelType {
  static override Meta = { model: Ledger, interfaces: [Node], name: 'LedgerNode' }
}
class CreateLedger extends ModelMutation {
  static override Meta = { model: Ledger, operation: 'create' as const }
}
class LedgerQuery extends Query {
  static override fields = {
    ledgers: List(LedgerType, { resolve: () => Ledger.objects.orderBy('id') }),
    nodes: List(LedgerNode, { resolve: () => Ledger.objects.orderBy('id') }),
  }
}
class LedgerMutation extends Mutation {
  static override fields = { createLedger: CreateLedger.field() }
}

describe.each(backends)('64-bit integers and unbounded decimals (%s)', (backend) => {
  useDatabase(backend, [...allModels, Ledger])
  const staff = fakeUser({ isStaff: true, isSuperuser: true })
  const schema = new Schema({ query: LedgerQuery, mutation: LedgerMutation })

  it('returns safe values as numbers and larger ones as exact strings', async () => {
    await Ledger.objects.create({ id: BIG, balance: INT64_MAX, ref: '-9223372036854775808', total: '12.50' })
    await Ledger.objects.create({ id: 5n, balance: 7n, ref: '8', total: '0.1' })
    const sdl = schema.printSchema()
    expect(sdl).toMatch(/type LedgerType \{[^}]*balance: BigInt!/)
    expect(sdl).toMatch(/type LedgerType \{[^}]*total: Decimal!/)
    const r = await schema.execute('{ ledgers { id balance ref total } nodes { id } }', { user: staff })
    expect(r.errors).toBeUndefined()
    const data = r.data as any
    expect(data.ledgers).toEqual([
      { id: '5', balance: 7, ref: 8, total: '0.1' },
      {
        id: String(BIG),
        balance: '9223372036854775807',
        ref: '-9223372036854775808',
        total: expect.stringMatching(/^12\.50?$/),
      },
    ])
    // The relay global id carries the exact key.
    const ids = data.nodes.map((n: { id: string }) => atob(n.id))
    expect(ids).toEqual(['LedgerNode:5', `LedgerNode:${BIG}`])
    expect(JSON.stringify(r)).toContain('9223372036854775807')
  })

  it('creates a row from exact string input', async () => {
    const r = await schema.execute(
      'mutation { createLedger(input: { balance: "9223372036854775806", ref: "9007199254740995", total: "3.25" }) { ledger { id balance ref total } errors { field messages } } }',
      { user: staff },
    )
    expect(r.errors).toBeUndefined()
    const out = (r.data as any).createLedger
    expect(out.errors).toEqual([])
    expect(out.ledger).toMatchObject({
      balance: '9223372036854775806',
      ref: '9007199254740995',
    })
    const stored = await Ledger.objects.get({ ref: '9007199254740995' })
    expect(stored.balance).toBe(INT64_MAX - 1n)
  })
})
