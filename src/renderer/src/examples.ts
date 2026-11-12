// Vite включает проверяемые matrix fixtures в bundle; runtime не читает каталог tests.
const sources = import.meta.glob('../../../tests/fixtures/diagrams/*.mmd', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>
export const examples = Object.entries(sources)
  .map(([path, source]) => ({
    name: path
      .split('/')
      .pop()!
      .replace(/\.mmd$/, ''),
    source
  }))
  .sort((a, b) => a.name.localeCompare(b.name))
