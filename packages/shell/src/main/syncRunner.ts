import { newSyncCode, readSyncCode } from '@fraitube/sync/code'
import { deriveSyncKey, type SyncKey } from '@fraitube/sync/encryption'
import type { SyncRewriteKind, SyncRunOptions } from '@fraitube/sync/engine'
import { isComputerId, isSyncFileName } from '@fraitube/sync/format'
import type { SyncResult } from '@fraitube/sync/types'
import { isSyncEncryption, isSyncMode, syncPlace, syncPlaceChanged, SyncSettingKey, type SyncEncryption, type SyncMode, type SyncStatus } from '../shared/syncSettings'

/** Where the sync code is kept, encrypted by the system and outside the database. */
export interface SyncCodeStore {
  /** The saved text, or undefined when there is none or it cannot be read. */
  get(): Promise<string | undefined>
  set(text: string): Promise<void>
}

export interface SyncRunnerOptions {
  settings: { get(key: string): unknown; set(key: string, value: string | boolean): unknown }
  codeStore: SyncCodeStore
  /** What the user's other devices call this one. */
  deviceName: string
  /** True while a sync mode is chosen. */
  isOn(): boolean
  /** One sync through the chosen place. Undefined while sync is off. */
  sync(options: SyncRunOptions): Promise<SyncResult | undefined>
  /** Told whenever the status changes. */
  announceStatus(status: SyncStatus): void
  /**
   * Told what a merge changed: the changed keys of each table. Unless all files could be read, a record
   * that is missing may be in one of the others, so nothing may be taken as gone.
   */
  announceChanges(changedKeys: SyncResult['changedKeys'], allRead: boolean): void
  now?: () => number
}

/** Runs syncs one at a time, keeps their status, and looks after the encryption and its code. Both apps use it. */
export interface SyncRunner {
  status(): SyncStatus
  /** Runs one sync, or joins the one already running. */
  run(): Promise<SyncStatus>
  /** True when the chosen interval has passed since the last sync. */
  isDue(): boolean
  /**
   * Turns encryption on with a new code. When the other devices encrypt already, it makes none and this
   * device waits for theirs. A file that cannot be read stops it, unless `evenUnread` is set.
   */
  turnOn(evenUnread: boolean): Promise<SyncStatus>
  /**
   * Syncs without encryption from now on: turns it off, or, on a device that waits or was just set up,
   * goes on without it. A file that cannot be read stops it, unless `evenUnread` is set.
   */
  turnOff(evenUnread: boolean): Promise<SyncStatus>
  /** Takes the code of the other devices. Fails, with nothing changed, when it does not open their files. */
  enterCode(text: unknown): Promise<SyncStatus>
  /**
   * Replaces the code, which the other devices then have to be given. A waiting device starts again with
   * its own data and what is readable; a file of those that cannot be read stops it, unless `evenUnread` is set.
   */
  newCode(evenUnread?: boolean): Promise<SyncStatus>
  /** The code, for showing it to the user. Undefined without one. */
  code(): Promise<string | undefined>
  /** Takes over the records of a device no longer used and deletes its files. */
  removeDevice(id: string, evenUnread: boolean): Promise<SyncStatus>
}

/** What is kept in the code store. */
interface Saved {
  /** The code in use. While waiting, the one that was. */
  code?: string
  /** A code no longer used, for files with it that still arrive. */
  old?: string
  /** A change that has begun and is not known to be finished. The next sync finishes it. */
  unfinished?: SyncRewriteKind
  evenUnread?: boolean
  /** The files the user gave up with `evenUnread`, by computer ID. */
  accepted?: SyncResult['toDelete']
}

