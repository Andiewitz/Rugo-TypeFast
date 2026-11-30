import { test } from 'node:test'
import assert from 'node:assert/strict'
import { publicProfileHandle, publicProfilePath, publicProfileURL } from '../client/app/src/publicProfile.ts'

test('public profile routes accept a single handle', () => {
  assert.equal(publicProfileHandle('/u/test_typist'), 'test_typist')
  assert.equal(publicProfileHandle('/u/test_typist/'), 'test_typist')
  assert.equal(publicProfileHandle('/u/TEST_typist'), 'test_typist')
  assert.equal(publicProfileHandle('/u/test%5Ftypist'), 'test_typist')
})

test('other paths are not public profile routes', () => {
  assert.equal(publicProfileHandle('/'), null)
  assert.equal(publicProfileHandle('/u/'), null)
  assert.equal(publicProfileHandle('/u/test_typist/extra'), null)
  assert.equal(publicProfileHandle('/profile/test_typist'), null)
  assert.equal(publicProfileHandle('/u/%'), null)
})

test('public profile links round-trip through the route parser', () => {
  const path = publicProfilePath('test_typist')
  assert.equal(path, '/u/test_typist')
  assert.equal(publicProfileHandle(path), 'test_typist')
  assert.equal(publicProfileURL('test_typist', 'https://rugo.example'), 'https://rugo.example/u/test_typist')
  assert.equal(publicProfileURL('test_typist', 'https://rugo.example/'), 'https://rugo.example/u/test_typist')
})
