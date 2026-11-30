import { describe, expect, it } from 'vitest'
import { shortenExplorerRootPath } from '../../src/renderer/src/components/explorerRootPath'

describe('shortenExplorerRootPath', () => {
  it.each([
    ['/docs', '/docs'],
    ['/project/docs', '/project/docs'],
    ['/home/project/docs', '.../project/docs'],
    ['/home/project/a\\b', '.../project/a\\b'],
    ['/project/a\\b', '/project/a\\b'],
    ['C:\\project\\docs', 'C:\\project\\docs'],
    ['C:\\home\\project\\docs', '...\\project\\docs'],
    ['C:/home/project/docs', '.../project/docs'],
    ['\\\\server\\share\\project\\docs', '\\\\server\\share\\project\\docs'],
    ['\\\\server\\share\\home\\project\\docs', '...\\project\\docs'],
    ['//server/share/project/docs', '//server/share/project/docs'],
    ['//server/share/home/project/docs', '.../project/docs'],
    ['/', '/'],
    ['C:\\', 'C:\\'],
    ['C:/', 'C:/'],
    ['\\\\server\\share\\', '\\\\server\\share\\'],
    ['//server/share/', '//server/share/']
  ])('сокращает %s до %s', (path, expected) => {
    const platform = /^(?:[A-Za-z]:|\\\\|\/\/server)/.test(path) ? 'win32' : 'linux'
    expect(shortenExplorerRootPath(path, platform)).toBe(expected)
  })
  it('трактует двойную косую черту как POSIX-путь на Linux', () => {
    expect(shortenExplorerRootPath('//server/share/home/docs', 'linux')).toBe('.../home/docs')
  })
})
