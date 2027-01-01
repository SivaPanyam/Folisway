type SaveState = 'pending' | 'saving' | 'saved' | 'failed'

interface AutosaveOptions<Block> {
  commit: (blocks: Block[]) => void | Promise<void>
  onState: (state: SaveState, error?: unknown) => void
  delay?: number
}

export function createAutosave<Block extends { id: string }>({ commit, onState, delay = 350 }: AutosaveOptions<Block>) {
  let pending = new Map<string, Block>()
  let active: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let failed = false

  function clearTimer() {
    clearTimeout(timer)
    timer = undefined
  }

  function hasChanges() {
    return Boolean(pending.size || active)
  }

  function schedule() {
    clearTimer()
    timer = setTimeout(() => {
      flush().catch(() => {})
    }, delay)
  }

  function queue(block: Block) {
    pending.set(block.id, block)
    if (failed) return
    onState('pending')
    schedule()
  }

  async function flush() {
    clearTimer()
    while (hasChanges()) {
      if (active) {
        await active
        continue
      }
      const batch = pending
      pending = new Map()
      failed = false
      onState('saving')
      active = Promise.resolve().then(() => commit([...batch.values()]))
      try {
        await active
      } catch (error) {
        pending = new Map([...batch, ...pending])
        failed = true
        onState('failed', error)
        throw error
      } finally {
        active = undefined
      }
    }
    onState('saved')
  }

  return { queue, flush, hasChanges }
}
