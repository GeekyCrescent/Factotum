import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropOptionalNulls, toStrictSchema } from './strict-schema.ts'

const SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, ask: { type: 'string', maxLength: 300 }, application: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
        required: ['id', 'application'],
        additionalProperties: false,
      },
    },
    note: { type: 'string' },
  },
  required: ['items'],
  additionalProperties: false,
}

test('toStrictSchema: every property required, the optional ones nullable, no $schema, nothing else changed', () => {
  assert.deepEqual(toStrictSchema(SCHEMA), {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            ask: { anyOf: [{ type: 'string', maxLength: 300 }, { type: 'null' }] },
            application: { anyOf: [{ type: 'string' }, { type: 'null' }] },
          },
          required: ['id', 'ask', 'application'],
          additionalProperties: false,
        },
      },
      note: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    },
    required: ['items', 'note'],
    additionalProperties: false,
  })
  // Pure: the input is untouched.
  assert.deepEqual(SCHEMA.required, ['items'])
})

test('dropOptionalNulls: a null where the ORIGINAL schema had an optional field goes; a required null stays', () => {
  const value = { items: [{ id: 'm1', ask: null, application: null }], note: null }
  assert.deepEqual(dropOptionalNulls(value, SCHEMA), { items: [{ id: 'm1', application: null }] })
  // Values are untouched otherwise, and nothing that is not an object or array breaks it.
  assert.deepEqual(dropOptionalNulls({ items: [{ id: 'x', ask: 'y', application: 'a0' }], note: 'n' }, SCHEMA), {
    items: [{ id: 'x', ask: 'y', application: 'a0' }],
    note: 'n',
  })
  assert.equal(dropOptionalNulls(null, SCHEMA), null)
  assert.equal(dropOptionalNulls('text', SCHEMA), 'text')
})

test('a schema that is not JSON, or not an object, goes through as it came (the CLI says what is wrong with it)', () => {
  assert.equal(toStrictSchema(7), 7)
  assert.deepEqual(toStrictSchema({ type: 'string' }), { type: 'string' })
})
