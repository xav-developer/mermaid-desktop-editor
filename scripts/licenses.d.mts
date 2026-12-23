interface Packager {
  projectDir: string
  config: { electronDist?: string }
  getResourcesDir(appOutDir: string): string
}

export function packageNotices(
  root: string,
  dir: string,
  locked: { version: string; license?: string },
  files: Iterable<string>
): Promise<{ id: string; title: string; text: string }>
export function buildNotices(root: string): Promise<void>
export function beforePack(context: { packager: Packager }): Promise<void>
export function afterPack(context: {
  packager: Packager
  appOutDir: string
  electronPlatformName: string
}): Promise<void>
