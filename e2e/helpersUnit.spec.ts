import { categoryOptionName, expect, stubGitHubAnswer, test } from './helpers'

// Pure checks of the helpers' own matching rules: no page is used.
test('P1 the category option match takes "Food" and refuses "Food & Drinks" for "Food"', () => {
  const food = categoryOptionName('Food')
  expect(food.test('Food')).toBe(true)
  expect(food.test('Food, Groceries')).toBe(true)
  expect(food.test('Create “Food”, New category...')).toBe(true)
  expect(food.test('Food & Drinks')).toBe(false)
  expect(food.test('Fast Food')).toBe(false)
  expect(categoryOptionName('A.B').test('AxB')).toBe(false) // regex characters are literal
})

test('SYNC-03.2 the GitHub stub refuses a method or path no journey expects', () => {
  expect(stubGitHubAnswer('GET', '/repos/example/stub-data/git/refs/heads/main')?.status).toBe(404)
  expect(stubGitHubAnswer('POST', '/repos/example/stub-data/git/blobs')?.status).toBe(201)
  expect(stubGitHubAnswer('DELETE', '/repos/example/stub-data/git/blobs')).toBeNull()
  expect(stubGitHubAnswer('PATCH', '/repos/example/stub-data/git/refs/heads/main')).toBeNull()
  expect(stubGitHubAnswer('GET', '/repos/other/repo/git/refs/heads/main')).toBeNull()
  expect(stubGitHubAnswer('POST', '/repos/example/stub-data/contents/x')).toBeNull()
})
