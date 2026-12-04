import { CASCADE, CompositePrimaryKey, ForeignKey, IntegerField, type Manager, Model } from '@ghuri/orm'
import { describe, expect, it } from 'vitest'
import { GraphQLConfigurationError, List, ModelMutation, ModelType, Node, Query, Schema } from '../src/index'
import { backends, fakeUser, useDatabase } from './helpers'
import { allModels, Member, Tag } from './models'

/** Composite primary key (member, tag): Django's CompositePrimaryKey. */
class Follow extends Model({
  pk: new CompositePrimaryKey('member', 'tag'),
  member: new ForeignKey(() => Member, { onDelete: CASCADE, relatedName: 'follows' }),
  tag: new ForeignKey(() => Tag, { onDelete: CASCADE, relatedName: 'follows' }),
  weight: new IntegerField({ default: 1 }),
}) {
  declare static objects: Manager<Follow>
  static Meta = { appLabel: 'blog' }
}

class MemberType extends ModelType {
  static override Meta = { model: Member, fields: ['username'] }
}
class FollowType extends ModelType {
  static override Meta = { model: Follow }
}
class FollowPkType extends ModelType {
  static override Meta = { model: Follow, fields: ['pk', 'weight'], name: 'FollowWithPk' }
}
class FollowNode extends ModelType {
  static override Meta = { model: Follow, interfaces: [Node], name: 'FollowNode' }
}
class UpdateFollow extends ModelMutation {
  static override Meta = { model: Follow, operation: 'update' as const }
}

class FollowQuery extends Query {
  static override fields = {
    follows: List(FollowType, { resolve: () => Follow.objects.orderBy('pk') }),
    followKeys: List(FollowPkType, { resolve: () => Follow.objects.orderBy('pk') }),
  }
}

describe.each(backends)('composite primary keys (%s)', (backend) => {
  useDatabase(backend, [...allModels, Follow])
  const staff = fakeUser({ isStaff: true })

  it('ModelType exposes the members, and the pk tuple only when listed', async () => {
    const ann = await Member.objects.create({ username: 'ann' })
    const js = await Tag.objects.create({ name: 'js' })
    await Follow.objects.create({ member: ann, tag: js, weight: 2 })
    const schema = new Schema({ query: [FollowQuery], types: [MemberType] })
    const sdl = schema.printSchema()
    expect(sdl).toMatch(/type FollowType \{[^}]*weight: Int!/)
    expect(sdl).not.toMatch(/type FollowType \{[^}]*\bpk\b/)
    expect(sdl).toMatch(/type FollowWithPk \{[^}]*pk: \[ID!\]!/)
    const r = await schema.execute('{ follows { weight member { username } } followKeys { pk weight } }', {
      user: staff,
    })
    expect(r.errors).toBeUndefined()
    expect(r.data).toEqual({
      follows: [{ weight: 2, member: { username: 'ann' } }],
      followKeys: [{ pk: [String(ann.id), String(js.id)], weight: 2 }],
    })
  })

  it('relay Node and pk-based mutations fail clearly', () => {
    class NodeQuery extends Query {
      static override fields = { follows: List(FollowNode) }
    }
    expect(() => new Schema({ query: [NodeQuery] }).printSchema()).toThrow(GraphQLConfigurationError)
    expect(() => new Schema({ query: [NodeQuery] }).printSchema()).toThrow('has a composite primary key')
    expect(() => UpdateFollow.lookupField()).toThrow(GraphQLConfigurationError)
    expect(() => UpdateFollow.lookupField()).toThrow("can't look up Follow objects by 'pk'")
  })
})
