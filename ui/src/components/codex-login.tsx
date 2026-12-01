// Codex 의 ChatGPT 로그인 (REQ-F-929): codex keeps one sign-in per Mac. The Mac starts codex's own device-code sign-in
// (`codex login --device-auth`); this shows the page to open and the one-time code to type there. Nothing is pasted
// back: codex finishes by itself once the code is approved, and the Mac's new state comes through the page's state.
import { useEffect, useState } from 'react'
import { errorText, post } from '../lib/api'
import type { CodexAuth, Host } from '../lib/types'
import { Badge, Button, Icon } from '../kit'
import { confirmDialog, toast } from '../kit/overlay'
import { copyText, linkClick } from '../lib/builtin-actions'

type Reply = { ok: true; auth: CodexAuth | null }
const codexCall = (hostId: string, op: string) => post<Reply>(`/api/hosts/${hostId}/codex-login`, { op })

/** What the row says under "ChatGPT (Codex)". */
export function codexAuthLine(a: CodexAuth | null | undefined) {
  if (!a || a.loggedIn === null) return '로그인 상태를 확인하는 중'
  if (!a.loggedIn) return '로그인돼 있지 않아요. Codex 세션이 답하지 못해요'
  return a.method === 'chatgpt' ? 'ChatGPT 계정으로 로그인됨' : a.method === 'apikey' ? 'API 키로 로그인됨' : '로그인됨'
}

export function CodexLogin({ host }: { host: Host }) {
  const [busy, setBusy] = useState('')
  const a = host.codexAuth ?? null
  // Asked again each time the tab opens: a sign-in made in the Mac's own terminal shows at once.
  useEffect(() => {
    if (host.online) codexCall(host.id, 'status').catch(() => {})
  }, [host.id, host.online])
  const run = async (op: string, done?: string) => {
    setBusy(op)
    try {
      await codexCall(host.id, op)
      if (done) toast(done)
    } catch (e) {
      toast(errorText(e), { tone: 'bad' })
    } finally {
      setBusy('')
    }
  }
  const logout = async () => {
    if (await confirmDialog('Codex 에서 로그아웃할까요?', { text: `${host.name} 의 Codex 세션은 다시 로그인할 때까지 답하지 못해요.`, ok: '로그아웃', danger: true })) await run('logout', '로그아웃했어요')
  }
  const waiting = !!(a?.signingIn && a.url && a.code)
  const mins = a?.expiresAt ? Math.max(0, Math.ceil((a.expiresAt - Date.now()) / 60_000)) : null

  return (
    <div className="account-row stack" style={{ gap: 6 }}>
      <div className="hstack" style={{ flexWrap: 'wrap', rowGap: 6 }}>
        <div className="grow" style={{ minWidth: 180 }}>
          <b>ChatGPT</b> <Badge>Codex</Badge> {a?.loggedIn === false ? <Badge tone="amber">로그인 필요</Badge> : a?.loggedIn ? <Badge tone="green">로그인됨</Badge> : null}
          <div className="muted" style={{ fontSize: 'var(--fs-small)' }}>{a?.signingIn ? '로그인하는 중' : codexAuthLine(a)}</div>
        </div>
        {host.online ? (
          <div className="hstack" style={{ flexWrap: 'wrap', gap: 6 }}>
            {a?.loggedIn ? (
              <Button size="sm" busy={busy === 'logout'} onClick={logout}>
                로그아웃
              </Button>
            ) : null}
            {!waiting ? (
              <Button size="sm" tone={a?.loggedIn ? undefined : 'primary'} icon="key" busy={busy === 'login'} onClick={() => run('login')}>
                {a?.loggedIn ? '다른 계정으로 로그인' : 'ChatGPT 로그인'}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {waiting && host.online ? (
        <div className="account-login stack">
          <ol className="guide-list" style={{ margin: 0 }}>
            <li>
              <b>로그인 페이지 열기</b> 를 눌러 ChatGPT 계정으로 로그인해요. 폰에서 열어도 돼요.
            </li>
            <li>
              그 페이지에 아래 코드를 넣어요. 승인되면 이 맥의 Codex 가 저절로 로그인돼요.
            </li>
          </ol>
          <div className="hstack" style={{ flexWrap: 'wrap', gap: 6 }}>
            <code style={{ fontSize: 'var(--fs-large)', fontWeight: 700, letterSpacing: 1 }}>{a!.code}</code>
            <Button size="sm" onClick={() => copyText(a!.code!, 'code').then((ok) => ok && toast('코드를 복사했어요'))}>
              코드 복사
            </Button>
          </div>
          <div className="hstack" style={{ flexWrap: 'wrap', gap: 6 }}>
            <a className="btn btn-primary btn-sm" href={a!.url} target="_blank" rel="noreferrer noopener" onClick={linkClick(a!.url!, 'accounts')}>
              <Icon name="link" />
              <span>로그인 페이지 열기</span>
            </a>
            <Button size="sm" busy={busy === 'cancel'} onClick={() => run('cancel')}>
              취소
            </Button>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 'var(--fs-small)' }}>
            {mins !== null ? `코드는 ${mins}분 뒤 끝나요. ` : ''}ChatGPT 설정의 보안에서 "Codex 기기 코드 인증"이 꺼져 있으면 코드를 받지 못해요.
          </p>
        </div>
      ) : null}
      {a?.error && !a.signingIn ? <p style={{ margin: 0, color: 'var(--red)', fontSize: 'var(--fs-small)', overflowWrap: 'anywhere' }}>지난 로그인이 끝나지 못했어요: {a.error}</p> : null}
    </div>
  )
}
