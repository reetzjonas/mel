import { describe, expect, it } from 'vitest'
import type { FileNode } from '../domain/file'
import {
  ancestorsIn,
  copyTargets,
  isHidden,
  isInFolder,
  moveTargets,
  withDescendants,
} from './fileTree'

const dir = (id: string, parentId: string | null = null): FileNode => ({
  id,
  parentId,
  nodeType: 'directory',
  name: id,
  blobId: null,
  type: null,
  size: null,
  target: null,
  executable: false,
  created: '2026-01-01T00:00:00Z',
  modified: '2026-01-01T00:00:00Z',
})

const file = (id: string, parentId: string | null): FileNode => ({
  ...dir(id, parentId),
  nodeType: 'file',
})

describe('withDescendants', () => {
  it('collects everything beneath a folder', () => {
    const all = [dir('a'), dir('b', 'a'), file('c', 'b'), dir('other')]

    expect([...withDescendants(all, ['a'])].sort()).toEqual(['a', 'b', 'c'])
  })

  it('leaves a sibling subtree alone', () => {
    const all = [dir('a'), file('under-a', 'a'), dir('b'), file('under-b', 'b')]

    expect(withDescendants(all, ['a']).has('under-b')).toBe(false)
  })

  it('survives a parent chain that points at itself', () => {
    // Never seen from a server, but a cycle here would hang the walk.
    const all = [dir('loop', 'loop')]

    expect([...withDescendants(all, ['loop'])]).toEqual(['loop'])
  })
})

describe('isHidden', () => {
  it('is true for a dotfile-named node', () => {
    expect(isHidden(dir('.mel'))).toBe(true)
    expect(isHidden(file('.mel/settings.json', '.mel'))).toBe(true)
  })

  it('is false for an ordinary name', () => {
    expect(isHidden(dir('Notes'))).toBe(false)
  })
})

describe('ancestorsIn', () => {
  it('names the folders above a node, topmost first', () => {
    const all = [dir('c', 'b'), dir('b', 'a'), dir('a')]

    expect(ancestorsIn(all)(all[0]!).map((n) => n.id)).toEqual(['a', 'b'])
  })

  it('stops at a broken or cyclic parent chain', () => {
    const all = [dir('x', 'y'), dir('y', 'x'), dir('lost', 'gone')]

    expect(ancestorsIn(all)(all[2]!)).toEqual([])
    expect(ancestorsIn(all)(all[0]!).length).toBeLessThanOrEqual(2)
  })
})

describe('isInFolder', () => {
  it('recognizes a folder and everything below it', () => {
    const all = [dir('trash'), dir('nested', 'trash'), file('document', 'nested')]

    expect(isInFolder(all, 'trash', 'trash')).toBe(true)
    expect(isInFolder(all, 'document', 'trash')).toBe(true)
    expect(isInFolder(all, 'trash', 'nested')).toBe(false)
  })

  it('stops at a broken or cyclic parent chain', () => {
    expect(isInFolder([dir('loop', 'loop')], 'loop', 'trash')).toBe(false)
  })
})

describe('moveTargets', () => {
  it('offers the other folders', () => {
    const all = [dir('a'), dir('b'), dir('c')]

    expect(moveTargets(all, ['a'], null).map((n) => n.id)).toEqual(['b', 'c'])
  })

  it('never offers a hidden folder, regardless of the browser’s own toggle', () => {
    // Nobody is meant to file something into .mel/ by hand.
    const all = [dir('a'), dir('.mel')]

    expect(moveTargets(all, [], null).map((n) => n.id)).toEqual(['a'])
  })

  it('refuses a folder moving into itself or anything under it', () => {
    // The server would be left holding a cycle with no path to the root.
    const all = [dir('a'), dir('inside', 'a'), dir('deeper', 'inside'), dir('elsewhere')]

    expect(moveTargets(all, ['a'], null).map((n) => n.id)).toEqual(['elsewhere'])
  })

  it('leaves out the folder the nodes are already in', () => {
    const all = [dir('here'), dir('there')]

    expect(moveTargets(all, ['some-file'], 'here').map((n) => n.id)).toEqual(['there'])
  })

  it('offers the Trash, but nothing that is already in it', () => {
    const all = [{ ...dir('bin'), role: 'trash' as const }, dir('old', 'bin'), dir('a')]

    expect(moveTargets(all, [], null).map((n) => n.id)).toEqual(['bin', 'a'])
  })

  it('never offers a file as a destination', () => {
    const all = [dir('folder'), file('doc.txt', null)]

    expect(moveTargets(all, [], null).map((n) => n.id)).toEqual(['folder'])
  })
})

describe('copyTargets', () => {
  it('offers the folder the nodes are in, but not themselves or the Trash', () => {
    const all = [
      dir('here'),
      dir('copied', 'here'),
      dir('inside', 'copied'),
      { ...dir('bin'), role: 'trash' as const },
      dir('old', 'bin'),
    ]

    expect(copyTargets(all, ['copied']).map((n) => n.id)).toEqual(['here'])
  })
})