/** The saved file names, without anything that is none. */
function parseAccepted(value: unknown): SyncResult['toDelete'] | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  return Object.fromEntries(Object.entries(value).filter(([id]) => isComputerId(id))
    .map(([id, names]) => [id, Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string' && isSyncFileName(name)) : []]))
}

const REWRITE_KINDS: readonly unknown[] = ['on', 'off', 'newCode', 'join'] satisfies SyncRewriteKind[]

function parseSaved(text: string | undefined): Saved {
  let data: Partial<Record<keyof Saved, unknown>>
  try {
    data = JSON.parse(text ?? '') as typeof data
  } catch {
    return {}
  }
  const saved: Saved = {}
  const code = readSyncCode(data.code)
  const old = readSyncCode(data.old)
  if (code !== undefined) saved.code = code
  if (old !== undefined) saved.old = old
  if (REWRITE_KINDS.includes(data.unfinished)) {
    saved.unfinished = data.unfinished as SyncRewriteKind
    saved.evenUnread = data.evenUnread === true
    const accepted = parseAccepted(data.accepted)
    if (accepted) saved.accepted = accepted
  }
  return saved
}

export function createSyncRunner(options: SyncRunnerOptions): SyncRunner {
  const { settings, codeStore } = options
  const now = options.now ?? Date.now
  let running: Promise<unknown> | undefined
  let lastAttemptAt: number | undefined
  /** The keys made so far, so the slow making happens once for each code. */
  const keys = new Map<string, SyncKey>()
  /** True when encryption is on and the code cannot be read. It may be readable again later, so this is not saved. */
  let codeMissing = false
  /** Changes of the encryption asked for and not done yet, also one that waits for a sync to end. */
  let changes = 0
  const state: Omit<SyncStatus, 'mode' | 'encryption' | 'asked' | 'changing'> = {
    running: false, sent: 0, received: 0, computers: 0, unreadable: 0, devices: [], mayContinue: false, unfinished: false, stoppedBy: []
  }

  const read = (key: string): string => String(settings.get(key) ?? '')

  function currentMode(): SyncMode {
    const mode = settings.get(SyncSettingKey.mode)
    return isSyncMode(mode) ? mode : 'off'
  }

  function setEncryption(encryption: SyncEncryption): void {
    settings.set(SyncSettingKey.encryption, encryption)
  }

  // A device that synced before encryption existed goes on as it did. A new one asks first.
  if (!isSyncEncryption(settings.get(SyncSettingKey.encryption))) {
    setEncryption(currentMode() === 'off' && read(SyncSettingKey.place) === '' ? 'ask' : 'off')
  }

  function encryption(): SyncEncryption {
    const saved = settings.get(SyncSettingKey.encryption)
    return !isSyncEncryption(saved) || (saved === 'on' && codeMissing) ? 'waiting' : saved
  }

  function currentStatus(): SyncStatus {
    return { ...state, mode: currentMode(), encryption: encryption(), asked: settings.get(SyncSettingKey.encryptAsked) === true, changing: changes > 0 }
  }

  async function makeKey(code: string): Promise<SyncKey> {
    const key = keys.get(code) ?? await deriveSyncKey(code)
    keys.set(code, key)
    return key
  }

  async function keyOf(code: string | undefined): Promise<SyncKey | undefined> {
    return code === undefined ? undefined : makeKey(code)
  }

  /** Turning encryption off is not told: the device then syncs readable files already. */
  function noteUnfinished({ unfinished }: Saved): void {
    state.unfinished = unfinished !== undefined && unfinished !== 'off'
  }

  /** What is saved, with the setting put right when the app ended between saving the two. */
  async function load(): Promise<Saved> {
    const saved = parseSaved(await codeStore.get())
    noteUnfinished(saved)
    if (saved.unfinished) {
      setEncryption(saved.unfinished === 'off' ? 'off' : 'on')
    }
    codeMissing = settings.get(SyncSettingKey.encryption) === 'on' && saved.code === undefined
    return saved
  }

  async function store(saved: Saved): Promise<void> {
    await codeStore.set(JSON.stringify(saved))
    noteUnfinished(saved)
  }

  /** The sync place the running piece of work began with, and the one synced with last. */
  let began = { place: '', last: '' }

  /** Throws when the place was changed since. What was decided holds for one place only; at another one, files could be deleted unread. */
  function checkPlace(): void {
    if (syncPlace(currentMode(), read) !== began.place || read(SyncSettingKey.place) !== began.last) {
      throw new Error('The sync place was changed. Sync again.')
    }
  }

  async function sync(runOptions: SyncRunOptions): Promise<SyncResult | undefined> {
    checkPlace()
    const running = options.sync({ ...runOptions, deviceName: options.deviceName })
    began.last = began.place
    const result = await running
    if (result) {
      const { sent, received, computers, unreadable, devices } = result
      Object.assign(state, { sent, received, computers, unreadable, devices, stoppedBy: result.stoppedBy ?? [] })
      options.announceChanges(result.changedKeys, unreadable === 0 && devices.every(({ unread }) => unread === 0))
    }
    return result
  }

  async function mustSync(runOptions: SyncRunOptions): Promise<SyncResult> {
    const result = await sync(runOptions)
    if (!result) {
      throw new Error('Set up sync first')
    }
    return result
  }

  /** Looks at the sync place without sending anything, and tells the status what a waiting device may do. */
  async function look(saved: Saved): Promise<SyncResult> {
    const [key, oldKey] = [await keyOf(saved.code), await keyOf(saved.old)]
    const result = await mustSync({ ...(key ? { key } : {}), ...(oldKey ? { oldKey } : {}), lookOnly: true })
    state.mayContinue = !result.encrypted
    state.notice = result.notice
    return result
  }

  /**
   * Makes this device wait when the sync says that it must. A change that had begun is given up then:
   * the user decides anew.
   */
  async function waitIfTold(result: SyncResult): Promise<boolean> {
    if (result.stopped !== 'code' && result.stopped !== 'notice') {
      return false
    }
    const saved = await load()
    if (saved.unfinished) {
      delete saved.unfinished
      delete saved.evenUnread
      delete saved.accepted
      await store(saved)
    }
    setEncryption('waiting')
    state.mayContinue = !result.encrypted
    state.notice = result.notice
    return true
  }

  /** Forgets that a change had begun, once everything of it has arrived. */
  async function finish(saved: Saved): Promise<void> {
    const { code, old, unfinished } = saved
    await store(unfinished === 'off' ? (old ? { old } : {}) : code ? { code } : {})
  }

  /** One sync as the state of this device asks for. */
  async function syncNow(remove?: SyncRunOptions['remove']): Promise<void> {
    if (!options.isOn()) {
      return
    }
    const saved = await load()
    checkPlace()
    if (encryption() === 'ask' || encryption() === 'waiting') {
      if (remove) {
        throw new Error(encryption() === 'ask' ? 'Choose first whether to encrypt' : 'Enter the sync code first')
      }
      const result = await look(saved)
      if (encryption() === 'ask' && result.encrypted) {
        setEncryption('waiting')
      }
      return
    }
    if (encryption() === 'on' && syncPlaceChanged(currentMode(), read)) {
      // The devices at the new place may not encrypt yet, so what they sent is taken over once.
      Object.assign(saved, { unfinished: 'on', evenUnread: true })
      delete saved.old
      delete saved.accepted
      await store(saved)
    }
    const { unfinished: kind, evenUnread = false, accepted } = saved
    const key = encryption() === 'on' ? await keyOf(saved.code) : undefined
    const oldKey = await keyOf(saved.old)
    const result = await mustSync({
      ...(key ? { key } : {}),
      ...(oldKey ? { oldKey } : {}),
      ...(kind ? { rewrite: { kind, evenUnread, ...(accepted ? { accepted } : {}) } } : {}),
      ...(remove ? { remove } : {})
    })
    if (await waitIfTold(result)) {
      if (remove) {
        throw new Error('Enter the sync code first')
      }
      return
    }
    if (remove && result.stopped) {
      throw new Error('Files of another device cannot be read, and nothing can be removed until then')
    }
    if (kind && !result.stopped && !result.deleteOnly) {
      await finish(saved)
    }
  }

  /**
   * What is saved, once a change that had begun is finished and a new sync place was synced with. Both
   * read files that a further change would delete unread.
   */
  async function settled(): Promise<Saved> {
    const saved = await load()
    if (saved.unfinished || (encryption() === 'on' && syncPlaceChanged(currentMode(), read))) {
      await syncNow()
      return load()
    }
    return saved
  }

  /** Changes how the sync place is kept. The code and that this has begun are saved before the first file is written. */
  async function rewrite(kind: SyncRewriteKind, codes: Pick<Saved, 'code' | 'old'>, evenUnread: boolean): Promise<void> {
    const saved: Saved = { ...codes, unfinished: kind, evenUnread }
    const [key, oldKey] = [await keyOf(codes.code), await keyOf(codes.old)]
    const result = await mustSync({
      ...(key ? { key } : {}),
      ...(oldKey ? { oldKey } : {}),
      rewrite: {
        kind,
        evenUnread,
        async ready(toDelete) {
          await store(evenUnread ? { ...saved, accepted: toDelete } : saved)
          setEncryption(kind === 'off' ? 'off' : 'on')
          // Whichever was chosen, the question whether to encrypt is answered.
          settings.set(SyncSettingKey.encryptAsked, true)
          codeMissing = false
        }
      }
    })
    if (!result.stopped) {
      await finish(saved)
    }
  }

  /** Runs a piece of work as the only one, with the status telling that it runs. */
  async function perform(work: () => Promise<void>): Promise<void> {
    lastAttemptAt = now()
    state.running = true
    // The message of the last sync goes as soon as a new one starts, so an error already fixed is not shown again.
    state.lastError = undefined
    state.changeError = undefined
    state.stoppedBy = []
    began = { place: syncPlace(currentMode(), read), last: read(SyncSettingKey.place) }
    options.announceStatus(currentStatus())
    try {
      await work()
    } finally {
      state.running = false
      state.lastSyncAt = now()
      running = undefined
    }
  }

  function run(): Promise<SyncStatus> {
    const current = running ??= perform(syncNow).then(() => {
      if (state.unreadable > 0) {
        state.lastError = `${state.unreadable} files of other computers could not be read yet`
      }
    }, (error: unknown) => {
      state.lastError = error instanceof Error ? error.message : String(error)
    }).then(() => options.announceStatus(currentStatus()))
    return current.then(currentStatus)
  }

  /** Runs what the user asked for once no sync runs. It fails for whoever asked, not in the status. */
  async function act(work: () => Promise<void>): Promise<SyncStatus> {
    while (running) {
      await running
    }
    const done = perform(work).finally(() => options.announceStatus(currentStatus()))
    running = done.catch(() => undefined)
    await done
    return currentStatus()
  }

  /** The same for a change of the encryption. The status tells it at once, before a running sync has ended. */
  function change(work: () => Promise<void>): Promise<SyncStatus> {
    changes++
    if (running) {
      options.announceStatus(currentStatus())
    }
    // No longer counted before the end is announced, so the question is back at once when it failed.
    return act(() => work().catch((error: unknown) => {
      state.changeError = error instanceof Error ? error.message : String(error)
      throw error
    }).finally(() => {
      changes--
    }))
  }

  return {
    status: currentStatus,
    run,
    isDue() {
      const minutes = Number(settings.get(SyncSettingKey.interval))
      return options.isOn() && (lastAttemptAt === undefined || now() - lastAttemptAt >= minutes * 60_000)
    },
    turnOn: (evenUnread) => change(async () => {
      const saved = await settled()
      const before = encryption()
      if (before === 'on' || before === 'waiting') {
        return
      }
      const result = await look(saved)
      if (result.stopped === 'code' || (before === 'ask' && result.encrypted)) {
        setEncryption('waiting')
        return
      }
      await rewrite('on', { code: newSyncCode(), ...(saved.old ? { old: saved.old } : {}) }, evenUnread)
    }),
    turnOff: (evenUnread) => change(async () => {
      const saved = await settled()
      const before = encryption()
      if (before === 'off') {
        return
      }
      const result = await look(saved)
      if (before === 'ask') {
        if (result.encrypted) {
          setEncryption('waiting')
          return
        }
        setEncryption('off')
        settings.set(SyncSettingKey.encryptAsked, true)
        await syncNow()
        return
      }
      if (before === 'waiting') {
        if (result.encrypted) {
          throw new Error('There are still encrypted files at the sync place')
        }
      } else if (await waitIfTold(result)) {
        return
      }
      const old = saved.code ?? saved.old
      await rewrite('off', old ? { old } : {}, evenUnread)
    }),
    async enterCode(text) {
      const code = readSyncCode(text)
      if (code === undefined) {
        throw new Error('A sync code has 16 letters and digits')
      }
      return change(async () => {
        await settled()
        const { notice } = await mustSync({ key: await makeKey(code), checkCode: true, lookOnly: true })
        if (notice) {
          throw new Error(notice === 'newCode' ? 'This code was replaced by a newer one' : 'Encryption was turned off on another device, so this code is no longer used')
        }
        await rewrite('join', { code }, false)
      })
    },
    newCode: (evenUnread = false) => change(async () => {
      const saved = await settled()
      const before = encryption()
      if (before === 'ask' || before === 'off') {
        throw new Error('Encryption is not turned on')
      }
      if (before === 'waiting') {
        // What the others encrypted cannot be read here, so it stays. What is readable is taken over.
        const old = saved.code ?? saved.old
        await rewrite('on', { code: newSyncCode(), ...(old ? { old } : {}) }, evenUnread)
        return
      }
      if (!await waitIfTold(await look(saved))) {
        await rewrite('newCode', { code: newSyncCode(), ...(saved.code ? { old: saved.code } : {}) }, false)
      }
    }),
    async code() {
      return settings.get(SyncSettingKey.encryption) === 'on' ? parseSaved(await codeStore.get()).code : undefined
    },
    removeDevice: (id, evenUnread) => act(() => syncNow({ id, evenUnread }))
  }
}
