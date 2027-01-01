type SaveState = 'pending' | 'saving' | 'saved' | 'failed'

interface AutosaveOptions<Block> {
  commit: (blocks: Block[]) => void | Promise<void>
  onState: (state: SaveState, error?: unknown) => void
  delay?: number
  maxWait?: number
}

export function createAutosave<Block extends { id: string }>({ commit, onState, delay = 350, maxWait = 2000 }: AutosaveOptions<Block>) {
  let pending = new Map<string, Block>()
  let active: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let retryUsed = false
  let inFlight = new Map<string, Block>()
  let failed = false

  function clearTimer() {
    clearTimeout(timer)
    clearTimeout(deadline)
    timer = undefined
    deadline = undefined
  }

  function hasChanges() {
    return Boolean(pending.size || active)
  }

  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(save, delay)
    deadline ??= setTimeout(save, maxWait)
  }

  function save() {
    flush().catch(() => {})
  }

  function queue(block: Block) {
    pending.set(block.id, structuredClone(block))
    onState(failed ? 'failed' : 'pending', lastError)
    if (failed) return
    schedule()
  }

  let lastError: unknown

  async function flush() {
    clearTimer()
    clearTimeout(retry)
    while (hasChanges()) {
      if (active) {
        await active
        continue
      }
      const batch = pending
      pending = new Map()
      inFlight = batch
      failed = false
      lastError = undefined
      active = Promise.resolve().then(() => commit([...batch.values()]))
      onState('saving')
      try {
        await active
      } catch (error) {
        pending = new Map([...batch, ...pending])
        failed = true
        lastError = error
        clearTimer()
        onState('failed', error)
        if (!retryUsed && error instanceof Error && error.name === 'AbortError') {
          retryUsed = true
          retry = setTimeout(save, 900)
        }
        throw error
      } finally {
        active = undefined
        inFlight = new Map()
      }
    }
    clearTimer()
    retryUsed = false
    onState('saved')
  }

  return { queue, flush, hasChanges, dirtyBlocks: () => [...new Map([...inFlight, ...pending]).values()] }
}
