import type { PromptInput } from '../../types/input.js'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import { MAX_QUEUE_SIZE } from '../queueLogic.js'
import { truncateMessage } from './QueuedMessagesList.js'
import { useState, useEffect, useRef, useContext, useLayoutEffect } from 'react'
import useInput from '../../ink/hooks/use-input.js'
import type { Key } from '../../ink/events/input-event.js'
import { loadInputHistory } from '../../agent/inputHistory.js'
import type { AgentPhase } from '../App.js'
import { type InteractionMode } from '../interactionMode.js'
import { Cursor } from './cursor/index.js'
import { processTextInputKey, type KeyEvent } from './hooks/useTextInput.js'
import { processVimKey, processVimTextChunk, createVimState, type VimState } from './hooks/useVimMode.js'
import { InputBuffer } from './hooks/useInputBuffer.js'
import { useDoublePress } from './hooks/useDoublePress.js'
import { usePasteHandler } from './hooks/usePasteHandler.js'
import { InputHistory } from './hooks/useInputHistory.js'
import { getMatches } from './commandMatches.js'
import { getArgumentMatches, type ArgumentMatches } from './argumentMatches.js'
import { computeGhostText, getSuggestedReplyGhost } from './ghost/index.js'
import { COMMAND_DESCRIPTIONS } from '../../commands.js'
import { getWorkflowCommandDescriptions } from '../../workflows/commands.js'
import { getCustomCommandDescriptions } from '../../commands/custom.js'
import { InputLine, inputWrapWidth } from './render/InputLine.js'
import { CommandDropdown } from './render/CommandDropdown.js'
import { FileDropdown } from './render/FileDropdown.js'
import { InputChrome } from './render/InputChrome.js'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import { getAtMention, searchFiles } from './fileMatcher.js'
import { readClipboardImageSync, readClipboardSync } from '../../utils/platform.js'
import type { PromptImage } from '../../types/input.js'
import { prepareImagePrompt } from './imageAttachments.js'
import { insertDroppedPath, normalizeDroppedPath } from './fileDrop.js'
import type { KeybindingsSettings } from '../../settings/types.js'
import { resolveKeybindingAction, resolveKeybindings } from './keybindings.js'
import { useThemeColors } from '../design-system/ThemeProvider.js'

// Only exact, non-mutating destinations open directly. Partial, custom and destructive
// commands still complete into an editable draft, as do Tab and mouse selection.
const DIRECT_COMMANDS = new Set(['/model', '/config', '/settings', '/help', '/sessions', '/resume', '/diff', '/ignore', '/effort', '/context', '/agents', '/cost', '/stats', '/files', '/tools',
  '/permissions', '/system', '/doctor', '/cwd', '/cd', '/ctx', '/tasks', '/catalog', '/workflows'])

interface Draft {
  cursor: Cursor
  texts: string[]
  images: PromptImage[]
}

export interface ComposerMemory {
  current?: Draft
  saved?: Draft
}

// Aggregate limits for images attached to one prompt (base64-encoded size)
const MAX_IMAGE_COUNT = 20
const MAX_TOTAL_IMAGE_SIZE = 100 * 1024 * 1024

// Convert Ink's Key (boolean flags) to KeyEvent (name-based) used by processTextInputKey/processVimKey
export function inkKeyToKeyEvent(key: Key, input: string): KeyEvent {
  let name: string | undefined
  let isSpecial = false

  if (key.upArrow)    { name = 'up';        isSpecial = true }
  else if (key.downArrow)  { name = 'down';      isSpecial = true }
  else if (key.leftArrow)  { name = 'left';      isSpecial = true }
  else if (key.rightArrow) { name = 'right';     isSpecial = true }
  else if (key.return)     { name = 'return';    isSpecial = true }
  else if (key.escape)     { name = 'escape';    isSpecial = true }
  else if (key.backspace)  { name = 'backspace'; isSpecial = true }
  else if (key.delete)     { name = 'delete';    isSpecial = true }
  else if (key.tab)        { name = 'tab';       isSpecial = true }
  else if (key.home)       { name = 'home';      isSpecial = true }
  else if (key.end)        { name = 'end';       isSpecial = true }
  else if (key.pageUp)     { name = 'pageup';    isSpecial = true }
  else if (key.pageDown)   { name = 'pagedown';  isSpecial = true }
  else if (key.ctrl && input.length === 1) {
    name = input.toLowerCase()
    isSpecial = true
  }

  return {
    name,
    ctrl:     key.ctrl,
    meta:     key.meta,
    shift:    key.shift,
    option:   key.meta,
    // raw = printable character to insert (only when not a special key and not a control combo)
    raw:      !isSpecial && !key.ctrl && !key.meta && input.length > 0 ? input : undefined,
    sequence: input,
  }
}

