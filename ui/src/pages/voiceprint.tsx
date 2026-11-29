// 설정 → 음성 → 내 목소리 (REQ-F-928): the person records their own voice on the operator's voice server, then
// chooses whether each phrase is checked (점수만 기록) or another voice and a mix are let go (거르기). The sound is cut
// into phrases the same way 음성 모드 cuts it (the same microphone settings), so what is recorded is what is checked.
import { useEffect, useRef, useState } from 'react'
import { errorText, get, post } from '../lib/api'
import { getVoiceDevice, LiveListen, micError, type Phrase } from '../lib/voice'
import { Badge, Button, LoadError, Segmented, Spinner } from '../kit'
import { confirmDialog, toast } from '../kit/overlay'

type Kind = 'enroll' | 'solo' | 'mix' | 'other'
type Mode = 'off' | 'log' | 'filter'
interface VpStatus {
  ok: true
  mode: Mode
  reachable: boolean
  enrolled?: boolean
  sec?: number
  samples?: Partial<Record<Exclude<Kind, 'enroll'>, number>>
}

/** What each recording is for, what to do, and how much is enough. */
const STEPS: { kind: Kind; title: string; how: string; script?: string; goal: number; unit: '초' | '개' }[] = [
  {
    kind: 'enroll',
    title: '1. 내 목소리 등록',
    how: '조용한 곳에서, 대화 모드를 쓸 때처럼 폰을 들고 평소 말투로 30초 넘게 말해 주세요. 아래 글을 읽어도 돼요.',
    script:
      '오늘은 아침에 커피를 마시고 밀린 일을 정리했어요. 점심에는 근처 식당에서 국밥을 먹었고, 오후에는 서버 로그를 보면서 느린 부분을 찾았어요. 저녁에는 산책을 조금 하고 내일 할 일을 메모해 두었어요. ' +
      '요즘은 음성으로 대화하는 기능을 만들고 있는데 생각보다 재미있어요. 말로 일을 시키면 손이 자유로워서, 걸으면서도 배포 상태를 묻고 로그를 확인할 수 있거든요. ' +
      '주말에는 친구들과 등산을 가기로 했어요. 날씨가 맑으면 정상에서 김밥을 먹고, 비가 오면 근처 카페에서 책을 읽으려고요. ' +
      '하나, 둘, 셋, 넷, 다섯. 월요일, 화요일, 수요일. 가나다라마바사, 아자차카타파하.',
    goal: 30,
    unit: '초',
  },
  {
    kind: 'solo',
    title: '2. 나 혼자 짧은 말',
    how: '대화 모드에서 할 법한 말을 한마디씩, 1~2초 쉬어 가며. 짧은 말과 긴 말을 섞어 주세요.',
    script: '응 · 아니 · 계속해 · 그거 다시 말해 줘 · 로그 확인해 줘 · 배포 상태 어때? · 방금 거 커밋하고 푸시까지 해 줘 · 오늘 할 일 목록 정리해서 보여 줘',
    goal: 20,
    unit: '개',
  },
  {
    kind: 'mix',
    title: '3. 다른 소리와 겹쳐 말하기',
    how: '영상이나 TV 에서 사람 말소리를 틀어 두고 그 위에 아래 말을 해 주세요. 소리를 크게, 작게 바꿔 가며, 몇 개는 내 말 중간에 영상 소리가 나오게. 옆 사람과 동시에 말해도 좋아요.',
    script: '이거 다시 해 줘 · 테스트 돌려 봐 · 지금 몇 시야? · 그 파일 열어서 보여 줘 · 아까 그 오류 원인이 뭐였지? · 정리해서 리포트로 올려 줘',
    goal: 15,
    unit: '개',
  },
  {
    kind: 'other',
    title: '4. 남 목소리만 (선택)',
    how: '나는 말하지 않고, 영상 속 사람이나 옆 사람 목소리만 들어가게 1분쯤. 옆 사람이 있으면 아래 말을 읽어 달라고 해 주세요.',
    script: '응 · 계속해 · 로그 확인해 줘 · 배포 상태 어때? · 오늘 할 일 목록 정리해서 보여 줘',
    goal: 10,
    unit: '개',
  },
]

