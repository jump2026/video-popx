/** Local completion guard: written story files must be read back. */
export class StoryFileCheckpoint {
  private required = new Map<string, Set<string>>()
  private verified = new Map<string, string>()

  wrote(filmId: string, path: string, isNew: boolean) {
    if (!/^(anchors|story_boards)\//.test(path)) return
    const paths = this.required.get(filmId) ?? new Set<string>()
    paths.add(path)
    const index = /^story_boards\/([^/]+)\/index\.md$/.exec(path)
    // Only new stories opt into the new layout. Legacy two-file stories remain valid.
    if (isNew && index) {
      paths.add(`anchors/${index[1]}.md`)
      paths.add(`story_boards/${index[1]}/board_01.md`)
    }
    this.required.set(filmId, paths)
    this.verified.delete(`${filmId}\0${path}`)
  }

  read(filmId: string, path: string, content: string) {
    this.verified.set(`${filmId}\0${path}`, content)
  }

  hasWrites(filmId: string): boolean { return Boolean(this.required.get(filmId)?.size) }

  pending(filmId: string, read: (path: string) => string | undefined): string[] {
    const pending: string[] = []
    for (const path of this.required.get(filmId) ?? []) {
      const current = read(path)
      if (current === undefined) pending.push(`尚未写入：${path}`)
      else if (this.verified.get(`${filmId}\0${path}`) !== current) pending.push(`尚未读回当前版本：${path}`)
    }
    return pending
  }
}