export { LoadingSpinner } from './render/LoadingSpinner.js'
export { getMatches } from './commandMatches.js'

/**
 * The main prompt input. Owns the text/cursor state and routes every keypress:
 * bracketed paste (long text becomes a `[Text #n]` placeholder, file drops insert
 * the path, empty pastes and Ctrl+V attach clipboard images as `[Image #n]`),
 * slash-command and @file dropdowns, history, undo/redo, optional vim mode and
 * submit. While `isLoading`, submits go to `onQueue` instead (except workflow
 * control commands) and Esc/Ctrl+C abort. Placeholders are expanded on submit.
 */
export function InputBox({
  onSubmit,
  isLoading,
  toolCallCount: _toolCallCount,
  onAbort,
  onExit,
  onLatestDiff,
  onQueue,
  memory,
  queue = [],
  onTakeQueued,
  onSearchTranscript,
  onFollowTranscript,
  phase: _phase = 'idle',
  contextPct = 0,
  onModeChange,
  sessionId,
  vimEnabled = false,
  workingDirectory,
  fuzzyFileSearch = true,
  activityAvailable = false,
  onActivityOpen,
  onAgentsOpen,
  isActive = true,
  placeholderOverride,
  keybindings,
  suggestedReply,
  onSuggestedReplyDismiss,
  onDraftChange,
  suppressSuggestions = false,
  commandMenuOpenRequest = 0,
  shortcutRequest = 0,
  commandMenuCloseRequest = 0,
  onSuggestionsOpenChange,
}: {
  onSubmit: (text: string, images?: PromptImage[]) => void
  isLoading: boolean
  toolCallCount: number
  onAbort?: () => void
  onExit?: () => void
  onLatestDiff?: () => boolean
  onQueue?: (text: string, images?: PromptImage[]) => boolean | void
  memory?: ComposerMemory
  queue?: PromptInput[]
  onTakeQueued?: (entry: PromptInput) => boolean
  onSearchTranscript?: () => void
  onFollowTranscript?: () => void
  phase?: AgentPhase
  contextPct?: number
  agentLabel?: string
  agentColor?: string
  placeholderOverride?: string
  interactionMode?: InteractionMode
  onModeChange?: () => void
  sessionId?: string
  vimEnabled?: boolean
  workingDirectory: string
  fuzzyFileSearch?: boolean
  activityAvailable?: boolean
  onActivityOpen?: () => void
  /** ← on an empty prompt opens the command center (Codex's agents shortcut); ↓ keeps opening activity. */
  onAgentsOpen?: () => void
  isActive?: boolean
  /** Optional resolved settings; omitted values retain the built-in defaults. */
  keybindings?: KeybindingsSettings
  suggestedReply?: string
  onSuggestedReplyDismiss?: () => void
  onDraftChange?: (active: boolean) => void
  suppressSuggestions?: boolean
  /** Increment to open the slash menu from an empty draft. */
  commandMenuOpenRequest?: number
  shortcutRequest?: number
  /** Increment to close the currently visible completion list. */
  commandMenuCloseRequest?: number
  onSuggestionsOpenChange?: (open: boolean) => void
}) {
  const colors = useThemeColors()
  const size = useContext(TerminalSizeContext)
  const cols = size?.columns ?? process.stdout.columns ?? 80
  const rows = size?.rows ?? process.stdout.rows ?? 24
  const inset = cols >= 36 ? 3 : 1
  const contentCols = cols - inset * 2
  const inputCols = contentCols - 3 // prompt marker plus two spaces
  // Same wrap as InputLine draws (+1: Cursor.fromText reserves a cell), so ↑/↓ reach history only from the first/last drawn line.
  const cursorCols = inputWrapWidth(inputCols) + 1
  const [cursor, setCursor] = useState(() => memory?.current?.cursor ?? Cursor.fromText('', cursorCols))
  const [pastedTexts, setPastedTexts] = useState<string[]>(memory?.current?.texts ?? [])
  const [pastedImages, setPastedImages] = useState<PromptImage[]>(memory?.current?.images ?? [])
  const [saved, setSaved] = useState<Draft | undefined>(memory?.saved)
  const [queueSelection, setQueueSelection] = useState<PromptInput>()
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [queueFull, setQueueFull] = useState(false)
  useLayoutEffect(() => {
    if (memory) {
      memory.current = { cursor, texts: pastedTexts, images: pastedImages }
      memory.saved = saved
    }
  }, [memory, cursor, pastedTexts, pastedImages, saved])
  useEffect(() => {
    setCursor(old => old.measuredText.columns === cursorCols - 1 ? old : Cursor.fromText(old.text, cursorCols, old.offset))
  }, [cursorCols])
  useEffect(() => {
    if (queue.length < MAX_QUEUE_SIZE) setQueueFull(false)
    if (queueSelection && !queue.includes(queueSelection)) setQueueSelection(undefined)
  }, [queue, queueSelection])
  const [imageNotice, setImageNotice] = useState<string | null>(null)
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false)
  const [argumentSelectedIdx, setArgumentSelectedIdx] = useState(0)
  const [argumentSuggestionSelected, setArgumentSuggestionSelected] = useState(false)
  const [argumentCompletion, setArgumentCompletion] = useState<ArgumentMatches | null>(null)
  const [argumentCompletionWorkspace, setArgumentCompletionWorkspace] = useState(workingDirectory)
  const [vimState, setVimState] = useState<VimState>(createVimState)
  const [fileMatches, setFileMatches] = useState<string[]>([])
  const [fileSelectedIdx, setFileSelectedIdx] = useState(0)
  const [fileSearchComplete, setFileSearchComplete] = useState(true)

  const historyRef = useRef(new InputHistory())
  /** Recalls the next history entry. As in Claude Code, ↑ lands on its first line and ↓ on its last, so pressing the same arrow again keeps walking history instead of moving through the entry's lines. */
  const recallHistory = (direction: 'historyUp' | 'historyDown', draft: string) => {
    const entry = direction === 'historyUp' ? historyRef.current.up(draft) : historyRef.current.down()
    if (entry !== undefined) updateCursor(Cursor.fromText(entry, cursorCols, direction === 'historyUp' ? 0 : entry.length))
  }
  const bufferRef = useRef(new InputBuffer())
  const fileSearchRequestRef = useRef(0)
  const argumentSearchRequestRef = useRef(0)
  useEffect(() => {
    onDraftChange?.(cursor.text.length > 0)
  }, [cursor.text, onDraftChange])

  const resolveArgumentCompletion = (text: string, offset: number) => {
    const requestId = ++argumentSearchRequestRef.current
    setArgumentCompletionWorkspace(workingDirectory)
    const result = getArgumentMatches(text, offset, workingDirectory)
    setArgumentSelectedIdx(0)
    setArgumentSuggestionSelected(false)
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      setArgumentCompletion(null)
      void (result as Promise<ArgumentMatches | null>).then(completion => {
        if (requestId !== argumentSearchRequestRef.current) return
        setArgumentCompletion(completion)
      }).catch(() => {
        if (requestId !== argumentSearchRequestRef.current) return
        setArgumentCompletion(null)
      })
    } else {
      setArgumentCompletion(result as ArgumentMatches | null)
    }
  }

  useEffect(() => {
    resolveArgumentCompletion(cursor.text, cursor.offset)
    // A workspace change must not leave local IDs from the previous workspace in the dropdown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workingDirectory])

  const updateCursor = (next: Cursor) => {
    if (!cursor.equals(next)) {
      setSuggestionsDismissed(false)
      fileSearchRequestRef.current++
      setFileMatches([])
      setFileSelectedIdx(0)
      setFileSearchComplete(false)
      resolveArgumentCompletion(next.text, next.offset)
    }
    setImageNotice(null)
    if (next.text.length > 0) onSuggestedReplyDismiss?.()
    setCursor(next)
  }

  const ctrlCDouble = useDoublePress({
    timeout: 800,
    onDoublePress: () => {
      onExit?.()
      if (!onExit) process.exit(0)
    },
  })

  const escDouble = useDoublePress({
    timeout: 800,
    onDoublePress: () => {
      updateCursor(Cursor.fromText('', cursorCols))
      setPastedTexts([])
      setPastedImages([])
      setSelectedIdx(0)
      historyRef.current.reset()
    },
  })

  useEffect(() => {
    loadInputHistory().then((entries) => historyRef.current.setHistory(entries))
  }, [sessionId])

  useEffect(() => {
    bufferRef.current.push(cursor.text, cursor.offset)
  }, [cursor])

  useEffect(() => {
    const requestId = ++fileSearchRequestRef.current
    const mention = getAtMention(cursor.text, cursor.offset)
    if (!mention) {
      setFileMatches([])
      setFileSelectedIdx(0)
      setFileSearchComplete(true)
      return
    }

    setFileSearchComplete(false)
    const timer = setTimeout(() => {
      void searchFiles(mention.query, workingDirectory, 8, fuzzyFileSearch).then((results) => {
        if (requestId !== fileSearchRequestRef.current) return
        setFileMatches(results)
      }).catch(() => {
        if (requestId !== fileSearchRequestRef.current) return
        setFileMatches([])
      }).finally(() => {
        if (requestId !== fileSearchRequestRef.current) return
        setFileSelectedIdx(0)
        setFileSearchComplete(true)
      })
    }, 100)
    return () => clearTimeout(timer)
  }, [cursor.text, cursor.offset, fuzzyFileSearch, workingDirectory])

  // usePasteHandler owns the block-vs-inline rule; these two say what to do
  // with each kind. The threshold lives there — don't restate it here.
  const { handlePaste } = usePasteHandler({
    onPasteBlock: (text: string) => {
      // Stored out of band and given a [Text #n] placeholder — expanded on submit
      const idx = pastedTexts.length
      setPastedTexts((prev) => [...prev, text.replace(/\r\n/g, '\n')])
      updateCursor(cursor.insert(`[Text #${idx + 1}]`))
      setSelectedIdx(0)
      historyRef.current.reset()
    },
    onPasteInline: (text: string) => {
      updateCursor(cursor.insert(text.replace(/\r\n?/g, '\n')))
      setSelectedIdx(0)
      historyRef.current.reset()
    },
  })

  // Expand [Text #n] placeholders back to real pasted content
  const expandPastedTexts = (text: string): string => {
    if (pastedTexts.length === 0) return text
    return text.replace(/\[Text #(\d+)\]/g, (_match, n) => {
      const idx = parseInt(n, 10) - 1
      return pastedTexts[idx] ?? _match
    })
  }

  const prepareSubmittedPrompt = (text: string) => prepareImagePrompt(expandPastedTexts(text), pastedImages)

  const insertImage = (image: PromptImage) => {
    if (pastedImages.length >= MAX_IMAGE_COUNT) {
      setImageNotice(`Image not attached: limit is ${MAX_IMAGE_COUNT} images per message.`)
      return
    }
    const currentSize = pastedImages.reduce((sum, img) => sum + img.data.length, 0)
    if (currentSize + image.data.length > MAX_TOTAL_IMAGE_SIZE) {
      const mb = (bytes: number) => Math.ceil(bytes / (1024 * 1024))
      setImageNotice(`Image not attached: images would exceed ${mb(MAX_TOTAL_IMAGE_SIZE)}MB (${mb(currentSize)}MB attached, this one ${mb(image.data.length)}MB).`)
      return
    }
    const idx = pastedImages.length
    setPastedImages((prev) => [...prev, image])
    updateCursor(cursor.insert(`[Image #${idx + 1}]`))
    setSelectedIdx(0)
    historyRef.current.reset()
  }

  const insertDroppedFile = (droppedPath: string) => {
    const inserted = insertDroppedPath(cursor.text, cursor.offset, droppedPath)
    updateCursor(Cursor.fromText(inserted.text, cursorCols, inserted.offset))
    setSelectedIdx(0)
    historyRef.current.reset()
  }

  const matches = getMatches(cursor.text)
  const allowSuggestions = isActive && !suppressSuggestions && !suggestionsDismissed
  const showDropdown = allowSuggestions && matches.length > 0
  const showArgumentDropdown = allowSuggestions && !showDropdown && argumentCompletionWorkspace === workingDirectory && (argumentCompletion?.values.length ?? 0) > 0
  const activeMention = getAtMention(cursor.text, cursor.offset)
  const showFileDropdown = allowSuggestions && activeMention !== null && !showDropdown
  const replyGhost = getSuggestedReplyGhost(cursor.text, suggestedReply)
  const ghost = replyGhost ?? computeGhostText(cursor.text, cursor.offset)
  const resolvedKeybindings = resolveKeybindings(keybindings)
  const showShortcuts = isActive && !isLoading && !suppressSuggestions && shortcutsOpen && !cursor.text
  const suggestionsOpen = !queueSelection && (showShortcuts || showDropdown || showArgumentDropdown || showFileDropdown)
  const lastShortcutRequest = useRef(shortcutRequest)
  const commandMenuOpenRef = useRef(commandMenuOpenRequest)
  const commandMenuCloseRef = useRef(commandMenuCloseRequest)

  useEffect(() => {
    if (lastShortcutRequest.current === shortcutRequest) return
    lastShortcutRequest.current = shortcutRequest
    if (isActive && !isLoading && !queueSelection && !cursor.text && !suppressSuggestions) setShortcutsOpen(true)
  }, [shortcutRequest, isActive, isLoading, queueSelection, cursor.text, suppressSuggestions])

  const closeSuggestions = () => {
    setShortcutsOpen(false)
    if (cursor.text === '/') updateCursor(Cursor.fromText('', cursorCols))
    setSuggestionsDismissed(true)
  }

  useEffect(() => {
    if (commandMenuOpenRequest === commandMenuOpenRef.current) return
    commandMenuOpenRef.current = commandMenuOpenRequest
    if (!isActive || suppressSuggestions || queueSelection) return
    if (cursor.text === '') {
      updateCursor(Cursor.fromText('/', cursorCols, 1))
      setSelectedIdx(0)
      historyRef.current.reset()
    } else if (matches.length > 0) {
      setSuggestionsDismissed(false)
    }
  })

  useEffect(() => {
    if (commandMenuCloseRequest === commandMenuCloseRef.current) return
    commandMenuCloseRef.current = commandMenuCloseRequest
    if (suggestionsOpen) closeSuggestions()
  })

  useLayoutEffect(() => {
    onSuggestionsOpenChange?.(suggestionsOpen)
    return () => {
      if (suggestionsOpen) onSuggestionsOpenChange?.(false)
    }
  }, [onSuggestionsOpenChange, suggestionsOpen])

  const acceptReply = () => {
    if (suggestedReply) updateCursor(Cursor.fromText(suggestedReply, cursorCols, suggestedReply.length))
  }

  const acceptFile = (chosen: string) => {
    if (!activeMention) return
    const before = cursor.text.slice(0, activeMention.atStart)
    const after = cursor.text.slice(activeMention.atEnd)
    const inserted = `@${chosen} `
    updateCursor(Cursor.fromText(before + inserted + after, cursorCols, before.length + inserted.length))
  }

  const acceptArgument = (chosen: string) => {
    if (!argumentCompletion) return
    const before = cursor.text.slice(0, argumentCompletion.replaceStart)
    const after = cursor.text.slice(argumentCompletion.replaceEnd)
    const suffix = after.length > 0 && /^\s/.test(after) ? '' : ' '
    const inserted = `${chosen}${suffix}`
    updateCursor(Cursor.fromText(before + inserted + after, cursorCols, before.length + inserted.length))
    historyRef.current.reset()
  }

  const acceptCommand = (chosen: string) => {
    const text = `${chosen} `
    updateCursor(Cursor.fromText(text, cursorCols, text.length))
    setSelectedIdx(0)
    historyRef.current.reset()
  }

  const submitPrompt = (text: string, images: PromptImage[] = []) => {
    // A modal can unmount the composer before the layout effect sees its new empty state.
    if (memory) memory.current = undefined
    onDraftChange?.(false)
    if (images.length > 0) onSubmit(text, images)
    else onSubmit(text)
  }

  const submitOrQueueWhileLoading = (value: string, images: PromptImage[] = []) => {
    const text = value.trim()
    if (!text) return
    if (/^\/workflows(?:\s|$)|^\/workflow\s+(?:pause|resume|stop)\b|^\/browser(?:\s|$)/.test(text)) submitPrompt(text, images)
    else if (!onQueue || (images.length > 0 ? onQueue(text, images) : onQueue(text)) === false) {
      setQueueFull(true)
      return false
    }
    return true
  }

  const restoreDraft = (draft?: Draft) => {
    bufferRef.current = new InputBuffer()
    historyRef.current.reset()
    setSelectedIdx(0)
    setQueueFull(false)
    setPastedImages(draft?.images ?? [])
    setPastedTexts(draft?.texts ?? [])
    updateCursor(Cursor.fromText(draft?.cursor.text ?? '', cursorCols, draft?.cursor.offset ?? 0))
  }

  useInput((input: string, key: Key) => {
    if (queueSelection) {
      if (key.isPasted) return
      const index = queue.indexOf(queueSelection)
      if (index < 0 || key.escape) { setQueueSelection(undefined); return }
      if (key.upArrow || key.downArrow) {
        setQueueSelection(queue[(index + (key.upArrow ? -1 : 1) + queue.length) % queue.length])
        return
      }
      if (key.ctrl && input === 'c') { setQueueSelection(undefined); return }
      if (key.return || key.delete) {
        if (key.return && saved && cursor.text) {
          setImageNotice('A draft is already saved. Send or clear the current draft first.')
          return
        }
        if (onTakeQueued?.(queueSelection) && key.return) {
          if (cursor.text) setSaved({ cursor, texts: pastedTexts, images: pastedImages })
          const { text, images } = queueSelection
          restoreDraft({ cursor: Cursor.fromText(text, cursorCols, text.length), texts: [], images: images ?? [] })
        }
        setQueueSelection(undefined)
      }
      return
    }
    if (shortcutsOpen) {
      setShortcutsOpen(false)
      if (key.escape || key.return || (key.ctrl && input === 'c') || (!key.isPasted && input === '?')) return
    }
    // Bracketed paste from terminal (Ctrl+Shift+V or middle-click)
    if (key.isPasted) {
      const droppedPath = normalizeDroppedPath(input)
      if (droppedPath) insertDroppedFile(droppedPath)
      else if (input.length > 0) handlePaste(input)
      else {
        const image = readClipboardImageSync()
        if (image) insertImage(image)
      }
      return
    }
    const keyEvent = inkKeyToKeyEvent(key, input)
    const action = resolveKeybindingAction(keyEvent, resolvedKeybindings)

    if (!action && input === '?' && !key.ctrl && !key.meta && !cursor.text && !isLoading && !suppressSuggestions && !vimEnabled) {
      setShortcutsOpen(true)
      return
    }
    if (action === 'exit' && input === 'd' && key.ctrl && onLatestDiff) {
      if (!suppressSuggestions && !onLatestDiff()) setImageNotice('No file edits in this chat. Use /diff for Git changes.')
      return
    }
    if (action === 'exit' && !suppressSuggestions && !isLoading && !cursor.text && !saved && !queue.length && !pastedImages.length) {
      onExit?.()
      return
    }
    if (action === 'manageQueue') {
      if (queue.length) setQueueSelection(queue[0])
      else setImageNotice('Queue is empty.')
      return
    }
    if (action === 'swapDraft') {
      setSaved(cursor.text ? { cursor, texts: pastedTexts, images: pastedImages } : undefined)
      restoreDraft(saved)
      return
    }
    if (action === 'searchTranscript') { onSearchTranscript?.(); return }
    if (action === 'followTranscript') { onFollowTranscript?.(); return }
    if (action === 'cycleMode' || input === '\x1b[Z') {
      onModeChange?.()
      return
    }
    // Plain ← must still mean "cursor left", so a remapped arrow never turns into navigation.
    if (onAgentsOpen && key.leftArrow && action === 'cursorLeft' && cursor.text.length === 0 && !showDropdown && !showFileDropdown) {
      onAgentsOpen()
      return
    }
    if (activityAvailable && cursor.text.length === 0 && !showDropdown && !showFileDropdown && (key.downArrow || (key.leftArrow && !onAgentsOpen))) {
      onActivityOpen?.()
      return
    }
    if (input.startsWith('\x1b')) return
    if (input.length === 1 && input.charCodeAt(0) < 32 && !key.ctrl) return

    // Reset double-press states on any other key
    if (!(key.ctrl && input === 'c')) ctrlCDouble.reset()
    if (!key.escape) escDouble.reset()

    if (key.escape && suggestionsOpen) {
      closeSuggestions()
      return
    }

    if (action === 'abort' && isLoading) {
      onAbort?.()
      return
    }
    if (key.ctrl && input === 'c') {
      if (isLoading) { onAbort?.(); return }
      ctrlCDouble.trigger()
      return
    }

    // Let the focused scroll box handle page navigation.
    if (key.pageUp || key.pageDown) {
      return
    }

    if (key.ctrl && input === 'v') {
      try {
        const image = readClipboardImageSync()
        if (image) insertImage(image)
        else {
          const text = readClipboardSync()
          if (text) handlePaste(text)
        }
      } catch {}
      return
    }

    if (key.ctrl && input === 'z') {
      const entry = key.shift ? bufferRef.current.redo() : bufferRef.current.undo()
      if (entry) updateCursor(Cursor.fromText(entry.text, cursorCols, entry.cursorOffset))
      return
    }

    if (action === 'cancel' || key.escape) {
      if (isLoading) {
        onAbort?.()
        return
      }
      if (!vimEnabled && cursor.text.length > 0) {
        escDouble.trigger()
        return
      }
    }

    // Argument placeholders are display-only, so they never get accepted by
    // Tab/right-arrow or inserted into the input buffer.

    if (showFileDropdown && fileMatches.length > 0 && (key.upArrow || key.downArrow)) {
      setFileSelectedIdx((i) =>
        key.upArrow
          ? (i - 1 + fileMatches.length) % fileMatches.length
          : (i + 1) % fileMatches.length,
      )
      return
    }

    // Tab only fills the input with the suggestion; Enter sends it, so it can be edited first.
    if (replyGhost && action === 'acceptCompletion') {
      acceptReply()
      return
    }

    if (showFileDropdown && fileMatches.length > 0 && (action === 'acceptCompletion' || (key.return && !key.ctrl && !key.shift))) {
      const chosen = fileMatches[fileSelectedIdx]
      if (chosen) acceptFile(chosen)
      return
    }

    if (showArgumentDropdown && argumentCompletion && (key.upArrow || key.downArrow)) {
      setArgumentSelectedIdx(index => key.upArrow
        ? (index - 1 + argumentCompletion.values.length) % argumentCompletion.values.length
        : (index + 1) % argumentCompletion.values.length)
      setArgumentSuggestionSelected(true)
      return
    }

    const hasArgumentPrefix = argumentCompletion !== null && argumentCompletion.replaceStart < argumentCompletion.replaceEnd
    if (showArgumentDropdown && argumentCompletion && (action === 'acceptCompletion' ||
      (key.return && !key.ctrl && !key.shift && (hasArgumentPrefix || argumentSuggestionSelected)))) {
      const chosen = argumentCompletion.values[argumentSelectedIdx]
      if (chosen) acceptArgument(chosen)
      return
    }

    if (showDropdown && (key.upArrow || key.downArrow)) {
      setSelectedIdx((i) => key.upArrow ? (i - 1 + matches.length) % matches.length : (i + 1) % matches.length)
      return
    }

    if (showDropdown && (action === 'acceptCompletion' || action === 'submit')) {
      const chosen = matches[selectedIdx]
      const open = action === 'submit' && !isLoading && chosen === cursor.text && DIRECT_COMMANDS.has(chosen)
      if (!open) {
        if (chosen) acceptCommand(chosen)
        return
      }
    }

    if (isLoading && action === 'submit') {
      const submitted = prepareSubmittedPrompt(cursor.text)
      if (submitted.text.trim()) {
        if (!submitOrQueueWhileLoading(submitted.text, submitted.images)) return
        updateCursor(Cursor.fromText('', cursorCols))
        setPastedTexts([])
        setPastedImages([])
      }
      return
    }

    if (vimEnabled) {
      if (input.length > 1 && !key.ctrl && !key.meta) {
        const chunk = processVimTextChunk(cursor, input, vimState)
        updateCursor(chunk.cursor)
        setVimState(chunk.state)
        setSelectedIdx(0)
        historyRef.current.reset()
        if (chunk.action === 'submit') {
          const submitted = prepareSubmittedPrompt(chunk.cursor.text)
          if (isLoading) {
            if (submitted.text.trim() && !submitOrQueueWhileLoading(submitted.text, submitted.images)) return
          } else {
            submitPrompt(submitted.text, submitted.images)
          }
          updateCursor(Cursor.fromText('', cursorCols))
          setPastedTexts([])
          setPastedImages([])
          setVimState(createVimState)
        } else if (chunk.action) {
          recallHistory(chunk.action, chunk.cursor.text)
        }
        return
      }

      const vim = processVimKey(cursor, keyEvent, vimState)
      if (vim.nextState) setVimState(vim.nextState)
      if (vim.type === 'modeChange') {
        updateCursor(vim.cursor)
        return
      }
      if (vim.type === 'cursor') {
        updateCursor(vim.cursor)
        return
      }
      if (vim.type === 'action') {
        if (vim.action === 'submit') {
          const full = cursor.text
          const submitted = prepareSubmittedPrompt(full)
          if (isLoading) {
            if (submitted.text.trim() && !submitOrQueueWhileLoading(submitted.text, submitted.images)) return
          } else {
            submitPrompt(submitted.text, submitted.images)
          }
          updateCursor(Cursor.fromText('', cursorCols))
          setPastedTexts([])
          setPastedImages([])
          historyRef.current.reset()
          setVimState(createVimState)
          return
        }
        recallHistory(vim.action, cursor.text)
        return
      }
      if (vim.type === 'noop' && vimState.mode === 'normal') return
    }

    const result = processTextInputKey(cursor, keyEvent, { multiline: true, keybindings })
    if (result.type === 'cursor') {
      // Only an edit ends history navigation; walking through a recalled entry's lines must not.
      if (result.cursor.text !== cursor.text) historyRef.current.reset()
      updateCursor(result.cursor)
      setSelectedIdx(0)
      return
    }

    if (result.action === 'submit') {
      const submitted = prepareSubmittedPrompt(cursor.text)
      if (isLoading) {
        if (submitted.text.trim() && !submitOrQueueWhileLoading(submitted.text, submitted.images)) return
      } else {
        submitPrompt(submitted.text, submitted.images)
      }
      updateCursor(Cursor.fromText('', cursorCols))
      setPastedTexts([])
      setPastedImages([])
      setSelectedIdx(0)
      historyRef.current.reset()
      return
    }

    if (result.action === 'historyUp' || result.action === 'historyDown') {
      recallHistory(result.action, cursor.text)
    }
  }, { isActive })

  const hasExclamation = cursor.text.trimStart().startsWith('!')
  const placeholder = placeholderOverride ?? (contextPct >= 90 ? 'Context almost full. Try /compact' : 'Ask DeepSeek')

  const dropdown = showShortcuts
    ? <ShortcutHelp latestDiff={Boolean(onLatestDiff)} bindings={resolvedKeybindings} rows={rows} columns={contentCols} chats={Boolean(onAgentsOpen)} />
    : showArgumentDropdown && argumentCompletion
    ? <CommandDropdown
        matches={argumentCompletion.values}
        selectedIdx={argumentSelectedIdx}
        columns={contentCols}
        rows={rows}
        onSelect={acceptArgument}
      />
    : showDropdown
    ? <CommandDropdown
        matches={matches}
        selectedIdx={selectedIdx}
        columns={contentCols}
        rows={rows}
        descriptions={{ ...getCustomCommandDescriptions(), ...getWorkflowCommandDescriptions(), ...COMMAND_DESCRIPTIONS }}
        onSelect={acceptCommand}
      />
    : showFileDropdown
      ? <FileDropdown
          files={fileMatches}
          selectedIdx={fileSelectedIdx}
          columns={contentCols}
          rows={rows}
          searching={!fileSearchComplete}
          onSelect={acceptFile}
        />
      : null

  return (
    <Box flexDirection="column">
      {!queueSelection && !matches.length && /^\/[^\s/]+$/.test(cursor.text) && cursor.offset === cursor.text.length && resolvedKeybindings.killToStart[0] &&
        <Text color={colors.textDim} wrap="truncate-end"> No matches · {resolvedKeybindings.killToStart[0]} clear</Text>}
      {queueSelection && <Box flexDirection="column" paddingX={1}>
        <Text color={colors.primary} wrap="truncate-end">› {queue.indexOf(queueSelection) + 1}/{queue.length} {truncateMessage(queueSelection.text.replace(/\s+/g, ' '))}</Text>
        <Text color={colors.textDim} wrap="truncate-end">↑↓ · Enter edit · Del remove · Esc</Text>
      </Box>}
      {!queueSelection && queue.length > 0 && <Text color={queueFull ? colors.warning : colors.textDim} wrap="truncate-end">
        {queueFull ? ' Queue full · Draft kept' : ' Queued ' + queue.length + '/' + MAX_QUEUE_SIZE} · {resolvedKeybindings.manageQueue[0]} edit
      </Text>}
      {saved && <Text color={colors.textDim}> Draft saved · {resolvedKeybindings.swapDraft[0]} swap</Text>}
      <InputChrome
        inset={inset}
        hasExclamation={hasExclamation}
        suggestions={suggestionsOpen ? dropdown : null}
      >
        <InputLine
          cursor={cursor}
          maxVisibleLines={Math.max(1, Math.min(10, rows - (suggestionsOpen ? 18 : 9)))}
          columns={inputCols}
          placeholder={placeholder}
          ghostText={ghost?.text}
          suggestionKey={replyGhost ? resolvedKeybindings.acceptCompletion[0] : undefined}
          showCursor={isActive}
          onAcceptSuggestion={isActive && !queueSelection && replyGhost ? acceptReply : undefined}
        />
      </InputChrome>
      {isActive && (ctrlCDouble.armed || escDouble.armed || imageNotice) && (
        <Box paddingX={inset} flexDirection="column">
          {ctrlCDouble.armed && <Text color={colors.warning} wrap="truncate-end">Press Ctrl+C again to exit</Text>}
          {escDouble.armed && <Text color={colors.warning} wrap="truncate-end">Press Esc again to clear input</Text>}
          {imageNotice && <Text color={colors.warning} wrap="truncate-end">{imageNotice}</Text>}
        </Box>
      )}
    </Box>
  )
}


/** A short, local reference. Use the same bindings as the editor, including remaps. */
function ShortcutHelp({ bindings, rows, columns, chats, latestDiff }: {
  latestDiff: boolean
  bindings: ReturnType<typeof resolveKeybindings>; rows: number; columns: number; chats: boolean
}) {
  const colors = useThemeColors()
  const shortcuts = [
    ['/', 'Commands'], ['@', 'Add a file'],
    [bindings.cycleMode[0], 'Change mode'], [bindings.insertNewline[0], 'New line'],
    [bindings.swapDraft[0], 'Swap draft'], [bindings.manageQueue[0], 'Edit queue'],
    [bindings.searchTranscript[0], 'Search chat'], [bindings.abort[0], 'Stop'],
    [chats ? '←' : undefined, 'Chats'], [bindings.exit[0], latestDiff && bindings.exit[0] === 'ctrl+d' ? 'Latest edit' : 'Exit when empty'],
  ].filter(([key]) => key)
  const count = columns >= 48 ? 2 : 1
  const visible = Math.max(1, Math.min(Math.ceil(shortcuts.length / count), rows - 11))
  return <Box flexDirection="column">
    <Text color={colors.primary} bold wrap="truncate-end">Shortcuts · Esc close</Text>
    {Array.from({ length: visible }, (_, i) => (
      <Box key={i}>
        {shortcuts.slice(i * count, (i + 1) * count).map(([key, label]) => (
          <Box key={label} width={Math.floor(columns / count)}>
            <Text color={colors.textDim} wrap="truncate-end"><Text color={colors.text}>{key}</Text>  {label}</Text>
          </Box>
        ))}
      </Box>
    ))}
  </Box>
}
