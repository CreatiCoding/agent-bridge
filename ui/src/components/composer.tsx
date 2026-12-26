// Where the person writes. On a PC and an iPad Enter sends (Shift+Enter for a new line); on a phone Enter is a new
// line and the button sends. ↑ in an empty box brings back what this session was sent before (from its conversation,
// so the same on every device). Pictures can be picked, pasted (Ctrl+V in the box, or "클립보드에서 붙여넣기" under
// the picture button, which is the only way on a phone) or dropped (8 at most). A line starting with / offers the session's skills and commands.
// With 음성 입력 on (설정 → 음성), a microphone button turns 음성 모드 on: the box gives way to a panel that keeps
// listening and gathers what is said, sent with one press (components/voice-mode.tsx); on a PC a key does the same.
// The pencil beside it opens 그림판 (components/draw-pad.tsx): what is drawn goes as a picture.
import { SlotSections } from './slot-parts'
import { forwardRef, Fragment, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { get } from '../lib/api'
import { shrinkImage } from '../lib/image'
import { isVideo, uploadable, uploadVideo, UPLOADS, type SentVideo } from '../lib/video'
import { getDraft, setDraft } from '../lib/local'
import { isIPad } from '../lib/safari'
import type { Session } from '../lib/types'
import { canPreview, getVoiceDevice, isVoiceKey, joinWords, KEY_LABEL, LiveListen, LivePreview, micError, useVoicePrefs } from '../lib/voice'
import { inPane, splitHost, useSplitVoice } from '../lib/split'
import { Button, Icon, IconButton, NO_AUTOFILL, useMedia } from '../kit'
import { VoiceMode, type VoiceDraft } from './voice-mode'
import { DrawPad, padOpenFor } from './draw-pad'
import { openMenu, toast } from '../kit/overlay'
import { featureOn } from '../lib/features'
import { dispatch } from '../lib/actions'
import { registerComposer } from '../lib/builtin-actions'
import { resolve, type SlotItem } from '../lib/slots'
import { SlotContext, SlotRender, useSlots } from '../lib/slot-view'
import { swipeBegin, swipeMove, type Swipe } from '../lib/composer-swipe'
import { slashGhost, slashPick, slashRows, type SlashSkill } from '../lib/slash'
import type { IconName } from '../kit'

type Skill = SlashSkill

// The pictures in a paste: some browsers put them only in items, not in files.
const pastedImages = (d: DataTransfer) => {
  const files = [...d.files].filter((f) => f.type.startsWith('image/'))
  if (files.length) return files
  return [...d.items].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter((f): f is File => !!f)
}
const IPAD = isIPad()
const canReadClipboard = typeof navigator !== 'undefined' && !!navigator.clipboard?.read

export interface ComposerHandle {
  setText: (text: string) => void
  focus: () => void
  /** Empties the box if it still holds `text` (a send that failed but reached the server, REQ-F-580); true if it did. */
  clearIfSent: (text: string) => boolean
}

export type { SentVideo }

/** composer.actions' context and commands (§7.1); also what a shortcut gets while the box has the focus. */
export interface ComposerCtx {
  sid: string
  text: string
  attachments: { kind: 'image' | 'video' | 'file'; name: string; pct?: number }[]
  sending: boolean
  busy: boolean
  disabled: boolean
  setText: (text: string) => void
  addAttachment: (file: File) => void
  clear: () => void
  focus: () => void
}
/** An item of composer.actions: the box's own (builtin) or added, with what it is folded into on a narrow screen. */
interface Action {
  id: string
  builtin?: boolean
  extId?: string
  render: () => ReactNode
  menu?: { label: string; icon?: IconName; enabled?: (ctx: ComposerCtx) => boolean; run: (ctx: ComposerCtx) => void }
}

export const Composer = forwardRef<ComposerHandle, { session: Session; history: string[]; disabled?: string; busy: boolean; onSend: (text: string, images: { data: string; name: string }[], videos?: SentVideo[]) => Promise<boolean>; onDraft?: (shown: string) => VoiceDraft; onStop: () => void; tools?: ReactNode; answers?: { key: string; text: string }[] }>(function Composer({ session, history, disabled, busy, onSend, onDraft, onStop, tools, answers }, ref) {
  const [text, setText] = useState(() => getDraft(session.id))
  const [images, setImages] = useState<{ data: string; name: string }[]>([])
  // Videos go up as they are when the message is sent (REQ-F-761); pct is how far that has got.
  const [videos, setVideos] = useState<{ file: File; pct: number | null }[]>([])
  const [sending, setSending] = useState(false)
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const [pick, setPick] = useState(0)
  const box = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const recall = useRef<number | null>(null)
  const recalling = useRef<string[]>([])
  const lastSent = useRef<{ text: string; at: number } | null>(null)
  const mouse = useMedia('(pointer: fine)')
  // An iPad sends on Enter as a PC does (its keyboard has Shift for a new line); a phone's Enter stays a new line.
  const enterSends = mouse || IPAD

  useImperativeHandle(ref, () => ({
    setText: (t) => {
      setText(t)
      requestAnimationFrame(() => box.current?.focus())
    },
    focus: () => box.current?.focus(),
    clearIfSent: (t) => {
      if (!t || text.trim() !== t || submitting.current) return false
      lastSent.current = { text: t, at: Date.now() }
      setText('')
      setImages([])
      setVideos([])
      setDraft(session.id, '')
      recall.current = null
      return true
    },
  }))

  // Each session keeps its own draft.
  useEffect(() => {
    setText(getDraft(session.id))
    setImages([])
    setVideos([])
    setSkills(null)
  }, [session.id])
  useEffect(() => {
    const t = setTimeout(() => setDraft(session.id, text), 300)
    return () => clearTimeout(t)
  }, [session.id, text])
  // A box turned off (the Mac gone for a few seconds while its agent restarts) loses the cursor; it is put back
  // when the box comes on again, if it had it and nothing else took it meanwhile. Read during render: by the
  // time an effect runs the browser has already moved focus away.
  const offFocused = useRef(false)
  const wasOff = useRef(false)
  if (disabled && !wasOff.current) offFocused.current = typeof document !== 'undefined' && document.activeElement === box.current && !!box.current
  useEffect(() => {
    wasOff.current = !!disabled
    if (disabled || !offFocused.current) return
    offFocused.current = false
    const el = box.current
    const now = document.activeElement
    if (el && (!now || now === document.body)) el.focus()
  }, [disabled])
  // The box grows with what is written, up to as many whole lines as fit in 30% of the window (then it scrolls).
  // Whole lines, so the last visible one is never cut in half. Counted again when the window changes size.
  const [winH, setWinH] = useState(() => window.innerHeight)
  useEffect(() => {
    const onResize = () => setWinH(window.innerHeight)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const cs = getComputedStyle(el)
    const line = parseFloat(cs.lineHeight) || 24
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
    const lines = Math.max(1, Math.floor((winH * 0.3 - pad) / line))
    el.style.maxHeight = `${Math.ceil(lines * line + pad)}px`
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text, winH])

  const slash = /^\/([\w:-]*)$/.exec(text)
  useEffect(() => {
    if (!slash || skills) return
    get<{ ok: true; skills: Skill[] }>(`/api/sessions/${session.id}/skills`)
      .then((r) => setSkills(r.skills))
      .catch(() => setSkills([]))
  }, [slash, skills, session.id])
  const matches = slash && skills ? slashRows(skills, slash[1]) : []
  // The picked row stays in view as ↑/↓ go past the menu's edge (it scrolls once it holds more than fits).
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    menu.current?.querySelector<HTMLElement>('.slash-item.on')?.scrollIntoView({ block: 'nearest' })
  }, [pick, matches.length])
  // Once a skill is picked ("/name "), its argument-hint is drawn after the cursor, over the box, as Claude Code does.
  const ghost = slashGhost(skills, text)
  const [ghostAt, setGhostAt] = useState<CSSProperties | null>(null)
  useLayoutEffect(() => {
    const ta = box.current
    if (!ghost || !ta) return setGhostAt(null)
    const cs = getComputedStyle(ta)
    setGhostAt({ left: ta.offsetLeft, top: ta.offsetTop, width: ta.clientWidth, font: cs.font, lineHeight: cs.lineHeight, padding: cs.padding, letterSpacing: cs.letterSpacing })
  }, [ghost, winH])

  const addFiles = async (files: FileList | File[]) => {
    // Videos and any other file go up as they are (REQ-F-830); pictures ride in the message.
    const ups = uploadable([...files], videos.length)
    if (ups.length) setVideos((now) => [...now, ...ups.map((file) => ({ file, pct: null }))].slice(0, UPLOADS))
    const list = [...files].filter((f) => f.type.startsWith('image/'))
    if (!list.length) return
    if (images.length + list.length > 8) toast('그림은 한 번에 8장까지 보낼 수 있어요')
    const made = await Promise.all(list.slice(0, 8 - images.length).map((f) => shrinkImage(f).catch(() => null)))
    setImages((now) => [...now, ...made.filter((x): x is { data: string; name: string } => !!x)].slice(0, 8))
  }

  // Read pictures straight from the clipboard (the browser may ask first; iOS shows its own 붙여넣기 bubble).
  const fromClipboard = async () => {
    const got: File[] = []
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'))
        if (type) got.push(new File([await item.getType(type)], `clipboard.${type.split('/')[1]}`, { type }))
      }
    } catch {
      return toast('클립보드를 읽지 못했어요. 브라우저가 허락하지 않았어요', { tone: 'bad' })
    }
    if (!got.length) return toast('클립보드에 그림이 없어요')
    await addFiles(got)
  }
  const attach = (at: HTMLElement) => {
    if (!canReadClipboard) return file.current?.click()
    openMenu(
      [
        { label: '사진·영상·파일 고르기', icon: 'image', onSelect: () => file.current?.click() },
        { label: '클립보드에서 붙여넣기', icon: 'copy', onSelect: () => void fromClipboard() },
      ],
      at,
    )
  }

  // composer.submit (REQ-F-822): the default sends `override` (or what is written) with what is attached, and
  // empties the box once it went. A press waits here too, so a second press while it goes does nothing.
  const submitting = useRef(false)
  const submit = async (override?: string): Promise<{ sent: boolean; reason?: string }> => {
    const t = (override ?? text).trim()
    if (!t && !images.length && !videos.length) return { sent: false, reason: 'empty' }
    if (submitting.current) return { sent: false, reason: 'sending' }
    // The same words twice in a row are usually a double press: the second press needs a second press.
    if (t && lastSent.current?.text === t && Date.now() - lastSent.current.at < 10_000 && !images.length && !videos.length) {
      lastSent.current = { text: '', at: 0 }
      toast('방금 보낸 글과 같아요. 한 번 더 누르면 보내요')
      return { sent: false, reason: 'duplicate' }
    }
    submitting.current = true
    setSending(true)
    // The videos first, one by one with how far each has got; the message names them once all are up.
    const sent: SentVideo[] = []
    for (const [i, v] of videos.entries()) {
      try {
        sent.push(await uploadVideo(`/api/sessions/${encodeURIComponent(session.id)}/upload`, v.file, (pct) => setVideos((now) => now.map((x, j) => (j === i ? { ...x, pct } : x)))))
      } catch (e) {
        setVideos((now) => now.map((x) => ({ ...x, pct: null })))
        submitting.current = false
        setSending(false)
        toast(`${isVideo(v.file) ? '영상' : '파일'}을 올리지 못했어요: ${e instanceof Error ? e.message : e}`, { tone: 'bad' })
        return { sent: false, reason: 'upload' }
      }
    }
    const ok = await onSend(t, images, sent)
    submitting.current = false
    setSending(false)
    if (ok) {
      lastSent.current = { text: t, at: Date.now() }
      setText('')
      setImages([])
      setVideos([])
      setDraft(session.id, '')
      recall.current = null
    }
    return { sent: ok }
  }
  const submitNow = useRef(submit)
  submitNow.current = submit
  const ctxNow = useRef<ComposerCtx | null>(null)
  useEffect(() => registerComposer(session.id, (t) => submitNow.current(t), () => ctxNow.current), [session.id])
  // The box's own send: through the bus, held as sending while handlers decide.
  const pressing = useRef(false)
  const send = async () => {
    if (pressing.current || submitting.current) return
    pressing.current = true
    setSending(true)
    try {
      await dispatch('composer.submit', { sid: session.id })
    } finally {
      pressing.current = false
      if (!submitting.current) setSending(false)
    }
  }

  // ⌘Enter sends even while a Korean syllable is still being put together: it is sent once the IME lets it go.
  const sendAfterIme = useRef(false)
  const sendNow = useRef(send)
  sendNow.current = send
  // 보낸 글 기록 (REQ-F-082): ↑ and an upward swipe go one back, ↓ and a downward swipe one forward. Each returns
  // whether it took the step (false leaves the key or swipe to do what it otherwise does).
  // Back works on an empty input, or on a message just brought back (untouched).
  const recallBack = () => {
    if (text && recall.current == null) return false
    // The list is taken once when going back starts: a message arriving meanwhile must not shift the steps.
    if (recall.current == null) recalling.current = history
    const h = recalling.current
    if (!h.length) return false
    recall.current = recall.current == null ? h.length - 1 : Math.max(0, recall.current - 1)
    setText(h[recall.current])
    return true
  }
  const recallForward = () => {
    if (recall.current == null) return false
    const h = recalling.current
    recall.current = recall.current + 1
    if (recall.current >= h.length) {
      recall.current = null
      setText('')
    } else setText(h[recall.current])
    return true
  }

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const cmdEnter = e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      if (cmdEnter) (e.preventDefault(), (sendAfterIme.current = true))
      return
    }
    if (cmdEnter) {
      e.preventDefault()
      sendAfterIme.current = false
      void send()
      return
    }
    if (matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
      return
    }
    if (matches.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
      e.preventDefault()
      setText(slashPick(matches[Math.min(pick, matches.length - 1)]))
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && enterSends) {
      e.preventDefault()
      void send()
      return
    }
    if (e.key === 'ArrowUp' && !e.shiftKey && recallBack()) {
      e.preventDefault()
      return
    }
    if (e.key === 'ArrowDown' && !e.shiftKey && recallForward()) {
      e.preventDefault()
      return
    }
    if (e.key === 'Escape' && busy && !text) {
      e.preventDefault()
      onStop()
    }
  }

  // 음성 모드 (REQ-F-754). The browser's recogniser starts inside the press, and the microphone is opened once it
  // is listening (LivePreview.start says why); the sound's AudioContext is made inside the press too (Safari wants
  // that). 'opening' is the wait for both.
  const voice = useVoicePrefs()
  const voiceOn = !!voice?.on && featureOn('voice') // features.voice (REQ-F-812)
  const [vm, setVm] = useState<{ listen: LiveListen; preview: LivePreview | null } | 'opening' | null>(null)
  const vmNow = useRef(vm)
  vmNow.current = vm
  // In 분할 화면 the microphone is the panes' (REQ-F-788): opened here, it is handed to the page around them, which
  // hears it into one pane at a time; turned on where it is open already, it is heard here from now on.
  const shared = useSplitVoice()
  const hereShared = !!shared && shared.target === window
  const hereNow = useRef(hereShared)
  hereNow.current = hereShared
  const takeShared = useRef<() => Promise<string>>(async () => '')
  if (hereShared)
    (window as unknown as { cbVoiceYield?: () => void }).cbVoiceYield = () =>
      void takeShared.current().then((said) => said && setText((t) => joinWords(t, said)))
  const voiceStart = async () => {
    if (vmNow.current) return
    const split = inPane ? splitHost() : null
    if (split?.voice()) return split.voiceTarget(window)
    const dev = getVoiceDevice()
    const listen = new LiveListen()
    const preview = dev.live && canPreview() ? new LivePreview(voice?.language ?? 'ko') : null
    const heard = preview?.start()
    setVm('opening')
    try {
      await heard
      await listen.start(dev.mic)
    } catch (e) {
      listen.close()
      preview?.stop()
      setVm(null)
      return toast(micError(e), { tone: 'bad' })
    }
    if (split) return (setVm(null), split.voiceStart(window, listen, preview))
    setVm({ listen, preview })
  }
  const voiceEnd = (said: string) => {
    const now = vmNow.current
    if (now && now !== 'opening') (now.listen.close(), now.preview?.stop())
    // Off in one pane is off in all of them.
    if (hereNow.current) splitHost()?.voiceEnd()
    setVm(null)
    if (said) setText((t) => joinWords(t, said))
    requestAnimationFrame(() => box.current?.focus())
  }
  // Leaving the session (or the page) turns it off, dropping what was gathered.
  useEffect(
    () => () => {
      const now = vmNow.current
      if (now && now !== 'opening') (now.listen.close(), now.preview?.stop())
      setVm(null)
    },
    [session.id],
  )
  // The key (on a PC) turns it on and off.
  const voiceEndNow = useRef<() => void>(() => {})
  useEffect(() => {
    if (!voiceOn) return
    const key = getVoiceDevice().key
    if (key === 'off') return
    const down = (e: KeyboardEvent) => {
      if (!isVoiceKey(e, key)) return
      e.preventDefault()
      if (e.repeat) return
      if (vmNow.current || hereNow.current) voiceEndNow.current()
      else void voiceStart()
    }
    addEventListener('keydown', down)
    return () => removeEventListener('keydown', down)
  }, [voiceOn, session.id])

  // Vertical swipes on the box (REQ-F-880, `lib/composer-swipe.ts`): up = ↑, down while going through the record =
  // ↓, any other downward swipe puts a phone's keyboard away.
  const swipe = useRef<Swipe | null>(null)
  const swipeStart = (e: React.TouchEvent) => {
    const ta = box.current
    swipe.current = ta && e.touches.length === 1 && !disabled ? swipeBegin(e.touches[0].clientX, e.touches[0].clientY, ta, e.target === ta) : null
  }
  const swipeStep = (e: React.TouchEvent) => {
    const s = swipe.current
    if (!s || e.touches.length !== 1) return
    swipe.current = swipeMove(s, e.touches[0].clientX, e.touches[0].clientY, {
      picking: matches.length > 0,
      back: recallBack,
      forward: recallForward,
      blur: () => document.activeElement === box.current && box.current?.blur(),
    })
  }

  // 그림판 (REQ-F-936): 첨부만 adds the drawing to the pictures; 보내기 adds it and, once it is in, sends as the
  // send button does (through composer.submit), so the drawing goes with what is written and attached.
  const [drawing, setDrawing] = useState(() => padOpenFor(session.id))
  const sendDrawn = useRef(false)
  // Not while a message is going: it took the pictures it had and empties the row once sent, the drawing with it.
  const addDrawn = (img: { data: string; name: string }, thenSend: boolean) => {
    if (submitting.current) return (toast('보내는 중이에요. 다 보낸 뒤에 다시 눌러 주세요'), false)
    if (images.length >= 8) return (toast('그림은 한 번에 8장까지 보낼 수 있어요'), false)
    setDrawing(false)
    sendDrawn.current = thenSend
    setImages((now) => [...now, img].slice(0, 8))
    return true
  }
  useEffect(() => {
    if (!sendDrawn.current) return
    sendDrawn.current = false
    void send()
  }, [images])

  const empty = !text.trim() && !images.length && !videos.length
  // 대화 모드 (REQ-F-907): the answers, kept as one object while they are the same (a new one is read aloud).
  const talkProp = useMemo(() => (answers ? { answers } : undefined), [answers])
  const dev = getVoiceDevice()
  // composer.actions (REQ-F-824): the box's own buttons under their ids, and what an extension adds. On a narrow
  // screen an added item beyond the first folds into one ⋯ (the box's own never fold).
  const builtinActions: Action[] = [
    {
      id: 'attach',
      builtin: true,
      render: () => (
        <>
          <IconButton icon="plus" label="사진·파일 첨부" className="glass-btn" onClick={(e) => attach(e.currentTarget)} disabled={!!disabled} />
          <input ref={file} type="file" multiple hidden onChange={(e) => (e.target.files && void addFiles(e.target.files), (e.target.value = ''))} />
        </>
      ),
    },
    { id: 'chips', builtin: true, render: () => <div className="chips">{tools}</div> },
    {
      id: 'draw',
      builtin: true,
      render: () => <IconButton icon="edit" label="그림 그리기" className="glass-btn" onClick={() => setDrawing(true)} disabled={!!disabled || sending} />,
    },
    ...(voiceOn
      ? [
          {
            id: 'mic',
            builtin: true,
            render: () => (
            <button
              type="button"
              className="icon-btn glass-btn mic-btn"
              aria-label="음성 모드"
              title={mouse && dev.key !== 'off' ? `음성 모드 (${KEY_LABEL[dev.key]})` : '음성 모드'}
              disabled={!!disabled || vm === 'opening'}
              onClick={() => void voiceStart()}
            >
              <Icon name="mic" />
            </button>
            ),
          },
        ]
      : []),
    {
      id: 'send',
      builtin: true,
      render: () =>
        busy && empty ? (
            <button type="button" className="send stop" aria-label="중단 (Esc)" title="중단 (Esc)" onClick={onStop}>
              <Icon name="stop" />
            </button>
          ) : (
            // The press keeps the focus in the text box, so a phone's keyboard stays up for the next message.
            <button type="button" className="send" aria-label="보내기" title={enterSends ? '보내기 (Enter · ⌘Enter)' : '보내기 (⌘Enter)'} disabled={empty || sending || !!disabled} onMouseDown={(e) => document.activeElement === box.current && e.preventDefault()} onClick={() => void send()}>
              <Icon name="send" />
            </button>
          ),
    },
  ]
  const slotCtx: ComposerCtx = {
    sid: session.id,
    text,
    attachments: [...images.map((im) => ({ kind: 'image' as const, name: im.name })), ...videos.map((v) => ({ kind: isVideo(v.file) ? ('video' as const) : ('file' as const), name: v.file.name, ...(v.pct === null ? {} : { pct: v.pct }) }))],
    sending,
    busy,
    disabled: !!disabled,
    setText: (t) => setText(t),
    addAttachment: (f) => void addFiles([f]),
    clear: () => (setText(''), setImages([]), setVideos([])),
    focus: () => box.current?.focus(),
  }
  ctxNow.current = slotCtx
  useSlots()
  const actions = resolve<Action>('composer.actions', builtinActions, (a) => a as unknown as SlotItem, (i, builtin) => ({ ...(i as unknown as Action), builtin }))
  const narrow = useMedia('(max-width: 479px)')
  const added = actions.filter((a) => !a.builtin)
  const folded = narrow ? added.slice(1).filter((a) => a.menu) : []
  const foldedSet = new Set(folded)
  return (
    <div
      className="composer-in"
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        void addFiles(e.dataTransfer.files)
      }}
    >
      {/* composer.before·status·after (REQ-F-865): above and below the box, under its context; each is capped in
          height (styles.css .slot-composer) so the box and its send button stay in view. */}
      <SlotSections slot="composer.before" ctx={slotCtx} className="slot-sections slot-composer" />
      {matches.length ? (
        <div className="slash-menu" role="listbox" ref={menu}>
          {matches.map((r, i) => (
            <button key={'skill' in r ? r.skill.name : `${r.prefix}*`} type="button" role="option" aria-selected={i === pick} className={`slash-item${i === pick ? ' on' : ''}`} onMouseDown={(e) => (e.preventDefault(), setText(slashPick(r)), setPick(0), box.current?.focus())}>
              {'skill' in r ? (
                <>
                  <b>/{r.skill.name}</b>
                  {r.skill.argumentHint ? <i className="slash-hint">{r.skill.argumentHint}</i> : null}
                  <span>{r.skill.description}</span>
                </>
              ) : (
                <>
                  <b>/{r.prefix}*</b>
                  <span>{r.size}개</span>
                </>
              )}
            </button>
          ))}
        </div>
      ) : null}
      {images.length || videos.length ? (
        <div className="attach-row">
          {videos.map((v, i) => (
            <span key={`v${i}`} className="attach attach-video">
              <span className="attach-video-name"><Icon name={isVideo(v.file) ? 'play' : 'doc'} className="inline-icon" />{v.file.name}</span>
              <span className="muted">{v.pct === null ? `${(v.file.size / 1024 / 1024).toFixed(1)}MB` : `올리는 중 ${v.pct}%`}</span>
              {sending ? null : (
                <button type="button" aria-label="빼기" onClick={() => setVideos(videos.filter((_, j) => j !== i))}>
                  <Icon name="close" />
                </button>
              )}
            </span>
          ))}
          {images.map((im, i) => (
            <span key={i} className="attach">
              <img src={im.data} alt={im.name} />
              <button type="button" aria-label="빼기" onClick={() => setImages(images.filter((_, j) => j !== i))}>
                <Icon name="close" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {shared && !hereShared ? (
        /* 분할 화면: another pane hears the microphone; this one can take it. */
        <div className="inputbox voice-elsewhere" role="region" aria-label="음성 모드">
          <span className="voice-meter on" aria-hidden />
          <span className="voice-state grow">
            음성 모드 · <b>{shared.targetNo || '다른'}번 칸</b>이 받는 중
          </span>
          <Button size="sm" tone="primary" icon="mic" onClick={() => splitHost()?.voiceTarget(window)}>
            여기로 받기
          </Button>
          <IconButton icon="close" label="음성 모드 끄기" onClick={() => splitHost()?.voiceEnd()} />
        </div>
      ) : (vm && vm !== 'opening') || hereShared ? (
        <VoiceMode
          key={session.id}
          sessionId={session.id}
          listen={hereShared ? shared!.listen : (vm as { listen: LiveListen }).listen}
          preview={hereShared ? shared!.preview : (vm as { preview: LivePreview | null }).preview}
          disabled={disabled}
          onSend={(t) => onSend(t, [])}
          onDraft={onDraft}
          onClose={voiceEnd}
          endRef={voiceEndNow}
          takeRef={takeShared}
          head={hereShared ? <span className="voice-pane">{shared!.targetNo}번 칸이 받는 중</span> : null}
          panes={hereShared ? (splitHost()?.count() ?? 0) : 0}
          paneNo={hereShared ? shared!.targetNo : 0}
          onRoute={hereShared ? (no, said, end) => splitHost()?.voiceRoute(no, said, end) : undefined}
          carry={hereShared ? () => splitHost()?.voiceCarry() ?? null : undefined}
          talk={!hereShared && answers ? talkProp : undefined}
        />
      ) : (
      /* One glass card: the text on top, and under it a row of 사진 · the session's chips · 보내기. */
      <div className="inputbox" onTouchStart={swipeStart} onTouchMove={swipeStep} onTouchEnd={() => (swipe.current = null)}>
        {ghost && ghostAt ? (
          <div className="slash-ghost" aria-hidden style={ghostAt}>
            <span>{text}</span>
            {ghost}
          </div>
        ) : null}
        <textarea
          ref={box}
          rows={1}
          value={text}
          placeholder={disabled ?? (busy ? '끝나면 이어서 전달해요' : '메시지 보내기')}
          disabled={!!disabled}
          enterKeyHint={enterSends ? 'send' : 'enter'}
          {...NO_AUTOFILL}
          onChange={(e) => (setText(e.target.value), setPick(0), (recall.current = null))}
          onKeyDown={onKey}
          onCompositionEnd={() => {
            // Some browsers repeat the ⌘Enter once the syllable is let go (sent from onKey then); others do not.
            if (sendAfterIme.current)
              setTimeout(() => {
                if (!sendAfterIme.current) return
                sendAfterIme.current = false
                void sendNow.current()
              }, 30)
          }}
          onPaste={(e) => {
            const files = pastedImages(e.clipboardData)
            if (files.length) {
              e.preventDefault()
              void addFiles(files)
            }
          }}
          aria-label="메시지"
        />
        <SlotContext.Provider value={slotCtx}>
          <div className="inputbar">
            {actions.filter((a) => !foldedSet.has(a)).map((a) => (a.builtin ? <Fragment key={a.id}>{a.render()}</Fragment> : <SlotRender key={a.id} render={a.render} owner={a.extId} />))}
            {folded.length ? <IconButton icon="more" label="더 보기" className="glass-btn" keepFocus onClick={(e) => openMenu(folded.map((a) => ({ label: a.menu!.label, icon: a.menu!.icon, disabled: a.menu!.enabled ? !a.menu!.enabled(slotCtx) : false, onSelect: () => a.menu!.run(slotCtx) })), e.currentTarget)} /> : null}
          </div>
        </SlotContext.Provider>
      </div>
      )}
      <DrawPad open={drawing} onClose={() => setDrawing(false)} onAttach={(img) => addDrawn(img, false)} onSend={(img) => addDrawn(img, true)} withText={!!text.trim()} keepKey={session.id} />
      <SlotSections slot="composer.status" ctx={slotCtx} className="slot-sections slot-composer slot-status" />
      <SlotSections slot="composer.after" ctx={slotCtx} className="slot-sections slot-composer" />
    </div>
  )
})