/** 확인해 보기 (1.565): one phrase's verdict, shown at once and not kept. */
interface Tried {
  at: number
  enrolled: boolean
  verdict: 'me' | 'other' | 'mix' | 'short' | 'none' | ''
  score?: number
  overlap?: number
  speech?: number
}

const VERDICT: Record<Tried['verdict'], { tone: 'green' | 'red' | 'amber' | 'grey'; text: string }> = {
  me: { tone: 'green', text: '나예요' },
  other: { tone: 'red', text: '다른 사람이에요' },
  mix: { tone: 'amber', text: '다른 목소리가 섞였어요' },
  short: { tone: 'grey', text: '너무 짧아 판단하지 않아요' },
  none: { tone: 'grey', text: '아직 등록이 없어요' },
  '': { tone: 'grey', text: '알 수 없어요' },
}

const MODES: { value: Mode; label: string }[] = [
  { value: 'off', label: '끔' },
  { value: 'log', label: '점수만 기록' },
  { value: 'filter', label: '거르기' },
]

export function VoiceprintCard() {
  const [s, setS] = useState<VpStatus | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [rec, setRec] = useState<{ kind: Kind | 'try'; sent: number; sec: number; busy: number } | null>(null)
  const [tries, setTries] = useState<Tried[]>([])
  const listen = useRef<LiveListen | null>(null)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const load = () => (setErr(null), get<VpStatus>('/api/voiceprint').then(setS, (e) => setErr(e ?? true)))
  useEffect(() => {
    void load()
    return () => listen.current?.close()
  }, [])
  if (err) return <LoadError what="내 목소리 상태를" error={err} onRetry={load} />
  if (!s) return <Spinner />

  const upload = (kind: Kind | 'try', p: Phrase) => {
    setRec((r) => (r ? { ...r, busy: r.busy + 1 } : r))
    chain.current = chain.current.then(async () => {
      try {
        if (kind === 'try') {
          const r = await post<Omit<Tried, 'at'>>('/api/voiceprint', { op: 'check', audio: p.audio })
          setTries((t) => [{ ...r, at: Date.now() }, ...t].slice(0, 10))
        } else setS(await post<VpStatus>('/api/voiceprint', { op: 'add', kind, audio: p.audio }))
        setRec((r) => (r ? { ...r, sent: r.sent + 1, sec: r.sec + p.sec } : r))
      } catch (e) {
        toast(errorText(e), { tone: 'bad' })
      }
      setRec((r) => (r ? { ...r, busy: r.busy - 1 } : r))
    })
  }
  const start = async (kind: Kind | 'try') => {
    listen.current?.close()
    // Made inside the press: Safari only lets sound start from the person's own touch.
    const l = new LiveListen()
    listen.current = l
    try {
      await l.start(getVoiceDevice().mic)
    } catch (e) {
      l.close()
      listen.current = null
      toast(micError(e), { tone: 'bad' })
      return
    }
    setRec({ kind, sent: 0, sec: 0, busy: 0 })
    l.listen((p) => upload(kind, p))
  }
  const stop = () => {
    listen.current?.flush()
    listen.current?.close()
    listen.current = null
    void chain.current.then(() => setRec(null))
  }
  const setMode = async (mode: Mode) => {
    if (mode !== 'off' && !s.enrolled) {
      toast('먼저 1번 등록을 해 주세요', { tone: 'bad' })
      return
    }
    try {
      setS(await post<VpStatus>('/api/voiceprint', { op: 'mode', mode }))
      toast('저장했어요')
    } catch (e) {
      toast(errorText(e), { tone: 'bad' })
    }
  }
  const remove = async () => {
    if (!(await confirmDialog('내 목소리 녹음을 모두 지울까요?', { text: '목소리 서버의 녹음과 성문을 지우고, 거르기를 꺼요.', ok: '지우기', danger: true }))) return
    try {
      setS(await post<VpStatus>('/api/voiceprint', { op: 'delete' }))
      toast('지웠어요')
    } catch (e) {
      toast(errorText(e), { tone: 'bad' })
    }
  }
  const have = (k: Kind) => (k === 'enroll' ? Math.round(s.sec ?? 0) : (s.samples?.[k] ?? 0))

  return (
    <div className="stack">
      {!s.reachable ? <Badge tone="red">목소리 서버에 닿지 않아요</Badge> : null}
      <div className="hstack" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="grow" style={{ minWidth: 160 }}>
          <div style={{ fontSize: 'var(--fs-medium)' }}>말마다 확인</div>
          <div className="muted" style={{ fontSize: 'var(--fs-small)' }}>
            점수만 기록: 모두 받아쓰고 판정만 남겨요(처음 며칠 권해요). 거르기: 다른 사람 목소리나 섞인 소리는 받아쓰지 않아요.
          </div>
        </div>
        <Segmented label="말마다 확인" value={s.mode} onChange={(m) => void setMode(m)} options={MODES} />
      </div>
      {STEPS.map((st) => {
        const on = rec?.kind === st.kind
        return (
          <div key={st.kind} className="stack" style={{ borderTop: '1px solid var(--line)', paddingTop: 10, gap: 6 }}>
            <div className="hstack" style={{ alignItems: 'center', gap: 8 }}>
              <div className="grow" style={{ fontSize: 'var(--fs-medium)' }}>
                {st.title}
              </div>
              <Badge tone={have(st.kind) >= st.goal ? 'green' : 'grey'}>
                {have(st.kind)}
                {st.unit} / {st.goal}
                {st.unit}
              </Badge>
            </div>
            <div className="muted" style={{ fontSize: 'var(--fs-small)' }}>
              {st.how}
            </div>
            {st.script ? <div style={{ fontSize: 'var(--fs-small)', padding: '8px 10px', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8 }}>{st.script}</div> : null}
            <div className="hstack" style={{ justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
              {on ? (
                <span className="muted" style={{ fontSize: 'var(--fs-small)' }} aria-live="polite">
                  듣는 중 · 보낸 조각 {rec.sent}개{rec.busy ? ` · 보내는 중 ${rec.busy}` : ''}
                </span>
              ) : null}
              {on ? (
                <Button size="sm" tone="primary" onClick={stop}>
                  멈추기
                </Button>
              ) : (
                <Button size="sm" disabled={!!rec || !s.reachable || (st.kind !== 'enroll' && !s.enrolled)} onClick={() => void start(st.kind)}>
                  녹음 시작
                </Button>
              )}
            </div>
          </div>
        )
      })}
      <div className="stack" style={{ borderTop: '1px solid var(--line)', paddingTop: 10, gap: 6 }}>
        <div style={{ fontSize: 'var(--fs-medium)' }}>5. 확인해 보기</div>
        <div className="muted" style={{ fontSize: 'var(--fs-small)' }}>
          누가 말하든 한마디씩 바로 판정해 보여 줘요. 나, 옆 사람, 영상 소리를 번갈아 들려주며 확인해 보세요. 이 소리는 남기지 않아요.
        </div>
        <div className="hstack" style={{ justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
          {rec?.kind === 'try' ? (
            <span className="muted" style={{ fontSize: 'var(--fs-small)' }} aria-live="polite">
              듣는 중{rec.busy ? ' · 판정하는 중' : ''}
            </span>
          ) : null}
          {rec?.kind === 'try' ? (
            <Button size="sm" tone="primary" onClick={stop}>
              멈추기
            </Button>
          ) : (
            <Button size="sm" disabled={!!rec || !s.reachable || !s.enrolled} onClick={() => void start('try')}>
              확인 시작
            </Button>
          )}
        </div>
        {tries.length ? (
          <div className="stack" style={{ gap: 4 }} aria-live="polite">
            {tries.map((t) => {
              const v = VERDICT[t.verdict] ?? VERDICT['']
              return (
                <div key={t.at} className="hstack" style={{ alignItems: 'center', gap: 8, fontSize: 'var(--fs-small)' }}>
                  <Badge tone={v.tone}>{v.text}</Badge>
                  <span className="muted">
                    {t.score != null ? `점수 ${t.score.toFixed(2)}` : ''}
                    {t.overlap != null ? ` · 겹침 ${Math.round(t.overlap * 100)}%` : ''}
                    {t.speech != null ? ` · 말소리 ${t.speech.toFixed(1)}초` : ''}
                  </span>
                </div>
              )
            })}
          </div>
        ) : null}
      </div>
      <div className="hstack" style={{ justifyContent: 'flex-end', borderTop: '1px solid var(--line)', paddingTop: 10 }}>
        <Button size="sm" tone="danger" disabled={!!rec} onClick={() => void remove()}>
          녹음 모두 지우기
        </Button>
      </div>
    </div>
  )
}
