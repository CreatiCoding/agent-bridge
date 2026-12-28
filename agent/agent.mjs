#!/usr/bin/env node
// claude-bridge local agent. Runs on the Mac that hosts Claude Code sessions.
// It listens on 127.0.0.1 only and never connects out: the bridge page in the browser relays for it.
// No dependencies; needs node >= 18, git and the `claude` CLI. Sessions run in zeropty (fetched by the agent, mux.mjs) or tmux.
import http from 'node:http'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import readline from 'node:readline/promises'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { AsyncLocalStorage } from 'node:async_hooks'
import { DialogDriver, parseDialog, parseKeyedDialog, classifyOption, isProceedDialog, promptHoldsFocus, cursorKeys, ANYTIME_KNOWN, autoAllowStep, escExits, trustAsksFor } from './dialog.mjs'
import { writingPreview } from './preview.mjs'
import { mainColumn } from './split.mjs'
import { cacheStatus, countLine, emptyCache, trimTranscript } from './cache.mjs'
import { sessionPlugins, SkillLineReader, githubAccounts } from './plugins.mjs'
import { availableSkills, skillMenu, SkillUsage } from './skills.mjs'
import { bridgeSelfCall, siteBack, siteAnswers, siteLogin, chromeArgs, snapshotUserAgent, snapshotImageUrls, snapshotSheetUrls, cssReady, cssImports, cssImageUrls, SNAPSHOT_CSS_ONE_MAX, SNAPSHOT_CSS_ALL_MAX, SNAPSHOT_IMG_ALL_MAX, SNAPSHOT_IMG_TYPES, SNAPSHOT_IMG_BIG, SNAPSHOT_BIG_COUNT, imageSize, bigSizes, egoSnapshotScript, egoSnapshotResult, SNAPSHOT_VIEW_W, SNAPSHOT_VIEW_H, SNAPSHOT_WIDE_W, SNAPSHOT_WIDE_H, SnapCache, snapCacheOf, snapPayload, snapPieces, snapGuardOf, urlRefusal, guardedGet, snapProxy, chromeErrorPage, PRIVATE_WHY, clearSnapCache, snapLogText, safeDirName, safeConvId, insideAny, readPlain, writePlain, GIT_SAFE, manifestSigned, keyPrint, retireKey, browserApp, keyRotateDue, KEY_ROTATE_MS, noteRekey, noteTook, rekeyResult, cpuBusy, hookList, runHook, macMemUsed, linuxMemUsed, macBattery, linuxBattery, diskUse, diskCaches, trashDir, guardedDirs, diskTrashable, outerMount, outerTrashDir, diskScanWhy, duBytes, parseWorktrees, worktreeWhy, worktreeSessions, CLONE_DIR_RE, userXDir, cloneWhy, cloneEntries, removeClone, openClones, dockerLeftovers, SHARED_PROBE_SCRIPT, SHARED_PROBE_MS, fsTypeKind, macMountKind, sharedDiskOf, sharedOnly, ignoredDirs, personalDir, personalDirs, duItems, apfsVolumes, snapshotCount, lastCwd, riskyCall, SUDO_WHY, SUDO_WINDOW_MS, sudoWrapper, askpassScript, tailOf, sessionPrompt, systemdUnit, updatePolicyOf, updatePolicyError, updateDue, cleanRouting, routingAgents, routingShell, DAY_MS, TIDY_MS, TIDY_FIRST_MS, tidyPolicyOf, idleStopWhy, restAct, folderTidyWhy, transcriptTidyWhy, lastHumanLine, lastTurnLine, lastAnyLine, tidyNoticeText, tidyStoppedText, madeDirWhy, restStoppedText, folderHeld, sharedRootCheck, sharedInside, sharedMake, rebootPolicyOf, rebootPolicyError, rebootWhy, rebootBlockers, rebootPreflight, chromeCloneDir, CHROME_QUIT_SIGNAL, rebootPhase, rebootWatchOf, launchctlList, rebootSummary, bootTimeFrom } from './guard.mjs'
import { prepareAccountDir, syncAccountConfig, newAccountId, safeAccountId, accountName, loginUrlOf, safeLoginCode, authOf, accountHashOf, sameAccountOf, loginCommand, loginResult, maskLogin, LOGIN_WAIT_S, copySessionState, keychainService, linkPath, linkDirWhy, linkCandidates, linkedAuth, linkedSettingsNotes, realNative } from './accounts.mjs'
import { transcribe as voiceTranscribe, LocalWhisper, voiceStatus } from './voice.mjs'
import { MacTranslator, canTranslate } from './translate.mjs'
import { Judge, QwenVoice, SayVoice, SupertonicVoice, TalkGate, hasQwen, talk as talkRun, talkRate, wavSeconds } from './talk.mjs'
import { TOOLS as BRIDGE_TOOLS, ATTACH_MAX, ATTACH_RATE, ATTACH_KEEP_MS, READ_TAIL, attachWhy, attachType, attachName, attachRoots, readConv, convText, fromElsewhere, switchDigest, switchHead, FIND_Q_MIN, FIND_Q_MAX, FIND_AI_SESSIONS, FIND_AI_HEAD, FIND_AI_TAIL, FIND_AI_TIMEOUT_MS, findSessions, findDigest, findAiPrompt, findAiArgs, findAiResult, parseFindPicks, findAiMissing, findAiMissingText, findAiFailText } from './mcp.mjs'
import { stripCreds, hideRemotes, hideKeys } from './scrub.mjs'
import { EventStore, saveLineImages, saveImage, imageIdOk, IMAGE_TYPES } from './store.mjs'
import { sessionStats, prLinks } from './stats.mjs'
import { Trust, BgTracker, trustCli, modeOf, classOf, rebuild, hashesHold, textMac, updateKeepsTrust, hasSeal, convfindRefusal, SEAL_RE, openWith, TRUST_VERSION, sealChosen, quietChosen, sealOut, sealLine } from './trust.mjs'
import { LocalUi, localUiOf, localCli, hostOk as localHostOk, originOk as localOriginOk, FILE_HEADERS as LOCAL_FILE_HEADERS, localFiles, LOCAL_SEND_MAX, LOCAL_BODY_MAX } from './localui.mjs'
import { DOC as LOCAL_DOC, SIG as LOCAL_SIG, BUNDLE as LOCAL_BUNDLE } from './localbundle.mjs'
import { LocalFull, localFullOf, localFullCli, groupsStep, marksStep, Relay as LocalRelay, sseMessages, archOf as localFullArch, listenersOf, heldOnlyBy, portFree as localPortFree, helloOk as localHelloOk, readyBuild as localReadyBuild, setLocalFull, SEALED_LINES, newLink, resetLink, routeOf, refusedFor, lastLineAt } from './localfull.mjs'
import { ZEROPTY, zeroptyPaths, zeroptyInstalled, installZeropty, muxOf, pickMux, needsZeropty, muxEnv, targetName, zeroptySock, legacyZeroptySock, sockOf, zeroptyEnv, ttyAdapterPath, writeTtyAdapter, adapterPrefix, NO_TERMINAL, lookDue, looked } from './mux.mjs'
import { CLAUDE, isClaude, can, pickRunner, runnerBrief } from './runners.mjs'
import { ExposureRunner, EXPOSURE_FIRST_MS, EXPOSURE_EVERY_MS } from './exposure.mjs'
import { Adapters, adapterInput } from './adapters.mjs'
import { deskCli, deskInstalled, deskOn, deskPaths, deskServer } from './desk.mjs'
import { CODEX, CODEX_ID_RE, codexArgs, codexAutoAnswer, codexAutoRisk, codexApprovalSig, parseCodexMode, codexModeStr, codexEffortOk, codexModelOk, codexModels, codexRunModel, codexBundle, importCodexBundle, previewIsAnswer, sessionsRoot, findRollout, findNewRollout, listRollouts, rolloutInfo, rolloutMeta, syncMirror, codexIdle, codexStatus, codexScreenBody, codexWritingPreview, CODEX_WRITING, CODEX_WRITING_MS, codexBoxHas, codexQuestion, codexOptionKind, trustDialog, CODEX_WORKING_RE, slashEchoes, slashOutput, codexPager, codexPicker, parseCodexLoginStatus, parseDeviceAuth, lastWords } from './codex.mjs'
import { WORKING_RE, COMPACTING_RE, stuckState, inputBoxHas, detectEffort, detectPermissionMode, detectContext, transcriptTurnLooksOpen, transcriptQuietMs, TURN_STALE_MS, transcriptHasPrompt, normalizeMessage, mostlyEnglish, screenNote, mdMaxOf, sysDialogOpen } from './screen.mjs'

const VERSION = '0.2.0'
/** The files that make up the agent. The server hands out the same list (see /install.sh). */
const AGENT_FILES = ['agent.mjs', 'dialog.mjs', 'preview.mjs', 'screen.mjs', 'plugins.mjs', 'skills.mjs', 'split.mjs', 'guard.mjs', 'accounts.mjs', 'voice.mjs', 'mcp.mjs', 'cache.mjs', 'scrub.mjs', 'store.mjs', 'stats.mjs', 'mux.mjs', 'keys.mjs', 'trust.mjs', 'localui.mjs', 'localbundle.mjs', 'localfull.mjs', 'runners.mjs', 'codex.mjs', 'exposure.mjs', 'adapters.mjs', 'translate.mjs', 'talk.mjs', 'desk.mjs']
const AGENT_DIR = path.dirname(fileURLToPath(import.meta.url))
/** Fingerprint of those files, so the server can tell an agent that is behind the one it serves. */
const BUILD = AGENT_FILES.reduce((h, f) => h.update(fs.readFileSync(path.join(AGENT_DIR, f))), crypto.createHash('sha1')).digest('hex').slice(0, 12)
const HOME = os.homedir()
const STATE_DIR = process.env.CLAUDE_BRIDGE_HOME || path.join(HOME, '.claude-bridge')
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude')
const CLAUDE_BIN = process.env.CLAUDE_BRIDGE_CLAUDE || 'claude'
/** A Mac, or a Linux host (a server, usually without a screen): what only macOS has is left out on Linux. */
const IS_MAC = process.platform === 'darwin'
// A process's command line, or '' when it is gone. Linux reads /proc: a slim system (a container) may have no ps.
function pidCommand(pid) {
  try {
    if (process.platform === 'linux') return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ')
    return execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}
const IS_LINUX = process.platform === 'linux'
const DEFAULT_BRANCHES = (process.env.CLAUDE_BRIDGE_DEFAULT_BRANCHES || 'main,develop,master').split(',')
const INSTRUCTION_FILES = (process.env.CLAUDE_BRIDGE_SYNC_FILES || 'SESSION.md,AGENTS.md,CLAUDE.md').split(',')
const TAIL_MS = 700
const STATUS_MS = 1500
/** How long a pasted message may sit before the agent checks that it started a turn. */
const VERIFY_MS = 5_000
/** An idle prompt with an open turn is only believed after this much silence (a missed Stop hook). */
const IDLE_CLOSE_MS = 15_000
/** How long a dialog answer waits for the prompt to let go of the keyboard. */
const FOCUS_WAIT_MS = 60_000
/** A dialog that comes back this often within the window is explained once instead of asked again. */
const REPEAT_WINDOW_MS = 900_000
const FOLDER_MS = 30_000
/** Folder syncs (git, `gh pr view`) running at once across sessions; the rest wait for a later tick. */
const FOLDER_PAR = 3
/** Extra transcript reads after a turn ends, in case its last line is written after the Stop hook. */
const END_TAIL_MS = [300, 1000, 2500, 5000]
const MAX_CHUNK = 256 * 1024
const MAX_FILE = 256 * 1024
const HEALTH_MS = 15_000
const STARTED = Date.now()
const KEYS = new Set(['Enter', 'Escape', 'Up', 'Down', 'Left', 'Right', 'Tab', 'BTab', 'BSpace', 'Space', 'C-c', 'y', 'n', ...'0123456789'])

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args.splice(i, 2)[1] : undefined
}
const portArg = flag('port')
const nameArg = flag('name')
const kindArg = flag('kind')
/** `--mux tmux`: new sessions too stay in tmux; `--mux auto` goes back to zeropty when it is installed (REQ-F-794). */
const muxArg = flag('mux')
const bool = (name) => args.includes(`--${name}`) && !!args.splice(args.indexOf(`--${name}`), 1)
const noOpen = bool('no-open')
const noAutoUpdateArg = bool('no-auto-update')
const autoUpdateArg = bool('auto-update')
const noChromeArg = bool('no-chrome')
const chromeArg = bool('chrome')
const keepAwakeArg = bool('keep-awake')
const allowSleepArg = bool('allow-sleep')
/** `link --visible`: the running agent opens the headless browser's profile in a visible window to sign in (REQ-F-833). */
const visibleArg = bool('visible')
/** `local --full on|off|open|status`: the web screen from this Mac's own signed server (REQ-F-902). */
const fullArg = bool('full')
/** Started by launchd as the background service: never asks, never opens a browser. */
const asService = bool('service')
/** Started by `start` (cron, Raycast, a login item) with no terminal: not saved, like --service (REQ-F-813). */
const detached = bool('detached')
/** Nobody at a terminal: the service, or a `start` child. Where each place uses which is in SPEC REQ-F-813. */
const unattended = asService || detached
/** `--supervisor none|auto`: whether this Mac keeps a launchd/systemd service (saved as agent.json `supervisor`). */
const supervisorArg = flag('supervisor')
// What is left is an optional site address and an optional command: doctor | link | service install|uninstall|status
// The address after `headless` is a sign-in address, not the site's.
const siteArg = args.find((a, i) => /^https?:\/\//.test(a) && args[i - 1] !== 'headless')
const words = args.filter((a) => a !== siteArg)
const doctorOnly = words[0] === 'doctor'
const linkOnly = words[0] === 'link'
/** `headless <sign-in address>`: a host with no browser of its own signs its headless browser in (REQ-F-798). */
const headlessLogin = words[0] === 'headless' ? words[1] || '' : null
const serviceCmd = words[0] === 'service' ? words[1] || 'status' : null
const awakeCmd = words[0] === 'awake' ? words[1] || 'status' : null
/** `start`: start the agent in the background unless one already runs; exit 0 (REQ-F-813). */
const startCmd = words[0] === 'start'
/** `trust …`: pairing, devices and the mode, at this Mac's terminal only (REQ-S-090). */
const trustCmd = words[0] === 'trust'
/** `local …`: the local screen's link, on/off and its bundles, at this Mac's terminal only (REQ-F-843). */
const localCmd = words[0] === 'local'
/** `screen on|off|status`: a virtual screen for this machine's sessions, Linux (REQ-F-935). */
const screenCmd = words[0] === 'screen'
if (words[0] && !trustCmd && !localCmd && !screenCmd && !doctorOnly && !linkOnly && !startCmd && headlessLogin === null && !['install', 'uninstall', 'status'].includes(serviceCmd) && !['setup', 'remove', 'status'].includes(awakeCmd)) {
  console.error(`모르는 명령입니다: ${words.join(' ')}`)
  process.exit(1)
}

/**
 * `agent.mjs awake setup|remove|status`: the one root step behind "덮개를 닫아도 켜 두기". It installs a sudoers rule
 * that lets this user run exactly `pmset -a disablesleep 0` and `… 1` without a password, and nothing else.
 */
if (awakeCmd) {
  const file = '/etc/sudoers.d/claude-bridge-pmset'
  const user = os.userInfo().username
  if (!/^[a-z_][a-z0-9_.-]*$/i.test(user)) (console.error(`사용자 이름을 sudoers 에 쓸 수 없습니다: ${user}`), process.exit(1))
  try {
    if (awakeCmd === 'setup') {
      const tmp = path.join(os.tmpdir(), `claude-bridge-sudoers-${process.pid}`)
      fs.writeFileSync(tmp, `# claude-bridge: 덮개를 닫아도 켜 두기 (pmset disablesleep 만 허용)\n${user} ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 0, /usr/bin/pmset -a disablesleep 1\n`, { mode: 0o440 })
      execFileSync('/usr/sbin/visudo', ['-cf', tmp], { stdio: 'inherit' })
      console.log('관리자 비밀번호를 물으면 넣어 주세요 (한 번만).')
      execFileSync('/usr/bin/sudo', ['/usr/bin/install', '-m', '0440', '-o', 'root', '-g', 'wheel', tmp, file], { stdio: 'inherit' })
      fs.rmSync(tmp, { force: true })
      console.log(`설정했습니다: ${file}\n이제 사이트의 기기 화면에서 "덮개를 닫아도 켜 두기" 를 켤 수 있습니다.`)
    } else if (awakeCmd === 'remove') {
      execFileSync('/usr/bin/sudo', ['/usr/bin/pmset', '-a', 'disablesleep', '0'], { stdio: 'inherit' })
      execFileSync('/usr/bin/sudo', ['/bin/rm', '-f', file], { stdio: 'inherit' })
      console.log('덮개를 닫으면 잠들게 되돌리고 설정을 지웠습니다.')
    } else {
      const ok = (() => {
        try {
          execFileSync('/usr/bin/sudo', ['-n', '-l', '/usr/bin/pmset', '-a', 'disablesleep', '1'], { stdio: 'ignore' })
          return true
        } catch {
          return false
        }
      })()
      console.log(ok ? `설정돼 있습니다 (${file})` : '설정돼 있지 않습니다. node ~/.claude-bridge/agent.mjs awake setup')
    }
    process.exit(0)
  } catch (e) {
    console.error(`하지 못했습니다: ${e.message}`)
    process.exit(1)
  }
}

if (!doctorOnly) {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 })
  // mkdir's mode does nothing for a folder that is already there (the installer made it 0755): this one holds the
  // agent key and every conversation's copy (R1-L11).
  try {
    fs.chmodSync(STATE_DIR, 0o700)
    fs.chmodSync(path.join(STATE_DIR, 'agent.log'), 0o600)
  } catch {}
}
const configPath = path.join(STATE_DIR, 'agent.json')
const sessionsPath = path.join(STATE_DIR, 'sessions.json')
const readJson = (p, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch {
    return fallback
  }
}
const writeJson = (p, v) => {
  if (doctorOnly) return // `doctor` only looks: it leaves no config behind
  // agent.json's `trust` is changed only at this Mac's terminal (REQ-S-090): what is on disk wins over memory.
  if (p === path.join(STATE_DIR, 'agent.json') && v && typeof v === 'object') {
    const disk = readJson(p, {})
    if (disk.trust === undefined) delete v.trust
    else v.trust = disk.trust
    // And `trustSeal` (`trust seal on|off`): a config read at start must not turn sealing back off (REQ-S-098).
    if (disk.trustSeal === undefined) delete v.trustSeal
    else v.trustSeal = disk.trustSeal
    // And `trustQuiet` (`trust quiet add|rm`, REQ-F-850): the ends that mark sealed answers quiet.
    if (disk.trustQuiet === undefined) delete v.trustQuiet
    else v.trustQuiet = disk.trustQuiet
    // So is `localUi` (the local screen, LOCAL-UI-DESIGN §3): `local on|off|ota` writes it, no server command does.
    if (disk.localUi === undefined) delete v.localUi
    else v.localUi = disk.localUi
    // And `localFull` (local --full, REQ-F-902): `local --full on|both|off` at this terminal writes it; the one other
    // writer is commands.localoff, which only turns it off and only for the local server's own screen (REQ-F-925).
    if (disk.localFull === undefined) delete v.localFull
    else v.localFull = disk.localFull
  }
  fs.writeFileSync(`${p}.tmp`, JSON.stringify(v, null, 2), { mode: 0o600 })
  fs.renameSync(`${p}.tmp`, p)
}

// Which key generation this is. Keys made before 1.140 were on tmux command lines (`ps`, and from there pasted into
// conversations), so an agent still on generation 1 changes its key once a bridge tab that can take a new one is
// linked (R1-M8). Changing it later: the site's 복구 동작 `rekey`.
const KEY_GEN = 2
/** How long the key before a change still opens the agent: the tabs of other browsers on this Mac catch up meanwhile. */
const OLD_KEY_MS = 15 * 60_000
/** How often the key's age is looked at; it changes by itself at KEY_ROTATE_MS (guard.mjs). */
const KEY_ROTATE_CHECK_MS = 10 * 60_000
const config = readJson(configPath, {})
config.hostId ||= crypto.randomBytes(16).toString('hex')
// A key made here is already of this generation: it has never been on a command line, so it is not changed again.
if (!config.key) Object.assign(config, { key: crypto.randomBytes(24).toString('base64url'), keyGen: KEY_GEN, keyAt: Date.now() })
// What Claude Code's hooks in a bridge session prove themselves with. Not the key above: it opens only /hook and
// /statusline, and it is read by curl from a file, so it is on no command line and in no environment (`ps` shows
// both, and their output gets pasted).
config.hookKey ||= crypto.randomBytes(24).toString('base64url')
/** This Mac's keys, which nothing sent to the site may carry (REQ-S-081): a session that ran `ps` or read a file could quote one. */
const ownKeys = () => [config.key, config.oldKey?.key, config.hookKey]
// A key changed before retired keys were remembered is still in oldKey: remembered too, so its browsers find their way back.
if (config.oldKey?.key && !(config.retiredKeys ?? []).includes(keyPrint(config.oldKey.key))) config.retiredKeys = retireKey(config.retiredKeys, config.oldKey.key)
config.site = (siteArg || config.site || '').replace(/\/+$/, '')
config.port = Number(portArg || config.port || 4317)
if (trustCmd) {
  // Never through the running agent's HTTP: the confirmation is a file in trust/ that only this user can write.
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const code = await trustCli(words.slice(1), { stateDir: STATE_DIR, configPath, hostId: config.hostId, ask: (q) => rl.question(q) })
  rl.close()
  process.exit(code)
}
if (screenCmd) process.exit(await deskCli(words.slice(1), { stateDir: STATE_DIR }))
if (localCmd && fullArg) {
  // The build is checked here and again by the running agent before it runs it; the switch itself is the agent's.
  const lf = new LocalFull({ dir: path.join(STATE_DIR, 'localfull') })
  const running = () => fetch(`http://127.0.0.1:${config.port}/ping`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok).catch(() => false)
  const open = noOpen ? null : (link) => spawn('open', [link], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
  process.exit(await localFullCli(words.slice(1), { configPath, lf, site: config.site, agentPort: config.port, open, running }))
}
if (localCmd) {
  // A ticket is a file in localui/ that only this user can write: the running agent takes it at /local/api/login.
  const ui = new LocalUi({ dir: path.join(STATE_DIR, 'localui'), builtin: { doc: LOCAL_DOC, sig: LOCAL_SIG, bundle: LOCAL_BUNDLE }, log: (level, m) => level !== 'info' && console.error(m) })
  const running = () => fetch(`http://127.0.0.1:${config.port}/ping`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok).catch(() => false)
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open'
  const screenless = process.platform !== 'darwin' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY
  const open = noOpen || screenless ? null : (link) => spawn(opener, [link], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
  process.exit(await localCli(words.slice(1), { configPath, ui, port: config.port, open, running }))
}
if (!/^https?:\/\//.test(config.site) && !doctorOnly && !['status', 'uninstall'].includes(serviceCmd)) {
  console.error(`사용법:
  node agent.mjs <사이트 주소> service install   백그라운드 서비스로 설치 (로그인하면 자동으로 켜짐, 터미널 불필요)
  node agent.mjs service status | uninstall     서비스 상태 보기 / 제거
  node agent.mjs link                           연동 페이지 링크를 다시 열기
  node agent.mjs link --visible                 헤드리스 연동의 Chrome 프로필을 보이는 창으로 열어 프록시 로그인
  node agent.mjs doctor                         점검만 하고 끝냄
  node agent.mjs <사이트 주소>                   이 터미널에서 직접 실행 (터미널을 닫으면 꺼짐)
  node agent.mjs headless '<로그인 주소>'          화면 없는 기기: 헤드리스 브라우저를 그 주소로 로그인시켜 연동
옵션: --port 4317  --kind imac|macbook|macmini|macstudio|server|other  --name "내 아이맥"  --keep-awake|--allow-sleep  --no-open  --mux tmux|auto`)
  process.exit(1)
}

// ---------- background service (launchd on macOS, systemd --user on Linux) ----------

const LABEL = process.env.CLAUDE_BRIDGE_LABEL || 'dev.claude-bridge.agent'
const PLIST = path.join(HOME, 'Library/LaunchAgents', `${LABEL}.plist`)
const DOMAIN = `gui/${process.getuid?.() ?? ''}`
const SELF = fileURLToPath(import.meta.url)
const PID_FILE = path.join(STATE_DIR, 'agent.pid')
const launchctl = (...argv) => {
  try {
    return { ok: true, out: execFileSync('/bin/launchctl', argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
  } catch (e) {
    return { ok: false, out: String(e.stderr || e.message) }
  }
}
const UNIT = path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'systemd/user', `${LABEL}.service`)
const systemctl = (...argv) => {
  try {
    return { ok: true, out: execFileSync('systemctl', ['--user', ...argv], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ''}${e.stderr || e.message}` }
  }
}
/** Where the service is written down: the launchd plist or the systemd unit. */
const SERVICE_FILE = IS_MAC ? PLIST : UNIT
const serviceLoaded = () => (IS_MAC ? launchctl('print', `${DOMAIN}/${LABEL}`).ok : systemctl('is-active', '--quiet', `${LABEL}.service`).ok)
/** Stops the service and takes it off boot, leaving its file. */
const serviceOff = () => (IS_MAC ? launchctl('bootout', `${DOMAIN}/${LABEL}`) : systemctl('disable', '--now', `${LABEL}.service`))
/**
 * Linux: a user's services stop when the user's last login ends, and do not start at boot, unless systemd keeps a
 * manager for that user ("linger"). Turning it on needs root, so it is only said. null when it cannot be read.
 */
function lingerOn() {
  try {
    return execFileSync('loginctl', ['show-user', os.userInfo().username, '-p', 'Linger', '--value'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim() === 'yes'
  } catch {
    return null
  }
}
const LINGER_FIX = `sudo loginctl enable-linger ${os.userInfo().username}`
const pingAgent = () => fetch(`http://127.0.0.1:${config.port}/ping`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json()).then((j) => j.agent === 'claude-bridge', () => false)
const bridgeLink = () => `${config.site}/bridge#port=${config.port}&key=${config.key}`

if (serviceCmd === 'status') {
  const loaded = serviceLoaded()
  console.log(`서비스: ${fs.existsSync(SERVICE_FILE) ? (loaded ? '설치됨, 켜져 있음' : '설치됨, 꺼져 있음') : '설치 안 됨'}`)
  if (IS_LINUX && lingerOn() === false) console.log(`  로그아웃하면 서비스도 멈추고, 재부팅 뒤에는 로그인해야 켜집니다. 늘 켜 두려면: ${LINGER_FIX}`)
  console.log(`에이전트: ${(await pingAgent()) ? `127.0.0.1:${config.port} 에서 응답함` : '응답 없음'}`)
  console.log(`로그: ${path.join(STATE_DIR, 'service.log')}`)
  process.exit(0)
}
if (serviceCmd === 'uninstall') {
  serviceOff()
  fs.rmSync(SERVICE_FILE, { force: true })
  if (IS_LINUX) systemctl('daemon-reload')
  console.log('서비스를 제거했습니다. 에이전트는 더 이상 자동으로 켜지지 않습니다. 설정과 로그는 ~/.claude-bridge 에 남아 있습니다.')
  process.exit(0)
}
if (linkOnly && visibleArg) {
  // The running agent owns the headless browser and its profile, so it is the one that opens the visible window.
  const r = await fetch(`http://127.0.0.1:${config.port}/visible-login`, { method: 'POST', headers: { 'X-Bridge-Key': config.hookKey ?? '' }, signal: AbortSignal.timeout(20_000) })
    .then((x) => x.json())
    .catch(() => null)
  if (!r) {
    console.error(`에이전트가 응답하지 않습니다 (127.0.0.1:${config.port}). 에이전트를 켠 뒤 다시 실행해 주세요 (상태: node ${SELF} service status).`)
    process.exit(1)
  }
  if (!r.ok) {
    console.error(r.error || '보이는 창을 열지 못했습니다')
    process.exit(1)
  }
  console.log(r.note)
  process.exit(0)
}
if (linkOnly) {
  console.log(bridgeLink())
  if (process.platform === 'darwin') spawn('open', [bridgeLink()], { stdio: 'ignore', detached: true }).unref()
  process.exit(0)
}
/**
 * Where `headless` leaves the sign-in address for the running agent, which takes it within a minute (heal) or when it
 * starts. The agent, not this command, turns 헤드리스 연동 모드 on: it writes agent.json from what it holds.
 */
const HEADLESS_LOGIN = path.join(STATE_DIR, 'headless-login')
if (headlessLogin !== null) {
  const ok = siteLogin(headlessLogin, config.site)
  if (!ok) {
    console.error(`${config.site} 의 로그인 주소가 아닙니다. 사이트의 기기 화면 → "화면 없는 기기 연결" 에서 주소를 만들어 붙여 넣어 주세요 (5분 동안 한 번).`)
    process.exit(1)
  }
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 })
  fs.writeFileSync(HEADLESS_LOGIN, ok, { mode: 0o600 })
  const up = await pingAgent()
  console.log(up ? '받았습니다. 에이전트가 1분 안에 헤드리스 브라우저를 그 주소로 로그인시키고 연동합니다. 사이트의 기기 목록에 이 기기가 뜨는지 보세요.' : `받았습니다. 에이전트가 켜지면 그 주소로 로그인합니다. 지금은 에이전트가 응답하지 않습니다 (상태: node ${SELF} service status).`)
  process.exit(0)
}

// ---------- which device is this ----------

const KINDS = { imac: '아이맥', macbook: '맥북', macmini: '맥미니', macstudio: '맥 스튜디오', server: '서버', other: '기타' }
function detectKind() {
  if (!IS_MAC) return IS_LINUX ? 'server' : 'other'
  try {
    const model = /Model Name:\s*(.+)/.exec(execFileSync('/usr/sbin/system_profiler', ['SPHardwareDataType'], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }))?.[1] ?? ''
    return /iMac/i.test(model) ? 'imac' : /MacBook/i.test(model) ? 'macbook' : /Mac mini/i.test(model) ? 'macmini' : /Mac Studio/i.test(model) ? 'macstudio' : 'other'
  } catch {
    return 'other'
  }
}
if (supervisorArg && !['none', 'auto'].includes(supervisorArg)) {
  console.error('--supervisor 는 none 또는 auto 입니다')
  process.exit(1)
}
if (supervisorArg === 'none') config.supervisor = 'none'
if (supervisorArg === 'auto') delete config.supervisor
if (muxArg && !['tmux', 'auto'].includes(muxArg)) {
  console.error('--mux 는 tmux 또는 auto 입니다')
  process.exit(1)
}
if (kindArg && !KINDS[kindArg]) {
  console.error(`--kind 는 ${Object.keys(KINDS).join(', ')} 중 하나입니다`)
  process.exit(1)
}
if (keepAwakeArg) config.keepAwake = true
if (allowSleepArg) config.keepAwake = false
// Remembered, so the background service started by launchd (which passes no flags) keeps the choice.
if (noAutoUpdateArg) config.noAutoUpdate = true
if (autoUpdateArg) config.noAutoUpdate = false
// Claude in Chrome for the sessions this agent starts (claude --chrome): on unless agent.json says chrome: false.
if (noChromeArg) config.chrome = false
if (chromeArg) config.chrome = true
// Written out, so the choice can be seen (and changed) in agent.json.
config.chrome ??= true
const noAutoUpdate = !!config.noAutoUpdate
if (kindArg) config.kind = kindArg
if (muxArg === 'tmux') config.mux = 'tmux'
if (muxArg === 'auto') delete config.mux
if (nameArg) config.name = nameArg
// First run: ask which device this is, so hosts and their logs can be told apart on the site.
if ((!config.kind || !config.name) && !doctorOnly) {
  const guess = config.kind || detectKind()
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    // Enter or Ctrl+D takes the suggestion.
    const ask = (q) => rl.question(q).then((a) => a.trim(), () => '')
    const keys = Object.keys(KINDS)
    if (!config.kind) {
      console.log('이 기기는 무엇인가요?')
      keys.forEach((k, i) => console.log(`  ${i + 1}) ${KINDS[k]}${k === guess ? '  (감지됨)' : ''}`))
      const a = await ask(`번호 [${keys.indexOf(guess) + 1}]: `)
      config.kind = keys[Number(a) - 1] ?? guess
    }
    if (!config.name) {
      const suggested = ['other', 'server'].includes(config.kind) ? os.hostname().replace(/\.local$/, '') : KINDS[config.kind]
      config.name = (await ask(`사이트에 보일 이름 [${suggested}]: `)).slice(0, 60) || suggested
    }
    rl.close()
  } else {
    config.kind ||= guess
    config.name ||= ['other', 'server'].includes(config.kind) ? os.hostname().replace(/\.local$/, '') : KINDS[config.kind]
  }
}
// What `start` gives its child: cron and Raycast run with a bare PATH (no tmux, claude, git) and maybe another state folder.
if (process.stdin.isTTY && !doctorOnly && !startCmd) {
  config.launchEnv = { PATH: process.env.PATH, ...(process.env.CLAUDE_BRIDGE_HOME ? { CLAUDE_BRIDGE_HOME: STATE_DIR } : {}), ...(process.env.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR } : {}) }
}
writeJson(configPath, config)

if (startCmd) {
  // Already running: the agent of agent.pid (the way `service install` finds it), a service that starts it, or one that answers.
  const pid = Number(readJson(PID_FILE, 0))
  let pidAgent = false
  try {
    pidAgent = !!pid && pid !== process.pid && pidCommand(pid).includes('agent.mjs')
  } catch {}
  const why = pidAgent ? `에이전트가 이미 켜져 있습니다 (pid ${pid})` : fs.existsSync(SERVICE_FILE) ? `백그라운드 서비스가 설치돼 있어 서비스가 에이전트를 띄웁니다 (상태: node ${SELF} service status)` : (await pingAgent()) ? `에이전트가 이미 응답합니다 (포트 ${config.port})` : ''
  if (why) {
    console.log(why)
    process.exit(0)
  }
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 })
  const logFile = path.join(STATE_DIR, 'detached.log')
  const out = fs.openSync(logFile, 'a', 0o600)
  const at = fs.statSync(logFile).size
  spawn(process.execPath, [SELF, ...(config.site ? [config.site] : []), '--no-open', '--detached'], { detached: true, stdio: ['ignore', out, out], cwd: HOME, env: { ...process.env, ...config.launchEnv } }).unref()
  let up = false
  for (let i = 0; i < 40 && !up; i++) {
    await new Promise((r) => setTimeout(r, 250))
    // The child moves to the next port only when it is not detached; it may still write a port it was given.
    config.port = readJson(configPath, config).port
    up = await pingAgent()
  }
  if (!up) {
    const tail = fs.readFileSync(logFile, 'utf8').slice(at).split('\n').slice(-20).join('\n')
    console.error(`에이전트를 띄웠지만 응답하지 않습니다. 로그: ${logFile}\n${tail}`)
    process.exit(1)
  }
  console.log(`에이전트를 백그라운드로 띄웠습니다 (127.0.0.1:${config.port}). 로그: ${logFile}`)
  if (process.stdin.isTTY && !config.linkedAt) console.log(`처음 연동하는 브라우저라면: node ${SELF} link`)
  process.exit(0)
}

// tmux is what a session runs in when zeropty is not there (or the Mac keeps to tmux): offered now rather than missed later.
if (process.stdin.isTTY && process.platform === 'darwin' && !process.env.CLAUDE_BRIDGE_SKIP_TOOL_PROMPT && !doctorOnly) {
  const has = (cmd) => {
    try {
      execFileSync('/usr/bin/which', [cmd], { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  }
  if (!has('tmux')) {
    if (has('brew')) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
      const a = await rl.question('tmux 가 없습니다. Homebrew 로 설치할까요? (brew install tmux) [Y/n]: ').then((x) => x.trim().toLowerCase(), () => 'n')
      rl.close()
      if (a === '' || a === 'y' || a === 'yes') {
        try {
          execFileSync('brew', ['install', 'tmux'], { stdio: 'inherit' })
        } catch {
          console.log('tmux 설치에 실패했습니다. 에이전트는 켜지만 세션은 tmux 를 설치한 뒤에 시작할 수 있습니다.')
        }
      }
    } else console.log('tmux 가 없습니다. https://brew.sh 로 Homebrew 를 설치한 뒤 `brew install tmux` 를 실행해 주세요. 에이전트는 켜지만 세션은 그 뒤에 시작할 수 있습니다.')
  }
}
const SITE_ORIGIN = doctorOnly ? '' : new URL(config.site).origin

/**
 * sid -> session. Kept on disk: cwd, tmux, autoPush, autoAllow, conv (the Claude Code conversation id, which
 * `/clear` changes while the bridge session stays the same). Everything else is rebuilt while running:
 * the transcript position (offset, lineNo, skip), the turn, running tools, held messages, the open card.
 */
const sessions = new Map(Object.entries(readJson(sessionsPath, {})))
const saveSessions = () =>
  writeJson(sessionsPath, Object.fromEntries([...sessions].map(([id, s]) => [id, { cwd: s.cwd, tmux: s.tmux, ...(s.mux === 'zeropty' ? { mux: 'zeropty' } : {}), ...(s.mux === 'zeropty' && s.zsock ? { zsock: s.zsock } : {}), autoPush: s.autoPush, autoAllow: !!s.autoAllow, ...(s.autoAllow && s.allowAll ? { allowAll: true } : {}), ...(s.autoAllow && s.autoAllowSigned ? { autoAllowSigned: true } : {}), conv: s.conv, model: s.model, effort: s.effort, mode: s.mode, ...(s.chrome === false ? { chrome: false } : {}), sysPrompt: s.sysPrompt, launchedAt: s.launchedAt, ...(s.aliveAt ? { aliveAt: s.aliveAt } : {}), ...(s.alive === false ? { alive: false } : {}), ...(s.held?.length ? { held: s.held } : {}), ...(s.refreshAfter ? { refreshAfter: true } : {}), ...(s.lineBase ? { lineBase: s.lineBase } : {}), ...(s.mdFile ? { mdFile: s.mdFile } : {}), ...(s.account ? { account: s.account } : {}), ...(s.forkOf ? { forkOf: s.forkOf } : {}), ...(s.worktreeGone ? { worktreeGone: s.worktreeGone } : {}), ...(s.here ? { here: s.here } : {}), ...(s.bridgeTools ? { bridgeTools: s.bridgeTools } : {}), ...(s.routing ? { routing: s.routing } : {}), ...(s.turnEndAt ? { turnEndAt: s.turnEndAt } : {}), ...(s.tidyNoticeAt ? { tidyNoticeAt: s.tidyNoticeAt } : {}), ...(s.past ? { past: s.past } : {}), ...(reopenOf(s).size ? { reopenFor: [...reopenOf(s)] } : {}), ...(isClaude(s) ? {} : { runner: s.runner, ...(s.rollout ? { rollout: s.rollout } : {}), ...(s.codexMode ? { codexMode: s.codexMode } : {}), ...(s.codexEffort ? { codexEffort: s.codexEffort } : {}), ...(typeof s.codexModel === 'string' ? { codexModel: s.codexModel } : {}), ...(s.forkFrom && !s.rollout ? { forkFrom: s.forkFrom } : {}) }) }])))

/** Counters and last-seen facts reported in every health message. */
const stats = { sent: 0, commands: 0, lastCommand: null, lastError: null, lastTail: null, pageConnectedAt: null, pageConnects: 0, tools: {} }

/** Log lines not yet handed to the bridge page. They reach the server, where each host's log can be read. */
const pendingLogs = []
/**
 * @param {'info'|'warn'|'error'} level
 * @param {string} area what the agent was doing (a command name, 'push', 'link', ...)
 * @param {string} text
 * @param {string} [sid] the session it concerns
 */
function log(level, area, text, sid) {
  // A git error quotes the remote address as written, a token with it: never kept or sent that way.
  const entry = { ts: Date.now(), level, area, text: hideKeys(hideRemotes(text), ownKeys()).slice(0, 2000), sid }
  if (level === 'error') stats.lastError = { ts: entry.ts, area, sid, text: entry.text.slice(0, 300) }
  console.log(`${new Date(entry.ts).toISOString().slice(11, 19)} ${level.toUpperCase().padEnd(5)} [${area}]${sid ? ` ${sid.slice(0, 8)}` : ''} ${entry.text}`)
  pendingLogs.push(entry)
  if (pendingLogs.length > 1000) pendingLogs.shift()
  if (!doctorOnly) fs.appendFile(path.join(STATE_DIR, 'agent.log'), `${JSON.stringify(entry)}\n`, { mode: 0o600 }, () => {})
}
function flushLogs() {
  if (anyWelcomed() && pendingLogs.length) emit({ t: 'logs', entries: pendingLogs.splice(0, 200) })
}
setInterval(flushLogs, 2000)
process.on('uncaughtException', (e) => {
  log('error', 'agent', `처리되지 않은 오류로 종료: ${e.stack || e.message}`)
  setTimeout(() => process.exit(1), 300)
})

function run(cmd, argv, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, argv, { maxBuffer: 16 * 1024 * 1024, timeout: 60_000, ...opts, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...opts.env } }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: String(stdout).trim(), err: String(stderr).trim() || (err ? String(err.message) : '') }),
    )
  })
}
// ---------- the terminal program: zeropty or tmux (REQ-F-794, agent/mux.mjs) ----------

const ZP = zeroptyPaths(STATE_DIR)
/** Whether this agent's zeropty is unpacked: new sessions start in it from then on. */
let zeroptyReady = zeroptyInstalled(ZP)
/**
 * The bridge's own zeropty socket (REQ-F-841), and the default one agents up to 1.385 used. A terminal started from
 * now on lives on ZP_SOCK; one already running on the old socket is found and driven there until it ends or the
 * session is opened again. The old socket's server is never ended by the bridge: other zeropty sessions may be on it.
 */
const ZP_SOCK = zeroptySock(STATE_DIR)
const ZP_LEGACY = legacyZeroptySock(process.env, HOME)
/** The terminal names that live in zeropty, each with its socket. Every other name (an older session, one kept to tmux) is tmux's. */
const zeroptyNames = new Map()
for (const s of sessions.values()) if (muxOf(s) === 'zeropty' && s.tmux) zeroptyNames.set(s.tmux, sockOf(s, ZP_LEGACY))
/** Said once at start: how many sessions are still on the old socket. */
function logOldSocket() {
  const old = [...zeroptyNames.values()].filter((x) => x === ZP_LEGACY).length
  if (old && ZP_LEGACY !== ZP_SOCK) log('info', 'zeropty', `옛 소켓(${ZP_LEGACY})의 세션 ${old}개는 끝나거나 다시 열 때까지 거기서 다룹니다. 새 세션은 ${ZP_SOCK}`)
}
/** Run with zeropty's own environment (mux.mjs muxEnv): its server keeps what the command that started it had. */
const ZP_ENV = muxEnv({ ...process.env, GIT_TERMINAL_PROMPT: '0' })
const muxProgram = (name) => (zeroptyNames.has(name) ? { bin: ZP.bin, env: zeroptyEnv(ZP_ENV, zeroptyNames.get(name)) } : { bin: 'tmux', env: process.env })
/** Where a terminal name goes from now on: a zeropty one always on the bridge's own socket. */
function placeTerminal(name, mux) {
  if (mux === 'zeropty') {
    try {
      fs.mkdirSync(path.dirname(ZP_SOCK), { recursive: true, mode: 0o700 })
      fs.chmodSync(path.dirname(ZP_SOCK), 0o700)
    } catch (e) {
      log('warn', 'zeropty', `소켓 폴더를 만들지 못함: ${e.message}`)
    }
    zeroptyNames.set(name, ZP_SOCK)
  } else zeroptyNames.delete(name)
}
/**
 * Set when claude in zeropty saw no terminal (the runtime adapter did not load: a claude built without BUN_OPTIONS,
 * or a machine that strips it): from then on, until the agent restarts, terminals start in tmux.
 */
let zeroptyNoTerminal = false
/** The backend a terminal that starts now gets. */
const newMux = () => pickMux({ force: zeroptyNoTerminal ? 'tmux' : config.mux, ready: zeroptyReady })
/** The runtime adapter claude loads in zeropty (mux.mjs TTY_ADAPTER). */
const TTY_ADAPTER_FILE = ttyAdapterPath(STATE_DIR)
/**
 * In zeropty a terminal is a socket, not a PTY: claude loads the runtime adapter to see a terminal, its binary left
 * as it is (no re-signed copy, no DYLD_INSERT_LIBRARIES). The file is written again if it is missing or changed.
 */
const ttyPrefix = (mux) => {
  if (mux !== 'zeropty') return ''
  writeTtyAdapter(TTY_ADAPTER_FILE)
  return adapterPrefix(TTY_ADAPTER_FILE, shq)
}
/** A tmux-style command for the terminal `name`, run by that terminal's program. */
const muxAt = (name, ...argv) => {
  const m = muxProgram(name)
  return new Promise((resolve) =>
    execFile(m.bin, argv, { maxBuffer: 16 * 1024 * 1024, timeout: 60_000, env: m.env }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: String(stdout).trim(), err: String(stderr).trim() || (err ? String(err.message) : '') }),
    ),
  )
}
/** Named `tmux` from before zeropty: the terminal is the command's own `-t` (or `new-session -s`). */
const tmux = (...argv) => muxAt(targetName(argv), ...argv)
/** Output as printed: a screen's leading spaces and blank lines mean something. */
const tmuxRaw = (...argv) => {
  const m = muxProgram(targetName(argv))
  return new Promise((resolve) => execFile(m.bin, argv, { maxBuffer: 16 * 1024 * 1024, timeout: 15_000, env: m.env }, (err, stdout) => resolve(err ? '' : String(stdout))))
}
/** Fetched in the background at start: a failure only means new sessions keep starting in tmux. */
async function ensureZeropty() {
  // No release for this system (a Linux build is not out yet): its sessions run in tmux, and nothing is fetched.
  if (zeroptyReady || doctorOnly || !ZEROPTY) return
  // Kept to tmux with no zeropty session left: nothing would run in it.
  if (!needsZeropty({ force: config.mux, sessions: sessions.values() })) return
  const r = await installZeropty(STATE_DIR, { log: (m) => log('info', 'zeropty', m) })
  zeroptyReady = zeroptyInstalled(ZP)
  if (!r.ok) {
    log('warn', 'zeropty', `zeropty ${ZEROPTY.version} 를 받지 못함 (새 세션은 tmux 로, ${ZEROPTY_RETRY_MS / 60_000}분 뒤 다시): ${r.error}`)
    setTimeout(() => ensureZeropty().catch(() => {}), ZEROPTY_RETRY_MS).unref()
  } else if (!r.already) (zeroptyAt = Date.now()), (checkedAt = 0) // the checks say so with the next health message
}
const ZEROPTY_RETRY_MS = 30 * 60_000
/** When zeropty was unpacked: checks that began before it are run again. */
let zeroptyAt = 0
// GIT_SAFE: a folder's own git config (core.fsmonitor, hooks) runs nothing when the agent itself calls git (R1-L10).
const git = (dir, ...argv) => run('git', [...GIT_SAFE, '-C', dir, ...argv])
const isLink = (p) => {
  try {
    return fs.lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Where Claude Code keeps transcripts. `claude auth status` reports the real place; this is the default. */
let projectsDir = path.join(CLAUDE_DIR, 'projects')

// ---------- Claude accounts (agent/accounts.mjs) ----------

const accountsPath = path.join(STATE_DIR, 'accounts.json')
/**
 * The accounts added on this Mac: { id, name, dir, external? }. The main one (id '') is CLAUDE_DIR and is not in the
 * file. `external`: a linked folder, another tool's config folder (폴더 연결): bridge never writes in it itself.
 */
let accounts = readJson(accountsPath, []).filter((a) => a && a.id && safeAccountId(a.id) && typeof a.dir === 'string')
const saveAccounts = () => writeJson(accountsPath, accounts)
/** What `claude auth status` last said for each account id ('' is the main one). */
const accountAuth = new Map()
/**
 * Account id -> the terminal where its `claude auth login` waits for the code from the sign-in page: { name, at,
 * before (the signed-in account's hash then, accountHashOf), timer (closes it after LOGIN_WAIT_S) }.
 */
const logins = new Map()
/** Account id -> how its last sign-in on this page ended: { at, same } (same: sameAccountOf, never the address). */
const lastLogins = new Map()
/** The main account's global config, where its MCP servers and welcome marks are. */
const MAIN_CONFIG = process.env.CLAUDE_CONFIG_DIR ? path.join(CLAUDE_DIR, '.claude.json') : path.join(HOME, '.claude.json')
/** The config folder of an account id, or null when this Mac has no such account. */
const accountDir = (id) => (!id ? CLAUDE_DIR : (accounts.find((a) => a.id === id)?.dir ?? null))
/** Where an account's conversations are kept. */
const projectsOf = (id) => (!id ? projectsDir : path.join(accountDir(id) ?? path.join(STATE_DIR, 'accounts', id), 'projects'))
/** Every account's projects folder, the main one first. */
const allProjects = () => [{ account: '', dir: projectsDir }, ...accounts.map((a) => ({ account: a.id, dir: path.join(a.dir, 'projects') }))]
/** Whether an account id is a linked folder (폴더 연결), which bridge never changes. */
const isLinked = (id) => !!id && accounts.some((a) => a.id === id && a.external)
const LINKED_REFUSE = '연결한 폴더는 bridge 가 고치지 않아요. 로그인·로그아웃·설정은 그 폴더를 쓰는 도구에서 해 주세요'
/**
 * Why a session cannot start in a linked folder now, or null: checked again each time, since a link in its path may
 * have been pointed elsewhere (the main folder, another account) since it was linked.
 */
function linkedLaunchWhy(id) {
  const a = accounts.find((x) => x.id === id)
  if (!a) return '이 맥에 그 Claude 계정이 없어요'
  if (!fs.existsSync(a.dir)) return `연결한 설정 폴더가 없어요: ${tilde(a.dir)}`
  const why = linkDirWhy(a.dir, { home: HOME, mainDir: CLAUDE_DIR, stateDir: STATE_DIR, accountDirs: accounts.filter((x) => x.id !== id).map((x) => x.dir) })
  if (why) return `연결한 설정 폴더를 쓸 수 없어요: ${why}`
  if (a.real && realNative(a.dir) !== a.real) return '연결한 설정 폴더의 경로가 연결할 때와 다른 폴더를 가리켜요. 연결을 해제하고 다시 연결해 주세요'
  if (accountAuth.get(id)?.loggedIn === false) return '연결한 폴더가 로그인돼 있지 않아요. 그 폴더를 쓰는 도구에서 로그인하거나 맥 터미널에서 CLAUDE_CONFIG_DIR=<폴더> claude auth login 으로 로그인해 주세요'
  return null
}
/** Whether a running claude (another tool's, or a terminal's) holds this conversation in a Claude folder (sessions/<pid>.json) now. */
function convLive(dir, conv) {
  let names = []
  try {
    names = fs.readdirSync(path.join(dir, 'sessions')).filter((n) => /^\d+\.json$/.test(n))
  } catch {
    return false
  }
  for (const n of names) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, 'sessions', n), 'utf8'))
      if (j?.sessionId !== conv || !Number.isInteger(j.pid)) continue
      process.kill(j.pid, 0)
      return true
    } catch {}
  }
  return false
}

// ---------- the session logs, kept here (REQ-S-069) ----------

/** The numbered events of every session, as the server handed them down. The server keeps no copy. */
const store = new EventStore(path.join(STATE_DIR, 'events'))
/**
 * The log the local server (local --full) numbers is kept apart from the site's (REQ-S-106): it was made while this
 * Mac did not seal, so the site, linked again, never pages it out through `events` in plain.
 */
const lfStore = new EventStore(path.join(STATE_DIR, 'localfull', 'events'))
/** The log a link's server numbers: the local server's apart from the site's (REQ-S-106, REQ-F-924). */
const storeFor = (link) => (link?.kind === 'local' ? lfStore : store)
/** The log a command is about: the local server's commands are marked `signed: 'local'` (runCommand). */
const storeOf = (cmd) => (cmd?.signed === 'local' ? lfStore : store)
/** Pictures by id: the ones sent from the page, and the ones in the transcripts (tail). */
const IMAGES_DIR = path.join(STATE_DIR, 'images')
/** Transcripts as they were before 대화 기록 정리 (REQ-F-793): kept whole, never deleted by the agent. */
const TRIMMED_DIR = path.join(STATE_DIR, 'trimmed')
/** How much of a transcript one `export` answer carries (base64 makes it a third bigger on the way). */
const EXPORT_PART = 4 * 1024 * 1024
/** Log hand-overs kept, told in a batch to the server that handed them, so it stops holding them. */
function ackKept() {
  for (const l of linked()) if (l.welcomed && l.kept.length) emitTo(l, { t: 'logged', lids: l.kept.splice(0, 500) })
}
setInterval(ackKept, 500).unref()
/** sid -> when its numbers were last sent, and whether they changed since. */
const statsSent = new Map()
const STATS_MS = 60_000
/** A turn that ended is counted sooner: the statistics page is often opened right after one. */
const STATS_TURN_MS = 5_000
function sendStats(sid, force = false, gap = STATS_MS) {
  const was = statsSent.get(sid)
  if (!force && was && Date.now() - was.at < gap) return void ((was.dirty = true), (was.gap = Math.min(was.gap ?? STATS_MS, gap)))
  // Each server its own numbers, from the log it numbered (REQ-F-924).
  const each = linked().map((l) => [l, storeFor(l).all(sid)]).filter(([, events]) => events.length)
  if (!each.length) return
  statsSent.set(sid, { at: Date.now(), dirty: false })
  for (const [l, events] of each) emitTo(l, { t: 'stats', sid, stats: sessionStats(events), prs: prLinks(events) })
}
setInterval(() => {
  if (!anyWelcomed()) return
  for (const [sid, v] of statsSent) if (v.dirty && Date.now() - v.at >= (v.gap ?? STATS_MS)) sendStats(sid, true)
}, 2_000).unref()
/**
 * Every log touched in the statistics' range, once linked: one every 300 ms, so a Mac with many long logs keeps
 * reading its terminals while it counts.
 */
let statsQueue = []
function sendAllStats() {
  const from = Date.now() - 90 * 86_400_000
  const fresh = [...new Set(linked().map(storeFor))].flatMap((st) =>
    st.list().filter((sid) => {
      try {
        return fs.statSync(st.file(sid)).mtimeMs >= from
      } catch {
        return false
      }
    }),
  )
  const idle = !statsQueue.length
  statsQueue = [...new Set([...statsQueue, ...fresh])]
  if (!idle) return
  const next = () => {
    const sid = statsQueue.shift()
    if (!sid) return
    if (anyWelcomed()) sendStats(sid, true)
    setTimeout(next, 300).unref()
  }
  next()
}

const projectDir = (cwd, account = '') => path.join(projectsOf(account), cwd.replace(/[^a-zA-Z0-9]/g, '-'))
/** The transcript Claude Code writes for the session's current conversation. A hook's own path wins over the guess. */
const transcriptPath = (s, sid) => s.transcript || (isClaude(s) ? path.join(projectDir(s.cwd, s.account), `${s.conv || sid}.jsonl`) : mirrorPath(sid))
const expandHome = (p) => (p === '~' || p.startsWith('~/') ? path.join(HOME, p.slice(1)) : p)

// ---------- hooks (agent.json, REQ-F-821) ----------
// A command the Mac's owner names runs after a session starts, closes or ends a turn (guard.mjs hookList, runHook).

function agentHook(event, sid, cwd) {
  const runs = hookList(config.hooks, expandHome).out[`${event}.after`]
  if (!runs?.length) return
  const body = JSON.stringify({ name: event, at: Date.now(), session: { id: sid, cwd: cwd ?? '', host: os.hostname() } })
  for (const run of runs) runHook(run, body, HOME, (why) => log('warn', 'hook', `${event}.after → ${run} 실패: ${why}`, sid))
}

// ---------- link to the bridge page ----------

/** The one connected bridge page of the site (SSE response), which tab it is, and when that tab last did anything. */
let client = null
let clientTab = ''
/** Whether the linked tab is the headless browser's (헤드리스 연동 모드). */
let clientBg = false
/** Whether the linked tab takes a new key over its stream (web/relay.js from 1.154): only such a tab is sent one. */
let clientRekey = false
/** Whether the linked tab came with the previous key (still good for OLD_KEY_MS) instead of the current one. */
let clientOldKey = false
let clientSeen = 0
/**
 * The servers this Mac is linked to (REQ-F-924): the site through the bridge tab above, and its own local server while
 * local --full is on. With `local --full on` the local server takes the site's place; with `both` they are linked at
 * once, each with its own welcome, log, line count and sealing (the site's sealed, the local server's plain).
 */
const siteLink = newLink('site')
const localLink = newLink('local')
/** local --full on (not both): the local server in place of the site, whose tabs are turned away. */
const siteBlocked = () => lf.active && !lf.both
const linked = () => [...(client ? [siteLink] : []), ...(lf.active && lf.sink ? [localLink] : [])]
const anyWelcomed = () => linked().some((l) => l.welcomed)
const outOf = (link) => (link.kind === 'site' ? client : lf.active ? lf.sink : null)
/** The link whose command runs now (runCommand): its answers go back to it alone. */
const via = new AsyncLocalStorage()
/** The last 세션 정리 report this agent made (REQ-F-927), sent again to each server when it links. */
let lastTidyReport = null
const origin = () => via.getStore() ?? null
/** The link meant when nothing names one: the asker's, else the site's unless the local server took its place. */
const hereLink = () => origin() ?? (siteBlocked() ? localLink : siteLink)


// ---------- a Mac that does not trust the server (REQ-S-090~, docs/TRUST-DESIGN.md) ----------

const trust = new Trust({ stateDir: STATE_DIR, hostId: config.hostId })
let trustSeen = { at: 0, mode: 'off', seal: false, quiet: [] }
/** agent.json's `trust`, read again every 2 s: it is changed at the terminal (`trust mode`), never by the server. */
function trustMode() {
  const t = Date.now()
  if (t - trustSeen.at < 2000) return trustSeen.mode
  const cfg = readJson(configPath, {})
  const mode = modeOf(cfg, trust.devices().length)
  const seal = sealChosen(cfg)
  if (trustSeen.at && mode !== trustSeen.mode) log('info', 'trust', `모드 ${trustSeen.mode} → ${mode}`)
  if (trustSeen.at && seal !== trustSeen.seal) log('info', 'trust', `봉인 ${seal ? '켬' : '끔'}`)
  // 조용한 답 (REQ-F-850): the ends set at this terminal (`trust quiet`), never the server's, mark sealed answers.
  trustSeen = { at: t, mode, seal, quiet: quietChosen(cfg) }
  trustSettle(mode)
  return mode
}
// What the page shows of this Mac's trust (mode, the pairing window, its devices) follows the terminal's changes.
let trustShown = ''
setInterval(() => {
  const i = trustInfo()
  const now = `${i.mode}|${i.seal}|${i.window}|${i.devices.map((d) => d.id).join(',')}`
  if (trustShown && now !== trustShown) helloAll()
  trustShown = now
}, 2000).unref()
const trustOn = () => trustMode() !== 'off'
/**
 * While trust is on a copy (fork, lightfork) keeps the original's 전부 허용 when a signature turned it on there: the
 * server's set for the copy would be unsigned and refused (REQ-F-860). With trust off the server sends that set.
 */
function keepSignedAllow(s, from) {
  if (!trustOn() || !from.autoAllow || !from.autoAllowSigned) return
  Object.assign(s, { autoAllow: true, autoAllowSigned: true, ...(from.allowAll ? { allowAll: true } : {}) })
}
/**
 * Whether what goes to a link is sealed (§6, 1.394): only the site's (the local server is this Mac's own, REQ-S-105),
 * chosen at the terminal, a mode, and a device to read it.
 */
const sealsFor = (link) => link?.kind === 'site' && !siteBlocked() && trust.sealing(trustMode()) && trustSeen.seal
/** Whether what is made now is sealed: for the link whose command runs, else for the site (the stricter of the two). */
const trustSealing = () => sealsFor(origin() ?? siteLink)
/** For what goes to every linked server (not an answer): the site's, whoever asked. */
const siteSeals = () => sealsFor(siteLink)
const trustInfo = () => trust.info(trustMode(), trustSeen.seal)
const enforcing = () => trustMode() === 'enforce'
/**
 * Once, when the mode really becomes enforce: what came in unsigned before is not carried into it (§2.4). Held
 * messages without the Mac's own `signed` mark go, and 전부 허용 that no signature turned on goes off.
 */
function trustSettle(mode) {
  const file = path.join(trust.p.dir, 'state.json')
  const st = readJson(file, {})
  if (st.mode === mode) return
  try {
    trust.ensure()
    if (mode === 'enforce') {
      let dropped = 0
      let offs = 0
      for (const [sid, s] of sessions) {
        const keep = (s.held ?? []).filter((h) => h.signed)
        dropped += (s.held?.length ?? 0) - keep.length
        s.held = keep
        if (s.autoAllow && !s.autoAllowSigned) ((s.autoAllow = false), (s.allowAll = false), offs++, note(sid, '🔐 이 맥이 서명된 명령만 받게 되어 *전부 허용* 을 껐어요.'))
      }
      if (dropped || offs) saveSessions()
      sudoForget()
      trust.audit(`enforce: 서명 없던 붙잡은 글 ${dropped}개 버림, 전부 허용 ${offs}개 끔`)
    }
    fs.writeFileSync(file, JSON.stringify({ mode, at: Date.now() }), { mode: 0o600 })
  } catch (e) {
    log('error', 'trust', `모드를 바꾸며 정리하지 못함: ${e.message}`)
  }
}
/** The prompt a session starts with while trust is on: this Mac's own, never the server's. */
function trustPrompt() {
  try {
    return fs.readFileSync(trust.p.prompt, 'utf8').slice(0, 8000)
  } catch {
    return TRUST_DEFAULT_PROMPT
  }
}
/** The same words as the server's BUILTIN_DEFAULT_PROMPT (server/store.go). */
const TRUST_DEFAULT_PROMPT = '나는 한국어를 읽어. 페이지에 보이는 글은 모두 한국어로 써 줘: 최종 답, 도구를 쓰는 사이사이 쓰는 짧은 설명까지. 코드·명령·파일 경로·식별자·인용한 출력은 원래 그대로 둬.'
function trustRefuse(cmd, why) {
  log('warn', 'trust', `거부: ${cmd.t}${cmd.op ? `/${cmd.op}` : ''} (${why})`, cmd.sid)
  trust.audit(`refused ${cmd.t}${cmd.op ? `/${cmd.op}` : ''}${cmd.sid ? ` ${String(cmd.sid).slice(0, 8)}` : ''}: ${why}`)
  const message = `🔒 이 맥은 짝지은 기기가 서명한 명령만 받아요: ${cmd.t} 거부 (${why})`
  // code (plain): the server tells a refusal before anything ran from a lost answer (ext_adapter.go).
  emit({ t: 'error', sid: cmd.sid, reqId: cmd.reqId, code: 'trust-refused', message })
  if (cmd.sid && sessions.has(cmd.sid) && !cmd.reqId) toast(cmd.sid, message)
  return null
}
function trustWarn(cmd, why) {
  log('warn', 'trust', `서명 없이 실행(warn): ${cmd.t}${cmd.op ? `/${cmd.op}` : ''} (${why})`, cmd.sid)
  trust.audit(`warn ${cmd.t}${cmd.op ? `/${cmd.op}` : ''}${cmd.sid ? ` ${String(cmd.sid).slice(0, 8)}` : ''}: ${why}`)
  if (cmd.sid && sessions.has(cmd.sid)) toast(cmd.sid, `⚠️ 서명 없는 명령을 실행했어요(warn): ${cmd.t} · ${why}`)
}
/**
 * Every command from the bridge tab passes here first (§5.2). Returns the command to run (rebuilt from what the
 * device signed) or null. `signed` is the Mac's own mark: whatever the server put there is dropped.
 */
function trustGate(cmd) {
  delete cmd.signed
  const mode = trustMode()
  if (mode === 'off') return cmd
  const rule = classOf(cmd)
  if (rule === 'free') return cmd
  if (rule === 'off') {
    if (mode === 'enforce') return trustRefuse(cmd, '이 모드에서 쓸 수 없는 동작')
    trustWarn(cmd, '이 모드에서 끈 동작')
    return cmd
  }
  let v = trust.verify(cmd)
  if (v.ok && !hashesHold(cmd, v.i)) v = { ok: false, why: '서명한 글·그림과 다름' }
  if (!v.ok) {
    if (mode === 'enforce' || rule.always) return trustRefuse(cmd, v.why)
    trustWarn(cmd, v.why)
    return cmd
  }
  const out = rebuild(cmd, rule, v.i)
  out.signed = v.dev.id
  trust.audit(`ok ${v.dev.id} ${cmd.t}${cmd.op ? `/${cmd.op}` : ''}${cmd.sid ? ` ${String(cmd.sid).slice(0, 8)}` : ''}`)
  return out
}
/** A text from the page, its device-sealed pieces opened (§6.3). A piece that does not open fails the command. */
function trustText(text, sid) {
  if (!hasSeal(text)) return text
  const t = trust.openText(String(text), sid)
  if (t === null) throw new Error('봉인된 글을 열지 못했어요(다른 맥·다른 세션의 글이거나 키가 바뀜). 페이지를 새로 고쳐 주세요')
  return t
}
/** What the page said in a session lately, as this Mac typed it: its transcript line is marked bridgeEcho (§6.2). */
function trustSaid(s, text) {
  if (!trustSealing()) return
  const norm = trustNorm(text)
  if (!norm) return
  const t = Date.now()
  s.trustSaid = [...(s.trustSaid ?? []).filter((x) => t - x.at < 30 * 60_000), { norm: norm.slice(0, 200), at: t }].slice(-20)
}
// The server's normal() (eventlog.go): pictures' lines out, spaces folded.
const trustNorm = (t) => String(t ?? '').replace(/\n?\[(?:Image|File) attached: [^\]]*\]/g, '').replace(/\[Image #\d+\]/g, '').replace(/\s+/g, ' ').trim()
function trustEchoOf(s) {
  return (said) => {
    const n = trustNorm(said)
    const i = (s.trustSaid ?? []).findIndex((x) => n.includes(x.norm))
    if (i < 0) return false
    s.trustSaid.splice(i, 1)
    return true
  }
}
/** Sessions closed here, so that `open` (이어가기) rebuilds one from this Mac's own record, not the server's (§5.3). */
const closedPath = path.join(STATE_DIR, 'trust', 'closed.json')
function trustRememberClosed(sid, s) {
  if (!trustOn()) return
  try {
    trust.ensure()
    const list = readJson(closedPath, {})
    list[sid] = { cwd: s.cwd, conv: s.conv || sid, ...(isClaude(s) ? {} : { runner: s.runner, ...(s.rollout ? { rollout: s.rollout } : {}), ...(s.codexMode ? { codexMode: s.codexMode } : {}), ...(s.codexEffort ? { codexEffort: s.codexEffort } : {}), ...(typeof s.codexModel === 'string' ? { codexModel: s.codexModel } : {}) }), ...(s.account ? { account: s.account } : {}), ...(s.chrome === false ? { chrome: false } : {}), ...(s.past ? { past: s.past } : {}), ...(s.mdFile ? { mdFile: s.mdFile } : {}), autoPush: s.autoPush !== false, ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}), ...(s.mode ? { mode: s.mode } : {}), at: Date.now() }
    const keep = Object.entries(list).sort((a, b) => b[1].at - a[1].at).slice(0, 200)
    writeJson(closedPath, Object.fromEntries(keep))
  } catch (e) {
    log('warn', 'trust', `닫은 세션을 기억하지 못함: ${e.message}`, sid)
  }
}
/** What `open` may use while trust is on: this Mac's record of the session, or null. */
function trustOpenRecord(sid) {
  const s = sessions.get(sid)
  const r = s ? { cwd: s.cwd, conv: s.conv || sid, runner: s.runner, rollout: s.rollout, codexMode: s.codexMode, codexEffort: s.codexEffort, codexModel: s.codexModel, account: s.account, chrome: s.chrome, mdFile: s.mdFile, autoPush: s.autoPush !== false, model: s.model, effort: s.effort, mode: s.mode } : readJson(closedPath, {})[sid]
  return r && typeof r.cwd === 'string' ? r : null
}
// The terminal's confirmation of a pairing is a file (`trust pair`): looked at while one waits.
setInterval(() => {
  if (![...trust.pairs.values()].some((x) => x.sas && !x.done)) return
  const before = trust.devices().length
  trust.checkConfirm()
  if (trust.devices().length !== before) (log('info', 'trust', '기기를 짝지음'), (trustSeen.at = 0), helloAll())
}, 500).unref()
// ---------- the local screen (REQ-F-843~845, REQ-S-096~098, docs/LOCAL-UI-DESIGN.md) ----------

const localUi = new LocalUi({ dir: path.join(STATE_DIR, 'localui'), builtin: { doc: LOCAL_DOC, sig: LOCAL_SIG, bundle: LOCAL_BUNDLE }, log: (level, m) => log(level, 'localui', m) })
let localSeen = { at: 0, v: localUiOf(config) }
/** agent.json's `localUi`, read again every 2 s like `trust`: changed at the terminal (`local …`), never by the server. */
function localUiNow() {
  const t = Date.now()
  if (t - localSeen.at < 2000) return localSeen.v
  const v = localUiOf(readJson(configPath, {}))
  if (localSeen.at && (v.on !== localSeen.v.on || v.ota !== localSeen.v.ota)) (log('info', 'localui', `로컬 화면 ${v.on ? '켬' : '끔'} · 원격 묶음 ${v.ota ? '받음' : '안 받음'}`), helloAll())
  localSeen = { at: t, v }
  return v
}
const localInfo = () => {
  const v = localUiNow()
  return { on: v.on, ota: v.ota, ...(v.on ? localUi.info() : { api: localUi.api, active: null }) }
}
setInterval(() => localUi.tick(), 5000).unref()
/** What the local screen did, in trust's own log while this Mac does not trust the server (§5). */
const localAudit = (what, sid) => trustOn() && trust.audit(`local ${what}${sid ? ` ${String(sid).slice(0, 8)}` : ''}`)
/** Failed sign-ins in the last minute: ten at most (§4.3). */
let localFails = []
/** A person's message as a bubble (REQ-F-898): without the paste envelope Claude Code wraps it in, files by their names. */
const localBubble = (t) =>
  String(t)
    .replace(/^<\/?pasted_content id="[^"]*">\n?/gm, '')
    .replace(/\[Image attached: ([^\]\n]+)\]/g, (_, p) => `🖼 ${path.basename(p)}`)
    .replace(/\[Attached file: ([^\]\n]+)\]/g, (_, p) => `📎 ${path.basename(p).replace(/^[0-9a-f]{8}-/, '')}`)
    .trim()
/** How many of a session's newest messages the local screen shows (REQ-F-898); READ_MAX at most. */
const LOCAL_CONV_LIMIT = 60

/** /local/…: the local screen's files and its API. Nothing here opens with the bridge tab's key or the hook key. */
async function localHttp(req, res, url) {
  const port = config.port
  const json = (code, v) => void res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(JSON.stringify(v))
  if (!localUiNow().on) return void res.writeHead(404).end()
  // DNS rebinding: a page of another name that resolves to 127.0.0.1 sends its own name here.
  if (!localHostOk(req.headers.host, port) || !localOriginOk(req.headers.origin, port)) return void res.writeHead(403).end()
  if (url.pathname === '/local') return void res.writeHead(302, { Location: '/local/' }).end()
  const sub = url.pathname.slice('/local/'.length)
  if (!sub.startsWith('api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end()
    const a = localUi.active()
    if (!a) return void res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', ...LOCAL_FILE_HEADERS }).end('로컬 화면 묶음의 서명을 확인하지 못해 띄우지 않아요. 맥 터미널: node ~/.claude-bridge/agent.mjs local status')
    const name = sub || 'index.html'
    const f = a.files.get(name)
    if (!f) return void res.writeHead(404, LOCAL_FILE_HEADERS).end()
    // Only a page the person opened (typed, from the terminal, or reloaded) starts the trial: a request another
    // page makes (an <img>, a window it opens) must not get a good bundle rolled back (REQ-S-096).
    const opened = req.headers['sec-fetch-dest'] === 'document' && req.headers['sec-fetch-mode'] === 'navigate' && ['none', 'same-origin'].includes(req.headers['sec-fetch-site'])
    if (name === 'index.html' && opened) localUi.served(a)
    return void res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': f.body.length, ...LOCAL_FILE_HEADERS }).end(req.method === 'HEAD' ? undefined : f.body)
  }
  const op = sub.slice('api/'.length)
  // Only this page's own requests: a form or a plain link of another page cannot send the header (no CORS here).
  if (req.headers['x-local-ui'] !== '1') return json(403, { error: '로컬 화면의 요청이 아니에요' })
  let body = {}
  if (req.method === 'POST') {
    if (!/^application\/json\b/.test(String(req.headers['content-type'] ?? ''))) return json(415, { error: 'JSON 만 받아요' })
    const chunks = []
    let size = 0
    // A send carries its files (REQ-F-898); before the token is checked only the small limit's worth is read.
    const max = op === 'send' && /^Bearer [A-Za-z0-9_-]{43}$/.test(String(req.headers.authorization ?? '')) && localUi.tokenOk(String(req.headers.authorization).slice(7)) ? LOCAL_SEND_MAX : LOCAL_BODY_MAX
    for await (const c of req) {
      size += c.length
      if (size > max) return json(413, { error: '너무 커요' })
      chunks.push(c)
    }
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') ?? {}
    } catch {
      return json(400, { error: 'JSON 이 아니에요' })
    }
    if (typeof body !== 'object') return json(400, { error: '요청이 올바르지 않아요' })
  } else if (req.method !== 'GET') return json(405, { error: '쓸 수 없는 방법' })
  if (op === 'booted' && req.method === 'POST') return (localUi.booted(localUi.active()?.version), json(200, { ok: true }))
  if (op === 'login' && req.method === 'POST') {
    const now = Date.now()
    localFails = localFails.filter((t) => now - t < 60_000)
    if (localFails.length >= 10) return json(429, { error: '잠시 뒤에 다시 해 주세요' })
    if (!localUi.takeTicket(body.ticket)) return (localFails.push(now), json(403, { error: '링크가 맞지 않거나 시간이 지났어요' }))
    log('info', 'localui', '로컬 화면에 로그인함')
    localAudit('login')
    return json(200, localUi.issue(localUiNow().sessionHours))
  }
  const tok = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(String(req.headers.authorization ?? ''))?.[1]
  if (!tok || !localUi.tokenOk(tok)) return json(401, { error: '로그인이 필요해요' })
  if (op === 'logout' && req.method === 'POST') return (localUi.drop(tok), json(200, { ok: true }))
  if (op === 'state' && req.method === 'GET') {
    const list = []
    for (const [id, s] of sessions) {
      const card = s.card?.open && s.card.kind !== 'stuck' ? { id: s.card.id, title: String(s.card.title ?? ''), options: (s.card.options ?? []).map((o) => ({ n: o.n, label: String(o.label ?? '') })) } : null
      list.push({ id, name: path.basename(s.cwd || '') || id.slice(0, 8), cwd: s.cwd ?? '', alive: s.alive !== false, busy: !!s.turn, phase: phaseOf(s), held: s.held.length, card })
    }
    const a = localUi.active()
    return json(200, { name: config.name, hostId: config.hostId, linked: linked().length > 0, trust: trustMode(), bundle: a ? { source: a.source, version: a.version } : null, sessions: list })
  }
  // A new session from the person at this Mac (REQ-F-898): the same start as the server's new, in a folder that is here.
  if (op === 'new') {
    if (req.method !== 'POST') return json(405, { error: '쓸 수 없는 방법' })
    const cwd = typeof body.cwd === 'string' ? body.cwd.trim() : ''
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (!cwd || cwd.length > 1024) return json(400, { error: '작업 폴더를 / 또는 ~ 로 시작하는 경로로 적어 주세요' })
    if (Buffer.byteLength(prompt) > 16 * 1024) return json(400, { error: '글이 비었거나 너무 길어요(16 KB)' })
    const sid = crypto.randomUUID()
    log('info', 'localui', '로컬 화면에서 새 세션', sid)
    localAudit('new', sid)
    const r = await newSession({ sid, cwd, prompt: prompt || undefined, create: false })
    if (!r?.ok) return json(400, { error: r?.error || '세션을 시작하지 못했어요' })
    // A linked server takes a session it has never seen from hello; the lines it gets before that are dropped there.
    helloAll()
    return json(200, { ok: true, sid, cwd: r.cwd })
  }
  const s = sessions.get(String(body.sid ?? url.searchParams.get('sid') ?? ''))
  const sid = s ? String(body.sid ?? url.searchParams.get('sid')) : ''
  if (!s) return json(404, { error: '이 맥에 그런 세션이 없어요' })
  // With 300 lines of history: what Claude said a moment ago has often scrolled off the visible screen.
  if (op === 'screen' && req.method === 'GET') return json(200, { text: (await tmuxRaw('capture-pane', '-p', '-e', '-S', '-300', '-t', pane(s))).replace(/\n+$/, '') })
  // The conversation as messages, from the transcript on this Mac (REQ-F-898): there whether the server is or not.
  if (op === 'conv' && req.method === 'GET') {
    const r = convRead(sid, { limit: Number(url.searchParams.get('limit')) || LOCAL_CONV_LIMIT, tools: true })
    if (!r.ok) return json(500, { error: r.error })
    const c = r.conv
    return json(200, { messages: c.messages.map((m) => ({ me: m.who === '사람', text: m.who === '사람' ? localBubble(m.text) : m.text, at: m.at })), total: c.total, before: c.before, dropped: c.dropped, partial: c.partial })
  }
  if (req.method !== 'POST') return json(405, { error: '쓸 수 없는 방법' })
  if (op === 'send') {
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    const f = localFiles(body.files)
    if (f.error) return json(400, { error: f.error })
    if ((!text && !f.files.length) || Buffer.byteLength(text) > 16 * 1024) return json(400, { error: '글이 비었거나 너무 길어요(16 KB)' })
    // Files become files on this Mac and the message says where they are, as a send from the page does: a picture
    // (told by its bytes) by its SHA-1 so the page can show it again, any other file by its own name.
    const lines = []
    if (f.files.length) fs.mkdirSync(IMAGES_DIR, { recursive: true, mode: 0o700 })
    for (const x of f.files) {
      const sha = crypto.createHash('sha1').update(x.bytes).digest('hex')
      const file = path.join(IMAGES_DIR, x.picture ? `${sha}.${x.picture}` : `${sha.slice(0, 8)}-${x.name}`)
      fs.writeFileSync(file, x.bytes, { mode: 0o600 })
      lines.push(x.picture ? `[Image attached: ${file}]` : `[Attached file: ${file}]`)
    }
    log('info', 'localui', `로컬 화면에서 글 ${text.length}자${f.files.length ? ` · 파일 ${f.files.length}개` : ''}`, sid)
    localAudit(f.files.length ? `send +${f.files.length}` : 'send', sid)
    // Marked as the Mac's own (held `signed`): typed by the person at this Mac, it is not thrown away by enforce.
    await inject(sid, s, [text, ...lines].filter(Boolean).join('\n'), crypto.randomUUID(), true)
    publish(sid, s)
    return json(200, { ok: true })
  }
  if (op === 'close') {
    log('info', 'localui', '로컬 화면에서 세션을 닫음', sid)
    localAudit('close', sid)
    await commands.close({ sid })
    return json(200, { ok: true })
  }
  if (op === 'key') {
    const keys = Array.isArray(body.keys) ? body.keys.filter((k) => KEYS.has(k)).slice(0, 20) : []
    if (!keys.length) return json(400, { error: '보낼 수 있는 키가 없어요' })
    localAudit(`key ${keys.join(' ')}`, sid)
    for (const k of keys) await tmux('send-keys', '-t', pane(s), k)
    return json(200, { ok: true })
  }
  if (op === 'esc') {
    localAudit('esc', sid)
    await interrupt(sid, s)
    publish(sid, s)
    return json(200, { ok: true })
  }
  if (op === 'answer') {
    if (!s.card?.open || s.card.id !== body.card) return json(409, { error: '이미 다른 화면으로 바뀌었어요. 다시 보세요' })
    localAudit(`answer ${String(body.n).slice(0, 8)}`, sid)
    await answerCard(sid, s, body.card, body.n)
    publish(sid, s)
    return json(200, { ok: true })
  }
  return json(404, { error: '모르는 요청' })
}

// ---------- 로컬 전체 화면 (local --full, REQ-F-900~902, REQ-S-103~105, docs/LOCAL-UI-DESIGN.md §8) ----------

const localFull = new LocalFull({ dir: path.join(STATE_DIR, 'localfull') })
/**
 * The switch. active: this Mac is linked to its own local server (127.0.0.1:port) and to no tab of the site. proc:
 * the server program. relay: the agent's link to it. sink: what stands for the bridge tab's stream (`client`).
 */
const lf = { active: false, both: false, starting: false, proc: null, relay: null, sink: null, port: 0, error: '', failedAt: 0 }
let lfSeen = { at: 0, v: localFullOf(config, config.port) }
/**
 * agent.json's `localFull`, read again every 2 s: changed at the terminal (`local --full on|both|off`), never by the
 * site's server; the local server's own screen may only turn it off (commands.localoff, REQ-F-925), the site's page in
 * this Mac's own browser only on (localFullFromPage, REQ-F-926).
 */
function localFullNow() {
  const t = Date.now()
  if (t - lfSeen.at < 2000) return lfSeen.v
  lfSeen = { at: t, v: localFullOf(readJson(configPath, {}), config.port) }
  return lfSeen.v
}
const lfSave = () => localFull.saveState({ active: lf.active, both: lf.both, port: lf.port, error: lf.error })

/** A file the server holds for a message, kept with the pictures where a session may read it (REQ-F-761, REQ-F-830). */
async function saveIncomingFile({ id, name, sid, body }) {
  if (!/^[0-9a-f]{40}\.(mp4|mov|webm|m4v|bin)$/.test(id)) throw Object.assign(new Error('영상·파일 id 가 올바르지 않아요'), { code: 400 })
  const nm = String(name || 'file').replace(/[^\w.가-힣 -]/g, '_').slice(0, 120) || 'file'
  const dir = path.join(STATE_DIR, 'images')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const ext = id.split('.').pop()
  // A file keeps its own name (its .bin is only the server's); a video gets its extension when the name has none.
  const file = path.join(dir, `${id.slice(0, 8)}-${ext === 'bin' || nm.toLowerCase().endsWith(`.${ext}`) ? nm : `${nm}.${ext}`}`)
  const out = fs.createWriteStream(file, { mode: 0o600 })
  let size = 0
  try {
    for await (const c of body) {
      size += c.length
      if (size > 600 * 1024 * 1024) throw new Error('너무 커요')
      if (!out.write(c)) await new Promise((r) => out.once('drain', r))
    }
    await new Promise((ok, bad) => out.end((e) => (e ? bad(e) : ok())))
  } catch (e) {
    out.destroy()
    fs.rmSync(file, { force: true })
    throw e
  }
  log('info', 'send', `${ext === 'bin' ? '파일' : '영상'} 받음 (${Math.round(size / 1024)} KB)`, sid || undefined)
  return file
}

/** Stops the local server program: asked first, then made to. */
async function lfKill(proc) {
  if (!proc || proc.exitCode !== null) return
  proc.kill('SIGTERM')
  for (let i = 0; i < 50 && proc.exitCode === null; i++) await sleep(100)
  if (proc.exitCode === null) proc.kill('SIGKILL')
}

/**
 * On: the build checked again from disk, started at 127.0.0.1 with a secret made for this run (on its stdin, nowhere
 * else), and once it answers, the site's link ends and the agent links to it instead (REQ-F-900).
 */
async function localFullOn() {
  if (lf.starting || lf.active) return
  lf.starting = true
  let child = null
  try {
    const have = localFull.installed()
    if (!have.ok) throw new Error(`맥용 서버를 쓸 수 없어요(${have.why}) — 터미널: node ${SELF} local --full on`)
    const v = localFullNow()
    // A port another program already holds is not switched to: it would answer in the server's place (REQ-S-106).
    const free = await localPortFree(v.port)
    if (!free.ok) throw new Error(free.why)
    const secret = crypto.randomBytes(32).toString('base64url')
    localFull.ensure()
    const logFile = fs.openSync(path.join(localFull.dir, 'server.log'), 'a', 0o600)
    child = spawn(localFull.binPath, ['local', '--port', String(v.port), '--data', localFull.dataDir, '--tickets', localFull.ticketsPath, '--hours', String(v.sessionHours)], { stdio: ['pipe', logFile, logFile], env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME, TZ: process.env.TZ ?? '', LANG: process.env.LANG ?? '' } })
    fs.closeSync(logFile)
    child.stdin.end(`${secret}\n`)
    child.on('error', (e) => log('error', 'localfull', `로컬 서버를 띄우지 못함: ${e.message}`))
    child.on('exit', (code, sig) => {
      if (lf.proc !== child) return
      lf.proc = null
      if (lf.active) localFullDown(`로컬 서버가 끝남(${sig || code})`)
    })
    // Answering on its address: up. A program that ends first, or never answers, is not switched to.
    const base = `http://127.0.0.1:${v.port}`
    const end = Date.now() + 20_000
    let up = false
    while (Date.now() < end && child.exitCode === null && !up) {
      up = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false)
      if (!up) await sleep(250)
    }
    if (!up) throw new Error(child.exitCode !== null ? `로컬 서버가 바로 끝남(${child.exitCode}) — ${localFull.dir}/server.log` : '로컬 서버가 20초 안에 답하지 않음')
    // A 200 there is not proof it is the child (another program may take the port in between): it must answer the
    // challenge only this run's secret answers, asked without sending it (REQ-S-106) …
    if (!(await localHelloOk(base, secret))) throw new Error(`127.0.0.1:${v.port} 에서 답한 것이 이 실행의 비밀을 모름(다른 프로그램이 그 포트를 씀) — 켜지 않았어요. agent.json 의 localFull.port 를 바꿔 주세요`)
    // … and the child must hold the port alone (REQ-S-104).
    const pids = listenersOf(v.port, (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }))
    if (child.exitCode !== null || !heldOnlyBy(pids, child.pid)) throw new Error(`127.0.0.1:${v.port} 에서 답한 것이 이 에이전트가 띄운 로컬 서버가 아님(다른 프로그램이 그 포트를 씀: ${pids ? pids.join(',') : '알 수 없음'}) — agent.json 의 localFull.port 를 바꿔 주세요`)
    // The switch: the site's tab goes, the headless browser rests, and the local server takes the link. With both, the
    // site's link stays as it is and the local server is linked beside it (REQ-F-924).
    lf.proc = child
    lf.port = v.port
    lf.active = true
    lf.both = v.both
    lf.error = ''
    if (!v.both) {
      if (client) client.end('data: {"t":"replaced"}\n\n')
      client = null
      resetLink(siteLink)
      if (bg.child) stopBackground()
    }
    const relay = new LocalRelay({ base, secret, toAgent: (cmd) => runCommand(cmd, { local: true }), saveFile: saveIncomingFile, log: (level, text) => log(level, 'localfull', text) })
    lf.relay = relay
    let buf = ''
    lf.sink = {
      write(s) {
        const { msgs, rest } = sseMessages(buf + s)
        buf = rest
        for (const m of msgs) relay.fromAgent(m)
      },
      end() {},
    }
    resetLink(localLink)
    for (const s of sessions.values()) s.statusKey = null
    relay.start()
    log('info', 'localfull', v.both ? `로컬 서버에도 함께 연동함: ${base} (빌드 ${have.d.version}, 순번 ${have.d.seq})` : `로컬 전체 화면으로 바꿈: ${base} (빌드 ${have.d.version}, 순번 ${have.d.seq})`)
    await hello(localLink)
  } catch (e) {
    lf.error = e.message
    lf.failedAt = Date.now()
    log('error', 'localfull', e.message)
    if (child && lf.proc !== child) await lfKill(child)
  } finally {
    lf.starting = false
    lfSave()
  }
}

/** Off (or the local server ended): the agent unlinks from it; the site's tabs and the headless browser link again. */
async function localFullDown(why) {
  const relay = lf.relay
  const proc = lf.proc
  lf.relay = null
  lf.proc = null
  resetLink(localLink)
  lf.sink = null
  lf.active = false
  lf.both = false
  lf.error = why && !/^꺼짐/.test(why) ? why : ''
  if (lf.error) lf.failedAt = Date.now()
  lfSave()
  log(lf.error ? 'warn' : 'info', 'localfull', `로컬 전체 화면을 내림: ${why}`)
  await relay?.stop()
  await lfKill(proc)
  // 헤드리스 연동 모드 starts its browser at the next heal, not 90 s later.
  bg.startedAt = 0
}

/**
 * 로컬로 바꾸기 버튼 (REQ-F-926): `local --full on` asked by the site's page in this Mac's own browser, which holds
 * this agent's key (a page anywhere else has none). Only on, never both or off: it can only take the site's server
 * out of the link, never put it back in or keep it beside. The build is checked as the terminal checks it, the switch
 * made here and now, and the answer is the local server's one-time link (5 minutes, once), which the page opens: the
 * page goes from the site to the local screen. What could not be switched leaves agent.json as it was, so nothing
 * switches later behind a page that said it failed. All within LF_PAGE_MS, under the page's own wait.
 */
let lfAsked = false
const LF_PAGE_MS = 180_000
async function localFullFromPage(res, cors) {
  const answer = (code, body) => res.writeHead(code, { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body))
  if (!localFull.arch) return answer(400, { error: '로컬 전체 화면은 macOS(arm64·x64)에서만 써요' })
  if (lfAsked || lf.starting) return answer(409, { error: '이미 바꾸는 중이에요' })
  lfAsked = true
  // How this Mac links as agent.json says now (on, both): read again before writing and before undoing, so a change
  // made at the Mac meanwhile (local --full off, 사이트로 돌아가기) is never written over.
  const disk = () => {
    const v = readJson(configPath, {}).localFull
    return { on: v?.on === true, both: v?.both === true }
  }
  const before = disk()
  let wrote = false
  try {
    lfSeen.at = 0
    const v = localFullNow()
    // Turned off a moment ago (사이트로 돌아가기, or the terminal) and not yet down: that is not undone from here.
    if (lf.active && !v.on) return answer(409, { error: '사이트로 돌아가는 중이에요. 잠시 뒤 다시 눌러 주세요' })
    // Already linked to the local server alone: only a new link.
    if (!(lf.active && !lf.both && !v.both)) {
      if (!(lf.active && lf.port === v.port)) {
        const free = await localPortFree(v.port)
        if (!free.ok) return answer(409, { error: free.why })
      }
      const deadline = AbortSignal.timeout(LF_PAGE_MS)
      const fetchImpl = (u, o = {}) => fetch(u, { ...o, signal: o.signal ? AbortSignal.any([o.signal, deadline]) : deadline })
      const have = await localReadyBuild(localFull, { site: config.site, releases: v.releases, fetchImpl, say: (t) => log('info', 'localfull', t) })
      if (!have.ok) return answer(409, { error: `쓸 수 있는 맥용 서버가 없어요(${have.why})` })
      const now = disk()
      if (now.on !== before.on || now.both !== before.both) return answer(409, { error: '그사이 맥에서 연동 방식이 바뀌어 멈췄어요' })
      log('info', 'localfull', '사이트 화면의 로컬로 바꾸기 버튼: 사이트 연결을 끊고 로컬 서버로 바꿈')
      setLocalFull(configPath, { on: true, both: false })
      wrote = true
      lfSeen.at = 0
      if (lf.active) await localFullDown('꺼짐(연동 방식을 바꿈)')
      lf.failedAt = 0
      await localFullOn()
      if (!lf.active) return answer(409, { error: lf.error || '바꾸지 못했어요' })
    }
    const link = `http://127.0.0.1:${lf.port}/#t=${localFull.newTicket({ page: true })}`
    wrote = false
    return answer(200, { link })
  } catch (e) {
    log('error', 'localfull', e.message)
    return answer(500, { error: e.message })
  } finally {
    // Not switched: back to what agent.json said before (a local server that was beside the site comes up again).
    // Only what the button wrote is undone: a change made at the Mac since stays.
    const now = wrote ? disk() : null
    if (now && now.on && !now.both && !(lf.active && !lf.both)) {
      setLocalFull(configPath, before)
      lfSeen.at = 0
      log('warn', 'localfull', '로컬로 바꾸지 못해 전의 연동 방식으로 되돌림')
    }
    lfAsked = false
  }
}

// Every 2 s: follow what the terminal set. A local server that failed to start is tried again after 30 s.
setInterval(() => {
  if (doctorOnly || serviceCmd || linkOnly || awakeCmd) return
  // The button's switch is under way (REQ-F-926): it makes the change itself.
  if (lfAsked) return
  const v = localFullNow()
  if (v.on && !lf.active && !lf.starting && Date.now() - lf.failedAt > 30_000) localFullOn().catch((e) => log('error', 'localfull', e.message))
  else if (!v.on && (lf.active || lf.proc)) localFullDown('꺼짐(맥 터미널)').catch((e) => log('error', 'localfull', e.message))
  // on ↔ both at the terminal: down now, up the other way at the next look.
  else if (v.on && lf.active && v.both !== lf.both) localFullDown('꺼짐(연동 방식을 바꿈)').catch((e) => log('error', 'localfull', e.message))
  else if (lf.active && lf.both) announceSessions()
}, 2000).unref()
process.on('exit', () => lf.proc?.kill('SIGTERM'))
if (!doctorOnly && !serviceCmd && !linkOnly && !awakeCmd && !localCmd) lfSave()
// 스냅샷 저장 화면 (REQ-F-906): what is past its days or its size goes at start too, not only after a save.
if (!doctorOnly && !serviceCmd && !linkOnly && !awakeCmd && !localCmd)
  setTimeout(() => {
    try {
      // Off (snapshotCache: false): what was kept before goes, so no page stays on this disk (1.527).
      const c = snapshotCache()
      if (c) c.prune()
      else clearSnapCache(SNAP_CACHE_DIR)
    } catch {}
  }, 5_000).unref()

/** The background work this Mac counted for a session (BgTracker, §5.3 refresh). */
const ownBg = (s) => (s.bgTrack ? s.bgTrack.running() : [])

/** A message to the servers it is for (routeOf): an answer to the one that asked, the rest to every linked one. */
function emit(msg) {
  for (const l of routeOf(msg, origin(), linked())) emitTo(l, msg)
}

/**
 * One message to one linked server. Words leave sealed for a link that seals (§6.2); transcript lines were sealed
 * where they were read (tail), and lines that were not never go to such a link (REQ-S-113). Nothing about a session
 * that server said is not its own goes to it.
 */
function emitTo(link, msg) {
  const out = outOf(link)
  if (!out) return
  const seals = sealsFor(link)
  const no = refusedFor(msg, link, seals)
  if (no) {
    if (no !== 'hidden') log('error', 'trust', `봉인하지 않은 ${no === 'snapshot-not-sealed' ? '스냅샷' : '대화 줄'}이 사이트로 갈 뻔해 보내지 않음`, msg.sid)
    return
  }
  let m = msg
  if (m.t !== 'lines' && m.t !== 'hello' && seals) {
    const seal = trust.sealer()
    if (seal) m = sealOut(m, seal)
  }
  stats.sent++
  // The new key itself goes by client.write in rotateKey, not here.
  out.write(`data: ${hideKeys(JSON.stringify(m), ownKeys())}\n\n`)
}

/**
 * One linked server said a session is not its own while both are linked (REQ-F-924): nothing about it goes there any
 * more (until its next hello). When neither has it, it is let go here as before (release).
 */
function letGo(link, sid) {
  if (link.hidden.has(sid)) return
  link.hidden.add(sid)
  log('info', 'link', `${link.kind === 'site' ? '사이트' : '로컬 서버'}가 이 세션을 자기 것이 아니라고 해 그쪽에는 보내지 않음`, sid)
  // Never on the word of a server this Mac does not trust (enforce), as without both (welcome).
  if (siteLink.hidden.has(sid) && localLink.hidden.has(sid) && !enforcing()) via.run(null, () => commands.release({ sid }))
}

/** The other linked servers than this one, each that has welcomed this Mac. */
const othersOf = (link) => linked().filter((l) => l !== link && l.welcomed)

/** Hello to one linked server: the sessions with its own log's numbers. What it said about them before is forgotten. */
async function hello(link = hereLink()) {
  if (!outOf(link)) return
  resetLink(link)
  const st = storeFor(link)
  const list = []
  // seq: the last number this Mac keeps, so a server that started from an older meta.json counts on from it.
  // at: when its conversation last moved, so a server that was away shows it (REQ-F-927).
  for (const [id, s] of sessions) list.push({ id, cwd: s.cwd, autoPush: s.autoPush !== false, conv: s.conv || id, alive: await alive(s), account: s.account ?? '', seq: st.tailSeq(id), at: lastLineAt(transcriptPath(s, id)) })
  const local = link.kind === 'local'
  emitTo(link, { t: 'hello', caps: ['store', 'newAllow', 'adapters', 'adapterSign', 'snapParts', 'listed', ...(canTranslate() ? ['translate'] : []), ...(hasQwen(STATE_DIR) ? ['talkVoice'] : []), ...(localFullNow().groups ? ['groups', 'marks'] : [])], version: VERSION, build: BUILD, hostId: config.hostId, name: config.name, kind: config.kind, home: HOME, info: { node: process.version, os: `${os.type()} ${os.release()}` }, sessions: list, ws: wsIdsOf(link), trust: local ? { ...trustInfo(), mode: 'off', seal: false, localFull: true } : trustInfo(), localUi: localInfo(), runners: runnerList(), ...(codexVersion ? { codexAuth: codexAuthBrief() } : {}) })
  exposureOnHello()
}
/** Hello again to every linked server. */
const helloAll = () => Promise.all(linked().map((l) => hello(l))).catch((e) => log('warn', 'link', `hello 실패: ${e.message}`))

/**
 * While both are linked (REQ-F-924), a session one server started, or this Mac's own screen did, is told to the other
 * at once (`sessadd`), not only at its next hello: it takes it as this Mac's and answers with a welcome for it alone.
 * A session still starting waits: one that does not come up is never told.
 */
let announcing = false
async function announceSessions() {
  if (announcing) return
  announcing = true
  try {
    for (const l of linked()) {
      if (!l.welcomed) continue
      const list = []
      for (const [id, s] of sessions) {
        if (s.starting || s.closed || l.known.has(id) || l.asked.has(id) || l.hidden.has(id)) continue
        const reopen = reopenOf(s).delete(l.kind)
        if (reopen) saveSessions()
        list.push({ id, cwd: s.cwd, autoPush: s.autoPush !== false, conv: s.conv || id, alive: await alive(s), account: s.account ?? '', seq: storeFor(l).tailSeq(id), ...(reopen ? { reopen: true } : {}) })
        if (list.length >= 50) break
      }
      if (!list.length) continue
      for (const x of list) l.asked.add(x.id)
      emitTo(l, { t: 'sessadd', sessions: list })
    }
  } finally {
    announcing = false
  }
}

// 로컬 어댑터 (REQ-F-893): the owner's programs in ~/.claude-bridge/adapters, called by an extension's page.
const adapters = new Adapters({ stateDir: STATE_DIR, log: (level, text) => log(level, 'adapter', text) })

// ---------- exposure (REQ-F-873) ----------

// What this machine and its containers expose, for the service API's asset check: a minute after the first hello,
// then every 6 hours, one run at a time. A result that could not go out (no page then) goes with the next hello.
const exposure = new ExposureRunner()
let exposureTimer = null
/** Each linked server gets each result once (REQ-F-924: one that links later still gets it). */
function sendExposure() {
  if (!exposure.last) return
  for (const l of linked()) {
    if (l.exposureOf === exposure.last) continue
    emitTo(l, { t: 'exposure', exposure: exposure.last })
    l.exposureOf = exposure.last
  }
}
function exposureTick() {
  exposureTimer = setTimeout(exposureTick, EXPOSURE_EVERY_MS)
  exposureTimer.unref?.()
  const t0 = Date.now()
  exposure
    .run()
    .then((r) => {
      log('info', 'exposure', `노출 정보 수집 ${Date.now() - t0}ms: ${r.os?.id || '?'} ${r.os?.versionId || ''}, ssh ${r.ssh.listening ? '열림' : '닫힘'}, 패키지 ${r.packages.list.length}개, 컨테이너 ${r.containers.length}개${r.errors.length ? `, 문제 ${r.errors.length}개` : ''}`)
      sendExposure()
    })
    .catch((e) => log('warn', 'exposure', `노출 정보 수집 실패: ${e.message}`))
}
function exposureOnHello() {
  sendExposure()
  if (exposureTimer || doctorOnly) return
  exposureTimer = setTimeout(exposureTick, EXPOSURE_FIRST_MS)
  exposureTimer.unref?.()
}

// ---------- tmux sessions ----------

const pane = (s) => `=${s.tmux}:`

/**
 * The terminal as the dialog driver sees it. Several watchers can want the same screen at the same moment
 * (the status poll, a dialog answer, a focus retry): concurrent callers share one `capture-pane`, and since
 * only in-flight calls are shared nobody sees a stale screen.
 */
const capturing = new Map()
const term = {
  capture(target) {
    const running = capturing.get(target)
    if (running) return running
    // A split screen's right-hand panel is not the conversation: left alone, its text joins dialog lines.
    const p = tmuxRaw('capture-pane', '-p', '-t', target).then(mainColumn).finally(() => capturing.delete(target))
    capturing.set(target, p)
    return p
  },
  /** With colours (SGR) and some history, to turn what Claude is writing back into markdown. */
  captureAnsi: (target, history = 200) => tmuxRaw('capture-pane', '-p', '-e', '-S', `-${history}`, '-t', target).then(mainColumn),
  sendKeys: (target, keys) => tmux('send-keys', '-t', target, ...keys),
}
/** The only code that presses dialog keys: every press first checks that the option is on screen now. */
const driver = new DialogDriver(term, (m) => log('info', 'dialog', m))

async function alive(s) {
  return (await tmux('has-session', '-t', `=${s.tmux}`)).ok
}

/**
 * Hooks are how the agent knows a turn started, a tool ran and the turn ended, instead of guessing from the
 * words on the screen. They are registered for bridge sessions only, through `--settings`, so the person's own
 * ~/.claude/settings.json is never touched. The command posts the payload to this agent on 127.0.0.1 and
 * always exits 0: a hook must never hold up or fail the session.
 */
const hookSettingsPath = path.join(STATE_DIR, 'hooks.json')
// IMAGES_DIR is added to every session through permissions.additionalDirectories here, not `--add-dir`: Claude Code
// 2.1.328 asks "Adding a new directory:" at startup for an --add-dir folder no trusted folder covers (on a Mac, ~ is
// usually not trusted), with "No, exit" chosen, so the session sat there and Esc or Enter ended it (2026-11-19).
// Through settings the folder is added with no question.
/** The header the hooks send, as a file curl reads (`-H @file`): the key never reaches a command line. */
const hookHeaderPath = path.join(STATE_DIR, 'hook.header')
const sudoBinDir = path.join(STATE_DIR, 'bin')
const askpassPath = path.join(STATE_DIR, 'askpass')
/**
 * When Claude Code compacts a bridge session's context on its own (REQ-F-775): a Mac's choice, kept in agent.json
 * and handed to every session through the same --settings file as the hooks. Each call reads the whole context back,
 * so a session kept near a 1M window reads several times what one compacted earlier would. Nothing chosen: Claude
 * Code's own setting (the person's settings.json, or its default) is left alone. Claude Code takes 100k to 1M.
 */
const COMPACT_MIN = 100_000
const COMPACT_MAX = 1_000_000
const compactWindowOf = (v) => (Number.isInteger(v) && v >= COMPACT_MIN && v <= COMPACT_MAX ? v : null)
const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'Notification', 'SessionEnd', 'PermissionRequest']
function writeHookSettings() {
  // --retry: while the agent restarts (an update) nothing listens for a few seconds; the hook is sent again
  // once it is back instead of being lost.
  const command = `[ -n "$CB_HOOK" ] && /usr/bin/curl -s -m 3 --retry 6 --retry-connrefused --retry-delay 1 --retry-max-time 10 -X POST -H @${shq(hookHeaderPath)} --data-binary @- "$CB_HOOK" >/dev/null 2>&1; exit 0`
  // PreToolUse prints what the agent answers: a deny when the note written before the call broke the session's
  // language (langGuard). The agent not answering in time prints nothing, and the call goes ahead.
  // PermissionRequest prints it too: an allow for a session in 전부 허용 (autoAllowAnswer), before any dialog is
  // drawn. Not answered in time, the dialog is drawn and read off the screen as before.
  const pre = `[ -n "$CB_HOOK" ] && /usr/bin/curl -s -m 3 --retry 6 --retry-connrefused --retry-delay 1 --retry-max-time 10 -X POST -H @${shq(hookHeaderPath)} --data-binary @- "$CB_HOOK" 2>/dev/null; exit 0`
  // The status line is how Claude Code says how full the context is and how much of the usage limits is spent.
  // It is asked for on every redraw; the agent keeps the numbers and answers with the line to print.
  const statusLine = `[ -n "$CB_HOOK" ] && /usr/bin/curl -s -m 2 -X POST -H @${shq(hookHeaderPath)} --data-binary @- "$(printf %s "$CB_HOOK" | sed 's|/hook?|/statusline?|')" 2>/dev/null || true`
  if (!doctorOnly) {
    fs.writeFileSync(hookHeaderPath, `x-bridge-key: ${config.hookKey}\n`, { mode: 0o600 })
    // sudo in a session asks the person on the web (REQ-F-764): a `sudo` first on the session's PATH, and its helper.
    fs.mkdirSync(sudoBinDir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(askpassPath, askpassScript(hookHeaderPath), { mode: 0o700 })
    fs.writeFileSync(path.join(sudoBinDir, 'sudo'), sudoWrapper(askpassPath), { mode: 0o700 })
  }
  const compact = compactWindowOf(config.compactWindow)
  // The to-do list (REQ-F-778) only draws on the page: asking the person each time it changes would be noise.
  writeJson(hookSettingsPath, { hooks: Object.fromEntries(HOOK_EVENTS.map((e) => [e, [{ hooks: [{ type: 'command', command: e === 'PreToolUse' || e === 'PermissionRequest' ? pre : command, timeout: 5 }] }]])), statusLine: { type: 'command', command: statusLine }, permissions: { allow: ['mcp__bridge__todos'], additionalDirectories: [IMAGES_DIR] }, ...(compact ? { autoCompactWindow: compact } : {}) })
}

/**
 * The person reads Korean (their default prompt is written in it), yet the short note Claude wrote right before a
 * tool call came out in English: that call is turned back once, with a word on why, so Claude writes the note
 * again in Korean (REQ-F-710). The note is read off the terminal (an interactive session writes the answer to its
 * transcript only after the call), here on the Mac, so it costs the model nothing while the notes are right. Code,
 * paths, URLs and backticks are not counted; any Hangul at all passes.
 */
const LANG_GUARD_REASON = '방금 도구를 부르기 전에 쓴 설명이 영어였어요. 이 세션의 사용자는 한국어로 읽어요. 같은 내용을 한국어 한두 줄로 다시 쓴 뒤 이 도구를 다시 부르세요(코드·명령·경로는 그대로 둬도 돼요).'
/** At most this many turn-backs in one turn: a note that will not come out in Korean does not stop the work. */
const LANG_GUARD_MAX = 2

/** What the PreToolUse hook is answered: a deny that sends Claude back to write its note in Korean, or nothing. */
async function langGuard(sid, ev) {
  const s = sessions.get(sid)
  if (!s?.turn || !s.tmux) return null
  if (!/[가-힣]/.test(String(s.sysPrompt ?? ''))) return null
  if ((s.turn.langBlocks ?? 0) >= LANG_GUARD_MAX) return null
  const note = screenNote(await term.capture(pane(s)), ev.tool_input ?? {})
  // The same note is never turned back twice: a retry without a new note goes ahead.
  if (!note || note === s.turn.langNote || !mostlyEnglish(note)) return null
  s.turn.langBlocks = (s.turn.langBlocks ?? 0) + 1
  s.turn.langNote = note
  // Only the length: the log is read by operators too, and Claude's words are the person's conversation (R1-M5).
  log('info', 'lang', `영어 설명으로 ${ev.tool_name} 를 한 번 돌려보냄 (설명 ${note.length}자)`, sid)
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: LANG_GUARD_REASON } }
}

/** Tools whose permission request is a question to the person, not a gate on an action: 전부 허용 never answers them. */
const ASKS_PERSON = new Set(['AskUserQuestion', 'ExitPlanMode'])

/**
 * 전부 허용, answered where Claude Code asks for permission, before a dialog is drawn (REQ-F-731). Reading the
 * dialog off the screen depends on how it is drawn (a split screen once ran a side panel's text into the option
 * labels, and no plain "Yes" was found to press); this does not look at the screen at all. Every allow is still
 * left in the conversation as a folded card.
 */
function autoAllowAnswer(sid, ev) {
  const s = sessions.get(sid)
  if (!s?.autoAllow || ASKS_PERSON.has(ev.tool_name)) return null
  const tool = { name: ev.tool_name, input: ev.tool_input ?? {} }
  // Still asked, as a card, even in 전부 허용 (REQ-F-759). The dialog this leaves to be drawn must not be pressed
  // by the screen reader below either, which may not know which call it is about.
  // 전부 허용 that asks nothing (allowAll, REQ-F-796): no risky call is held back either.
  // The Mac-terminal-only files and commands are asked about even then (REQ-S-098).
  const risk = s.allowAll ? bridgeSelfCall(tool) : riskyCall(tool, { cwd: s.cwd, home: os.homedir() })
  s.guarded = risk ? { reason: risk, at: Date.now() } : null
  if (risk) {
    log('info', 'dialog', `안전한 전부 허용이라 ${risk} 는 물어봄: ${ev.tool_name}`, sid)
    note(sid, `⚠️ *안전한 전부 허용*이라 ${risk}는 물어봐요.`, 'warn')
    return null
  }
  // The screen reader leaves the dialog this closes alone for a moment (surfaceDialog, REQ-F-731 rule 5).
  s.hookAllowAt = Date.now()
  s.autoTries = 0
  emit({ t: 'card', sid, card: { id: crypto.randomUUID(), kind: 'permission', open: false, auto: true, at: Date.now(), title: `${ev.tool_name} 권한 요청`, tool, result: '자동 허용' } })
  log('info', 'dialog', `전부 허용: ${ev.tool_name} 을 훅에서 허용`, sid)
  return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } }
}

/**
 * What a bridged session is told about where its answers are read. There is no channel to say it through, so it
 * goes in with the system prompt.
 */
const BRIDGE_PROMPT = 'This session is also read and driven from a web page (claude-bridge), often on a phone. When you want the person to pick between a few short options, end your answer with a fenced block tagged `choices`, one option per line, at most 6; the page shows them as buttons. Do not use it for anything else. For work of three or more steps, keep the page\'s to-do panel current with the `mcp__bridge__todos` tool: the whole list each time, one item in_progress while you work on it, completed as soon as it is done. When a command needs root, run plain `sudo <command>`: the page asks the person for the Mac\'s password in its own window and hands it to sudo. Never ask for the password in the chat, and do not use `sudo -S`, `sudo -n` or a check of sudo\'s cache, which skip that window.'

// ---------- other runners (REQ-F-851, agent/runners.mjs, agent/codex.mjs) ----------

/** The codex program: CLAUDE_BRIDGE_CODEX, else `codex` on the PATH. Offered only once it answers `--version`. */
const CODEX_BIN = process.env.CLAUDE_BRIDGE_CODEX || 'codex'
const RUNNERS = { codex: CODEX }
let codexVersion = null
/** The models codex lists in its /model picker (REQ-F-930), read with each probe. */
let codexModelList = []
/** Asked at start and every 10 minutes: a codex that hangs (a quarantined download) or is gone is simply not offered. */
function probeCodex() {
  execFile(CODEX_BIN, ['--version'], { timeout: 8000, env: claudeEnv() }, async (err, out) => {
    const v = err ? null : (/(\d+\.\d+\.\d+[\w.-]*)/.exec(String(out)) ?? [])[1] ?? null
    const tmuxOk = v ? (await run('tmux', ['-V'])).ok : false
    const now = v && tmuxOk ? v : null
    if (now) void checkCodexAuth()
    const models = now ? codexModels(process.env, HOME) : []
    const modelsChanged = JSON.stringify(models) !== JSON.stringify(codexModelList)
    codexModelList = models
    if (now === codexVersion) return void (modelsChanged && anyWelcomed() && helloAll())
    codexVersion = now
    log('info', 'runner', now ? `codex ${now} 를 세션 실행기로 쓸 수 있음` : 'codex 를 쓸 수 없음 (없거나 응답하지 않음, 또는 tmux 없음)')
    if (anyWelcomed()) helloAll()
  })
}
setTimeout(probeCodex, 1500).unref()
setInterval(probeCodex, 600_000).unref()
// ChatGPT sign-in for codex (REQ-F-929): what `codex login status` says, and codex's own device-code sign-in started
// from the page. The agent never reads codex's auth.json; codex keeps the sign-in where it always does ($CODEX_HOME).
let codexAuth = { loggedIn: null, method: '' }
/** The sign-in in progress, or the last one's failure: {child, url, code, expiresAt, error, out}. */
let codexSignIn = null
const codexAuthBrief = () => {
  const l = codexSignIn
  return { ...codexAuth, signingIn: !!l?.child, ...(l?.child && l.code ? { url: l.url, code: l.code, expiresAt: l.expiresAt } : {}), ...(l?.error ? { error: l.error } : {}) }
}
let codexAuthSent = ''
function pushCodexAuth() {
  const brief = codexAuthBrief()
  const j = JSON.stringify(brief)
  if (j === codexAuthSent || !anyWelcomed()) return
  codexAuthSent = j
  emit({ t: 'codexAuth', auth: brief })
}
const codexEnv = () => ({ ...claudeEnv(), NO_COLOR: '1' })
/** Asked with the version (start, every 10 minutes) and after each sign-in step. */
function checkCodexAuth() {
  return new Promise((resolve) =>
    execFile(CODEX_BIN, ['login', 'status'], { timeout: 8000, env: codexEnv() }, (err, out, errOut) => {
      const r = parseCodexLoginStatus(`${out ?? ''}\n${errOut ?? ''}`)
      // A timeout says nothing about the sign-in: what was known stays.
      if (r.loggedIn !== null || !err?.killed) codexAuth = r
      pushCodexAuth()
      resolve(codexAuth)
    }),
  )
}
/** Starts `codex login --device-auth` and waits (20 s at most) for the address and the code it prints. */
async function startCodexSignIn() {
  if (!codexVersion) throw new Error('이 맥에서 codex 를 쓸 수 없어요 (설치돼 있지 않거나 응답하지 않아요)')
  stopCodexSignIn()
  const child = spawn(CODEX_BIN, ['login', '--device-auth'], { cwd: HOME, env: codexEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
  const st = { child, url: '', code: '', expiresAt: 0, error: '', out: '', cancelled: false }
  codexSignIn = st
  const read = (b) => {
    st.out = (st.out + String(b)).slice(-16_000)
    if (st.code) return
    const p = parseDeviceAuth(st.out)
    if (!p) return
    Object.assign(st, { url: p.url, code: p.code, expiresAt: Date.now() + p.minutes * 60_000 })
    pushCodexAuth()
  }
  child.stdout.on('data', read)
  child.stderr.on('data', read)
  // codex gives up when its code expires (15 minutes); this is only a floor under a codex that hangs.
  const timer = setTimeout(() => child.kill('SIGTERM'), 20 * 60_000)
  timer.unref?.()
  let over = false
  let endedWith
  const ended = new Promise((resolve) => (endedWith = resolve))
  const finish = (rc, failed) => {
    if (over) return
    over = true
    clearTimeout(timer)
    st.child = null
    if (failed) st.error = failed
    else if (!st.cancelled && rc !== 0) st.error = lastWords(st.out) || `codex login 이 끝났어요 (${rc})`
    log(rc === 0 ? 'info' : 'warn', 'account', rc === 0 ? 'Codex ChatGPT 로그인 완료' : st.cancelled ? 'Codex ChatGPT 로그인 취소' : `Codex ChatGPT 로그인 실패: ${st.error}`)
    if (codexSignIn === st && !st.error) codexSignIn = null
    endedWith(rc)
    void checkCodexAuth()
  }
  child.on('close', (rc) => finish(rc, ''))
  // Not started at all (gone since the probe): there may be no 'close' after it.
  child.on('error', (e) => finish(-1, `codex 를 띄우지 못했어요: ${e.message}`.slice(0, 200)))
  const until = Date.now() + 20_000
  while (!st.code && st.child && Date.now() < until) await sleep(200)
  if (!st.code) {
    if (st.child) stopCodexSignIn()
    else await ended
    throw new Error(st.error || '로그인 주소를 받지 못했어요. 잠시 뒤 다시 해 주세요')
  }
  log('info', 'account', 'Codex ChatGPT 로그인 시작 (기기 코드)')
  return st
}
function stopCodexSignIn() {
  const st = codexSignIn
  codexSignIn = null
  if (st?.child) (st.cancelled = true), st.child.kill('SIGTERM')
}
/** The runners this Mac offers, Claude Code first: what hello tells the server. */
const runnerList = () => [runnerBrief(CLAUDE), ...(codexVersion ? [{ ...runnerBrief(CODEX, codexVersion), ...(codexModelList.length ? { models: codexModelList } : {}) }] : [])]
const runnerIds = () => runnerList().map((r) => r.id)
/** Another runner's conversation in Claude Code's transcript shape: the agent's own copy, made from codex's file. */
const MIRROR_DIR = path.join(STATE_DIR, 'runners')
const mirrorPath = (sid) => path.join(MIRROR_DIR, `${sid}.jsonl`)
const codexRoot = () => sessionsRoot(process.env, HOME)
/**
 * What the bridge tells codex (developer instructions): the choices block, and how to show a picture. Codex has no
 * bridge tools, so asked to attach a picture it wrote a fake attach line the page cannot draw: a picture's absolute
 * path in the answer is what the page shows (readimage, only from the session's folder or a temporary folder).
 */
const CODEX_PROMPT = 'This session is also read and driven from a web page (claude-bridge), often on a phone. When you want the person to pick between a few short options, end your answer with a fenced block tagged `choices`, one option per line, at most 6; the page shows them as buttons. Do not use it for anything else. You cannot attach files to the conversation. To show the person a picture (png, jpg, gif, webp, up to 8 MB), write its absolute path, with no spaces, in your answer, for example `/tmp/shot.png`; the page shows it as a picture. Only a picture inside this session\'s folder or a temporary folder (/tmp) is shown, so copy one from elsewhere into /tmp first.'
/** What a runner that cannot do something says when it is asked. */
const cannot = (sid, s, what) => (toast(sid, `${RUNNERS[s.runner]?.name ?? s.runner} 세션에서는 ${what} 을(를) 쓸 수 없어요`), true)

/**
 * Starts codex in a tmux terminal: zeropty's terminal is a socket that only programs on a JS runtime can be told is a
 * terminal, and codex is a native program. `opts.prompt`: the first message, on the command line. A session whose
 * conversation is known (`s.rollout`) goes on with it (`codex resume <id>`).
 */
async function launchCodex(sid, s, opts) {
  const stillOpen = async (made) => {
    if (!s.closed) return
    if (made) await tmux('kill-session', '-t', `=${s.tmux}`)
    throw new SessionClosed()
  }
  await stillOpen(false)
  if (!codexVersion) throw new Error('이 맥에서 codex 를 쓸 수 없어요 (설치돼 있지 않거나 응답하지 않아요)')
  s.tmux = `cb-${config.hostId.slice(0, 4)}-${sid.slice(0, 8)}`
  await tmux('kill-session', '-t', `=${s.tmux}`)
  s.mux = 'tmux'
  delete s.zsock
  placeTerminal(s.tmux, 'tmux')
  await tmux('kill-session', '-t', `=${s.tmux}`)
  await stillOpen(false)
  resetRuntime(s)
  s.starting = true
  s.launchedAt = Date.now()
  clearTimeout(s.slowStart)
  s.slowStart = setTimeout(() => s.starting && note(sid, '⏳ 세션이 아직 뜨는 중입니다 (예상보다 오래 걸리고 있습니다). 터미널 창은 열려 있으니 조금만 더 기다려 주세요.'), 90_000)
  s.slowStart.unref?.()
  if (s.worktreeGone && s.cwd && !fs.existsSync(s.cwd)) fs.mkdirSync(s.cwd, { recursive: true })
  const promptsDir = path.join(STATE_DIR, 'prompts')
  fs.mkdirSync(promptsDir, { recursive: true, mode: 0o700 })
  // The instructions go through a file read by the shell, like claude's (tmux refuses a command line over ~16 KB),
  // as one `-c developer_instructions=<TOML string>`. While trust is on, this Mac's own prompt (REQ-S-092).
  const promptFile = path.join(promptsDir, `${sid}.txt`)
  const said = sessionPrompt(CODEX_PROMPT, { sysPrompt: trustOn() ? trustPrompt() : s.sysPrompt })
  fs.writeFileSync(promptFile, `developer_instructions=${JSON.stringify(said)}`, { mode: 0o600 })
  // The model picked in 세션 설정 (REQ-F-930) is taken by every start: 새로고침 and a revive too, not only 다시 열기
  // (openCodex). '' is codex's own default. Until 1.571 a refresh started codex with the model it ran before.
  const runModel = codexRunModel(s.codexModel, s.model)
  if (runModel) s.model = runModel
  else delete s.model
  // A copy (복제, REQ-F-931) starts with `codex fork <the original's rollout>` until its own rollout is found.
  const args = codexArgs({ resume: s.rollout || null, fork: s.rollout ? null : s.forkFrom || null, model: s.model, effort: s.codexEffort, mode: s.codexMode, cwd: s.cwd, prompt: Array.isArray(opts) ? undefined : opts?.prompt })
  const clean = 'unset ZEROPTY_SOCK CLAUDECODE CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_CHILD_SESSION CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_EXECPATH CLAUDE_CODE_MESSAGING_SOCKET CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_SESSION_ATTENDED CLAUDE_CODE_SESSION_ID CLAUDE_CODE_SSE_PORT'
  // The `-c` before the positional arguments: `codex resume <id>` takes the same options after its name.
  const sub = args[0] === 'resume' || args[0] === 'fork'
  const head = sub ? [args[0], args[1]] : []
  const rest = sub ? args.slice(2) : args
  const cmd = `${clean}; ${shq(CODEX_BIN)} ${head.map(shq).join(' ')} -c "$(cat ${shq(promptFile)})" ${rest.map(shq).join(' ')}; echo "[codex exited $?]"; sleep 6`
  // The agent reads the rollouts where this codex writes them: a CODEX_HOME the agent has goes to the terminal too.
  const home = process.env.CODEX_HOME ? ['-e', `CODEX_HOME=${process.env.CODEX_HOME}`] : []
  const r = await tmux('new-session', '-d', '-s', s.tmux, '-x', '220', '-y', '80', '-c', s.cwd, ...home, cmd)
  await stillOpen(true)
  if (!r.ok) throw new Error(`tmux: ${r.err}`)
  await sleep(3000)
  await stillOpen(true)
  const screen = await term.capture(pane(s))
  if (!(await alive(s)) || /\[codex exited \d+\]/.test(screen)) {
    throw new Error(quitText(sid, 'codex', screen))
  }
  s.alive = true
  s.aliveAt = Date.now()
  log('info', 'session', '터미널: tmux (codex)', sid)
}

/**
 * 복제 of a codex session (REQ-F-931): a new session in the same folder, started with `codex fork <its rollout>` and the
 * original's model, effort, sandbox and approval. Codex writes the copy a rollout of its own with only what comes after
 * (it names the original in forked_from_id), so the conversation so far comes from the copied log, and the copy's
 * rollout is the one forked from this one (findNewRollout forkOf). The original goes on.
 */
async function forkCodex(reqId, sid, from, { newSid, sysPrompt, copyLog }) {
  const rollout = typeof from.rollout === 'string' && CODEX_ID_RE.test(from.rollout) ? from.rollout : null
  if (!rollout) throw new Error('이 codex 세션은 아직 대화가 시작되지 않아 복제할 수 없어요')
  const s = {
    runner: 'codex',
    cwd: from.cwd,
    autoPush: from.autoPush !== false,
    conv: newSid,
    sysPrompt: String(sysPrompt ?? from.sysPrompt ?? '').slice(0, 8000),
    forkFrom: rollout,
    ...(from.codexMode ? { codexMode: from.codexMode } : {}),
    ...(codexEffortOk(from.codexEffort) ? { codexEffort: from.codexEffort } : {}),
    ...(typeof from.codexModel === 'string' ? { codexModel: from.codexModel } : {}),
    ...(codexModelOk(from.model) ? { model: from.model } : {}),
  }
  keepSignedAllow(s, from)
  resetRuntime(s)
  fs.rmSync(mirrorPath(newSid), { force: true })
  sessions.set(newSid, s)
  try {
    await launch(newSid, s, [])
  } catch (e) {
    sessions.delete(newSid)
    throw e
  }
  saveSessions()
  // The log so far comes along, its cards not (their buttons belong to the original). No transcript line is copied:
  // the copy's mirror starts empty, so there are no ids for the server to skip.
  if (Number.isInteger(copyLog)) storeFor(hereLink()).copy(sid, newSid, copyLog)
  emit({ t: 'opened', reqId, sid: newSid, ok: true, cwd: s.cwd, warnings: [], account: '', uuids: [] })
  agentHook('session.create', newSid, s.cwd)
  log('info', 'fork', `codex 복제: ${rollout.slice(0, 8)} 에서`, newSid)
}

/**
 * Codex's rollout → the session's mirror, then the turn from what codex wrote: task_started opens it, task_complete
 * and turn_aborted close it. The rollout of a codex just started is found by its folder and start time, and its id
 * becomes the session's conversation (said to the server like a /clear, `conv`).
 */
function codexSync(sid, s) {
  if (!s.rollout) {
    if (!s.launchedAt || s.alive === false) return
    const taken = new Set([...sessions.values()].map((x) => x.rollout).filter(Boolean))
    const found = findNewRollout({ root: codexRoot(), cwd: s.cwd, since: s.launchedAt, taken, forkOf: s.forkFrom || null })
    if (!found) return
    s.rollout = found.id
    s.conv = found.id
    s.rolloutFile = found.file
    saveSessions()
    log('info', 'session', `codex 대화 → ${found.id.slice(0, 8)}`, sid)
    // A session switched over from Claude Code (실행기 전환, REQ-F-891) keeps its name.
    emit({ t: 'conv', sid, conv: found.id, replay: false, ...(s.past || s.forkFrom ? { keepTitle: true } : {}) })
  }
  if (!s.rolloutFile || !fs.existsSync(s.rolloutFile)) s.rolloutFile = findRollout(codexRoot(), s.rollout)
  if (!s.rolloutFile) return
  const r = syncMirror({ rollout: s.rolloutFile, mirror: mirrorPath(sid), sid, state: (s.mirror ??= {}) })
  if (r.missing) return void (s.rolloutFile = null)
  // An answer codex finished reaches the page from here: its preview goes, and is not read off the screen again.
  if (r.answers?.length) {
    s.codexAnswered = r.answers.at(-1)
    if (s.preview && previewIsAnswer(s.preview, s.codexAnswered)) setPreview(sid, s, '')
  }
  // Codex has no status line: its token_count lines give the gauges Claude Code's give (REQ-F-855).
  const u = s.mirror.st?.usage
  if (u && JSON.stringify(u) !== JSON.stringify(s.usage)) {
    s.usage = { ...u }
    if (u.context != null) s.context = `${u.context}%`
    publish(sid, s)
  }
  for (const sig of r.signals) {
    s.activityAt = Date.now()
    if (sig === 'begin' && !s.turn) beginTurn(sid, s)
    // A mirror made again only says whether a turn is open at its end: it never closes one that was just started.
    else if (!r.rebuilt && sig !== 'begin' && s.turn) endTurn(sid, s, sig === 'aborted' ? 'codex: 중단됨' : 'codex: 턴 끝')
  }
}

/** One look at a codex terminal (watch): the folder trust question, approvals as cards, the start. */
async function watchCodex(sid, s, screen) {
  if (trustDialog(screen)) {
    // As claude's folder trust: nobody is at the terminal while it starts, and the session was asked for this folder.
    if (s.starting && /^\s*›\s*1\.\s+Trust and continue/m.test(screen)) {
      await term.sendKeys(pane(s), ['Enter'])
      log('info', 'dialog', 'codex 폴더 신뢰를 넘김', sid)
      return
    }
    s.wait = { reason: 'dialog', since: s.wait?.since ?? Date.now() }
    return
  }
  const idle = codexIdle(screen)
  if (s.starting && idle && Date.now() - s.launchedAt >= 7000) (s.starting = false), clearTimeout(s.slowStart), releaseHeld(sid, s, 'started')
  const working = CODEX_WORKING_RE.test(screen)
  if (working) s.activityAt = Date.now()
  // While codex streams its answer it hides the working line and the box looks idle, and the rollout gets the answer
  // only once it is whole: the text growing above the box is what says it still works (REQ-F-851 규칙 9c). Without
  // this a minute-long answer read as a stopped turn, was closed under it, and the page said "대기" while it wrote.
  const body = s.turn ? codexScreenBody(screen) : null
  if (body != null && s.codexBody != null && body !== s.codexBody) s.activityAt = s.codexWroteAt = Date.now()
  s.codexBody = body
  const writing = !!s.turn && !working && Date.now() - (s.codexWroteAt ?? 0) < CODEX_WRITING_MS
  // Codex has no hooks to say what it is doing: its working line's header goes to the status line, so a long
  // thinking that writes nothing to the rollout yet does not read as a page stuck on "생각하는 중" (REQ-F-851 규칙 9a).
  const doing = s.turn ? (codexStatus(screen) ?? (writing ? CODEX_WRITING : null)) : null
  // When the header last changed: the page counts "마지막 활동" from it while nothing reaches the rollout (REQ-F-874).
  // Writing counts from the last time the text grew.
  if (doing !== s.codexDoing) s.codexDoingAt = doing ? Date.now() : null
  if (doing === CODEX_WRITING) s.codexDoingAt = s.codexWroteAt
  s.codexDoing = doing
  s.compacting = !!s.turn && COMPACTING_RE.test(screen)
  // A command or edit approval, or an MCP tool call waiting for its approval (REQ-F-859): both become a card.
  const a = codexQuestion(screen)
  if (a) {
    const sig = codexApprovalSig(a)
    if (s.card?.open && s.card.sig === sig) return void (s.gone = 0)
    if (s.answered?.sig === sig && Date.now() - s.answered.at < 3000) return
    if (s.card?.open) foldCard(sid, s, '다른 확인 창으로 넘어감')
    if (s.autoAllow && (await autoAllowCodex(sid, s, a, sig))) return
    openCard(sid, s, { kind: 'permission', sig, title: a.question, context: a.context, options: a.options.map((o) => ({ n: o.n, label: o.label, ...(o.description ? { description: o.description } : {}), kind: codexOptionKind(o.label) })) })
    return
  }
  if (s.card?.open && s.card.kind !== 'stuck' && ++s.gone >= 2) foldCard(sid, s, '터미널에서 답함')
  if (s.wait && !s.card?.open) s.wait = null
  // A turn codex never closed (its process ended mid-turn): an idle box for a minute with a quiet mirror.
  if (s.turn && idle && Date.now() - s.activityAt >= TURN_STALE_MS && transcriptQuietMs(mirrorPath(sid)) >= TURN_STALE_MS) endTurn(sid, s, 'codex: 화면이 쉬고 있어 턴을 닫음')
}

/**
 * 전부 허용 on a codex terminal (REQ-F-856): its approval is answered "yes, once" here, as the PermissionRequest hook
 * does for Claude Code (autoAllowAnswer). A risky call (안전한 전부 허용), or a Mac-terminal-only one (전부 허용), is
 * left to the card, said once per question.
 */
async function autoAllowCodex(sid, s, a, sig) {
  const pick = codexAutoAnswer(a)
  if (!pick) return false
  const judge = () => codexAutoRisk(a, pick, { autoAllow: s.autoAllow, allowAll: s.allowAll, cwd: s.cwd, home: os.homedir() })
  const ask = (risk) => {
    if (risk !== 'off' && s.guarded?.sig !== sig) {
      s.guarded = { reason: risk, at: Date.now(), sig }
      log('info', 'dialog', `전부 허용이지만 ${risk} 는 물어봄: codex`, sid)
      note(sid, `⚠️ *${s.allowAll ? '전부 허용' : '안전한 전부 허용'}*이라 ${risk}는 물어봐요.`, 'warn')
    }
    return false
  }
  const risk = judge()
  if (risk) return ask(risk)
  // Read the screen again right before the key: "y" goes only to the very question, command and options judged
  // above. If it changed or closed meanwhile nothing is sent; the next look judges what is there now.
  if (codexApprovalSig(codexQuestion(await term.capture(pane(s)))) !== sig) {
    log('info', 'dialog', '전부 허용: codex 승인 창이 바뀌어 보내지 않음', sid)
    return true
  }
  // The mode may have changed while the screen was read (turned off, or 전부 허용 → 안전한 전부 허용): judged again
  // as it is now, so a key goes only if the mode at this moment would send it too (1.420). Off → the card asks.
  const now = judge()
  if (now) {
    log('info', 'dialog', `전부 허용: 보내기 직전 모드가 바뀌어 보내지 않음(${now})`, sid)
    return ask(now)
  }
  await term.sendKeys(pane(s), [pick.option.key])
  s.answered = { sig, at: Date.now() }
  emit({ t: 'card', sid, card: { id: crypto.randomUUID(), kind: 'permission', open: false, auto: true, at: Date.now(), title: a.question, tool: pick.tool, result: '자동 허용' } })
  log('info', 'dialog', `전부 허용: codex 승인을 ${pick.option.key} 로 허용`, sid)
  return true
}

/** A card's answer on a codex terminal: the key the option names, once the same question is still on screen. */
async function answerCodex(sid, s, card, n, label) {
  const now = codexQuestion(await term.capture(pane(s)))
  const flat = (t) => String(t ?? '').replace(/\s+/g, ' ').trim()
  if (!now) return void (foldCard(sid, s, '이미 닫힌 창'), toast(sid, '이미 닫힌 창이에요'))
  if (flat(now.question) !== flat(card.title) || flat(now.context) !== flat(card.context)) return toast(sid, '이미 다른 질문으로 바뀌었어요. 지금 화면을 확인해 주세요')
  const o = now.options.find((x) => String(x.n) === String(n))
  if (!o) return toast(sid, '그 선택지가 화면에 없어요')
  await term.sendKeys(pane(s), [o.key])
  log('info', 'dialog', `codex 승인 답: ${o.key}`, sid)
  foldCard(sid, s, label)
}

/**
 * A session closed (deleted or moved away) while its terminal was being started: the start stops, and a terminal it
 * already made is closed again, so nothing is left running that no session owns.
 */
class SessionClosed extends Error {
  constructor() {
    super('세션이 닫혔어요')
  }
}
/**
 * Why a runner quit right after it started, with its screen's last lines. While this Mac seals (REQ-S-095) the screen
 * (which may show the conversation) is not put in the error, which reaches the server as it is: it goes to the
 * conversation as a note, sealed like every other.
 */
function quitText(sid, name, screen) {
  const tail = screen.split('\n').filter((l) => l.trim()).slice(-6).join(' / ') || '출력 없음'
  if (!siteSeals()) return `${name} 가 바로 끝났습니다: ${tail}`
  note(sid, `${name} 가 바로 끝났어요. 터미널 마지막 줄: ${tail}`, 'warn')
  return `${name} 가 바로 끝났습니다 (터미널 마지막 줄은 대화에 남겼어요)`
}

async function launch(sid, s, claudeArgs) {
  // While claude is being started its terminal may not exist yet: that is not a session that ended.
  s.launching = true
  s.endedLooks = 0 // an ended session opened again is looked at often from now on
  try {
    await launchNow(sid, s, claudeArgs)
  } finally {
    s.launching = false
  }
}
async function launchNow(sid, s, claudeArgs) {
  if (!isClaude(s)) return launchCodex(sid, s, claudeArgs)
  // `close` may come at any await below. Before the terminal exists, the start stops; once it may exist, the
  // terminal goes too (close's own kill may have run before it was made).
  const stillOpen = async (made) => {
    if (!s.closed) return
    if (made) await tmux('kill-session', '-t', `=${s.tmux}`)
    throw new SessionClosed()
  }
  await stillOpen(false)
  await requireReady()
  // Another Claude account runs with its own config folder (agent/accounts.mjs). What was added to the main folder
  // since (a new skills folder) is linked in now; nothing that is there is replaced.
  const accountEnv = []
  if (s.account) {
    const dir = accountDir(s.account)
    if (!dir) throw new Error('이 세션의 Claude 계정이 이 맥에 없어요. 설정 → Claude 계정에서 확인하거나 세션을 다른 계정으로 옮겨 주세요')
    // A linked folder is used as it is: nothing is linked or written in it.
    if (isLinked(s.account)) {
      const why = linkedLaunchWhy(s.account)
      if (why) throw new Error(why)
    } else prepareAccountDir(dir, { mainDir: CLAUDE_DIR, mainConfig: MAIN_CONFIG })
    accountEnv.push('-e', `CLAUDE_CONFIG_DIR=${dir}`)
  }
  writeHookSettings()
  s.tmux = `cb-${config.hostId.slice(0, 4)}-${sid.slice(0, 8)}`
  // Whatever terminal this session had goes, in the program it ran in; the new one starts in zeropty when it is
  // there (a session that was in tmux moves over when it is opened again), and a leftover of the same name there goes too.
  await tmux('kill-session', '-t', `=${s.tmux}`)
  s.mux = newMux()
  placeTerminal(s.tmux, s.mux)
  if (s.mux === 'zeropty') s.zsock = ZP_SOCK
  else delete s.zsock
  await tmux('kill-session', '-t', `=${s.tmux}`)
  await stillOpen(false)
  resetRuntime(s)
  s.starting = true
  s.launchedAt = Date.now()
  s.pluginsAt = 0
  clearTimeout(s.slowStart)
  s.slowStart = setTimeout(() => s.starting && note(sid, '⏳ 세션이 아직 뜨는 중입니다 (예상보다 오래 걸리고 있습니다). 터미널 창은 열려 있으니 조금만 더 기다려 주세요.'), 90_000)
  s.slowStart.unref?.()
  // What a running Claude Code hands its children is dropped first: with its parent's CLAUDE_PID or CLAUDE_EFFORT
  // the new session behaves as a child of whatever session started tmux. Only those: a person's own CLAUDE_*
  // settings (a config dir, a cloud provider) must reach claude as they set them.
  const clean = 'unset ZEROPTY_SOCK CLAUDECODE CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_CHILD_SESSION CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_EXECPATH CLAUDE_CODE_MESSAGING_SOCKET CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_SESSION_ATTENDED CLAUDE_CODE_SESSION_ID CLAUDE_CODE_SSE_PORT'
  // The trailer keeps the pane for a few seconds after claude exits, so a failed start can be read off the screen.
  // Pictures sent from the page are saved outside the working folder; hooks.json adds that folder (IMAGES_DIR).
  fs.mkdirSync(IMAGES_DIR, { recursive: true, mode: 0o700 })
  // The system prompt is read from a file by the shell when claude starts: on the tmux command line it would
  // count against tmux's limit (about 16 KB), and a default prompt of 8,000 Korean characters is about 24 KB.
  const promptsDir = path.join(STATE_DIR, 'prompts')
  fs.mkdirSync(promptsDir, { recursive: true, mode: 0o700 })
  const promptFile = path.join(promptsDir, `${sid}.txt`)
  // A worktree removed from the disk page (REQ-F-805): tmux cannot start in a folder that is gone, and the
  // conversation is kept under its folder, so an empty one is made again in its place.
  if (s.worktreeGone && s.cwd && !fs.existsSync(s.cwd)) fs.mkdirSync(s.cwd, { recursive: true })
  // While trust is on, this Mac's own prompt: never the one the server sent or one saved from before (REQ-S-092).
  fs.writeFileSync(promptFile, sessionPrompt(BRIDGE_PROMPT, trustOn() ? { ...s, sysPrompt: trustPrompt() } : s), { mode: 0o600 })
  // The bridge MCP server (agent/mcp.mjs): its tools hand work to a session on another Mac (REQ-F-760). Its address
  // names this session, so each session gets its own file.
  const mcpFile = path.join(promptsDir, `${sid}.mcp.json`)
  // alwaysLoad: Claude Code waits for this server (at most its 5 s connect limit) before the first turn, and keeps
  // its todos tool in the prompt instead of behind tool search (mcp.mjs ALWAYS_LOADED). Older versions ignore the key.
  // `bridge_screen` (REQ-F-935): this session's own virtual screen, on a Linux machine where it was turned on.
  const desk = deskServer(STATE_DIR)
  writeJson(mcpFile, { mcpServers: { bridge: { type: 'stdio', alwaysLoad: true, command: process.execPath, args: [path.join(AGENT_DIR, 'mcp.mjs')], env: { CB_DELEGATE: `http://127.0.0.1:${config.port}/delegate?sid=${sid}`, CB_KEY_FILE: hookHeaderPath } }, ...(desk ? { bridge_screen: desk } : {}) } })
  fs.chmodSync(mcpFile, 0o600)
  // The tools this process starts with: a session started before a tool was added does not have it until it is
  // reopened, and the page offers to reopen it (REQ-F-778, 할 일 정리).
  // As Claude names them (mcp__bridge__todos): the page looks for that name. With todos always loaded the
  // transcript no longer lists it among the deferred tools, so this is how the page knows the session has it.
  s.bridgeTools = BRIDGE_TOOLS.map((t) => `mcp__bridge__${t.name}`)
  // 모델 라우팅 (REQ-F-834): session-only subagents and the default subagent model, only while it is on. The
  // variable is exported in the command, not given with -e, so it reaches claude the same way in tmux and zeropty.
  const agentsFile = path.join(promptsDir, `${sid}.agents.json`)
  const agents = routingAgents(s.routing)
  if (agents) fs.writeFileSync(agentsFile, JSON.stringify(agents), { mode: 0o600 })
  else fs.rmSync(agentsFile, { force: true })
  const routing = routingShell(s.routing, agentsFile)
  const cmd = `${clean}; export PATH=${shq(sudoBinDir)}:"$PATH"; ${routing.prefix}${ttyPrefix(s.mux)}${CLAUDE_BIN} --settings ${shq(hookSettingsPath)} --mcp-config ${shq(mcpFile)} --append-system-prompt "$(cat ${shq(promptFile)})"${routing.args} ${claudeArgs.map(shq).join(' ')}; echo "[claude exited $?]"; sleep 6`
  // Tall, so Claude Code draws more of the answer it is writing (the preview is read off the screen).
  const r = await tmux('new-session', '-d', '-s', s.tmux, '-x', '220', '-y', '80', '-c', s.cwd, '-e', `CB_HOOK=http://127.0.0.1:${config.port}/hook?sid=${sid}`,
    // The suggested next prompt is drawn in the input box like typed text: an idle prompt would not read as empty.
    '-e', 'CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false', ...accountEnv, cmd)
  await stillOpen(true)
  if (!r.ok) throw new Error(`${s.mux}: ${r.err}`)
  // claude with no terminal says so after waiting 3 s for stdin: in zeropty the check waits past that.
  await sleep(s.mux === 'zeropty' ? 4500 : 3000)
  await stillOpen(true)
  const screen = await term.capture(pane(s))
  if (s.mux === 'zeropty' && NO_TERMINAL.test(screen)) {
    // The adapter did not load: this session and the next ones start in tmux instead.
    zeroptyNoTerminal = true
    log('warn', 'zeropty', 'claude 가 zeropty 에서 터미널을 보지 못함 (런타임 어댑터가 불리지 않음): 이 세션과 다음 세션은 tmux 로', sid)
    await tmux('kill-session', '-t', `=${s.tmux}`)
    return launchNow(sid, s, claudeArgs)
  }
  if (!(await alive(s)) || /\[claude exited \d+\]/.test(screen)) {
    throw new Error(quitText(sid, 'claude', screen))
  }
  s.alive = true
  s.aliveAt = Date.now()
  log('info', 'session', `터미널: ${s.mux}`, sid)
}

/** Everything about a session that does not survive its terminal: a fresh start has none of it. */
function resetRuntime(s) {
  clearTimeout(s.check?.timer)
  for (const r of s.retries?.values() ?? []) r.cancelled = true
  Object.assign(s, { starting: false, hooks: false, turn: null, running: new Map(), wait: null, held: s.refreshing || s.restored || s.keepHeld ? (s.held ?? []) : [], check: null, card: null, lastTool: null, asking: null, preview: '', activityAt: Date.now(), statusKey: null, sigSeen: new Map(), retries: new Map(), gone: 0, autoTries: 0 })
}
// Read back from disk after a restart: what was held then is still owed to the session.
for (const s of sessions.values()) (s.restored = true), resetRuntime(s), delete s.restored

/**
 * What only this process knew about the work going on (a turn, the tools running, an open card, what it waits
 * for), written just before it restarts for an update and taken back by the next one, so a restart in the middle
 * of work is not noticed: the turn stays a turn, an open card stays the same card (not raised a second time).
 * Hooks that fire while no agent listens are sent again by the hook command (curl --retry) once it is back.
 */
const handoffPath = path.join(STATE_DIR, 'handoff.json')
function writeHandoff() {
  const out = {}
  for (const [sid, s] of sessions) {
    // What was read off Claude Code (its context use, the account's usage, the transcript's size) is still true
    // after the restart, but is read again only when Claude Code next shows it: dropping it took the gauges off
    // the page and put them back, moving the page (and usage came back only with the next turn).
    const seen = { context: s.context ?? null, usage: s.usage ?? null, size: s.size ?? null }
    if (!s.turn && !s.card?.open && !s.wait && !s.hooks) {
      out[sid] = { seen }
      continue
    }
    out[sid] = { seen, hooks: !!s.hooks, turn: s.turn, running: [...(s.running ?? new Map())], wait: s.wait, card: s.card?.open ? s.card : null, answered: s.answered ?? null, asking: s.asking ?? null, lastTool: s.lastTool ?? null }
  }
  writeJson(handoffPath, { at: Date.now(), sessions: out })
  log('info', 'agent', `다시 시작 전 넘겨줄 상태: 세션 ${Object.keys(out).length}개 (일하는 세션 ${Object.values(out).filter((x) => 'hooks' in x).length}개, 턴 ${Object.values(out).filter((x) => x.turn).length}개)`)
}
{
  const h = readJson(handoffPath, null)
  fs.rmSync(handoffPath, { force: true })
  // Only a handoff from a moment ago: an old file says nothing about now.
  if (h && Date.now() - h.at < 120_000)
    for (const [sid, r] of Object.entries(h.sessions ?? {})) {
      const s = sessions.get(sid)
      if (!s) continue
      // `hooks`: without it the new process judges turns by the screen alone, and a moment without the spinner
      // ended a turn that was still going (seen in the restart test).
      Object.assign(s, { context: r.seen?.context ?? undefined, usage: r.seen?.usage ?? undefined, size: r.seen?.size ?? undefined })
      if (!('hooks' in r)) continue
      log('info', 'agent', `넘겨받은 상태: 턴 ${r.turn ? '진행 중' : '없음'}, 도구 ${r.running?.length ?? 0}개, 카드 ${r.card ? '열림' : '없음'}`, sid)
      Object.assign(s, { hooks: !!r.hooks, turn: r.turn ?? null, running: new Map(r.running ?? []), wait: r.wait ?? null, card: r.card ?? null, answered: r.answered ?? null, asking: r.asking ?? null, lastTool: r.lastTool ?? null })
    }
}

// ---------- what the control page is told ----------

const WAIT_LABEL = { permission: '권한 요청', question: '질문', plan: '플랜 승인', dialog: '터미널 확인', keyed: '터미널 확인', stuck: '지시 대기' }

/** starting → idle ⇄ busy ⇄ waiting → ended. Waiting wins over busy: a person is needed. */
function phaseOf(s) {
  if (s.alive === false) return 'ended'
  if (s.starting) return 'starting'
  if (s.wait) return 'waiting'
  return s.turn ? 'busy' : 'idle'
}

let skillUsage = null
let skillUsageRun = null
/** The GitHub accounts gh is logged in with: a person's own plugin marketplaces are the ones with their name in the address. */
let githubUsers = []
githubAccounts().then((u) => (githubUsers = u), () => {})
/** Which version of the person's own plugins this session runs, and whether a refresh would bring a newer one. */
function pluginsOf(sid, s) {
  if (!githubUsers.length) return []
  if (Date.now() - (s.pluginsAt ?? 0) < 30_000) return s.plugins ?? []
  s.pluginsAt = Date.now()
  try {
    const file = transcriptPath(s, sid)
    if (s.skillReader?.file !== file) s.skillReader = Object.assign(new SkillLineReader(file), { file })
    s.plugins = sessionPlugins({ user: githubUsers, processStart: s.launchedAt, reader: s.skillReader })
  } catch {
    s.plugins = []
  }
  return s.plugins
}

/**
 * How many background shells the session's Claude process really has: its `sh -c` children. The server's list of
 * background commands is built from the transcript, which does not say when one dies; this is the ceiling for it
 * Looked at only while the server counts some, every fifteen seconds.
 */
async function countShells(s) {
  if (!(s.bgCount > 0)) return void (s.shells = undefined)
  if (Date.now() - (s.shellsAt ?? 0) < 15_000) return
  s.shellsAt = Date.now()
  const pane = await tmux('display-message', '-p', '-t', `=${s.tmux}:`, '#{pane_pid}')
  const ps = await run('ps', ['-A', '-o', 'pid=,ppid=,command='])
  if (!pane.ok || !ps.ok) return void (s.shells = undefined)
  const rows = ps.out.split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: m[1], ppid: m[2], cmd: m[3] }))
  // The pane runs a shell that runs claude: claude is the process below the pane whose command is claude itself.
  const under = (pid) => rows.filter((r) => r.ppid === pid)
  let claude = null
  for (let level = [pane.out.trim()], depth = 0; level.length && depth < 4 && !claude; depth++) {
    const kids = level.flatMap(under)
    claude = kids.find((r) => /(^|\/)claude(\s|$)/.test(r.cmd) || /claude-code|\bcli\.js\b/.test(r.cmd))?.pid ?? null
    level = kids.map((r) => r.pid)
  }
  s.shells = claude ? under(claude).filter((r) => /^(\S*\/)?(ba|z|da)?sh\s+-c\b/.test(r.cmd)).length : undefined
}

// ---------- the session's own hand-over file ----------
//
// Each session writes what a later session needs (a light copy's hand-over, the summary of a compaction) into a
// file of its own in its folder: SESSION.md when that is free, else SESSION-<first 8 of its id>.md. A file the
// agent writes starts with MD_MARK naming the session; a SESSION.md without it was written by someone else (a
// person, another tool) and is not taken over.

const ownMdName = (sid) => `SESSION-${sid.slice(0, 8)}.md`
const isMdName = (n) => n === 'SESSION.md' || /^SESSION-[0-9a-f]{8}\.md$/.test(String(n))
const MD_MARK_RE = /^<!-- claude-bridge: .*?세션 ([0-9a-f]{8})/
/** The session a file's mark names: its 8-letter id, '' when the file has no mark, null when there is no file. */
function mdMark(file) {
  try {
    return MD_MARK_RE.exec(fs.readFileSync(file, 'utf8').slice(0, 400))?.[1] ?? ''
  } catch {
    return null
  }
}

/**
 * The file a session's hand-over goes in. Decided the first time it is written (claim) and kept in sessions.json;
 * before that, the name it would get. SESSION.md is the session's when no other session here holds it and it is
 * missing or marked by this session or by one this agent no longer has. A session that once wrote its own
 * SESSION-<id8>.md keeps it.
 */
function mdFileOf(sid, s, { claim = false } = {}) {
  if (isMdName(s.mdFile)) return s.mdFile
  const here = path.resolve(s.cwd)
  let name = ownMdName(sid)
  if (!fs.existsSync(path.join(s.cwd, name))) {
    const held = [...sessions].some(([id, o]) => id !== sid && o.mdFile === 'SESSION.md' && o.cwd && path.resolve(o.cwd) === here)
    const mark = mdMark(path.join(s.cwd, 'SESSION.md'))
    const markedByGone = !!mark && ![...sessions.keys()].some((id) => id.startsWith(mark))
    if (!held && (mark === null || mark === sid.slice(0, 8) || markedByGone)) name = 'SESSION.md'
  }
  if (claim) {
    s.mdFile = name
    saveSessions()
    if (name !== 'SESSION.md') excludeMdFromGit(s.cwd)
  }
  return name
}

/** SESSION-*.md files stay out of `git status`: in the repository's own exclude list (this Mac only, not committed). */
async function excludeMdFromGit(cwd) {
  const r = await run('git', [...GIT_SAFE, '-C', cwd, 'rev-parse', '--git-path', 'info/exclude'], { timeout: 5000 })
  if (!r.ok || !r.out) return
  const file = path.isAbsolute(r.out) ? r.out : path.join(cwd, r.out)
  try {
    const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    if (now.split('\n').includes('SESSION-*.md')) return
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, `${now && !now.endsWith('\n') ? '\n' : ''}# claude-bridge: 세션마다의 인수인계 파일\nSESSION-*.md\n`)
  } catch {}
}

/**
 * After a compaction (automatic or /compact): the summary Claude Code wrote for the next context is the
 * hand-over, word for word, into the session's file. No turn is spent and nothing is typed into the session.
 */
async function saveCompactSummary(sid, s) {
  // The summary line is written around the SessionStart that announces it: looked for for a few seconds.
  for (let i = 0; i < 10; i++) {
    await sleep(i ? 1000 : 300)
    let text = ''
    let uuid = ''
    try {
      const file = transcriptPath(s, sid)
      const size = fs.statSync(file).size
      const fd = fs.openSync(file, 'r')
      const len = Math.min(size, 8 * 1024 * 1024)
      const buf = Buffer.alloc(len)
      fs.readSync(fd, buf, 0, len, size - len)
      fs.closeSync(fd)
      for (const line of buf.toString('utf8').split('\n').reverse()) {
        if (!line.includes('"isCompactSummary":true')) continue
        const o = JSON.parse(line)
        const c = o.message?.content
        text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : ''
        uuid = o.uuid ?? ''
        break
      }
    } catch {}
    if (!text.trim() || uuid === s.summaryUuid) continue
    s.summaryUuid = uuid
    const name = mdFileOf(sid, s, { claim: true })
    const body = `<!-- claude-bridge: compact 요약을 자동으로 옮김 · 세션 ${sid.slice(0, 8)} · ${new Date().toISOString()} -->\n\n# 세션 인수인계 (자동)\n\n${text.trim()}\n`
    try {
      // Not through a link in its place (R1-L9): writePlain throws on one, and nothing is written.
      writePlain(path.join(s.cwd, name), body)
      s.mdAt = 0
      note(sid, `📝 compact 요약을 ${name} 에 저장했어요`)
      log('info', 'session', `compact 요약 → ${name} (${Buffer.byteLength(body)} byte)`, sid)
    } catch (e) {
      log('error', 'session', `compact 요약을 ${name} 에 쓰지 못함: ${e.message}`, sid)
    }
    return publish(sid, s)
  }
  log('warn', 'session', 'compact 요약을 대화 기록에서 찾지 못함', sid)
}

/**
 * A session that is ended takes its hand-over file with it, into the Trash (moved, never deleted: it can be put
 * back). Only a file the session holds (mdFile): one it never wrote, a hand-written SESSION.md, or the file a light
 * copy handed on to the new session is not its own and stays.
 */
function trashMdFile(sid, s) {
  if (!isMdName(s.mdFile) || !s.cwd) return
  const from = path.join(s.cwd, s.mdFile)
  if (!fs.existsSync(from)) return
  try {
    const bin = path.join(HOME, '.Trash')
    fs.mkdirSync(bin, { recursive: true })
    let to = path.join(bin, s.mdFile)
    if (fs.existsSync(to)) to = path.join(bin, `${s.mdFile.replace(/\.md$/, '')} ${new Date().toISOString().replace(/[:.]/g, '-')}.md`)
    fs.renameSync(from, to)
    log('info', 'session', `종료하며 ${s.mdFile} 를 휴지통으로 옮김`, sid)
  } catch (e) {
    log('warn', 'session', `종료하며 ${s.mdFile} 를 휴지통으로 옮기지 못함: ${e.message}`, sid)
  }
}

// 실행기 전환 기록 (REQ-F-891 rule 13): the conversation the runner left, for the one it switched to to read.
// SESSION-*.md, so the exclude list that keeps the hand-over file out of `git status` keeps this one out too.
const switchFileName = (sid) => `SESSION-${sid.slice(0, 8)}-switch.md`
const SWITCH_MARK = '<!-- claude-bridge: 실행기 전환 기록'
// A transcript bigger than this is read as its first SWITCH_HEAD bytes and its last ones (the goal and where it is).
const SWITCH_READ = 48 * 1024 * 1024
const SWITCH_HEAD = 4 * 1024 * 1024

/** The conversation's file, whole or its head and tail when it is big. */
function readForSwitch(file) {
  const size = fs.statSync(file).size
  if (size <= SWITCH_READ) return { text: fs.readFileSync(file, 'utf8'), partial: false }
  const fd = fs.openSync(file, 'r')
  try {
    const head = Buffer.alloc(SWITCH_HEAD)
    fs.readSync(fd, head, 0, SWITCH_HEAD, 0)
    const tail = Buffer.alloc(SWITCH_READ - SWITCH_HEAD)
    fs.readSync(fd, tail, 0, tail.length, size - tail.length)
    // The lines cut at both seams do not parse and are left out.
    return { text: `${head.toString('utf8')}\n${tail.toString('utf8')}`, partial: true }
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Writes the switch file from the conversation `s` has now (before its runner goes): in the session's folder, or in
 * the agent's own folder when that one cannot be written. Returns { file, count, total }, or null with nothing to read.
 */
async function writeSwitchFile(sid, s, runnerName) {
  const src = transcriptPath(s, sid)
  if (!fs.existsSync(src)) return null
  const { text, partial } = readForSwitch(src)
  const d = switchDigest(text, { runnerName, sid, partial })
  if (!d.text) return null
  try {
    // Not through a link in its place (R1-L9): writePlain throws on one.
    writePlain(path.join(s.cwd, switchFileName(sid)), d.text)
    await excludeMdFromGit(s.cwd)
    return { file: switchFileName(sid), count: d.count, total: d.total }
  } catch (e) {
    const dir = path.join(STATE_DIR, 'switch')
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, `${sid}.md`)
    writePlain(file, d.text)
    log('warn', 'switch', `작업 폴더에 전환 기록을 쓰지 못해 에이전트 폴더에 씀: ${e.message}`, sid)
    return { file, count: d.count, total: d.total }
  }
}

/** An ended session takes its switch file with it: only a file this agent wrote (its first line says so). */
function dropSwitchFile(sid, s) {
  for (const file of [s.cwd ? path.join(s.cwd, switchFileName(sid)) : null, path.join(STATE_DIR, 'switch', `${sid}.md`)]) {
    if (!file) continue
    try {
      if (!fs.lstatSync(file).isFile()) continue
      const fd = fs.openSync(file, 'r')
      const head = Buffer.alloc(SWITCH_MARK.length * 3)
      const n = fs.readSync(fd, head, 0, head.length, 0)
      fs.closeSync(fd)
      if (head.subarray(0, n).toString('utf8').startsWith(SWITCH_MARK)) fs.rmSync(file, { force: true })
    } catch {}
  }
}

/** How big the session's hand-over file is, and its name; looked at no more than every ten seconds. */
function sessionMdBytes(sid, s) {
  if (Date.now() - (s.mdAt ?? 0) < 10_000) return s.mdBytes ?? null
  s.mdAt = Date.now()
  s.mdName = mdFileOf(sid, s)
  try {
    s.mdBytes = fs.statSync(path.join(s.cwd, s.mdName)).size
  } catch {
    s.mdBytes = 0
  }
  return s.mdBytes
}

const kb = (n) => `${Math.round(n / 1000)}KB`

function publish(sid, s) {
  const tool = [...s.running.values()].at(-1)
  const status = {
    alive: s.alive !== false,
    phase: phaseOf(s),
    waiting: s.wait ? WAIT_LABEL[s.wait.reason] ?? '응답 대기' : null,
    waitingSince: s.wait?.since ?? null,
    held: s.held.map(({ id, text, at }) => ({ id, text, at })),
    tool: tool ? { name: tool.name, title: tool.title, at: tool.at } : s.turn && s.codexDoing ? { name: '', title: s.codexDoing, at: s.codexDoingAt ?? null } : null,
    tools: s.running.size,
    running: [...s.running.values()].map((r) => r.title).filter(Boolean).slice(0, 20),
    sessionMd: sessionMdBytes(sid, s),
    mdFile: s.mdName ?? null,
    mdMax: mdMaxOf(s),
    plugins: pluginsOf(sid, s),
    servers: (s.servers ?? []).map(({ port, title }) => ({ port, title })),
    ...(typeof s.shells === 'number' ? { shells: s.shells } : {}),
    turnAt: s.turn?.at ?? null,
    mode: s.mode ?? null,
    effort: s.effort ?? null,
    context: s.context ?? null,
    autoAllow: !!s.autoAllow,
    allowAll: !!(s.autoAllow && s.allowAll),
    model: s.model ?? null,
    refreshAfter: !!s.refreshAfter,
    bridgeTools: s.bridgeTools ?? null,
    routing: !!s.routing,
    size: s.size ?? null,
    handedOffTo: s.handedOffTo ?? null,
    usage: s.usage ?? null,
    cache: cacheStatus(s.cache),
    // A turn that has shown nothing new for a minute and a half: the page says so instead of just "working".
    quietSince: s.turn && !s.wait && Date.now() - s.activityAt >= 90_000 ? s.activityAt : null,
    // The working line says the context is being compacted (REQ-F-874): the page says so instead of "생각하는 중".
    compacting: !!(s.turn && s.compacting),
    card: s.card?.open ? s.card.id : null,
  }
  const key = JSON.stringify(status)
  if (key === s.statusKey) return
  s.statusKey = key
  emit({ t: 'status', sid, ...status })
}

/** A line in the conversation that comes from the agent, not from Claude. */
const note = (sid, text, tone = 'info') => emit({ t: 'note', sid, text, tone, at: Date.now() })
/** Something only the person who just pressed a button needs to read. */
const toast = (sid, text) => emit({ t: 'toast', sid, text })

function setPreview(sid, s, text) {
  if (text === s.preview) return
  s.preview = text
  emit({ t: 'preview', sid, text })
}

// ---------- turns ----------

function beginTurn(sid, s) {
  s.turn = { at: Date.now() }
  s.running = new Map()
  s.starting = false
  s.activityAt = Date.now()
  // The screen that asked may already be gone; its card must not stay looking unanswered.
  if (s.card?.open) foldCard(sid, s, '넘어감 (새 턴이 시작됐습니다)')
  s.wait = null
  setPreview(sid, s, '')
}

function endTurn(sid, s, why) {
  if (!s.turn) return
  agentHook('session.done', sid, s.cwd)
  s.turn = null
  // When it last worked (REQ-F-835): a session that turns by itself (a loop) is not stopped for want of a person.
  s.turnEndAt = Date.now()
  s.running = new Map()
  s.asking = null
  setPreview(sid, s, '')
  s.folderAt = 0 // a turn just ended: sync the folder now
  tail(sid, s)
  // The last line can reach the transcript a moment after the Stop hook: read again soon rather than wait for the timer.
  for (const ms of END_TAIL_MS) setTimeout(() => sessions.get(sid) === s && tail(sid, s), ms)
  if (why) log('info', 'turn', why, sid)
  if (s.refreshAfter) return void maybeRefresh(sid, s)
  releaseHeld(sid, s, 'turn ended')
}

/**
 * A refresh that was asked for "when the work is done": done means no turn, nothing asking, and no background
 * work the reopening would cut off. Looked at when a turn ends, when the background count changes, and every
 * minute in between.
 */
function maybeRefresh(sid, s) {
  if (!s.refreshAfter || s.refreshing) return
  if (s.turn || s.starting || (s.card?.open && s.card.kind !== 'stuck')) return
  if ((trustOn() ? ownBg(s).length : (s.bgCount ?? 0)) > 0) {
    if (!s.bgSaid) note(sid, '🔄 작업과 백그라운드 작업이 끝나면 새로고침할게요. 그사이 보낸 메시지는 새로고침한 세션에 전달해요')
    s.bgSaid = true
    return
  }
  s.bgSaid = false
  refresh(sid, s).catch((e) => log('error', 'refresh', e.message, sid))
}
setInterval(() => sessions.forEach((s, sid) => maybeRefresh(sid, s)), 60_000).unref()

// ---------- messages in ----------

const isSlash = (text) => /^\/[\w:-]+(\s|$)/.test(text) && !text.includes('\n')

/**
 * A message for the session. While a turn runs it is held and handed over when the running tool finishes, so it
 * neither interrupts the work nor gets typed into a confirmation that happens to be on screen. A question or plan that is waiting is closed first: the message is the answer.
 */
async function inject(sid, s, text, id, signed = false) {
  // Being reopened: there is no terminal for a moment, and what is said now is for the session that comes back.
  if (s.refreshing) return hold(sid, s, text, id, signed)
  // Still starting: a start-up dialog may be on screen, and what is typed now would go into it.
  // A 실행기 전환 under way (REQ-F-891) holds it too: it goes to the runner the session switches to.
  if (s.starting || s.switching) return (toast(sid, '세션이 뜨면 바로 전달할게요'), hold(sid, s, text, id, signed))
  if (!(await alive(s))) return toast(sid, '세션이 이 맥에서 돌고 있지 않아 전달하지 못했습니다.')
  tail(sid, s)
  const card = s.card?.open ? s.card : null
  if (card && (card.kind === 'permission' || card.kind === 'keyed')) return hold(sid, s, text, id, signed)
  if (card && card.kind !== 'stuck') {
    await closeOpenDialog(s)
    foldCard(sid, s, '메시지로 답함')
    return (trustDelivered(s, [id]), delivered(sid, [id], deliver(sid, s, text)))
  }
  if (s.refreshAfter || s.refreshing) return hold(sid, s, text, id, signed)
  if (s.turn && !s.wait) return hold(sid, s, text, id, signed)
  trustDelivered(s, [id])
  return delivered(sid, [id], deliver(sid, s, text))
}
/** Say which messages have been handed to the session, once they have: the page marks them as delivered. */
async function delivered(sid, ids, done) {
  await done
  const known = ids.filter(Boolean)
  if (known.length) emit({ t: 'delivered', sid, ids: known })
}

/** The signed texts in what was just handed to Claude (one delivery, held ones included): what a correction may name. */
function trustDelivered(s, ids) {
  const said = s.signedSaid ?? {}
  s.lastSigned = ids.map((id) => said[id || '']).filter((t) => typeof t === 'string')
  for (const id of ids) delete said[id || '']
}

function hold(sid, s, text, id, signed = false) {
  s.held.push({ id: id || crypto.randomUUID(), text, at: Date.now(), ...(signed ? { signed: true } : {}) })
  saveSessions()
  log('info', 'send', s.running.size ? 'held while a tool runs' : 'held while the turn runs', sid)
  publish(sid, s)
}

/** Esc until the numbered dialog is gone, so the message is not typed into it. */
async function closeOpenDialog(s) {
  for (let i = 0; i < 5; i++) {
    const d = parseDialog(await term.capture(pane(s)))
    // A yes/no permission dialog that came up meanwhile is not closed: Esc there means "deny".
    if (!d || isProceedDialog(d)) return
    await term.sendKeys(pane(s), ['Escape'])
    await sleep(150)
  }
}

async function deliver(sid, s, text, attempts = 1) {
  const slash = isSlash(text)
  if (slash && /^\/model\b/.test(text.trim())) s.modelAskAt = Date.now()
  if (!slash && !s.turn) beginTurn(sid, s)
  const codex = !isClaude(s)
  // A codex pager or picker still open would take this text (and its Enter could pick a model): closed first.
  if (codex) await closeCodexView(sid, s)
  let echoes = 0
  if (slash) {
    if (codex) echoes = slashEchoes(await codexHistory(s), text)
    // Typed, not pasted, with a moment for the command list to draw before Enter picks from it. Codex takes an
    // Enter within 120 ms of typed text as a new line (its paste-burst check): it gets more room.
    await tmux('send-keys', '-t', pane(s), '-l', text)
    await sleep(codex ? CODEX_SLASH_ENTER_MS : 150)
  } else {
    // Unique per message: two sessions sending in the same millisecond must not share one (R1-L12).
    const buffer = `cb-${crypto.randomUUID()}`
    // Through a file: as an argument, a long message makes tmux refuse the command ("command too long") and
    // nothing is pasted, while the Enter after it still goes out.
    const file = path.join(STATE_DIR, `${buffer}.txt`)
    fs.writeFileSync(file, text, { mode: 0o600 })
    const loaded = await muxAt(s.tmux, 'load-buffer', '-b', buffer, file)
    fs.rmSync(file, { force: true })
    if (!loaded.ok) throw new Error(`글을 터미널에 올리지 못했습니다: ${loaded.err}`)
    // -p brackets the paste so a newline inside stays part of the message; -d drops the buffer afterwards.
    await tmux('paste-buffer', '-p', '-d', '-b', buffer, '-t', pane(s))
    // A long paste takes the terminal a moment to take in; Enter before that is lost.
    // Codex takes an Enter within 120 ms of typed text as a new line (its paste-burst check): it waits a second.
    await sleep((isClaude(s) ? 200 : 1000) + Math.min(1500, Math.floor(text.length / 20)))
  }
  await term.sendKeys(pane(s), ['Enter'])
  log('info', 'send', `delivered by keys (${text.length}자)`, sid)
  if (!slash) watchInjected(sid, s, text, attempts)
  else if (codex) codexSlashResult(sid, s, text.trim(), echoes).catch((e) => log('warn', 'send', `codex 명령 결과를 읽지 못함: ${e.message}`, sid))
  publish(sid, s)
}

// ---------- codex slash commands (REQ-F-852) ----------

/** After typing a slash command, Enter waits this long: past codex's 120 ms paste-burst window, with room for a slow read. */
const CODEX_SLASH_ENTER_MS = 400
/** How long the agent looks for what a codex slash command showed: CODEX_SLASH_LOOKS looks, CODEX_SLASH_EVERY_MS apart. */
const CODEX_SLASH_LOOKS = 10
const CODEX_SLASH_EVERY_MS = 500
/** Codex's screen with its history: what a command printed may have scrolled above the visible screen. */
const codexHistory = (s) => tmuxRaw('capture-pane', '-p', '-S', '-2000', '-t', pane(s))
/** Inside a code block, a ``` from the screen would end it early. */
const fenced = (text) => `\`\`\`\n${String(text).replace(/```/g, '`​``')}\n\`\`\``

/** A codex pager (q) or picker (Esc) left open: closed, so it does not take what is typed next. Returns what was closed. */
async function closeCodexView(sid, s) {
  for (let i = 0; i < 3; i++) {
    const screen = await term.capture(pane(s))
    const kind = codexPager(screen) ? 'pager' : codexPicker(screen) ? 'picker' : null
    if (!kind) return i > 0
    await term.sendKeys(pane(s), [kind === 'pager' ? 'q' : 'Escape'])
    log('info', 'send', `codex 의 ${kind === 'pager' ? '페이저' : '선택 창'}를 닫음`, sid)
    await sleep(300)
  }
  return true
}

/**
 * Codex draws what a slash command shows only on its screen, never in the rollout: the agent reads it there and puts
 * it in the conversation as a note. A pager's page or a picker's options are shown the same way, then closed.
 */
async function codexSlashResult(sid, s, cmd, echoes) {
  for (let i = 0; i < CODEX_SLASH_LOOKS; i++) {
    await sleep(CODEX_SLASH_EVERY_MS)
    if (s.closed || !(await alive(s))) return
    const screen = await term.capture(pane(s))
    const pager = codexPager(screen)
    const picker = pager ? null : codexPicker(screen)
    if (pager || picker) {
      await closeCodexView(sid, s)
      const body = (pager ?? picker).text
      if (pager) return note(sid, `\`${cmd}\` (codex 화면)${pager.more ? ' · 첫 화면만, 나머지는 맥의 터미널에서 볼 수 있어요' : ''}\n\n${body ? fenced(body) : '(내용 없음)'}`)
      return note(sid, `\`${cmd}\` 은(는) codex 가 고르는 창을 엽니다. 페이지에서는 고를 수 없어 창을 닫았어요. 고르려면 맥의 터미널에서 codex 에 직접 입력해 주세요.${body ? `\n\n${fenced(body)}` : ''}`)
    }
    const full = await codexHistory(s)
    if (slashEchoes(full, cmd) <= echoes) continue
    const out = slashOutput(full, cmd)
    // Echoed with nothing under it yet: a moment more for the rest to draw.
    if (out == null || (!out && i < 3)) continue
    return note(sid, out ? `\`${cmd}\` (codex 화면)\n\n${fenced(out)}` : `\`${cmd}\` 을(를) 실행했어요. codex 가 화면에 보여 준 내용은 없어요.`)
  }
  log('info', 'send', 'codex 명령의 결과를 화면에서 찾지 못함', sid)
  note(sid, `\`${cmd}\` 을(를) codex 에 보냈어요. codex 는 이 명령의 결과를 대화 기록에 남기지 않아요. 맥의 터미널 화면에서 확인해 주세요.`)
}

/** Hand over everything held as one message, once nothing is running that it could cut into. */
function releaseHeld(sid, s, reason) {
  if (!s.held.length || s.starting) return
  if (s.refreshAfter || s.refreshing) return
  if (s.turn && s.running.size) return
  if (s.card?.open && (s.card.kind === 'permission' || s.card.kind === 'keyed')) return
  const held = s.held.splice(0)
  saveSessions()
  const texts = held.map((h) => h.text)
  trustDelivered(s, held.map((h) => h.id))
  log('info', 'send', `releasing held messages (${reason})`, sid)
  delivered(sid, held.map((h) => h.id), deliver(sid, s, texts.join('\n\n'))).catch((e) => log('error', 'send', `붙잡은 메시지를 전달하지 못함: ${e.message}`, sid))
}

/**
 * A paste followed by Enter does not always start a turn: the Enter can arrive before the paste has settled,
 * and the text then sits in the input box. Nothing says so, so the agent looks.
 */
function watchInjected(sid, s, text, attempts, at = Date.now()) {
  clearTimeout(s.check?.timer)
  s.check = { text, attempts, at, timer: setTimeout(() => verifyInjected(sid, s).catch((e) => log('warn', 'send', `verify failed: ${e.message}`, sid)), VERIFY_MS) }
}

/** The prompt Claude Code says it received is the one that was pasted: nothing to verify any more. */
function confirmInjected(sid, s, prompt) {
  if (!s.check) return
  if (!normalizeMessage(prompt).includes(normalizeMessage(s.check.text).slice(0, 200))) {
    // Lengths only (no words in the log): what differed shows whether the hook carries the message in another form.
    return log('warn', 'send', `UserPromptSubmit 의 글이 보낸 글과 다름 (훅 ${normalizeMessage(prompt).length}자, 보낸 글 ${normalizeMessage(s.check.text).length}자)`, sid)
  }
  clearTimeout(s.check.timer)
  s.check = null
}

async function verifyInjected(sid, s) {
  const check = s.check
  s.check = null
  if (!check || !(await alive(s))) return
  const screen = await term.capture(pane(s))
  const head = check.text.split('\n')[0].slice(0, 30)
  if (!isClaude(s)) return verifyCodex(sid, s, check, screen, head)
  if (inputBoxHas(screen, head)) {
    if (check.attempts >= 3) return log('warn', 'send', '글이 입력칸에 남아 있고 Enter 를 세 번 눌러도 보내지지 않음', sid)
    log('warn', 'send', '글이 입력칸에 남아 있어 Enter 를 다시 누름', sid)
    await term.sendKeys(pane(s), ['Enter'])
    return watchInjected(sid, s, check.text, check.attempts + 1, check.at)
  }
  // With hooks, an open turn means the prompt was taken (or Claude Code queued it behind the running one).
  if (s.hooks ? s.running.size || WORKING_RE.test(screen) : s.turn) return
  if (stuckState(screen) !== 'idle') return
  if (transcriptTurnLooksOpen(transcriptPath(s, sid))) return
  // A turn short enough to be over within VERIFY_MS looks like no turn at all; the transcript says it was taken
  // (without this the message went a second time, 1.180).
  if (transcriptHasPrompt(transcriptPath(s, sid), check.text, check.at - 1000)) return log('info', 'send', '대화 기록에 들어가 있어 다시 보내지 않음 (훅 확인 없음)', sid)
  if (check.attempts < 2) {
    log('warn', 'send', '턴이 시작되지 않아 한 번 더 보냄', sid)
    s.turn = null
    return deliver(sid, s, check.text, check.attempts + 1)
  }
  log('error', 'send', '보낸 글이 세션에 전달되지 않음', sid)
  endTurn(sid, s)
  note(sid, '⚠️ 방금 메시지가 세션에 전달되지 않은 것 같습니다 (두 번 보냈지만 응답이 시작되지 않음). 화면을 확인해 주세요.', 'warn')
}

/** verifyInjected for codex: Enter again while the text sits in the box; never typed a second time (no duplicate). */
async function verifyCodex(sid, s, check, screen, head) {
  if (codexBoxHas(screen, head)) {
    if (check.attempts >= 3) return log('warn', 'send', '글이 입력칸에 남아 있고 Enter 를 세 번 눌러도 보내지지 않음', sid)
    log('warn', 'send', '글이 입력칸에 남아 있어 Enter 를 다시 누름', sid)
    await term.sendKeys(pane(s), ['Enter'])
    return watchInjected(sid, s, check.text, check.attempts + 1, check.at)
  }
  tail(sid, s)
  if (transcriptHasPrompt(mirrorPath(sid), check.text, check.at - 1000)) return
  if (CODEX_WORKING_RE.test(screen) || codexQuestion(screen)) return
  if (s.turn && codexIdle(screen) && !transcriptHasPrompt(mirrorPath(sid), check.text, check.at - 1000)) {
    // Not seen in the rollout yet: one more look later, then say so.
    if (check.attempts < 2) return watchInjected(sid, s, check.text, check.attempts + 1, check.at)
    log('error', 'send', '보낸 글이 codex 대화에 들어가지 않음', sid)
    endTurn(sid, s)
    note(sid, '⚠️ 방금 메시지가 세션에 전달되지 않은 것 같습니다. 화면을 확인해 주세요.', 'warn')
  }
}

// ---------- hooks ----------

function toolTitle(name, input) {
  const v = input?.command ?? input?.file_path ?? input?.pattern ?? input?.description ?? input?.url ?? input?.query ?? ''
  return `${name}${v ? ` ${String(v).split('\n')[0].slice(0, 80)}` : ''}`
}

/** A hook says what happened; the screen and the transcript fill in the rest. */
async function onHook(sid, ev) {
  const s = sessions.get(sid)
  // Codex has no hooks: one here is a late one from the claude a 실행기 전환 (REQ-F-891) just stopped.
  if (!s || !isClaude(s)) return
  s.hooks = true
  s.activityAt = Date.now()
  const name = ev.hook_event_name
  if (ev.transcript_path && ev.session_id === (s.conv || sid)) s.transcript = ev.transcript_path
  // The folder it works in now: a session that entered a worktree (EnterWorktree) keeps `cwd` (REQ-F-805).
  if (typeof ev.cwd === 'string' && ev.cwd.startsWith('/') && ev.cwd.length < 1024 && ev.cwd !== s.here) {
    s.here = ev.cwd
    saveSessions()
  }
  if (name === 'SessionStart') {
    s.starting = false
    setTimeout(() => releaseHeld(sid, s, 'started'), 1500)
    if (ev.session_id && ev.session_id !== (s.conv || sid)) switchConversation(sid, s, ev)
    else if (ev.source === 'compact') note(sid, '📦 컨텍스트 압축 완료')
    if (ev.source === 'compact') saveCompactSummary(sid, s).catch((e) => log('error', 'session', e.message, sid))
  } else if (name === 'UserPromptSubmit') {
    confirmInjected(sid, s, ev.prompt ?? '')
    beginTurn(sid, s)
  } else if (name === 'PreToolUse' && ev.tool_name) {
    if (!s.turn) beginTurn(sid, s)
    s.turn.tools = (s.turn.tools ?? 0) + 1
    s.lastTool = { key: ev.tool_use_id ?? ev.tool_name, name: ev.tool_name, input: ev.tool_input, at: Date.now() }
    s.running.set(s.lastTool.key, { name: ev.tool_name, title: toolTitle(ev.tool_name, ev.tool_input), at: Date.now() })
    if (ev.tool_name === 'AskUserQuestion') s.asking = { kind: 'question', key: s.lastTool.key, answered: 0, questions: (Array.isArray(ev.tool_input?.questions) ? ev.tool_input.questions : []).slice(0, 8).map((q) => ({ header: String(q.header ?? '').slice(0, 40), question: String(q.question ?? ''), multi: q.multiSelect === true })) }
    if (ev.tool_name === 'ExitPlanMode') s.asking = { kind: 'plan', key: s.lastTool.key, plan: typeof ev.tool_input?.plan === 'string' ? ev.tool_input.plan : '' }
    // A confirmation, if this tool needs one, is drawn right after: look soon instead of at the next poll.
    setTimeout(() => watch(sid, s).catch(() => {}), 400)
  } else if (name === 'PostToolUse' || name === 'PostToolUseFailure') {
    const key = ev.tool_use_id ?? ev.tool_name
    s.running.delete(key)
    if (s.asking?.key === key) s.asking = null
    tail(sid, s)
    releaseHeld(sid, s, 'tool finished')
  } else if (name === 'Stop') {
    // The Stop of a turn that was just interrupted can arrive after the next message started a new one.
    if (s.escAt && Date.now() - s.escAt < 5000 && s.turn && s.turn.at >= s.escAt && !s.turn.tools) log('info', 'turn', 'late Stop of the interrupted turn ignored', sid)
    else endTurn(sid, s)
  } else if (name === 'Notification') {
    setTimeout(async () => {
      await watch(sid, s).catch(() => {})
      // Claude Code says it waits for input, and the screen shows no dialog the agent can read: say so anyway.
      if (/^(elicitation_dialog|agent_needs_input)$/.test(ev.notification_type ?? '') && !s.card?.open && ev.message) note(sid, `⏸️ 터미널에서 입력을 기다리는 중: ${String(ev.message).slice(0, 500)}`, 'warn')
    }, 300)
  } else if (name === 'SessionEnd' && ev.reason !== 'clear') {
    log('info', 'session', `claude 가 끝남 (${ev.reason ?? 'unknown'})`, sid)
  }
  publish(sid, s)
}

/**
 * `/clear` starts a new conversation under a new id while the terminal, and so the bridge session, stays.
 * The transcript to sync and to resume from is the new one from here on.
 */
function switchConversation(sid, s, ev) {
  const fresh = ev.source === 'clear' || ev.source === 'compact'
  Object.assign(s, { conv: ev.session_id, transcript: ev.transcript_path || null, offset: 0, lineNo: 0, skips: {}, lineBase: 0 })
  saveSessions()
  log('info', 'session', `대화가 바뀜 (${ev.source ?? '?'}) → ${ev.session_id.slice(0, 8)}`, sid)
  // A resumed conversation that got a new id starts with a copy of the old lines: synced, but not shown twice.
  emit({ t: 'conv', sid, conv: ev.session_id, replay: !fresh })
  if (ev.source === 'clear') note(sid, '🧹 /clear · 대화가 초기화됐어요')
  if (ev.source === 'compact') note(sid, '📦 컨텍스트 압축 완료')
}

// ---------- cards: what the terminal asks, as buttons ----------

function openCard(sid, s, card) {
  s.card = { id: crypto.randomUUID(), open: true, at: Date.now(), ...card }
  s.wait = { reason: card.kind, since: s.wait?.since ?? Date.now() }
  s.gone = 0
  const { sig: _sig, ...shown } = s.card
  emit({ t: 'card', sid, card: shown })
  // Not the title: it is Claude's question or the command, and operators read host logs too (R1-M5).
  log('info', 'card', `${card.kind} (제목 ${String(card.title ?? '').length}자)`, sid)
}

function foldCard(sid, s, result) {
  if (!s.card?.open) return
  s.card.open = false
  s.answered = { sig: s.card.sig, at: Date.now() }
  emit({ t: 'card', sid, card: { id: s.card.id, open: false, result, at: Date.now() } })
  s.wait = null
  s.activityAt = Date.now()
  // Messages that waited behind this card go on once it is answered.
  if (s.held?.length) setTimeout(() => releaseHeld(sid, s, 'card answered'), 800)
}

/**
 * Look for a dialog on the screen and show it as a card. Returns true when the screen holds one (shown now or
 * already). Every numbered dialog becomes a card with the options that are on screen, whatever asked for it:
 * a tool confirmation, AskUserQuestion, a plan, or something this agent has never seen. The hooks only say
 * which kind it is and what the tool was about.
 */
async function surfaceDialog(sid, s, screen) {
  const d = parseDialog(screen)
  if (!d) {
    const k = parseKeyedDialog(screen)
    if (!k) return false
    const sig = `keyed|${k.question}|${k.body ?? ''}`
    if (s.card?.sig === sig) return ((s.gone = 0), true)
    if (s.card?.open) foldCard(sid, s, '다른 확인 창으로 넘어감')
    openCard(sid, s, { kind: 'keyed', sig, title: k.question, description: k.body, footer: k.footer, selected: k.selected, options: k.options.map((label, n) => ({ n, label, kind: 'other' })) })
    return true
  }
  const proceed = isProceedDialog(d)
  const tool = s.lastTool && s.running.has(s.lastTool.key) ? { name: s.lastTool.name, input: s.lastTool.input } : null
  // Two confirmations in a row read the same ("Do you want to proceed?"): the tool call tells them apart.
  const unticked = (label) => String(label).replace(/^\[[^\]]?\]\s*/, '')
  const sig = `${d.question}|${d.options.map((o) => unticked(o.label)).join('|')}${proceed && tool ? `|${s.lastTool.key}` : ''}`
  if (s.card?.open && s.card.sig === sig) return ((s.gone = 0), true)
  // Just answered and not yet redrawn: not a new question.
  if (s.answered?.sig === sig && Date.now() - s.answered.at < 3000) return true
  const guarded = s.guarded && Date.now() - s.guarded.at < 120_000 ? s.guarded.reason : null
  const risk = s.autoAllow && proceed ? guarded ?? (tool ? (s.allowAll ? bridgeSelfCall(tool) : riskyCall(tool, { cwd: s.cwd, home: os.homedir() })) : null) : null
  if (risk && !guarded) note(sid, `⚠️ *안전한 전부 허용*이라 ${risk}는 물어봐요.`, 'warn')
  if (s.autoAllow && proceed && !risk) {
    // The hook has just allowed it (autoAllowAnswer): Claude Code can still draw the dialog for a moment while it
    // closes. Pressing it then finds no dialog or types the digit into the prompt, and the card that followed
    // flashed up with a push notice and folded again (REQ-F-731 rule 5). Leave it to the hook's allow.
    if (autoAllowStep({ hookAllowAt: s.hookAllowAt }) === 'leave') return true
    // 전부 허용: the widest allow that ends with the session, never one that is written into the settings.
    const r = await driver.answerProceed(pane(s), 'auto')
    const next = autoAllowStep({ hookAllowAt: s.hookAllowAt, result: r, tries: s.autoTries ?? 0 })
    if (r === 'answered') emit({ t: 'card', sid, card: { id: crypto.randomUUID(), kind: 'permission', open: false, auto: true, at: Date.now(), title: d.question, context: d.context, tool, result: '자동 허용' } })
    if (next === 'retry') return (s.autoTries = (s.autoTries ?? 0) + 1), true
    s.autoTries = 0
    if (next === 'done') return true
  }
  // The same dialog coming back after it was answered is a setting that needs a restart, not a question.
  const kind = proceed ? 'permission' : (s.asking?.kind ?? 'dialog')
  const seen = s.sigSeen.get(sig)
  const count = kind !== 'dialog' ? 1 : seen && Date.now() - seen.at < REPEAT_WINDOW_MS ? seen.n + 1 : 1
  s.sigSeen.set(sig, { n: count, at: Date.now() })
  if (count > 2) {
    if (count === 3) note(sid, '같은 확인 창이 되풀이됩니다. 답해도 다시 뜨는 창이라 카드를 더 올리지 않습니다. 설정을 바꿨다면 세션을 다시 열어야 반영됩니다. 터미널 화면에서 직접 확인해 주세요.', 'warn')
    s.wait = { reason: 'dialog', since: s.wait?.since ?? Date.now() }
    return true
  }
  const flat = (t) => String(t ?? '').replace(/\s+/g, ' ').trim()
  // Several questions asked at once end on Claude Code's own "Submit answers" line. Every question was answered
  // from a card: that line is pressed for the person, not shown as one more question (REQ-F-027).
  if (kind === 'question' && s.asking?.questions?.length) {
    const submit = d.options.find((o) => /submit answers?/i.test(o.label))
    if (submit && s.asking.answered >= s.asking.questions.length) {
      const r = await driver.answerNumber(pane(s), String(submit.n))
      log('info', 'dialog', `submit answers: ${r}`, sid)
      if (r === 'answered') return true
    }
  }
  const asked = kind === 'question' ? s.asking?.questions?.find((q) => q.question && flat(d.question).includes(flat(q.question).slice(0, 60))) : null
  if (s.card?.open) foldCard(sid, s, '다른 확인 창으로 넘어감')
  openCard(sid, s, {
    kind,
    sig,
    ...(asked?.header ? { header: asked.header } : {}),
    ...(asked?.multi ? { multi: true } : {}),
    title: d.question,
    description: d.description,
    context: d.context,
    // Under the last option of a multi-select sits its "Submit" line: that is the card's 확정 button, not a description.
    options: d.options.map((o) => ({ n: o.n, label: asked?.multi ? unticked(o.label) : o.label, description: asked?.multi && /^Submit$/.test(String(o.description ?? '').trim()) ? undefined : o.description, kind: classifyOption(o.label) })),
    ...(proceed && tool ? { tool } : {}),
    ...(kind === 'plan' && s.asking?.plan ? { plan: s.asking.plan.slice(0, 40_000) } : {}),
  })
  return true
}

/**
 * The dialog is up but the prompt has the keyboard (a background agent asked while the main loop is mid-turn):
 * a digit pressed now would be typed into the prompt and sent as the message "1". Wait for the prompt to let
 * go, press once, and say nothing if the dialog was answered some other way meanwhile.
 */
function retryWhenFocused(sid, s, key, attempt, done) {
  const prev = s.retries.get(key)
  if (prev) prev.cancelled = true
  const me = { cancelled: false }
  s.retries.set(key, me)
  const started = Date.now()
  const tick = async () => {
    if (me.cancelled || !sessions.has(sid) || !(await alive(s))) return s.retries.delete(key)
    const screen = await term.capture(pane(s))
    if (!parseDialog(screen) && !parseKeyedDialog(screen)) {
      s.retries.delete(key)
      return log('info', 'dialog', 'dialog gone before the prompt let go; nothing to press', sid)
    }
    if (!promptHoldsFocus(screen)) {
      s.retries.delete(key)
      log('info', 'dialog', 'retried once the prompt let go', sid)
      return done(await attempt())
    }
    if (Date.now() - started >= FOCUS_WAIT_MS) {
      s.retries.delete(key)
      log('warn', 'dialog', '1분을 기다려도 프롬프트가 키보드를 쥐고 있어 확인 창을 누르지 못함', sid)
      return toast(sid, '1분을 기다렸지만 터미널이 계속 프롬프트 입력을 받고 있어 확인 창을 대신 누르지 못했습니다. 응답이 끝난 뒤 다시 눌러 주세요.')
    }
    setTimeout(() => tick().catch(() => {}), 500)
  }
  setTimeout(() => tick().catch(() => {}), 500)
}

/** A button on a card. It only presses when that card is still the open one and its option is on screen. */
async function answerCard(sid, s, cardId, n) {
  const card = s.card
  if (!card?.open || card.id !== cardId) return toast(sid, '이 선택은 이미 끝났습니다 (다른 카드로 넘어갔습니다).')
  const option = card.options?.find((o) => String(o.n) === String(n))
  // A confirmation's answer in the reader's words; anything else by the label that was on screen.
  const label = (card.kind === 'permission' && { 'allow-once': '허용', 'allow-session': '이 세션 동안 허용', 'allow-always': '항상 허용', deny: '거부' }[option?.kind]) || `선택: ${option?.label ?? `${n}번`}`
  if (card.kind === 'stuck') return
  if (!isClaude(s)) return answerCodex(sid, s, card, n, label)
  const flat = (t) => String(t ?? '').replace(/\s+/g, ' ').trim()
  if (card.kind === 'keyed') {
    // The button was drawn for one question. If the screen has moved on, it is not pressed (REQ-F-095).
    const now = parseKeyedDialog(await term.capture(pane(s)))
    if (!now) {
      foldCard(sid, s, '이미 닫힌 창')
      return toast(sid, '이미 닫힌 창이에요')
    }
    if (flat(now.question) !== flat(card.title)) return toast(sid, '이미 다른 질문으로 바뀌었어요. 지금 화면을 확인해 주세요')
    if (n === 'esc') {
      await term.sendKeys(pane(s), ['Escape'])
      return foldCard(sid, s, '취소함 (Esc)')
    }
    // Arrows from wherever the cursor is now to the line with that label, then Enter.
    const target = now.options.findIndex((l) => flat(l) === flat(option?.label))
    if (target < 0) return toast(sid, '이미 다른 질문으로 바뀌었어요. 지금 화면을 확인해 주세요')
    await term.sendKeys(pane(s), cursorKeys(target - now.selected))
    return foldCard(sid, s, '답함')
  }
  if (card.multi) {
    // Several may be chosen: a number only ticks its line, and 확정 is what answers the question.
    // As Claude Code draws it (seen on 2.1.289): a digit alone ticks or unticks its line, with no Enter; the
    // answer is given on an unnumbered "Submit" line under the options, reached with the down arrow.
    const ticked = (screen) => screen.split('\n').filter((l) => /^\s*(❯\s*)?\d+\.\s*\[[^\] ]\]/.test(l)).map((l) => l.replace(/^\s*(❯\s*)?\d+\.\s*\[[^\]]\]\s*/, '').trim())
    if (n === 'enter') {
      let screen = await term.capture(pane(s))
      if (!parseDialog(screen)) return (foldCard(sid, s, '이미 닫힌 창'), toast(sid, '이미 닫힌 창이에요'))
      const chosen = ticked(screen)
      for (let i = 0; i < 12 && !/^\s*❯\s+Submit\s*$/m.test(screen); i++) {
        await term.sendKeys(pane(s), ['Down'])
        await sleep(120)
        screen = await term.capture(pane(s))
      }
      if (!/^\s*❯\s+Submit\s*$/m.test(screen)) return toast(sid, '확정할 자리를 찾지 못했어요. 화면을 확인해 주세요')
      await term.sendKeys(pane(s), ['Enter'])
      if (s.asking) s.asking.answered++
      foldCard(sid, s, `선택: ${chosen.join(', ') || '없음'}`)
      return publish(sid, s)
    }
    if (n !== 'esc') {
      if (promptHoldsFocus(await term.capture(pane(s))) || !parseDialog(await term.capture(pane(s)))?.options.some((o) => String(o.n) === String(n))) return toast(sid, '이미 닫힌 창이에요')
      await term.sendKeys(pane(s), [String(n)])
      await sleep(300)
      const now = ticked(await term.capture(pane(s)))
      return toast(sid, now.length ? `고른 것: ${now.join(', ')} · 다 고르면 확정을 누르세요` : '고른 것이 없어요')
    }
  }
  if (n === 'esc') {
    // Only while that dialog is still up: an old card's Esc must not stop a turn that is running now.
    if (!parseDialog(await term.capture(pane(s)))) {
      foldCard(sid, s, '이미 닫힌 창')
      return toast(sid, '이미 닫힌 창이에요')
    }
    await term.sendKeys(pane(s), ['Escape'])
    return foldCard(sid, s, '취소함 (Esc)')
  }
  const finish = (r) => {
    if (r === 'answered') {
      if (card.kind === 'question' && s.asking) s.asking.answered++
      return (foldCard(sid, s, label), publish(sid, s))
    }
    if (r === 'gone') {
      foldCard(sid, s, '확인 창이 이미 닫혔습니다')
      toast(sid, '그 확인 창이 이미 사라졌습니다. 터미널 화면으로 확인해 주세요.')
      return publish(sid, s)
    }
  }
  const press = () => driver.answerNumber(pane(s), String(n))
  const r = await press()
  if (r !== 'unfocused') return finish(r)
  toast(sid, '⏳ 터미널이 프롬프트 입력을 받는 중이라 확인 창을 아직 못 눌렀습니다. 응답이 끝나는 대로 자동으로 누릅니다.')
  retryWhenFocused(sid, s, `answer:${cardId}`, press, finish)
}

/**
 * One Esc, a second to settle, then say what the screen shows. Never a second Esc:
 * by then a new message may already have started the next turn, and that Esc would stop it instead.
 */
/** Whether anything at all is typed in the input box (the lines between the last two rules on the screen). */
function unsentInBox(screen) {
  const lines = screen.split('\n')
  const rules = lines.map((l, i) => (/^[\s─━]*[─━]{20,}[\s─━]*$/.test(l) ? i : -1)).filter((i) => i >= 0)
  return rules.length >= 2 && lines.slice(rules.at(-2) + 1, rules.at(-1)).some((l) => /^\s*❯\s*\S/.test(l))
}
async function interrupt(sid, s) {
  const turn = s.turn
  if (!isClaude(s)) {
    // Codex writes turn_aborted when Esc stops a turn: the rollout says whether it stopped.
    await term.sendKeys(pane(s), ['Escape'])
    await sleep(1000)
    tail(sid, s)
    if (s.card?.open && s.card.kind !== 'stuck') foldCard(sid, s, '취소함 (Esc)')
    if (!turn) return toast(sid, '이미 쉬고 있었어요. 멈출 작업이 없어요')
    return toast(sid, s.turn ? 'Esc 를 보냈지만 아직 작업 중으로 보여요. 잠시 뒤 화면을 확인하세요' : '⏹️ 멈췄어요. 다음 지시를 기다려요')
  }
  await term.sendKeys(pane(s), ['Escape'])
  if (turn) s.escAt = Date.now()
  log('info', 'esc', 'sent', sid)
  await sleep(1000)
  const screen = await term.capture(pane(s))
  const state = stuckState(screen)
  // An idle-looking prompt is only "stopped" if the transcript agrees: between two steps the screen looks idle too.
  const stopped = state === 'interrupted' || (state === 'idle' && !!turn && !transcriptTurnLooksOpen(transcriptPath(s, sid)))
  if (stopped) {
    if (s.card?.open && s.card.kind !== 'stuck') foldCard(sid, s, '취소함 (Esc)')
    // Only the turn that was running when Esc was pressed: one that began since is not this Esc's to end.
    if (s.turn === turn) endTurn(sid, s, 'interrupted')
    return toast(sid, `⏹️ 멈췄어요. 다음 지시를 기다려요${unsentInBox(screen) ? ' 입력칸에 보내지 않은 글이 남아 있어요' : ''}`)
  }
  if (!turn && !WORKING_RE.test(screen)) return toast(sid, '이미 쉬고 있었어요. 멈출 작업이 없어요')
  toast(sid, 'Esc 를 보냈지만 터미널에 아직 작업 표시가 남아 있어요. 잠시 뒤 화면을 확인하세요')
}

// ---------- model, effort, permission mode; refresh ----------

const MODES = ['default', 'acceptEdits', 'plan', 'auto']
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
/** What a copy is told to start with instead of the original's (the person's defaults, 설정): the valid ones only. */
const launchOver = (o) => ({
  ...(/^[\w.[\]-]{1,60}$/.test(o?.model || '') ? { model: o.model } : {}),
  ...(EFFORTS.includes(o?.effort) ? { effort: o.effort } : {}),
  ...(MODES.includes(o?.mode) ? { mode: o.mode } : {}),
})
/** The longest first prompt passed on claude's command line, in bytes; a longer one is pasted after start. */
const FIRST_PROMPT_MAX = 8000
/** The arguments that start a session the way it is set now: what a refresh or a move must not lose. */
/**
 * The launch flags kept with a session. Claude in Chrome: a session turned off on its own gets --no-chrome (over the
 * person's own default); otherwise --chrome while the agent's `chrome` is on (default), so a session can read sites
 * only the person's signed-in Chrome can. Every session that has it shares the one Chrome extension.
 */
/** 모델 라우팅 (REQ-F-834): kept with the session while on, gone when off, so a reopen starts it as it is set. */
function setRouting(s, routing) {
  const r = cleanRouting(routing)
  if (r) s.routing = r
  else delete s.routing
}
const settingsArgs = (s) => [...(/^[\w.[\]-]+$/.test(s.model || '') ? ['--model', s.model] : []), ...(EFFORTS.includes(s.effort) ? ['--effort', s.effort] : []), ...(MODES.includes(s.mode) ? ['--permission-mode', s.mode] : []), ...(s.chrome === false ? ['--no-chrome'] : config.chrome !== false ? ['--chrome'] : [])]

/**
 * `/model x` and `/effort x` are typed into the terminal; the permission mode is reached by shift+tab, read off
 * the status line after every press. A value already set is not typed again.
 */
async function setSetting(sid, s, kind, value) {
  if (kind === 'model' || kind === 'effort') {
    if (kind === 'effort' && !EFFORTS.includes(value)) return
    if (!/^[\w.[\]-]{1,60}$/.test(value)) return
    if (s[kind] === value) return toast(sid, `이미 ${kind} ${value} 입니다.`)
    await deliver(sid, s, `/${kind} ${value}`)
    s[kind] = value
    saveSessions()
    toast(sid, `→ /${kind} ${value}`)
    // A model switch asks before dropping the prompt cache. The person already chose: the watcher says yes.
    for (let i = 0; i < 10; i++) {
      await sleep(300)
      await watch(sid, s).catch(() => {})
    }
    return
  }
  if (kind !== 'mode' || !MODES.includes(value)) return
  const read = await cycleToMode(s, value)
  toast(sid, read === value ? '권한 모드를 바꿨어요' : `⚠️ 권한 모드를 ${value}로 못 바꿨습니다 (현재 ${read ?? '?'}). 화면을 확인하세요.`)
}

/** shift+tab until the status line reads the mode asked for, five presses at most. Returns the mode it ends on. */
async function cycleToMode(s, value) {
  let read = null
  for (let i = 0; i < 5; i++) {
    read = detectPermissionMode(await term.capture(pane(s)))
    if (!read || read === value) break
    await term.sendKeys(pane(s), ['BTab'])
    for (let t = 0; t < 12; t++) {
      await sleep(100)
      const now = detectPermissionMode(await term.capture(pane(s)))
      if (now && now !== read) break
    }
  }
  read = detectPermissionMode(await term.capture(pane(s))) ?? read
  if (read) s.mode = read
  return read
}

/**
 * Close the terminal and open the same conversation again in the same place: what was installed since (skills,
 * plugins, MCP servers) is picked up, and the conversation goes on. Held messages are
 * carried over and handed to the new process.
 */
async function refresh(sid, s) {
  if (s.refreshing || s.closed) return
  s.refreshing = true
  s.refreshAfter = false
  // Reopened in the middle of work (a turn going, or waiting on a question): the work is cut off with the old
  // process, so the session that comes back is told first to go on with it.
  const working = !!(s.turn || s.wait)
  log('info', 'refresh', `refreshing on request${working ? ' (mid-turn: will be told to go on)' : ''}`, sid)
  note(sid, working ? '🔄 세션을 다시 엽니다 — 하던 작업이 끊기니, 다시 뜨면 이어서 하라고 전할게요.' : '🔄 세션을 다시 엽니다 — 대화는 그대로 이어지고, 새로 설치한 스킬·플러그인·MCP가 반영됩니다.')
  try {
    tail(sid, s)
    await tmux('kill-session', '-t', `=${s.tmux}`)
    await launch(sid, s, ['--resume', s.conv || sid, ...settingsArgs(s)])
    if (working) s.held.unshift({ id: crypto.randomUUID(), at: Date.now(), text: '[새로고침] 세션을 다시 여느라 하던 작업이 중간에 끊겼어요. 끊기기 전에 하던 작업을 이어서 진행해 주세요.' })
    if (s.interrupted?.length) s.held.unshift({ id: crypto.randomUUID(), at: Date.now(), text: `[새로고침] 세션을 다시 열면서 백그라운드 작업이 끊겼어요.\n${s.interrupted.map((x) => `- ${x}`).join('\n')}\n필요한 것만 다시 걸고, 걸었으면 짧게 알려 줘요.${s.interrupted.some((x) => x.startsWith('에이전트:')) ? '\n끊긴 백그라운드 에이전트는 SendMessage 로 이어받을 수 없어요(기록이 없어요). 이미 끝낸 부분은 그 에이전트의 출력 파일에서 확인하고, 남은 일만 새 에이전트(Agent, run_in_background)로 다시 띄워 주세요.' : ''}` })
    s.interrupted = null
    // What was held before, and what was said while it was closed, goes to the session that came back.
    setTimeout(() => releaseHeld(sid, s, 'refreshed'), 2500)
  } catch (e) {
    if (e instanceof SessionClosed) return void log('info', 'refresh', '다시 여는 중에 세션이 닫혀 멈춤 (터미널을 남기지 않음)', sid)
    log('error', 'refresh', `세션을 다시 열지 못함: ${e.message}`, sid)
    note(sid, `❌ 세션을 다시 열지 못했습니다. ${e.message}`, 'warn')
  } finally {
    s.refreshing = false
    if (!s.closed) publish(sid, s)
  }
}

// ---------- the screen, watched ----------

/**
 * One look at a session's terminal: is it alive, is something asking, is it stuck. Runs every STATUS_MS (an ended
 * session every ENDED_LOOK_MS, lookDue) and right after a hook that usually means a dialog.
 */
async function watch(sid, s) {
  if (s.watching) return
  s.watching = true
  try {
    const isAlive = await alive(s)
    if (!isAlive && (s.refreshing || s.reviving || s.launching)) return
    looked(s, isAlive)
    if (!isAlive) {
      if (s.alive !== false) {
        log('warn', 'session', `claude 가 끝남 (${muxOf(s)} 세션 없음)`, sid)
        if (s.card?.open) foldCard(sid, s, '세션이 끝남')
        const lost = s.held.splice(0).length
        note(sid, isClaude(s) ? '세션이 끝났어요 (claude 가 종료됨). 글을 보내면 대화 그대로 다시 엽니다.' : '세션이 끝났어요 (codex 가 종료됨). 글을 보내면 대화 그대로 다시 엽니다.', 'warn')
        if (lost) note(sid, `⚠️ 세션이 끝나 붙잡아 둔 메시지 ${lost}개는 전달하지 못했습니다.`, 'warn')
        // Kept on disk: an agent that restarts (an update) knows it already said so, and does not say it again.
        s.alive = false
        saveSessions()
        s.turn = null
        s.running = new Map()
        s.wait = null
        setPreview(sid, s, '')
        tail(sid, s)
      }
      s.alive = false
      return publish(sid, s)
    }
    s.alive = true
    const screen = await term.capture(pane(s))
    if (!isClaude(s)) return void (await watchCodex(sid, s, screen), publish(sid, s))

    // Nobody is at the terminal to accept folder trust, and a model switch was already chosen. A project MCP
    // server is not accepted here: its dialog becomes a card (R1-M1).
    // Only when such a dialog is expected: while the session starts (folder trust, the Chrome and channel notices),
    // and for a model switch the person just asked for. At any other time a dialog-shaped answer is not one (R1-H2).
    // Folder trust for this session's own folder, whenever it is drawn (REQ-F-039): a slow start drew it after the
    // session counted as started, and it sat there as a card.
    const ownTrust = !s.starting && (trustAsksFor(screen, s.cwd) || trustAsksFor(screen, s.here))
    const expected = s.starting ? null : [...ANYTIME_KNOWN, ...(Date.now() - (s.modelAskAt ?? 0) < 30_000 ? ['model-switch'] : []), ...(ownTrust ? ['folder-trust'] : [])]
    const known = await driver.confirmKnown(pane(s), screen, expected)
    if (known) {
      log('info', 'dialog', `auto-confirmed ${known}`, sid)
      if (!s.starting) note(sid, `↩️ 터미널 확인 창(${known})을 자동으로 넘겼습니다`)
      return publish(sid, s)
    }
    const stuck = stuckState(screen)
    if (s.starting && (stuck === 'idle' || WORKING_RE.test(screen))) (s.starting = false), releaseHeld(sid, s, 'started')
    s.mode = detectPermissionMode(screen) ?? s.mode
    await countShells(s).catch(() => {})
    // 전부 허용 holds only over manual mode: looked at every half minute, put back if it moved, turned off if it will not go back.
    if (s.autoAllow && s.mode && s.mode !== 'default' && Date.now() - (s.autoCheckAt ?? 0) > 30_000) {
      s.autoCheckAt = Date.now()
      const moved = s.mode
      if ((await cycleToMode(s, 'default')) === 'default') note(sid, `🔁 전부 허용인데 터미널이 ${moved} 모드여서 manual 로 되돌렸습니다.`)
      else {
        s.autoAllow = false
        s.allowAll = false
        saveSessions()
        note(sid, `⚠️ 터미널이 ${moved} 모드라 전부 허용을 껐습니다.`, 'warn')
      }
    }
    s.effort = detectEffort(screen) ?? s.effort
    s.context = detectContext(screen) ?? s.context

    if (await surfaceDialog(sid, s, screen)) return publish(sid, s)
    // The card's dialog is no longer drawn: someone answered it at the terminal. Two looks, since a redraw can blank it.
    if (s.card?.open && s.card.kind !== 'stuck' && ++s.gone >= 2) foldCard(sid, s, '터미널에서 답함')
    if (s.wait && !s.card?.open) s.wait = null

    const working = WORKING_RE.test(screen)
    if (working) s.activityAt = Date.now()
    s.compacting = !!s.turn && COMPACTING_RE.test(screen)
    // An old Claude Code without these hooks: the screen is all there is to go by.
    if (!s.hooks) {
      if (working && !s.turn) beginTurn(sid, s)
      else if (!working && s.turn && stuck) endTurn(sid, s)
    }
    if (stuck === 'interrupted') {
      // Esc does not fire a Stop hook. The words are on screen; say so instead of showing a busy session.
      if (s.turn) endTurn(sid, s, 'interrupted (read off the screen)')
      if (s.card?.sig !== 'stuck|interrupted') openCard(sid, s, { kind: 'stuck', sig: 'stuck|interrupted', title: '작업이 중단된 채 다음 지시를 기다리고 있습니다', description: '이어서 하려면 계속해 를 누르거나 새 지시를 쓰세요.', options: [] })
    } else {
      if (s.card?.open && s.card.kind === 'stuck') foldCard(sid, s, '이어서 진행')
      if (s.card?.sig === 'stuck|interrupted') s.card = null
      if (s.turn && stuck === 'idle' && Date.now() - s.activityAt >= IDLE_CLOSE_MS) {
        const file = transcriptPath(s, sid)
        if (!transcriptTurnLooksOpen(file)) {
          log('warn', 'turn', 'idle prompt with an open turn; closing it (Stop hook missed?)', sid)
          endTurn(sid, s)
        } else if (Date.now() - s.activityAt >= TURN_STALE_MS && transcriptQuietMs(file) >= TURN_STALE_MS) {
          // The transcript ends on a result Claude never answered, and nothing has moved for a minute with no
          // working line on screen: the turn was cut off without a Stop hook. Left open, it held every message sent
          // after it ("held while the turn runs"), and the session looked busy while it waited (2026-10-25).
          log('warn', 'turn', 'idle prompt for a minute on a turn the transcript left open; closing it as cut off', sid)
          // A line, not the interrupted card: the screen reads idle, not interrupted, and the card would fold on the next look.
          note(sid, '⚠️ 작업이 중간에 끊겨 멈춰 있었어요. 기다리던 메시지가 있으면 지금 보내고, 없으면 이어서 할 일을 보내 주세요.', 'warn')
          endTurn(sid, s, 'cut off (read off the screen)')
        }
      }
    }
    publish(sid, s)
  } finally {
    s.watching = false
  }
}

/** What Claude is writing right now. The transcript only gets a block when it is finished. */
async function readPreview(sid, s) {
  if (!s.turn || s.wait || s.alive === false) return
  if (!isClaude(s)) {
    // Codex's answer reaches the rollout only once it is whole: while it writes (규칙 9c), the screen's is shown
    // (REQ-F-851 규칙 9d). Codex runs in tmux, read with some history so an answer taller than the screen keeps its head.
    if (s.codexDoing !== CODEX_WRITING) return
    // Its width too: codex wraps a paragraph there, and the preview joins those lines back.
    const [screen, width] = await Promise.all([tmuxRaw('capture-pane', '-p', '-S', '-300', '-t', pane(s)).catch(() => ''), tmuxRaw('display-message', '-p', '-t', pane(s), '#{pane_width}').catch(() => '')])
    const text = codexWritingPreview(screen, Number.parseInt(width, 10) || 0)
    if (text && !previewIsAnswer(text, s.codexAnswered)) setPreview(sid, s, text)
    return
  }
  const text = writingPreview(await term.captureAnsi(pane(s)), s.preview)
  // '' while busy is a thinking pause, or the block scrolled away: what was shown stays.
  if (text) setPreview(sid, s, text)
}

// ---------- transcript tail ----------

function tail(sid, s) {
  if (!isClaude(s)) codexSync(sid, s)
  const file = transcriptPath(s, sid)
  let stat
  try {
    stat = fs.statSync(file)
  } catch {
    return
  }
  if (stat.size < (s.offset ?? 0)) Object.assign(s, { offset: 0, lineNo: s.lineBase ?? 0 })
  s.offset ??= 0
  s.lineNo ??= 0
  // skips: per linked server (site, local), the lines it has: line n goes to a server whose skip is at most n, and
  // moves its skip on. Each server counts its own: a rewind for one never sends the other a line twice (REQ-F-924).
  s.skips ??= {}
  if (stat.size === s.offset) return
  // Read from the start (a new agent, a rewind, a transcript that shrank): the cache counts start over with it.
  if (s.offset === 0 || !s.cache) s.cache = emptyCache()
  const fd = fs.openSync(file, 'r')
  try {
    const start = s.offset
    const buf = Buffer.alloc(Math.min(stat.size - s.offset, 8 * 1024 * 1024))
    const n = fs.readSync(fd, buf, 0, buf.length, s.offset)
    const end = buf.lastIndexOf(0x0a, n - 1)
    if (end < 0) return
    const lines = buf.subarray(0, end).toString('utf8').split('\n')
    s.offset += end + 1
    // One stream of chunks per linked server. Sealed here, before the chunks are measured: a sealed line is longer
    // than the plain one (§6.2). A server that seals with no key here to seal gets none (they are read again later).
    const outs = linked()
      .filter((l) => !l.hidden.has(sid))
      .map((link) => {
        const want = sealsFor(link)
        const seal = want ? trust.sealer() : null
        if (want && !seal) log('error', 'trust', '봉인 열쇠가 없어 대화 줄을 사이트로 보내지 않음', sid)
        return { link, want, seal, echo: seal ? trustEchoOf(s) : null, batch: [], size: 0, from: -1 }
      })
    const flush = (o) => {
      if (o.batch.length) {
        const msg = { t: 'lines', sid, from: o.from, lines: o.batch, ...(o.gap ? { gap: true } : {}) }
        if (o.seal) msg[SEALED_LINES] = true
        emitTo(o.link, msg)
      }
      o.from += o.batch.length
      o.batch = []
      o.size = 0
    }
    for (const line of lines) {
      // Every line, the ones the servers already have too: the counts cover the whole conversation.
      countLine(s.cache, line)
      ;(s.bgTrack ??= new BgTracker()).line(line)
      const to = outs.filter((o) => (s.skips[o.link.kind] ?? 0) <= s.lineNo && !(o.want && !o.seal))
      if (to.length) {
        // Its pictures stay here: the servers keep none (REQ-S-069).
        try {
          saveLineImages(line, IMAGES_DIR)
        } catch {}
      }
      for (const o of to) {
        const out = o.seal ? sealLine(line, o.seal, o.echo, trustSeen.quiet) : line
        if (o.batch.length && o.size + out.length > MAX_CHUNK) flush(o)
        // A server with fewer lines than the file's first (대화 기록 정리 took them out, REQ-F-793) gets the rest from
        // there: `gap` says the ones before are not coming, so it counts on from them instead of asking again.
        // Only from the file's first line: lines held back for another reason (no key to seal) are asked for again.
        if (!o.batch.length) ((o.from = s.lineNo), (o.gap = s.lineNo === (s.lineBase ?? 0) && s.lineNo > (s.skips[o.link.kind] ?? 0)))
        o.batch.push(out)
        o.size += out.length
        s.skips[o.link.kind] = s.lineNo + 1
      }
      s.lineNo++
    }
    for (const o of outs) flush(o)
    // Read to the end and still short of what a server has: lines were taken out of the file with nothing kept to
    // say how many (대화 기록 정리 by an agent before 1.304, a trimmed copy from another Mac). The server has every
    // line here, so numbering goes on from its count; otherwise every new line, the answers too, is skipped as sent.
    const most = Math.max(0, ...outs.map((o) => s.skips[o.link.kind] ?? 0))
    if (s.lineNo < most && n === stat.size - start) {
      log('warn', 'tail', `대화 파일이 서버보다 ${most - s.lineNo}줄 짧아 줄 번호를 서버에 맞춤`, sid)
      s.lineBase = (s.lineBase ?? 0) + most - s.lineNo
      s.lineNo = most
      saveSessions()
    }
    s.activityAt = Date.now()
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * A conversation's file on this Mac, wherever an account keeps it: the place it had before, else any account's
 * project folder that has `<conv>.jsonl`. Null when this Mac does not have it.
 */
function findTranscript(conv, before, { own = false } = {}) {
  if (!safeConvId(conv)) return null
  if (before && fs.existsSync(before)) return before
  for (const { dir, account } of allProjects()) {
    if (own && isLinked(account)) continue
    let names = []
    try {
      names = fs.readdirSync(dir)
    } catch {}
    for (const n of names) {
      const p = path.join(dir, n, `${conv}.jsonl`)
      if (fs.existsSync(p)) return p
    }
  }
  return null
}

/**
 * Re-read the transcript from the start, sending only the lines the server does not have yet. The file's first line
 * is line lineBase: what 대화 기록 정리 took out of it still counts.
 */
function rewind(s, link, serverLines) {
  Object.assign(s, { offset: 0, lineNo: s.lineBase ?? 0 })
  ;(s.skips ??= {})[link.kind] = Number(serverLines) || 0
}

// ---------- working folder ----------

async function repoInfo(dir, label, s, allowPush) {
  const branch = (await git(dir, 'symbolic-ref', '--short', '-q', 'HEAD')).out || null
  const sha = (await git(dir, 'rev-parse', 'HEAD')).out || null
  const origin = stripCreds((await git(dir, 'remote', 'get-url', 'origin')).out) || null
  const dirty = (await git(dir, 'status', '--porcelain')).out !== ''
  const info = { dir: label, branch, sha, origin, dirty, push: 'off', pushed: false }
  if (!sha) return info
  info.pr = await prOf(dir, branch, s)
  const onRemote = async () => (await git(dir, 'branch', '-r', '--contains', sha)).out !== ''
  info.pushed = await onRemote()
  if (!origin) info.push = 'no-remote'
  else if (!branch) info.push = 'detached'
  else if (DEFAULT_BRANCHES.includes(branch)) info.push = 'default-branch'
  else if (!allowPush) info.push = 'off'
  else if (info.pushed) info.push = 'ok'
  else {
    s.pushTried ??= {}
    // One attempt per commit: a rejected push is not retried every tick. Never forced.
    if (s.pushTried[label] !== sha) {
      s.pushTried[label] = sha
      const r = await git(dir, 'push', '-u', 'origin', `${branch}:${branch}`)
      s.pushError = { ...s.pushError, [label]: r.ok ? null : hideRemotes(r.err.split('\n').slice(-2).join(' ')) }
      log(r.ok ? 'info' : 'warn', 'push', `${label} ${branch} ${sha.slice(0, 7)}: ${r.ok ? '푸시됨' : `실패 — ${r.err}`}`)
      info.pushed = await onRemote()
    }
    info.push = info.pushed ? 'ok' : `failed: ${s.pushError?.[label] || '거절됨'}`
  }
  return info
}

/**
 * The pull request of a branch, asked of `gh`. An open one is asked about again after
 * 90 seconds; a merged or closed one is remembered. No gh, no PR, a default branch: nothing.
 */
async function prOf(dir, branch, s) {
  if (!branch || DEFAULT_BRANCHES.includes(branch)) return null
  s.prs ??= {}
  const key = `${dir}:${branch}`
  const had = s.prs[key]
  if (had && (['MERGED', 'CLOSED'].includes(had.pr?.state) || Date.now() - had.at < 90_000)) return had.pr
  const r = await run('gh', ['pr', 'view', branch, '--json', 'number,url,state,isDraft,title'], { cwd: dir, timeout: 15_000 })
  let pr = null
  try {
    const j = JSON.parse(r.out)
    if (r.ok && j.url) pr = { number: j.number, url: String(j.url), state: j.isDraft && j.state === 'OPEN' ? 'DRAFT' : String(j.state), title: String(j.title ?? '').slice(0, 120) }
  } catch {}
  s.prs[key] = { at: Date.now(), pr }
  return pr
}

async function snapshotFolder(s, { noPush = false } = {}) {
  const allowPush = s.autoPush !== false && !noPush
  const folder = { git: false, files: {}, repos: [], at: Date.now() }
  if (!fs.existsSync(s.cwd)) return folder
  folder.git = (await git(s.cwd, 'rev-parse', '--is-inside-work-tree')).out === 'true'
  if (folder.git) folder.repos.push(await repoInfo(s.cwd, '.', s, allowPush))
  else {
    // Not through a link that leads out of the folder: its target would go to the server (R1-L9).
    for (const name of INSTRUCTION_FILES) {
      const text = readPlain(path.join(s.cwd, name), MAX_FILE, s.cwd)
      if (text != null) folder.files[name] = text
    }
  }
  // The session's own hand-over file goes along in a repository too: SESSION-*.md is kept out of git.
  if (isMdName(s.mdFile) && !folder.files[s.mdFile]) {
    const text = readPlain(path.join(s.cwd, s.mdFile), MAX_FILE, s.cwd)
    if (text != null) folder.files[s.mdFile] = text
  }
  let entries = []
  try {
    entries = fs.readdirSync(s.cwd, { withFileTypes: true })
  } catch {}
  for (const e of entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').slice(0, 60)) {
    const dir = path.join(s.cwd, e.name)
    if (fs.existsSync(path.join(dir, '.git'))) folder.repos.push(await repoInfo(dir, e.name, s, allowPush))
  }
  return folder
}

async function syncFolder(sid, s, opts) {
  s.folderAt = Date.now()
  try {
    // A conversation this large is slow to resume and to move: the page warns at 50 MB and stops taking text at 100.
    s.size = fs.statSync(transcriptPath(s, sid)).size
  } catch {}
  const folder = await snapshotFolder(s, opts)
  emit({ t: 'folder', sid, folder })
  return folder
}

/** Bring a repository to the synced branch and commit. Returns warnings; never touches uncommitted work. */
async function loadRepo(dir, repo) {
  const tag = repo.dir === '.' ? '작업 폴더' : repo.dir
  if (!fs.existsSync(dir)) {
    if (!repo.origin) return [`${tag}: 폴더가 없고 원격 주소도 없어 불러오지 못했습니다`]
    const r = await run('git', [...GIT_SAFE, 'clone', '--', repo.origin, dir], { timeout: 300_000 })
    if (!r.ok) return [`${tag}: clone 실패 (${r.err.split('\n').pop()})`]
  }
  if ((await git(dir, 'rev-parse', '--is-inside-work-tree')).out !== 'true') return [`${tag}: git 저장소가 아닙니다`]
  if (!repo.sha) return []
  if ((await git(dir, 'rev-parse', 'HEAD')).out === repo.sha && (!repo.branch || (await git(dir, 'symbolic-ref', '--short', '-q', 'HEAD')).out === repo.branch)) return []
  if ((await git(dir, 'status', '--porcelain')).out !== '') return [`${tag}: 커밋 안 된 변경이 있어 건드리지 않았습니다 (${repo.branch || repo.sha.slice(0, 7)} 를 불러오지 않음)`]
  await run('git', [...GIT_SAFE, '-C', dir, 'fetch', 'origin'], { timeout: 120_000 })
  if (!(await git(dir, 'cat-file', '-e', `${repo.sha}^{commit}`)).ok) return [`${tag}: 커밋 ${repo.sha.slice(0, 7)} 을 불러올 수 없습니다 (원격에 푸시되지 않음)`]
  if (!repo.branch) {
    const r = await git(dir, 'checkout', '--detach', repo.sha)
    return r.ok ? [] : [`${tag}: checkout 실패 (${r.err.split('\n').pop()})`]
  }
  const hasBranch = (await git(dir, 'rev-parse', '--verify', '-q', `refs/heads/${repo.branch}`)).ok
  const r = hasBranch ? await git(dir, 'checkout', repo.branch) : await git(dir, 'checkout', '-b', repo.branch, repo.sha)
  if (!r.ok) return [`${tag}: checkout 실패 (${r.err.split('\n').pop()})`]
  if ((await git(dir, 'rev-parse', 'HEAD')).out !== repo.sha) {
    const ff = await git(dir, 'merge', '--ff-only', repo.sha)
    if (!ff.ok) return [`${tag}: 브랜치 ${repo.branch} 가 이 기기에서 갈라져 있어 ${repo.sha.slice(0, 7)} 로 맞추지 못했습니다`]
  }
  return []
}

function backup(file, sid) {
  const dir = path.join(STATE_DIR, 'overwritten')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const to = path.join(dir, `${sid}-${Date.now()}-${path.basename(file)}`)
  fs.copyFileSync(file, to)
  // A conversation or a folder's notes: for this user only (R1-L11).
  fs.chmodSync(to, 0o600)
}

// ---------- commands from the server ----------

/**
 * Asked of the server for the bridge MCP server (REQ-F-760): the agent's own request, answered by 'delegated' with
 * the same areq. A wait on another session can be long; the server answers within its own limit.
 */
const delegating = new Map()
function delegate(sid, op, args) {
  if (enforcing()) return Promise.resolve({ ok: false, error: '이 맥은 서버를 믿지 않는 모드라 다른 맥에 일을 맡길 수 없어요' })
  const areq = crypto.randomUUID()
  // No linked server that has this session to ask: said now, not after the wait (REQ-F-924).
  if (!routeOf({ t: 'delegate', sid }, null, linked()).length) return Promise.resolve({ ok: false, error: '이 세션을 아는 브릿지 서버에 연결돼 있지 않아요' })
  return new Promise((resolve) => {
    const timer = setTimeout(() => delegating.delete(areq) && resolve({ ok: false, error: '브릿지 서버가 답하지 않았어요' }), 1_920_000)
    delegating.set(areq, (r) => (clearTimeout(timer), delegating.delete(areq), resolve(r)))
    emit({ t: 'delegate', areq, sid, op: String(op).slice(0, 40), args: args && typeof args === 'object' ? args : {} })
  })
}

// ---------- attach and read_session, the bridge MCP's own tools (REQ-F-846, REQ-F-847) ----------

/**
 * Attached files: copies under random ids in a folder of their own, not the pictures folder (a session's added folder,
 * and where readimage reads by path), and the index of what each id is. Only what the index names is handed out.
 */
const ATTACH_DIR = path.join(STATE_DIR, 'attach')
const ATTACH_INDEX = path.join(ATTACH_DIR, 'index.json')
/** sid -> when it attached lately (ATTACH_RATE an hour). */
const attachTimes = new Map()
const nativeReal = (p) => {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return p
  }
}
const attachIndex = () => readJson(ATTACH_INDEX, {})

/**
 * A file the session hands to the person: checked (attachWhy), copied under a random id, and named in the tool's
 * answer, which the page reads to draw it. The server can ask for it by that id only (the `attachment` command).
 */
function attachFile(sid, args) {
  const s = sessions.get(sid)
  const want = String(args?.path ?? '').trim()
  if (!want) return { ok: false, error: 'path 가 비었어요' }
  const abs = path.resolve(s.cwd || HOME, want.replace(/^~(?=\/|$)/, HOME))
  let fd
  try {
    // The native realpath also gives the names' real case (a case-folded path cannot slip past a rule).
    const real = fs.realpathSync.native(abs)
    const why = attachWhy(real, { home: nativeReal(HOME), roots: attachRoots([os.tmpdir(), '/tmp'].map(nativeReal), s.cwd && nativeReal(s.cwd)), state: nativeReal(STATE_DIR) })
    if (why) return { ok: false, error: `${why}: ${want}` }
    // Opened once, not following a link swapped in since realpath, and checked on what was opened.
    fd = fs.openSync(real, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    const st = fs.fstatSync(fd)
    const now = fs.statSync(real)
    if (now.ino !== st.ino || now.dev !== st.dev) return { ok: false, error: `파일이 바뀌어 첨부하지 않았어요: ${want}` }
    if (!st.isFile()) return { ok: false, error: `파일이 아니에요: ${want}` }
    // A second name for a file elsewhere (a hard link) could be a key under another name.
    if (st.nlink > 1) return { ok: false, error: `하드 링크된 파일은 첨부하지 않아요. 복사본을 만들어 첨부하세요: ${want}` }
    if (!st.size) return { ok: false, error: `빈 파일이에요: ${want}` }
    if (st.size > ATTACH_MAX) return { ok: false, error: `파일이 너무 커요 (${(st.size / 1024 / 1024).toFixed(1)} MB, 최대 ${ATTACH_MAX / 1024 / 1024} MB): ${want}` }
    const at = Date.now()
    const times = (attachTimes.get(sid) ?? []).filter((t) => at - t < 3_600_000)
    if (times.length >= ATTACH_RATE) return { ok: false, error: `한 시간에 ${ATTACH_RATE}개까지 첨부해요. 잠시 뒤에 다시 해 주세요` }
    const buf = Buffer.alloc(st.size)
    let got = 0
    while (got < buf.length) {
      const n = fs.readSync(fd, buf, got, buf.length - got, got)
      if (!n) break
      got += n
    }
    const bytes = buf.subarray(0, got)
    const name = attachName(args?.name || path.basename(real))
    const id = crypto.randomBytes(20).toString('hex')
    const type = attachType(name, bytes)
    fs.mkdirSync(ATTACH_DIR, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(ATTACH_DIR, id), bytes, { mode: 0o600, flag: 'wx' })
    writeJson(ATTACH_INDEX, { ...attachIndex(), [id]: { sid, name, type, size: bytes.length, sha: crypto.createHash('sha256').update(bytes).digest('hex'), at } })
    fs.chmodSync(ATTACH_INDEX, 0o600)
    attachTimes.set(sid, [...times, at])
    log('info', 'attach', `파일을 대화에 첨부함 (${Math.round(bytes.length / 1024)} KB)`, sid)
    const shown = bytes.length < 1024 * 1024 ? `${Math.max(1, Math.round(bytes.length / 1024))} KB` : `${(bytes.length / 1024 / 1024).toFixed(1)} MB`
    return { ok: true, result: `[bridge-attach] ${JSON.stringify({ id, name, type, size: bytes.length })}\n${name} (${shown}) 를 이 대화에 첨부했어요. 사람이 조작 화면에서 보고 받을 수 있어요.` }
  } catch (e) {
    return { ok: false, error: e.code === 'ENOENT' ? `그 파일이 없어요: ${want}` : e.code === 'ELOOP' ? `링크가 바뀌어 첨부하지 않았어요: ${want}` : e.code === 'EACCES' || e.code === 'EPERM' ? `읽을 권한이 없어요: ${want}` : '첨부하지 못했어요' }
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

/** An attachment by id, only as the index has it: a plain file, one name, the same size and hash. */
function attachRead(id) {
  const e = attachIndex()[id]
  if (!e) return null
  const file = path.join(ATTACH_DIR, id)
  const st = fs.lstatSync(file)
  if (!st.isFile() || st.nlink !== 1 || st.size !== e.size) return null
  const bytes = fs.readFileSync(file)
  return crypto.createHash('sha256').update(bytes).digest('hex') === e.sha ? { ...e, bytes } : null
}

/** Attachments older than ATTACH_KEEP_MS go, and files the index does not name. */
function pruneAttachments() {
  try {
    const idx = attachIndex()
    const keep = Object.fromEntries(Object.entries(idx).filter(([, e]) => Date.now() - Number(e?.at) < ATTACH_KEEP_MS))
    if (Object.keys(keep).length !== Object.keys(idx).length) writeJson(ATTACH_INDEX, keep)
    for (const f of fs.readdirSync(ATTACH_DIR)) if (f !== 'index.json' && !keep[f]) fs.rmSync(path.join(ATTACH_DIR, f), { force: true })
  } catch {}
}
setTimeout(pruneAttachments, 60_000).unref()
setInterval(pruneAttachments, 6 * 3600_000).unref()

/** A session of this agent by its id, or a unique start of it (8 characters or more). */
function localSid(want) {
  if (sessions.has(want)) return want
  if (want.length < 8) return null
  const hits = [...sessions.keys()].filter((k) => k.startsWith(want))
  return hits.length === 1 ? hits[0] : null
}

/**
 * The newest messages of a session here, read from its transcript on this Mac: nothing goes by the server. Only a
 * transcript under a Claude projects folder (the path a hook reported is not taken on its word).
 */
function convHere(sid, a) {
  const r = convRead(sid, a)
  return r.ok ? { ok: true, result: convText(r.conv, `${sid.slice(0, 8)} (${path.basename(sessions.get(sid).cwd || '') || '~'})`) } : r
}
/** convHere's reading: { ok, conv: readConv's result } or { ok: false, error }. The local screen draws it too. */
function convRead(sid, a) {
  const s = sessions.get(sid)
  if (!s) return { ok: false, error: '이 맥에 그 세션이 없어요' }
  const file = transcriptPath(s, sid)
  let text = ''
  let partial = false
  if (fs.existsSync(file)) {
    if (!insideAny(file, [...allProjects().map((p) => p.dir), ...(isClaude(s) ? [] : [MIRROR_DIR])])) return { ok: false, error: '그 세션의 대화 기록을 읽을 수 없어요' }
    try {
      const st = fs.statSync(file)
      // The local screen asks every few seconds (REQ-F-898): an unchanged file is not read and parsed again.
      const key = `${file}|${st.size}|${st.mtimeMs}|${a?.limit}|${a?.skip}|${a?.tools === true}`
      const hit = convCache.get(sid)
      if (hit?.key === key) return { ok: true, conv: hit.conv }
      const from = Math.max(0, st.size - READ_TAIL)
      partial = from > 0
      const fd = fs.openSync(file, 'r')
      try {
        const buf = Buffer.alloc(st.size - from)
        fs.readSync(fd, buf, 0, buf.length, from)
        text = buf.toString('utf8')
      } finally {
        fs.closeSync(fd)
      }
      const conv = readConv(text, { limit: a?.limit, skip: a?.skip, tools: a?.tools === true, partial })
      convCache.delete(sid)
      convCache.set(sid, { key, conv })
      if (convCache.size > 8) convCache.delete(convCache.keys().next().value)
      return { ok: true, conv }
    } catch {
      return { ok: false, error: '그 세션의 대화 기록을 읽지 못했어요' }
    }
  }
  return { ok: true, conv: readConv(text, { limit: a?.limit, skip: a?.skip, tools: a?.tools === true, partial }) }
}
/** The last reading of a few sessions' transcripts, by file, size, time and what was asked. */
const convCache = new Map()

// ---------- 세션 찾기 (REQ-F-895) ----------

/** Readable transcript of this Mac: under a Claude projects folder, or a runner's mirror (as convHere). */
const findReadable = (file, s) => !!file && insideAny(file, [...allProjects().map((p) => p.dir), ...(!s || !isClaude(s) ? [MIRROR_DIR] : [])])

/**
 * The transcripts a search reads: every session this Mac has, and the closed ones the server still knows
 * (`closed`: [{ sid, conv }]), minus `skip` (the server's locked ones). While trust is on a closed session counts
 * only when this Mac remembers closing it (trust/closed.json), and its conversation is the one recorded there.
 */
async function findTargets(closed, skip) {
  const left = new Set((Array.isArray(skip) ? skip : []).slice(0, 5000).map(String))
  const out = []
  const seen = new Set()
  for (const [sid, s] of sessions) {
    if (left.has(sid)) continue
    const file = transcriptPath(s, sid)
    if (findReadable(file, s)) (out.push({ sid, file, cwd: s.cwd ?? '' }), seen.add(sid))
  }
  const rec = trustOn() ? readJson(closedPath, {}) : null
  let where = null
  for (const c of (Array.isArray(closed) ? closed : []).slice(0, FIND_CLOSED_MAX)) {
    const sid = String(c?.sid ?? '')
    if (!safeConvId(sid) || seen.has(sid) || left.has(sid)) continue
    const r = rec ? rec[sid] : { conv: safeConvId(c?.conv) ? c.conv : sid, cwd: '' }
    if (!r) continue
    const conv = safeConvId(r.conv) ? r.conv : sid
    // The projects folders are listed once for the whole search (findConvFiles), not once per closed session.
    where ??= await findConvFiles()
    const file = where.get(`${conv}.jsonl`) ?? (fs.existsSync(mirrorPath(sid)) ? mirrorPath(sid) : null)
    if (findReadable(file, null)) (out.push({ sid, file, cwd: r.cwd ?? '' }), seen.add(sid))
  }
  return out
}
/**
 * Every transcript under this Mac's own projects folders (not a linked account's, as findTranscript own): file name
 * → path, the first folder that has it. Listed without blocking the agent's loop.
 */
async function findConvFiles() {
  const out = new Map()
  for (const { dir, account } of allProjects()) {
    if (isLinked(account)) continue
    let names = []
    try {
      names = await fs.promises.readdir(dir)
    } catch {}
    for (const n of names) {
      let files = []
      try {
        files = await fs.promises.readdir(path.join(dir, n))
      } catch {}
      for (const f of files) if (f.endsWith('.jsonl') && !out.has(f)) out.set(f, path.join(dir, n, f))
    }
  }
  return out
}
const FIND_CLOSED_MAX = 300
let findAiBusy = false
// 2단계 is counted on this Mac itself too, not only at the server (a server that does not count could have claude
// run without end): at most FIND_AI_PER_MIN (the server's number) in any minute.
const FIND_AI_PER_MIN = 4
let findAiTimes = []
/** Whether one more AI search may start now; counts it when it may. */
function findAiTake(now = Date.now()) {
  findAiTimes = findAiTimes.filter((t) => now - t < 60_000)
  if (findAiTimes.length >= FIND_AI_PER_MIN) return false
  findAiTimes.push(now)
  return true
}
// Whether this Mac's claude knows every option that turns its tools, MCP and settings off (findAiArgs): asked of
// `claude --help` and kept 10 minutes. A claude that does not is never run, rather than run with its tools on.
let findAiFlags = { at: 0, missing: null }
async function findAiCheck() {
  if (findAiFlags.missing && Date.now() - findAiFlags.at < 10 * 60_000) return findAiFlags.missing
  const help = await new Promise((resolve) => {
    execFile(CLAUDE_BIN, ['--help'], { timeout: 15_000, maxBuffer: 1024 * 1024, env: claudeEnv() }, (e, out) => resolve(String(out ?? '') || (e ? null : '')))
  })
  if (help === null) return ['--help']
  findAiFlags = { at: Date.now(), missing: findAiMissing(help) }
  return findAiFlags.missing
}

/** Up to `max` bytes of a file from `from` (negative: from the end), as text. */
function findRead(file, from, max) {
  const fd = fs.openSync(file, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const at = from < 0 ? Math.max(0, size - max) : 0
    const buf = Buffer.alloc(Math.min(max, size - at))
    fs.readSync(fd, buf, 0, buf.length, at)
    return { text: buf.toString('utf8'), partial: at > 0 }
  } finally {
    fs.closeSync(fd)
  }
}

/** 2단계: a digest of the newest sessions, then one `claude -p` with no tools; only ids it was shown come back. */
async function findAi(q, targets) {
  const files = []
  for (const t of targets) {
    try {
      files.push({ ...t, at: fs.statSync(t.file).mtimeMs })
    } catch {}
  }
  files.sort((a, b) => b.at - a.at)
  const digests = []
  for (const t of files.slice(0, FIND_AI_SESSIONS)) {
    try {
      const tail = findRead(t.file, -1, FIND_AI_TAIL)
      digests.push({ sid: t.sid, text: findDigest({ sid: t.sid, cwd: t.cwd, head: findRead(t.file, 0, FIND_AI_HEAD).text, tail: tail.text, partial: tail.partial }) })
    } catch {}
    await new Promise((r) => setImmediate(r))
  }
  if (!digests.length) return { ok: true, picks: [], shown: 0, total: files.length }
  const missing = await findAiCheck()
  if (missing.length) return { ok: false, error: findAiMissingText(missing) }
  const { text, count } = findAiPrompt(q, digests.map((d) => d.text))
  const run = await findAiRun(text)
  if (!run.ok) return { ok: false, error: run.error }
  const r = findAiResult(run.out)
  if (!r.ok) return { ok: false, error: r.error }
  return { ok: true, picks: parseFindPicks(r.text, digests.slice(0, count).map((d) => d.sid)), shown: count, total: files.length }
}

/** `claude -p` once, the prompt on stdin, killed at FIND_AI_TIMEOUT_MS. Run in an empty folder of the agent's own. */
function findAiRun(prompt) {
  return new Promise((resolve) => {
    const dir = path.join(STATE_DIR, 'find')
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    } catch {}
    let out = ''
    let err = ''
    let done = false
    const finish = (r) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(r)
    }
    let child
    try {
      child = spawn(CLAUDE_BIN, findAiArgs(), { cwd: dir, env: claudeEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      return finish({ ok: false, error: `claude 를 실행하지 못했어요: ${e.message}` })
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {}
      finish({ ok: false, error: `AI 가 ${FIND_AI_TIMEOUT_MS / 1000}초 안에 답하지 않았어요` })
    }, FIND_AI_TIMEOUT_MS)
    child.stdout.on('data', (d) => (out.length < 1024 * 1024 ? (out += d) : null))
    child.stderr.on('data', (d) => (err.length < 4096 ? (err += d) : null))
    child.on('error', (e) => finish({ ok: false, error: `claude 를 실행하지 못했어요: ${e.message}` }))
    // Only a run that ended well counts: one that stopped on an option it does not know printed nothing to trust.
    child.on('close', (code) => finish(code === 0 ? { ok: true, out } : { ok: false, error: findAiFailText(code, err) }))
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
  })
}

/** This Mac's sessions, for when the server is not asked: id and folder (the names are the server's). */
const hereList = () => [...sessions].filter(([, s]) => s.alive !== false).map(([id, s]) => ({ id, folder: s.cwd, thisMac: true }))

/**
 * read_session: a session here by its id is read here; a name, another Mac's session or the list is asked of the
 * server (only the person's own sessions), and one the server finds on this Mac is read here all the same. A Mac
 * that does not trust the server, or seals what it sends, asks it nothing: what it would send (a name) and what
 * would come back (which session, whose words) are both the server's to fake or read.
 */
async function readSession(sid, args) {
  const a = args && typeof args === 'object' ? args : {}
  const want = String(a.session ?? '').trim().slice(0, 200)
  const local = want ? localSid(want) : null
  if (local) return convHere(local, a)
  if (enforcing() || trustSealing()) {
    const why = enforcing() ? '서버를 믿지 않는 모드' : '대화를 봉인하는 맥'
    return want ? { ok: false, error: `이 맥은 ${why}라 이 맥의 세션만 id 로 읽을 수 있어요. 이 맥의 세션: ${JSON.stringify(hereList())}` } : { ok: true, result: hereList() }
  }
  const r = await delegate(sid, 'read_session', { ...(want ? { session: want } : {}), limit: a.limit, skip: a.skip, tools: a.tools === true })
  if (!r.ok) return r
  const o = r.result && typeof r.result === 'object' && !Array.isArray(r.result) ? r.result : null
  if (typeof o?.here === 'string') return sessions.has(o.here) ? convHere(o.here, a) : { ok: false, error: '이 맥에 그 세션이 없어요' }
  if (typeof o?.text === 'string') return { ok: true, result: fromElsewhere(o.host, o.text) }
  return r
}

/**
 * 관리자 권한 (REQ-F-764): the admin password the person typed on the web, in memory for SUDO_WINDOW_MS from when it
 * was typed. Never written to disk or a log, and not handed to the next agent (handoff): a restart closes it.
 * Every use is asked of the server first, which refuses a session worked on in Slack and, when no password is
 * kept, shows the person the window to type it in.
 */
let sudoPass = null // { pw, until, timer }
const SUDO_ASK_MS = 120_000
const SUDO_RUN_MS = 300_000
const sudoWaits = new Map()
const sudoState = () => emit({ t: 'sudostate', until: sudoPass?.until ?? 0, waiting: [...sudoWaits.keys()] })
function sudoForget() {
  clearTimeout(sudoPass?.timer)
  sudoPass = null
  sudoState()
}
/**
 * Asks the server whether this session may use root now; resolves { ok, error }. fresh: ask the person for the
 * password again even while it is kept (the sudo was not in the command the guard read, 1.411).
 */
function sudoAsk(sid, what, { fresh = false } = {}) {
  const areq = crypto.randomUUID()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sudoWaits.delete(areq)
      emit({ t: 'sudogone', areq })
      resolve({ ok: false, error: '비밀번호를 기다리다 2분이 지났어요' })
    }, SUDO_ASK_MS)
    sudoWaits.set(areq, (r) => (clearTimeout(timer), sudoWaits.delete(areq), resolve(r)))
    emit({ t: 'sudoask', areq, sid, what: String(what ?? '').slice(0, 300), need: fresh || !sudoPass })
  })
}
/** Runs sudo with the password on its stdin; resolves { code, out }. -k: a cached sudo ticket is never what lets it through. */
function sudoSpawn(pw, args, { cwd = HOME, ms = 15_000 } = {}) {
  return new Promise((resolve) => {
    let out = ''
    let p
    try {
      p = spawn('/usr/bin/sudo', ['-S', '-k', '-p', '', ...args], { cwd: fs.existsSync(cwd) ? cwd : HOME, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      return resolve({ code: -1, out: e.message })
    }
    const add = (d) => {
      out += d
      if (out.length > 400_000) out = out.slice(-200_000)
    }
    p.stdout.on('data', add)
    p.stderr.on('data', add)
    const timer = setTimeout(() => ((out += `\n(${Math.round(ms / 1000)}초가 지나 멈춤)`), p.kill('SIGTERM')), ms)
    p.on('error', (e) => add(e.message))
    p.on('close', (code) => (clearTimeout(timer), resolve({ code: code ?? -1, out })))
    p.stdin.on('error', () => {})
    p.stdin.end(`${pw}\n`)
  })
}

/** A new session in another runner (REQ-F-851): the same checks on the folder as claude's, then codex. */
async function newOther(reqId, sid, rid, { cwd, prompt, autoPush, model, effort, create, sysPrompt, base, codexMode, realRoot }) {
  try {
    // The sandbox and approval asked for (REQ-F-854), signed while trust is on: one codex does not take is refused.
    const mode = codexModeStr(parseCodexMode(codexMode) ?? (() => { throw new Error('codex 샌드박스·승인 모드가 올바르지 않아요') })())
    if (trustOn() && (!safeConvId(sid) || sessions.has(sid))) throw new Error('세션 id 가 올바르지 않아요')
    if (prompt) prompt = trustText(prompt, sid)
    const want = expandHome(cwd || '~')
    if (!path.isAbsolute(want)) throw new Error(`작업 폴더는 / 또는 ~ 로 시작하는 경로여야 합니다: ${cwd}`)
    if (!fs.existsSync(want) && create === true) {
      if (realRoot) sharedMake(realRoot, want)
      else fs.mkdirSync(want, { recursive: true })
      if (typeof base === 'string' && base) rememberMadeDir(sid, want, expandHome(base))
    }
    if (!fs.existsSync(want)) throw Object.assign(new Error(`이 맥에 그 폴더가 없습니다: ${want}`), { missing: true })
    if (!fs.statSync(want).isDirectory()) throw new Error(`폴더가 아닙니다: ${want}`)
    const dir = fs.realpathSync(want)
    if (realRoot) sharedInside(realRoot, dir)
    // Its effort (REQ-F-889), signed with new while trust is on: one codex does not take is codex's default.
    const s = { runner: rid, cwd: dir, autoPush: autoPush !== false, conv: sid, sysPrompt: String(sysPrompt ?? '').slice(0, 8000), ...(mode ? { codexMode: mode } : {}), ...(codexEffortOk(effort) ? { codexEffort: effort } : {}), ...(/^[\w.-]{1,60}$/.test(model || '') && !/^claude/i.test(model) ? { model } : {}) }
    resetRuntime(s)
    sessions.set(sid, s)
    const onLine = !!prompt && Buffer.byteLength(prompt) <= FIRST_PROMPT_MAX
    if (prompt && !onLine) Object.assign(s, { keepHeld: true, held: [{ id: crypto.randomUUID(), at: Date.now(), text: prompt }] })
    try {
      if (realRoot) sharedInside(realRoot, dir)
      await launch(sid, s, { prompt: onLine ? prompt : undefined })
    } catch (e) {
      sessions.delete(sid)
      throw e
    } finally {
      delete s.keepHeld
    }
    saveSessions()
    emit({ t: 'opened', reqId, sid, ok: true, cwd: dir, warnings: [], account: '' })
    agentHook('session.create', sid, dir)
  } catch (e) {
    log('error', 'new', `세션을 시작하지 못함: ${e.message}`, sid)
    emit({ t: 'opened', reqId, sid, ok: false, error: e.message, missing: !!e.missing })
  }
}

/**
 * Opens a codex session again on this Mac (a reopen, a wake, a revive): its conversation is codex's rollout here, never
 * a copy from the server. Its id comes from this Mac's own record first.
 */
/**
 * A codex session moved here from another Mac (REQ-F-932): its folder made as a Claude Code move makes it (the
 * repositories from their remotes, the instruction files), and its conversation filed where this Mac's codex keeps
 * its own (importCodexBundle). Returns the conversation's id, the folder and what to look at.
 */
async function moveCodexHere(sid, { transcript, cwd, home, folder }) {
  const warnings = []
  let dir = expandHome(home && (cwd === home || String(cwd).startsWith(`${home}/`)) ? path.join(HOME, cwd.slice(home.length)) : cwd)
  if (!dir) throw new Error('작업 폴더가 없어요')
  const root = folder?.repos?.find((r) => r.dir === '.')
  if (root) warnings.push(...(await loadRepo(dir, root)))
  fs.mkdirSync(dir, { recursive: true })
  dir = fs.realpathSync(dir)
  for (const repo of folder?.repos ?? []) if (repo.dir !== '.' && safeDirName(repo.dir)) warnings.push(...(await loadRepo(path.join(dir, repo.dir), repo)))
  for (const [name, content] of Object.entries(folder?.files ?? {})) {
    if (!INSTRUCTION_FILES.includes(name)) continue
    const p = path.join(dir, name)
    // A link in its place is left alone: writing would overwrite whatever it points at (R1-L9).
    if (isLink(p)) {
      warnings.push(`${name}: 링크라서 덮어쓰지 않았습니다`)
      continue
    }
    if (fs.existsSync(p) && fs.readFileSync(p, 'utf8') !== content) backup(p, sid)
    writePlain(p, content)
  }
  const id = importCodexBundle(codexRoot(), transcript)
  log('info', 'move', `codex 대화 ${id.slice(0, 8)} 를 이 맥으로 옮겨 옴`, sid)
  return { id, dir, warnings }
}

async function openCodex(reqId, sid, { conv, cwd, home, autoPush, model, sysPrompt, record, codexMode, codexEffort, codexModel, warnings = [] }) {
  try {
    const old = sessions.get(sid)
    const id = [old?.rollout, record?.rollout, conv].find((x) => typeof x === 'string' && CODEX_ID_RE.test(x))
    if (!id) throw new Error('이 codex 세션은 대화가 시작되기 전에 끝나 이어 열 수 없어요. 새 세션을 열어 주세요')
    const file = findRollout(codexRoot(), id)
    if (!file) throw new Error('이 맥에 그 codex 대화 기록이 없어요. codex 세션은 띄운 맥에서만 다시 열 수 있어요')
    let dir = expandHome(home && (cwd === home || String(cwd).startsWith(`${home}/`)) ? path.join(HOME, cwd.slice(home.length)) : cwd)
    if (!dir || !fs.existsSync(dir)) throw new Error(`이 맥에 그 폴더가 없어요: ${dir}`)
    dir = fs.realpathSync(dir)
    if (old) await tmux('kill-session', '-t', `=${old.tmux}`)
    // The mode it runs in (REQ-F-854): what the server kept (it is changed in 세션 설정, also while the session is down),
    // and while trust is on only this Mac's own record (the server's value is not signed for an open).
    const kept = !trustOn() && typeof codexMode === 'string' ? [codexMode] : [old?.codexMode, record?.codexMode]
    const mode = kept.map((x) => (x ? codexModeStr(parseCodexMode(x)) : '')).find(Boolean) || ''
    // Its effort (REQ-F-889) the same way: the server's ('' is codex's default) unless trust is on.
    const effort = !trustOn() && typeof codexEffort === 'string' ? codexEffort : (old?.codexEffort ?? record?.codexEffort)
    // Its model (REQ-F-930) the same way: one picked in 세션 설정 ('' is codex's default) wins over the one it ran.
    const picked = !trustOn() && typeof codexModel === 'string' ? codexModel : (old?.codexModel ?? record?.codexModel)
    const runModel = typeof picked === 'string' ? picked : (old?.model ?? model)
    const s = { runner: 'codex', cwd: dir, autoPush: autoPush !== false, conv: id, rollout: id, rolloutFile: file, sysPrompt: String(sysPrompt ?? old?.sysPrompt ?? '').slice(0, 8000), ...(mode ? { codexMode: mode } : {}), ...(codexEffortOk(effort) ? { codexEffort: effort } : {}), ...(codexModelOk(runModel) ? { model: runModel } : {}), ...(typeof picked === 'string' && (!picked || codexModelOk(picked)) ? { codexModel: picked } : {}) }
    // What the session ran before (실행기 전환, REQ-F-891) stays with it.
    if (old?.past || record?.past) s.past = old?.past ?? record?.past
    // The mirror made again from the rollout, and reading resumes at its end: the server has these lines (a resync
    // asks for any it does not).
    s.mirror = {}
    syncMirror({ rollout: file, mirror: mirrorPath(sid), sid, state: s.mirror })
    const text = fs.readFileSync(mirrorPath(sid), 'utf8')
    Object.assign(s, { offset: Buffer.byteLength(text), lineNo: text.split('\n').length - 1, skips: {}, lineBase: 0 })
    resetRuntime(s)
    sessions.set(sid, s)
    try {
      await launch(sid, s, {})
    } catch (e) {
      e instanceof SessionClosed || !old ? sessions.delete(sid) : sessions.set(sid, old)
      throw e
    }
    saveSessions()
    log('info', 'open', `codex 대화를 이어서 엶 (${s.lineNo}줄)`, sid)
    emit({ t: 'opened', reqId, sid, ok: true, cwd: dir, warnings, account: '' })
  } catch (e) {
    log('error', 'open', `세션을 열지 못함: ${e.message}`, sid)
    emit({ t: 'opened', reqId, sid, ok: false, error: e.message })
  }
}

/**
 * 맥의 대화 가져오기 for a codex conversation (REQ-F-853): `codex resume <id>` in the folder its rollout was written
 * in. Always checked, signed or not: the folder named must be the rollout's own (session_meta cwd), and a conversation
 * another codex is writing (the file open in a process, or written within a minute) is not taken.
 */
async function adoptCodex(reqId, sid, { conv, cwd, autoPush, sysPrompt, codexMode }) {
  try {
    const mode = codexModeStr(parseCodexMode(codexMode) ?? (() => { throw new Error('codex 샌드박스·승인 모드가 올바르지 않아요') })())
    if (!codexVersion) throw new Error('이 맥에서 codex 를 쓸 수 없어요 (설치돼 있지 않거나 응답하지 않아요)')
    if (!CODEX_ID_RE.test(String(conv))) throw new Error('대화 id 가 올바르지 않습니다')
    if ([...sessions.values()].some((x) => x.conv === conv || x.rollout === conv)) throw new Error('이미 bridge 세션으로 열려 있는 대화입니다')
    const want = expandHome(String(cwd || ''))
    if (!want || !path.isAbsolute(want) || !fs.existsSync(want) || !fs.statSync(want).isDirectory()) throw new Error(`이 대화의 폴더가 이 맥에 없습니다: ${cwd}`)
    const file = findRollout(codexRoot(), conv)
    if (!file) throw new Error('이 맥에서 그 codex 대화의 기록을 찾지 못했습니다')
    const meta = rolloutMeta(file)
    if (!meta || meta.id !== conv) throw new Error('codex 대화 기록의 첫 줄(session_meta)을 읽지 못했어요')
    let same = false
    try {
      same = !!meta.cwd && fs.realpathSync(meta.cwd) === fs.realpathSync(want)
    } catch {}
    if (!same) throw new Error('고른 폴더와 codex 대화 기록의 폴더가 달라요. 목록을 새로 고쳐 다시 가져와 주세요')
    // Two codex on one rollout split the conversation: the codex (terminal, editor) that has it open is still running.
    const holders = await run('lsof', ['-t', '--', file], { timeout: 10_000 })
    if (/\d/.test(holders.out) || Date.now() - fs.statSync(file).mtimeMs < 60_000) throw new Error('다른 도구(터미널 등)의 codex 가 이 대화를 지금 쓰는 중이에요. 그쪽 codex 를 끝낸 뒤(1분 뒤) 다시 가져와 주세요')
    const dir = fs.realpathSync(want)
    const s = { runner: 'codex', cwd: dir, autoPush: autoPush !== false, conv, rollout: conv, rolloutFile: file, sysPrompt: String(sysPrompt ?? '').slice(0, 8000), ...(mode ? { codexMode: mode } : {}) }
    // The whole conversation so far, made from the rollout: the server reads it from the first line.
    s.mirror = {}
    syncMirror({ rollout: file, mirror: mirrorPath(sid), sid, state: s.mirror })
    Object.assign(s, { offset: 0, lineNo: 0, skips: {}, lineBase: 0 })
    resetRuntime(s)
    sessions.set(sid, s)
    try {
      await launch(sid, s, {})
    } catch (e) {
      sessions.delete(sid)
      throw e
    }
    saveSessions()
    log('info', 'adopt', `폴더(${dir.length}자)의 codex 대화 ${conv.slice(0, 8)} 를 이어서 엶`, sid)
    emit({ t: 'opened', reqId, sid, ok: true, cwd: dir, warnings: [], account: '' })
    agentHook('session.create', sid, dir)
  } catch (e) {
    log('error', 'adopt', `codex 대화를 가져오지 못함: ${e.message}`, sid)
    emit({ t: 'opened', reqId, sid, ok: false, error: e.message })
  }
}

/**
 * 실행기 전환 (REQ-F-891): the same bridge session goes on in the other runner, in the same terminal name, folder and
 * conversation on the page: no second session. The runner it leaves keeps its own conversation (`past`), so switching
 * back resumes that one (`claude --resume`, `codex resume`). The server's copy starts over with the runner's
 * conversation, as after /clear (`conv`); a resumed conversation's lines were shown before and are sent again without
 * being drawn (`silent`). Refused while the session works, waits or has messages held: two agents never write at once.
 * If the new runner does not start, the old one's conversation is put back and the session is left down (reopen it).
 */
async function switchRunner({ reqId, sid, runner, codexMode, autoAllow, allowAll, signed }) {
  const s = sessions.get(sid)
  // Only the call that set the guard takes it off: a refused call (a second switch, a bad runner) leaves another
  // call's switch guarded (1.501: the finally took it off for every call, so a third switch ran beside the first).
  let locked = false
  try {
    if (!s || s.closed) throw new Error('이 맥에 그 세션이 없어요')
    if (!safeConvId(sid)) throw new Error('세션 id 가 올바르지 않아요')
    const from = isClaude(s) ? 'claude' : s.runner
    if (runner !== 'claude' && runner !== 'codex') throw new Error('이 맥에서 그 실행기를 쓸 수 없어요')
    if (runner === from) throw new Error('이미 그 실행기로 도는 세션이에요')
    if (runner === 'codex' && !codexVersion) throw new Error('이 맥에서 codex 를 쓸 수 없어요 (설치돼 있지 않거나 응답하지 않아요)')
    if (s.alive === false || s.launching) throw new Error('세션을 먼저 열어야 해요')
    if (s.starting || s.turn || s.card?.open || s.wait || s.running?.size) throw new Error('세션이 지금 작업 중이에요. 끝나거나 멈춘 뒤에 바꿔 주세요')
    if (s.held?.length) throw new Error('세션에 보낼 글이 남아 있어요. 전달되거나 지운 뒤에 바꿔 주세요')
    if (s.switching) throw new Error('이미 실행기를 바꾸는 중이에요')
    // Codex's own sandbox and approval, signed with the switch while trust is on (like new, REQ-F-854).
    const mode = runner === 'codex' ? codexModeStr(parseCodexMode(codexMode) ?? (() => { throw new Error('codex 샌드박스·승인 모드가 올바르지 않아요') })()) : ''
    // From here until the new runner is up, nothing else starts, types into or reopens this session (a second
    // switch is refused, a message is held for the new runner, a close is seen after the terminal goes).
    s.switching = true
    locked = true
    // What the runner it leaves needs to go on later.
    const mine = from === 'claude'
      ? { conv: s.conv || sid, ...(s.transcript ? { transcript: s.transcript } : {}), ...(s.account ? { account: s.account } : {}), ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}), ...(s.mode ? { mode: s.mode } : {}), ...(s.chrome === false ? { chrome: false } : {}) }
      : { ...(s.rollout ? { rollout: s.rollout } : {}), ...(s.codexMode ? { codexMode: s.codexMode } : {}), ...(s.codexEffort ? { codexEffort: s.codexEffort } : {}) }
    const past = { ...(s.past ?? {}), [from]: mine }
    const prev = past[runner] ?? {}
    const base = { cwd: s.cwd, autoPush: s.autoPush !== false, sysPrompt: String(s.sysPrompt ?? '').slice(0, 8000), past, ...(s.routing ? { routing: s.routing } : {}), ...(s.mdFile ? { mdFile: s.mdFile } : {}) }
    let t
    let args
    let resumed = false
    if (runner === 'codex') {
      const id = typeof prev.rollout === 'string' && CODEX_ID_RE.test(prev.rollout) ? prev.rollout : null
      const file = id ? findRollout(codexRoot(), id) : null
      t = { ...base, runner: 'codex', conv: file ? id : sid, ...(file ? { rollout: id, rolloutFile: file } : {}), ...(mode ? { codexMode: mode } : {}), ...(codexEffortOk(prev.codexEffort) ? { codexEffort: prev.codexEffort } : {}) }
      // The mirror is made again from the conversation it resumes, or starts empty for a new one.
      fs.rmSync(mirrorPath(sid), { force: true })
      t.mirror = {}
      if (file) syncMirror({ rollout: file, mirror: mirrorPath(sid), sid, state: t.mirror })
      resumed = !!file
      args = {}
    } else {
      const acc = typeof prev.account === 'string' && prev.account && safeAccountId(prev.account) && accountDir(prev.account) !== null ? prev.account : ''
      t = { ...base, conv: sid, ...(acc ? { account: acc } : {}), ...(/^[\w.[\]-]{1,60}$/.test(prev.model || '') ? { model: prev.model } : {}), ...(EFFORTS.includes(prev.effort) ? { effort: prev.effort } : {}), ...(MODES.includes(prev.mode) ? { mode: prev.mode } : {}), ...(prev.chrome === false ? { chrome: false } : {}) }
      if (safeConvId(prev.conv)) {
        t.conv = prev.conv
        const file = transcriptPath(t, sid)
        // The path on record is used only when it names this conversation's own file.
        const before = typeof prev.transcript === 'string' && path.basename(prev.transcript) === `${prev.conv}.jsonl` ? prev.transcript : null
        const found = fs.existsSync(file) ? file : findTranscript(prev.conv, before)
        if (found && found !== file) (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.copyFileSync(found, file))
        resumed = !!found
      }
      // A session that started in codex has no Claude Code conversation yet: a new one under a new id.
      if (!resumed) t.conv = crypto.randomUUID()
      args = resumed ? ['--resume', t.conv, ...settingsArgs(t)] : ['--session-id', t.conv, ...settingsArgs(t)]
    }
    const lines = (f) => (fs.existsSync(f) ? (fs.readFileSync(f, 'utf8').match(/\n/g)?.length ?? 0) : 0)
    const silent = resumed ? lines(transcriptPath(t, sid)) : 0
    Object.assign(t, { offset: 0, lineNo: 0, skips: {}, lineBase: 0 })
    // What it wrote last reaches the server before its conversation is left (the copy starts over below).
    try {
      tail(sid, s)
    } catch {}
    const name = (r) => (r === 'claude' ? CLAUDE.name : RUNNERS[r]?.name ?? r)
    // No summary is asked of the runner it leaves (REQ-F-891 rule 13, it may have no tokens left): its conversation
    // goes into a file the new one reads. A file that cannot be written leaves the switch to go on without it.
    let record = null
    try {
      record = await writeSwitchFile(sid, s, name(from))
    } catch (e) {
      log('warn', 'switch', `전환 기록을 만들지 못함: ${e.message}`, sid)
    }
    // The runner it leaves goes: its terminal, and what it was doing.
    clearTimeout(s.slowStart)
    clearTimeout(s.check?.timer)
    await tmux('kill-session', '-t', `=${s.tmux}`)
    // Closed (or replaced) while its terminal went: it stays closed, nothing new is started.
    if (s.closed || sessions.get(sid) !== s) throw new SessionClosed()
    resetRuntime(t)
    // What was said while it switched goes to the new runner once it is up.
    if (s.held?.length) t.held = [...s.held]
    sessions.set(sid, t)
    // The server's copy starts over with this conversation before any of its lines are read.
    emit({ t: 'conv', sid, conv: t.conv, replay: false, silent, keepTitle: true, runner })
    try {
      await launch(sid, t, args)
    } catch (e) {
      if (e instanceof SessionClosed) throw e
      // The old runner's conversation back, the session down: opening it again resumes where it was.
      Object.assign(s, { offset: 0, lineNo: 0, skips: {}, lineBase: 0, alive: false })
      resetRuntime(s)
      sessions.set(sid, s)
      emit({ t: 'conv', sid, conv: s.conv || sid, replay: false, silent: lines(transcriptPath(s, sid)), keepTitle: true, runner: from })
      saveSessions()
      publish(sid, s)
      throw e
    }
    saveSessions()
    log('info', 'switch', `${name(from)} → ${name(runner)}${resumed ? ` (예전 대화 ${silent}줄을 이어서)` : ' (새 대화)'}${record ? `, 기록 ${record.count}/${record.total}개` : ''}`, sid)
    note(sid, `🔁 ${name(runner)} 로 전환했어요. ${resumed ? '이 세션에서 예전에 하던 그 대화를 이어서 열었어요.' : '새 대화로 시작했어요.'} ${record ? `${name(from)} 와의 대화를 ${record.file} 에 옮겨, ${name(runner)} 가 직접 읽고 이어서 해요. ` : ''}${name(from)} 의 대화는 남아 있어 다시 바꾸면 이어서 열려요.`)
    // 전부 허용 asked for with the switch rides on it, signed with it (like new, REQ-F-860).
    if (autoAllow === true && can(t, 'autoAllow', RUNNERS)) await commands.set({ sid, autoAllow: true, allowAll: allowAll === true, signed })
    // Its first message: read the record and go on. Ahead of what was said while it switched, delivered together.
    if (record) {
      const text = switchHead({ fromName: name(from), toName: name(runner), file: record.file, count: record.count, total: record.total, resumed })
      if (t.held?.length) (t.held.unshift({ id: crypto.randomUUID(), at: Date.now(), text }), saveSessions())
      else await inject(sid, t, text, crypto.randomUUID())
    }
    emit({ t: 'opened', reqId, sid, ok: true, cwd: t.cwd, warnings: [], account: t.account ?? '', runner, conv: t.conv, resumed })
  } catch (e) {
    log('error', 'switch', `실행기를 바꾸지 못함: ${e.message}`, sid)
    emit({ t: 'opened', reqId, sid, ok: false, error: e instanceof SessionClosed ? '전환하는 사이 세션이 닫혔어요' : e.message })
  } finally {
    if (locked) delete s.switching
  }
}

/** Start a session (the new command, before its 전부 허용). */
async function newSession({ reqId, sid, cwd, prompt, autoPush, model, effort, mode, create, sysPrompt, chrome, account, routing, base, runner, codexMode, root }) {
  try {
    // 공유 디스크 (REQ-F-883): the folder starts under the shared folder, which must already be here. It is never made:
    // a disk that is not mounted is refused, not answered with a local folder of the same name.
    // Real paths (1.476): a link on the way that leads outside is refused before a folder is made, and again after.
    const realRoot = typeof root === 'string' && root ? sharedRootCheck(root, cwd, expandHome) : null
    // Claude Code unless the command names another runner this Mac has (REQ-F-851). Signed while trust is on.
    const rid = pickRunner(runner, runnerIds())
    if (!rid) throw new Error('이 맥에서 그 실행기를 쓸 수 없어요')
    if (rid !== 'claude') return await newOther(reqId, sid, rid, { cwd, prompt, autoPush, model, effort, create, sysPrompt, base, codexMode, realRoot })
    // The server names the session: a name that is a path, or one already here, is not taken (REQ-S-092).
    if (trustOn() && (!safeConvId(sid) || sessions.has(sid))) throw new Error('세션 id 가 올바르지 않아요')
    if (prompt) prompt = trustText(prompt, sid)
    if (!safeAccountId(account ?? '') || accountDir(account ?? '') === null) throw new Error('이 맥에 그 Claude 계정이 없어요')
    const want = expandHome(cwd || '~')
    if (!path.isAbsolute(want)) throw new Error(`작업 폴더는 / 또는 ~ 로 시작하는 경로여야 합니다: ${cwd}`)
    if (!fs.existsSync(want) && create === true) {
      if (realRoot) sharedMake(realRoot, want)
      else fs.mkdirSync(want, { recursive: true })
      // Made for a hand-over (REQ-F-760): recorded with its base, so it can be deleted when that session closes.
      if (typeof base === 'string' && base) rememberMadeDir(sid, want, expandHome(base))
    }
    if (!fs.existsSync(want)) throw Object.assign(new Error(`이 맥에 그 폴더가 없습니다: ${want}`), { missing: true })
    if (!fs.statSync(want).isDirectory()) throw new Error(`폴더가 아닙니다: ${want}`)
    try {
      fs.readdirSync(want)
    } catch (e) {
      throw new Error(`폴더를 읽을 권한이 없습니다: ${want} (${e.code}). 데스크탑·문서·다운로드 폴더라면 시스템 설정 → 개인정보 보호 및 보안 → 파일 및 폴더에서 에이전트를 켠 터미널 앱에 권한을 주세요`)
    }
    const dir = fs.realpathSync(want)
    if (realRoot) sharedInside(realRoot, dir)
    const s = { cwd: dir, autoPush: autoPush !== false, conv: sid, sysPrompt: String(sysPrompt ?? '').slice(0, 8000), ...(/^[\w.[\]-]{1,60}$/.test(model || '') ? { model } : {}), ...(EFFORTS.includes(effort) ? { effort } : {}) }
    if (['default', 'acceptEdits', 'plan', 'auto'].includes(mode)) s.mode = mode
    if (chrome === false) s.chrome = false
    if (account) s.account = account
    if (cleanRouting(routing)) s.routing = cleanRouting(routing)
    // In the map before claude starts: its first hooks (SessionStart, the first prompt) arrive while it launches.
    resetRuntime(s)
    sessions.set(sid, s)
    // tmux refuses a command line much over 16 KB: a longer first prompt waits as a held message and is
    // pasted when claude is up, like any other.
    const onLine = !!prompt && Buffer.byteLength(prompt) <= FIRST_PROMPT_MAX
    // Held before claude starts, so the release that follows its start (SessionStart) delivers it.
    if (prompt && !onLine) Object.assign(s, { keepHeld: true, held: [{ id: crypto.randomUUID(), at: Date.now(), text: prompt }] })
    try {
      // Just before it starts (1.476): a folder on the way swapped for a link since the check is caught here.
      if (realRoot) sharedInside(realRoot, dir)
      await launch(sid, s, ['--session-id', sid, ...settingsArgs(s), ...(onLine ? [prompt] : [])])
    } catch (e) {
      sessions.delete(sid)
      throw e
    } finally {
      delete s.keepHeld
    }
    // The first prompt is on the command line: the turn it starts is this session's first.
    if (onLine && !s.hooks) beginTurn(sid, s)
    saveSessions()
    emit({ t: 'opened', reqId, sid, ok: true, cwd: dir, warnings: [], account: s.account ?? '' })
    agentHook('session.create', sid, dir)
    // What the local screen (REQ-F-898) shows; the server hears it from the emit above.
    return { ok: true, cwd: dir }
  } catch (e) {
    log('error', 'new', `세션을 시작하지 못함: ${e.message}`, sid)
    emit({ t: 'opened', reqId, sid, ok: false, error: e.message, missing: !!e.missing })
    return { ok: false, error: e.message }
  }
}

const commands = {
  delegated({ areq, ok, result, error }) {
    delegating.get(areq)?.({ ok: ok === true, ...(ok ? { result } : { error: String(error ?? '실패했어요') }) })
  },
  /** The server's answer to sudoAsk. */
  sudoans({ areq, ok, error }) {
    sudoWaits.get(areq)?.(ok === true && sudoPass ? { ok: true } : { ok: false, error: String(error ?? '관리자 권한을 쓸 수 없어요') })
  },
  /** The admin password typed on the web: checked with sudo, then kept SUDO_WINDOW_MS. */
  async sudopass({ reqId, password }) {
    const pw = String(password ?? '')
    if (!pw || pw.length > 1024 || /[\r\n]/.test(pw)) return emit({ t: 'sudopass', reqId, ok: false, error: '비밀번호가 올바르지 않아요' })
    const r = await sudoSpawn(pw, ['-v'])
    if (r.code !== 0) {
      log('warn', 'sudo', '관리자 비밀번호가 맞지 않음')
      return emit({ t: 'sudopass', reqId, ok: false, error: /not in the sudoers|may not run sudo/.test(r.out) ? '이 맥의 사용자는 관리자(sudo)가 아니에요' : '비밀번호가 맞지 않아요' })
    }
    clearTimeout(sudoPass?.timer)
    const until = Date.now() + SUDO_WINDOW_MS
    sudoPass = { pw, until, timer: setTimeout(sudoForget, SUDO_WINDOW_MS) }
    sudoPass.timer.unref?.()
    log('info', 'sudo', `관리자 권한을 ${SUDO_WINDOW_MS / 60_000}분 열었음`)
    emit({ t: 'sudopass', reqId, ok: true, until })
    sudoState()
  },
  /** 닫기 on the web: the password is forgotten now. */
  sudooff({ reqId }) {
    if (sudoPass) log('info', 'sudo', '관리자 권한을 닫았음')
    sudoForget()
    emit({ t: 'sudooff', reqId, ok: true })
  },
  /** `:sudo <command>` typed in a session (REQ-F-764): run as root in the session's folder, what it printed sent back. */
  async sudo({ reqId, sid, command }) {
    const s = sessions.get(sid)
    const c = String(command ?? '').trim()
    if (!s || !c) return emit({ t: 'sudo', reqId, ok: false, error: !s ? '이 세션을 에이전트가 모릅니다' : '명령이 비어 있어요' })
    const a = await sudoAsk(sid, c)
    if (!a.ok || !sudoPass) return emit({ t: 'sudo', reqId, ok: false, error: a.error ?? '관리자 권한이 닫혔어요' })
    const started = Date.now()
    log('info', 'sudo', `관리자 권한으로 명령 실행 (${c.length}자)`, sid)
    const r = await sudoSpawn(sudoPass.pw, ['--', '/bin/sh', '-c', c], { cwd: s.cwd, ms: SUDO_RUN_MS })
    emit({ t: 'sudo', reqId, ok: true, code: r.code, out: tailOf(r.out), ms: Date.now() - started })
  },
  /** Events the server numbered, to keep (REQ-S-069). Told back by lid once on disk. */
  log(cmd) {
    const { sid, lid, events } = cmd
    const st = storeOf(cmd)
    try {
      st.append(sid, events)
      if (typeof lid === 'string') hereLink().kept.push(lid)
      if (sessions.has(sid) || st.has(sid)) sendStats(sid, false, Array.isArray(events) && events.some((e) => e?.k === 'status' && e.phase !== 'busy') ? STATS_TURN_MS : STATS_MS)
    } catch (e) {
      log('error', 'store', `세션 기록을 저장하지 못함: ${e.message}`, sid)
    }
  },
  /** A picture the server had from before (the move of its copies to this Mac). */
  putimg({ lid, id, data }) {
    try {
      const bytes = typeof data === 'string' ? Buffer.from(data, 'base64') : null
      // In enforce the server writes only a picture whose name is its own SHA-1 (REQ-S-092).
      const ok = bytes && (!enforcing() || id.startsWith(`${crypto.createHash('sha1').update(bytes).digest('hex')}.`))
      if (imageIdOk(id) && ok) saveImage(IMAGES_DIR, id, bytes)
      if (typeof lid === 'string') hereLink().kept.push(lid)
    } catch (e) {
      log('error', 'store', `그림을 저장하지 못함: ${e.message}`)
    }
  },
  /** The server let the session go (removed from the list): its log goes too. */
  forget(cmd) {
    const { sid } = cmd
    storeOf(cmd).remove(sid)
    statsSent.delete(sid)
  },
  /**
   * A file a session attached (REQ-F-846), by its id only: the server cannot name any other file. While sealing,
   * sealOut makes it one piece holding its id and session, so it cannot be passed off as another (REQ-S-095).
   */
  attachment({ reqId, id }) {
    const no = (error) => emit({ t: 'attachment', reqId, ok: false, error })
    if (typeof id !== 'string' || !/^[0-9a-f]{40}$/.test(id)) return no('첨부 id 가 올바르지 않아요')
    let a = null
    try {
      a = attachRead(id)
    } catch {}
    if (!a) return no('이 맥에 그 첨부가 없어요(30일이 지나 지웠을 수 있어요)')
    emit({ t: 'attachment', reqId, ok: true, sid: a.sid, id, name: a.name, type: a.type, size: a.size, data: a.bytes.toString('base64') })
  },
  /**
   * Another Mac's session asked for this one's newest messages (REQ-F-847), through the server, which checked they
   * are the same person's. Never while sealing: plain words would undo the seal, sealed ones the other Mac cannot open.
   */
  convread({ reqId, sid, limit, skip, tools }) {
    if (trustSealing()) return emit({ t: 'convread', reqId, ok: false, error: '대화를 봉인하는 맥이라 다른 맥으로 대화를 보내지 않아요' })
    const r = convHere(String(sid ?? ''), { limit, skip, tools })
    emit({ t: 'convread', reqId, ok: r.ok, ...(r.ok ? { text: r.result } : { error: r.error }) })
  },
  /**
   * 세션 찾기 (REQ-F-895): the person's search over this Mac's sessions, 1단계 (text: the words in the transcripts) or
   * 2단계 (ai: `claude -p` picks from a digest). The server names the closed sessions it still knows and the locked ones
   * to leave out. While sealing only a signed search with sealed words runs (convfindRefusal: plain words would show
   * the server what was searched, and the plain ids that come back which conversations hold them), and what was
   * found leaves in pieces bound to its session, the words searched and the page's number for the search (trust.mjs
   * sealOut convfind). A search whose words came sealed is answered sealed even when this Mac does not seal the
   * rest: the paired page that sent it takes only sealed findings from it (it does not ask the server whether a
   * Mac seals).
   */
  async convfind(cmd) {
    const { reqId, op } = cmd
    const sealing = trustSealing()
    const askedSealed = hasSeal(cmd.q)
    const fn = typeof cmd.fn === 'string' ? cmd.fn.slice(0, 64) : ''
    // emit seals while sealing (checked as it sends); a sealed ask is sealed here when it does not.
    const out = (m) => {
      let msg = { ...m, fn }
      if (askedSealed && !trustSealing()) {
        const seal = trust.sealer()
        msg = seal ? sealOut(msg, seal) : { t: 'convfind', reqId, op, ok: false, error: '이 맥에 봉인 키가 없어 봉인된 찾기에 답하지 못해요' }
      }
      emit(msg)
    }
    const no = (error) => out({ t: 'convfind', reqId, op, ok: false, error })
    if (op !== 'text' && op !== 'ai') return no('찾는 방식이 올바르지 않아요')
    const why = convfindRefusal(cmd, sealing)
    if (why) return no(why)
    let q
    try {
      q = trustText(String(cmd.q ?? ''), '').trim()
    } catch (e) {
      return no(e.message)
    }
    if (q.length < FIND_Q_MIN || q.length > FIND_Q_MAX) return no(`찾는 글은 ${FIND_Q_MIN}~${FIND_Q_MAX}자예요`)
    const qh = crypto.createHash('sha256').update(q, 'utf8').digest('hex').slice(0, 16)
    if (op === 'text') {
      const r = await findSessions(await findTargets(cmd.closed, cmd.skip), q)
      return out({ t: 'convfind', reqId, op, ok: true, qh, ...r })
    }
    if (findAiBusy) return no('이 맥은 이미 AI 로 찾는 중이에요. 끝난 뒤 다시 해 주세요')
    if (!findAiTake()) return no(`AI 로 찾기는 이 맥에서 1분에 ${FIND_AI_PER_MIN}번까지예요. 조금 뒤에 다시 해 주세요`)
    findAiBusy = true
    const start = Date.now()
    try {
      const r = await findAi(q, await findTargets(cmd.closed, cmd.skip))
      out({ t: 'convfind', reqId, op, qh, ms: Date.now() - start, ...r })
    } finally {
      findAiBusy = false
    }
  },
  /** A page of a session's log, for a page that asked the server. */
  events(cmd) {
    const { reqId, sid, after, before, limit, kinds } = cmd
    const st = storeOf(cmd)
    try {
      const page = st.page(sid, { after: after == null ? undefined : Number(after), before: before == null ? undefined : Number(before), limit, kinds: Array.isArray(kinds) ? kinds.map(String).slice(0, 10) : undefined })
      emit({ t: 'events', reqId, ok: true, ...page, last: st.lastSeq(sid) })
    } catch (e) {
      emit({ t: 'events', reqId, ok: false, error: e.message })
    }
  },
  /**
   * The session's transcript, a part at a time from byte `from`, for its move to another Mac: the server passes it
   * on to the receiving Mac's open without keeping it (REQ-S-069).
   */
  export({ reqId, sid, conv, from }) {
    const s = sessions.get(sid)
    // The whole transcript in plain would go through the server: not while what leaves is sealed (§6.2).
    if (trustSealing()) return emit({ t: 'export', reqId, ok: false, error: '이 맥은 내용을 봉인해 내보내고 있어서 대화 파일을 서버로 보내지 않아요' })
    try {
      // A codex session (REQ-F-932): its rollout and those it was copied from, as one text the receiving Mac files
      // where its own codex keeps them. The same text for each part asked: the session is not working meanwhile.
      const codexId = s ? (isClaude(s) ? null : s.rollout || (() => { throw new Error('이 codex 세션은 아직 대화가 시작되지 않아 옮길 수 없어요') })()) : safeConvId(conv) && !findTranscript(conv, null, { own: true }) && findRollout(codexRoot(), conv) ? conv : null
      if (codexId) {
        const all = Buffer.from(codexBundle(codexRoot(), codexId))
        const at = Math.max(0, Math.min(all.length, Number(from) || 0))
        const part = all.subarray(at, Math.min(all.length, at + EXPORT_PART))
        return emit({ t: 'export', reqId, ok: true, data: part.toString('base64'), size: all.length, done: at + part.length >= all.length })
      }
      // A session that ended was let go here: its conversation is found by its id, in any account's folder.
      // A linked folder's conversations go out only through a session opened on them (its own tool's otherwise).
      const file = s ? transcriptPath(s, sid) : findTranscript(conv, null, { own: true })
      if (!file) throw new Error('이 맥에 그 대화 파일이 없어요')
      const fd = fs.openSync(file, 'r')
      try {
        const size = fs.fstatSync(fd).size
        const at = Math.max(0, Math.min(size, Number(from) || 0))
        const buf = Buffer.alloc(Math.min(EXPORT_PART, size - at))
        fs.readSync(fd, buf, 0, buf.length, at)
        emit({ t: 'export', reqId, ok: true, data: buf.toString('base64'), size, done: at + buf.length >= size })
      } finally {
        fs.closeSync(fd)
      }
    } catch (e) {
      emit({ t: 'export', reqId, ok: false, error: e.code === 'ENOENT' ? '이 맥에 대화 파일이 없어요' : e.message })
    }
  },
  /** A picture by its id, for a page that asked the server. */
  img({ reqId, id }) {
    if (!imageIdOk(id)) return emit({ t: 'img', reqId, ok: false, error: '그림 id 가 올바르지 않아요' })
    try {
      const bytes = fs.readFileSync(path.join(IMAGES_DIR, id))
      emit({ t: 'img', reqId, ok: true, type: IMAGE_TYPES[id.split('.').pop()], data: bytes.toString('base64') })
    } catch {
      emit({ t: 'img', reqId, ok: false, error: '이 맥에 그 그림이 없어요' })
    }
  },
  welcome({ sessions: known, partial }) {
    const link = hereLink()
    const got = known && typeof known === 'object' ? known : {}
    for (const [sid, s] of sessions) {
      // A welcome for the sessions told to it (sessadd, REQ-F-924) says nothing about the others.
      if (partial === true && !Object.hasOwn(got, sid)) continue
      const k = Object.hasOwn(got, sid) ? got[sid] : null
      link.asked.delete(sid)
      if (k) link.known.add(sid)
      if (k && !k.mine) {
        // While both are linked, one server saying so ends nothing the other may hold: it is only not told about it.
        // Not the site's word in enforce: as with the site alone, its lines go on (rewind below).
        if (lf.active && lf.both && !(enforcing() && link.kind === 'site')) {
          // Opened again through the other server while this one was away: told to it to open it (sessadd reopen).
          if (reopenOf(s).has(link.kind)) link.known.delete(sid)
          else letGo(link, sid)
          continue
        }
        // While this Mac does not trust the server, the server cannot end a session here by saying it is not mine.
        if (!enforcing()) {
          commands.release({ sid })
          continue
        }
      }
      rewind(s, link, k?.lines ?? 0)
      s.statusKey = null
    }
    if (partial === true) return
    link.welcomed = true
    // What this Mac last found tidying, to the server that just linked: one that was away (or never asks) shows it too.
    if (lastTidyReport) emitTo(link, { t: 'tidyReport', report: lastTidyReport, again: true })
    // The site's bridge tab, not the local server, is what these are about.
    if (link.kind === 'site') {
      // The profile's page reached the server, so it got past the proxy: the sign-in is no longer needed (REQ-F-833).
      // A visible tab of another browser that took over does not say so: it is what carries the report to the server.
      if (bg.loginNeed && clientBg) {
        log('info', 'background', '연동 페이지가 다시 서버에 붙어 로그인 필요 표시를 지움')
        bg.loginNeed = null
      }
      // The visible sign-in window linked. Chrome writes its cookies to the profile's database only every so often (a
      // window closed a few seconds after signing in left none for the headless one), so it stays VISIBLE_KEEP_MS first.
      if (clientBg && bg.visible) setTimeout(() => endVisibleLogin('보이는 창이 연동되어 창을 닫고 헤드리스로 다시 띄움'), VISIBLE_KEEP_MS).unref?.()
    }
    // `start` says how to link only until a bridge tab has linked once.
    if (!config.linkedAt) {
      config.linkedAt = Date.now()
      writeJson(configPath, config)
    }
    // What the server shows for this Mac's 관리자 권한: a new agent has none open and asks nothing.
    sudoState()
    health()
    refreshAccounts().catch((e) => log('warn', 'account', `계정 상태를 읽지 못함: ${e.message}`))
    testflightSent = ''
    reportTestflight()
    sendAllStats()
    for (const [sid, s] of sessions) {
      if (!s.revived) continue
      note(sid, '🔁 맥이 다시 켜져서 세션을 같은 대화로 다시 열었어요.')
      s.revived = false
    }
  },
  async check() {
    await runChecks()
    await health()
  },
  ping({ ts }) {
    emit({ t: 'pong', ts })
  },
  rehello: () => hello(),
  // 세션 그룹 넘겨주기 (REQ-F-905): the linked server's groups (the site's, or this Mac's local server's) and when they
  // last changed. Newer than the ones kept here: kept. Older: the kept ones go up, so the one changed last wins.
  groups(cmd) {
    if (!localFullNow().groups) return
    const step = groupsStep(localFull.groups(), cmd)
    if (step.do === 'keep') {
      if (!localFull.saveGroups(step.rec)) log('warn', 'groups', '세션 그룹이 너무 커서 맥에 두지 않음')
      // While both are linked the other server gets them now, not at its next hello (REQ-F-924).
      else for (const l of othersOf(hereLink())) emitTo(l, { t: 'groups', ...step.rec })
    } else if (step.do === 'send') {
      log('info', 'groups', `연동한 서버보다 나중에 바뀐 세션 그룹을 올림(그룹 ${step.msg.groups.length}개)`)
      emit(step.msg)
    }
  },
  // 즐겨찾기·제목 넘겨주기 (REQ-F-923): the linked server's favourites and given names of this Mac's sessions, with
  // when each changed. Newer than the ones kept here: kept. Older: the kept ones go up.
  marks(cmd) {
    if (!localFullNow().groups) return
    // Only this Mac's own sessions: a server cannot fill the record with others and push the real ones out.
    const list = (Array.isArray(cmd.list) ? cmd.list : []).filter((e) => typeof e?.sid === 'string' && sessions.has(e.sid))
    const late = list.filter((e) => Number(e.at) > Date.now() + 5 * 60_000).length
    if (late) log('warn', 'groups', `연동한 서버의 즐겨찾기·제목 시각이 맥 시계보다 5분 넘게 앞서 받지 않음(${late}개, 시계를 맞춰 주세요)`)
    const step = marksStep(localFull.marks(), list)
    if (step.keep) localFull.saveMarks(step.keep)
    // While both are linked the other server gets the newer ones now (REQ-F-924), each only of the sessions it has.
    if (step.took.length)
      for (const l of othersOf(hereLink())) {
        const mine = step.took.filter((e) => !l.hidden.has(e.sid))
        if (mine.length) emitTo(l, { t: 'marks', list: mine })
      }
    if (step.send.length) {
      log('info', 'groups', `연동한 서버보다 나중에 바뀐 즐겨찾기·제목을 올림(세션 ${step.send.length}개)`)
      emit({ t: 'marks', list: step.send })
    }
  },
  /**
   * 사이트로 돌아가기 (REQ-F-925): the person at this Mac, on its local server's screen, turns local --full off, as
   * `local --full off` at its terminal does. Only from the local server's link: the site cannot change how this Mac
   * links (agent.json localFull is otherwise the terminal's alone, REQ-F-902).
   */
  localoff() {
    if (origin() !== localLink) return log('warn', 'localfull', '사이트로 돌아가기는 로컬 서버 화면에서만 받아요(다른 곳에서 온 것은 버림)')
    const disk = readJson(configPath, {})
    const v = disk.localFull && typeof disk.localFull === 'object' ? disk.localFull : {}
    if (v.on !== true) return
    disk.localFull = { ...v, on: false }
    fs.writeFileSync(`${configPath}.tmp`, JSON.stringify(disk, null, 2), { mode: 0o600 })
    fs.renameSync(`${configPath}.tmp`, configPath)
    localFull.dropTickets()
    lfSeen.at = 0
    log('info', 'localfull', '로컬 서버 화면에서 사이트로 돌아가기를 눌러 로컬 서버를 내림')
  },
  async new({ routing, autoAllow, allowAll, signed, ...cmd }) {
    const had = sessions.has(cmd.sid)
    await newSession({ ...cmd, routing })
    // 전부 허용 asked for at the start rides on new (REQ-F-860): signed with it while trust is on, so no unsigned
    // set has to follow it. Only a session this new started: a new that named a session already here (and was
    // refused) must not turn it on there.
    if (autoAllow === true && !had && sessions.has(cmd.sid)) await commands.set({ sid: cmd.sid, autoAllow: true, allowAll: allowAll === true, signed })
  },
  // 실행기 전환 (REQ-F-891): the same session goes on in the other runner.
  switch: (cmd) => switchRunner(cmd),
  /** Take over a session from the server's copy: load the folder state, write the transcript, resume. */
  async open({ reqId, sid, conv, cwd, home, folder, transcript, local, autoPush, autoAllow, allowAll, model, effort, mode, sysPrompt, chrome, mdFile, account, routing, runner, codexMode, codexEffort, codexModel }) {
    try {
      // Not while a 실행기 전환 (REQ-F-891) stops one runner and starts the other.
      if (sessions.get(sid)?.switching) throw new Error('실행기를 바꾸는 중이에요. 끝난 뒤 다시 열어 주세요')
      // Another runner's session (REQ-F-851): the runner this Mac recorded wins over what the server says.
      const known =sessions.get(sid) ?? (safeConvId(sid) ? readJson(closedPath, {})[sid] : null)
      const rid = known ? (known.runner || 'claude') : trustOn() ? 'claude' : runner || 'claude'
      if (rid !== 'claude') {
        if (rid !== 'codex') throw new Error('이 맥에서 그 실행기를 쓸 수 없어요')
        const r = trustOn() ? trustOpenRecord(sid) : null
        if (trustOn() && !r) throw new Error('이 맥은 서버를 믿지 않는 모드라, 이 맥에 기록이 있는 세션만 다시 열 수 있어요')
        // Moved here from another Mac (REQ-F-932): the folder as a Claude Code move makes it (its repositories from
        // their remotes), and the conversation filed where this Mac's codex keeps its own, then resumed as a reopen.
        if (!r && !local && typeof transcript === 'string' && transcript.startsWith('{"codexRollouts"')) {
          if (!safeConvId(sid)) throw new Error('세션 id 가 올바르지 않아요')
          const moved = await moveCodexHere(sid, { transcript, cwd, home, folder })
          return await openCodex(reqId, sid, { conv: moved.id, cwd: moved.dir, autoPush, model, sysPrompt, record: null, codexMode, codexEffort, codexModel, warnings: moved.warnings })
        }
        return await openCodex(reqId, sid, r ? { conv: r.conv, cwd: r.cwd, autoPush: r.autoPush, model: r.model, record: r, sysPrompt } : { conv, cwd, home, autoPush, model, sysPrompt, record: known, codexMode, codexEffort, codexModel })
      }
      // Only a session this Mac has a record of, from that record: nothing the server sends with it (REQ-S-092).
      if (trustOn()) {
        const r = safeConvId(sid) ? trustOpenRecord(sid) : null
        if (!r) throw new Error('이 맥은 서버를 믿지 않는 모드라, 이 맥에 기록이 있는 세션만 다시 열 수 있어요')
        if (!fs.existsSync(r.cwd)) throw new Error(`이 맥에 그 폴더가 없어요: ${r.cwd}`)
        ;({ conv, cwd, account, chrome, mdFile, autoPush, model, effort, mode } = r)
        home = undefined
        folder = undefined
        transcript = undefined
        local = true
        autoAllow = false
        allowAll = false
      }
      // Ids go into file names (the transcript): no path in them (R1-L7).
      if (!safeConvId(sid) || (conv && !safeConvId(conv))) throw new Error('세션 id 가 올바르지 않아요')
      const warnings = []
      let dir = expandHome(home && (cwd === home || cwd.startsWith(`${home}/`)) ? path.join(HOME, cwd.slice(home.length)) : cwd)
      const root = folder?.repos?.find((r) => r.dir === '.')
      if (root) warnings.push(...(await loadRepo(dir, root)))
      fs.mkdirSync(dir, { recursive: true })
      dir = fs.realpathSync(dir)
      // One plain name inside the folder, never `..` (R1-L7).
      for (const repo of folder?.repos ?? []) if (repo.dir !== '.' && safeDirName(repo.dir)) warnings.push(...(await loadRepo(path.join(dir, repo.dir), repo)))
      for (const [name, content] of Object.entries(folder?.files ?? {})) {
        if (!INSTRUCTION_FILES.includes(name) && !(isMdName(name) && name === mdFile)) continue
        const p = path.join(dir, name)
        // A link in its place is left alone: writing would overwrite whatever it points at (R1-L9).
        if (isLink(p)) {
          warnings.push(`${name}: 링크라서 덮어쓰지 않았습니다`)
          continue
        }
        if (fs.existsSync(p) && fs.readFileSync(p, 'utf8') !== content) backup(p, sid)
        writePlain(p, content)
      }
      const old = sessions.get(sid)
      // Checked before the running session is stopped: a refused account leaves it where it was.
      if (!safeAccountId(account ?? '') || accountDir(account ?? '') === null) throw new Error('이 맥에 그 Claude 계정이 없어요')
      if (account && accountAuth.get(account)?.loggedIn === false) throw new Error('그 Claude 계정은 로그인돼 있지 않아요. 설정 → Claude 계정에서 먼저 로그인해 주세요')
      if (isLinked(account)) {
        const why = linkedLaunchWhy(account)
        if (why) throw new Error(why)
        // The conversation's file in a linked folder is the other tool's too: replaced only by one that just goes on
        // from it (nothing the tool wrote there since is lost).
        const there = path.join(projectDir(dir, account), `${conv || sid}.jsonl`)
        if (typeof transcript === 'string' && !local && fs.existsSync(there) && !transcript.startsWith(fs.readFileSync(there, 'utf8')))
          throw new Error('연결한 폴더에 이 대화의 기록이 따로 이어져 있어요(그 폴더를 쓰는 도구가 이어 썼을 수 있어요). 덮어쓰지 않으려고 옮기지 않았어요. 다른 계정으로 옮겨 주세요')
      }
      if (old) await tmux('kill-session', '-t', `=${old.tmux}`)
      const s = { cwd: dir, autoPush: autoPush !== false, autoAllow: !!autoAllow, ...(autoAllow && allowAll === true ? { allowAll: true } : {}), conv: conv || sid, sysPrompt: String(sysPrompt ?? '').slice(0, 8000), ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(mode ? { mode } : {}), ...(chrome === false ? { chrome: false } : {}), ...(isMdName(mdFile) ? { mdFile } : {}), ...(account ? { account } : {}), ...(cleanRouting(routing) ? { routing: cleanRouting(routing) } : {}) }
      // What the session ran before (실행기 전환, REQ-F-891) stays with it.
      if (old?.past || known?.past) s.past = old?.past ?? known.past
      // Moving to another account on this Mac: what Claude Code keeps beside the transcript goes along.
      if (old && (old.account ?? '') !== (account ?? '') && accountDir(old.account ?? '')) {
        const copied = copySessionState(s.conv, accountDir(old.account ?? ''), accountDir(account ?? ''), { keep: isLinked(account) })
        // The folder's auto memory too, file by file: what the other account already has there is kept.
        const memory = path.join(projectDir(old.cwd, old.account ?? ''), 'memory')
        if (fs.existsSync(memory)) (fs.cpSync(memory, path.join(projectDir(dir, account ?? ''), 'memory'), { recursive: true, force: false }), copied.push('memory'))
        log('info', 'open', `계정 ${old.account || '기본'} → ${account || '기본'}${copied.length ? ` (함께 옮김: ${copied.join(', ')})` : ''}`, sid)
      }
      const file = transcriptPath(s, sid)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      // `local`: this Mac's own copy is the one (a reopen, another account here). A bridge tab from before 1.277
      // still hands over whatever the server gave, an empty text then: it is not taken for the conversation.
      if (typeof transcript === 'string' && !local) {
        // A copy handed over from another Mac is the latest: what this machine had is overwritten, after keeping a copy.
        if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== transcript) backup(file, sid)
        fs.writeFileSync(file, transcript)
        // Its pictures are kept here too: the page asks this Mac for them from now on (REQ-S-069).
        for (const line of transcript.split('\n')) if (line.includes('"base64"')) saveLineImages(line, IMAGES_DIR)
      } else if (!fs.existsSync(file)) {
        // None handed over (REQ-S-069): this Mac's own file, from another account's folder when the session moves
        // between accounts here.
        const found = findTranscript(s.conv, old ? transcriptPath(old, sid) : null)
        if (found) fs.copyFileSync(found, file)
      }
      const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
      // Where the copy ends is where reading resumes, set before claude can append to the file.
      Object.assign(s, { offset: Buffer.byteLength(text), lineNo: text.split('\n').length - 1, skips: {}, lineBase: 0 })
      // In the map before claude starts, so its first hooks are not dropped.
      resetRuntime(s)
      sessions.set(sid, s)
      try {
        await launch(sid, s, ['--resume', s.conv, ...settingsArgs(s)])
      } catch (e) {
        // Closed while it opened: it stays gone, not back to what it was.
        e instanceof SessionClosed || !old ? sessions.delete(sid) : sessions.set(sid, old)
        throw e
      }
      saveSessions()
      for (const w of warnings) log('warn', 'open', w, sid)
      log('info', 'open', `폴더(${dir.length}자)에서 이어서 엶 (${s.lineNo}줄)`, sid)
      emit({ t: 'opened', reqId, sid, ok: true, cwd: dir, warnings, account: s.account ?? '' })
    } catch (e) {
      log('error', 'open', `세션을 열지 못함: ${e.message}`, sid)
      emit({ t: 'opened', reqId, sid, ok: false, error: e.message })
    }
  },
  async send({ sid, text, id, files, videos, signed }) {
    const s = sessions.get(sid)
    if (!s) return
    text = trustText(text, sid)
    trustSaid(s, text)
    if (enforcing()) videos = []
    // Pictures become files on this Mac, and the message says where they are: Claude reads them from there.
    // The name is the picture's id on the server, which is how its copy there is found again (REQ-F-014).
    const lines = []
    // Videos the bridge tab already put here (/file, REQ-F-761). Claude cannot watch one: it is told how to look.
    for (const v of Array.isArray(videos) ? videos.slice(0, 3) : []) {
      const ok = typeof v?.path === 'string' && insideAny(v.path, [path.join(STATE_DIR, 'images')])
      // Any other file (REQ-F-830, id `<40 hex>.bin`) is named as it is: Claude reads it from there.
      const file = /\.bin$/.test(String(v?.id ?? ''))
      lines.push(ok ? (file ? `[Attached file: ${v.path}]` : `[Video attached: ${v.path}] (영상은 바로 볼 수 없어요. 필요하면 ffmpeg 로 장면을 뽑아 보세요)`) : `[${file ? '파일' : '영상'}을 받지 못했어요: ${String(v?.name ?? '').slice(0, 120)}. 연동 탭을 새로 고친 뒤 다시 보내 주세요]`)
    }
    for (const f of Array.isArray(files) ? files.slice(0, 8) : []) {
      if (!/^[0-9a-f]{40}\.(png|jpg|gif|webp)$/.test(f.id || '')) continue
      const dir = path.join(STATE_DIR, 'images')
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      fs.writeFileSync(path.join(dir, f.id), Buffer.from(String(f.data), 'base64'))
      lines.push(`[Image attached: ${path.join(dir, f.id)}]`)
    }
    const body = [String(text ?? '').trim(), ...lines].filter(Boolean).join('\n')
    // What a device signed is marked by this Mac: a held one survives the switch to enforce, and a correction may
    // name it (REQ-S-093). Never taken from the command.
    if (signed) s.signedSaid = { ...(s.signedSaid ?? {}), [id || '']: String(text ?? '').trim() }
    await inject(sid, s, body, id, !!signed)
  },
  /** Stop what is running and hand the held messages over now. */
  async sendnow({ sid }) {
    const s = sessions.get(sid)
    if (!s) return
    if (!s.held.length) return toast(sid, '붙잡아 둔 메시지가 없습니다. 이미 전달된 메시지의 안내라서 지웠습니다.')
    // Esc on a dialog is not "stop the turn": on a startup question ("No, exit" first) it ends claude (2026-11-19).
    if (s.turn && isClaude(s) && escExits(await term.capture(pane(s)).catch(() => ''))) {
      return toast(sid, '터미널이 확인 창의 답을 기다리고 있어요. 그 창에 먼저 답하면 붙잡아 둔 메시지가 전달돼요.')
    }
    if (s.turn) {
      await term.sendKeys(pane(s), ['Escape'])
      s.escAt = Date.now()
      await sleep(500)
      s.turn = null
      s.running = new Map()
    }
    releaseHeld(sid, s, 'send now')
  },
  /** Take a held message back (to edit it), or all of them. */
  dropheld({ reqId, sid, id }) {
    const s = sessions.get(sid)
    if (!s) return reqId && emit({ t: 'dropped', reqId, sid, ids: [] })
    const gone = s.held.filter((h) => !id || h.id === id).map((h) => h.id)
    s.held = s.held.filter((h) => !gone.includes(h.id))
    saveSessions()
    log('info', 'send', `held messages dropped (${gone.length})`, sid)
    emit({ t: 'dropped', reqId, sid, ids: gone })
    publish(sid, s)
  },
  /** The last message was sent by mistake: stop what it started, and tell the session not to follow it. */
  async retract({ sid, quoted, quotedM, kid, signed }) {
    const s = sessions.get(sid)
    if (!s) return
    // While trust is on, what is corrected is a signed text this Mac itself handed over last (REQ-S-093).
    if (trustOn()) {
      const key = signed ? trust.keyOf(String(kid ?? '')) : null
      quoted = key ? (s.lastSigned ?? []).find((t) => textMac(key, t) === quotedM) : undefined
      if (quoted === undefined) return toast(sid, '🔒 정정할 글이 이 맥이 마지막으로 넘긴 글과 달라 하지 않았어요')
    }
    await interrupt(sid, s)
    note(sid, `↩️ 웹: '${quoted}' 를 잘못 보냈다고 알렸습니다.`)
    await deliver(sid, s, `[정정] 방금 보낸 "${quoted}" 는 잘못 보낸 메시지예요. 그 지시는 따르지 마세요. 이미 파일을 바꾸거나 명령을 실행했다면 무엇을 했는지만 짧게 알려 주세요.`)
    publish(sid, s)
  },
  async esc({ sid }) {
    const s = sessions.get(sid)
    if (s) await interrupt(sid, s)
    if (s) publish(sid, s)
  },
  async answer({ sid, card, n }) {
    const s = sessions.get(sid)
    if (s) await answerCard(sid, s, card, n)
    if (s) publish(sid, s)
  },
  async key({ sid, keys, card, signed }) {
    const s = sessions.get(sid)
    if (!s) return
    // A signed key press is for the screen the device saw: not for a dialog that came up later (REQ-S-093).
    if (signed && (card ?? null) !== (s.card?.open ? s.card.id : null)) return toast(sid, '🔒 화면이 바뀌어 키를 보내지 않았어요. 다시 보세요')
    for (const k of keys.filter((k) => KEYS.has(k)).slice(0, 20)) await tmux('send-keys', '-t', `=${s.tmux}:`, k)
  },
  /** The terminal as it looks: with its colours (SGR codes), for the page to draw. */
  async screen({ sid, reqId }) {
    const s = sessions.get(sid)
    const out = s ? await tmuxRaw('capture-pane', '-p', '-e', '-t', pane(s)) : ''
    emit({ t: 'screen', sid, reqId, text: out.replace(/\n+$/, '') })
  },
  /** Send everything not yet synced, then answer: the server moves the session only after this. */
  async flush({ reqId, sid }) {
    const s = sessions.get(sid)
    if (s) {
      await sleep(TAIL_MS)
      tail(sid, s)
    }
    // The notes (SESSION/AGENTS/CLAUDE.md) are not kept on the server: a move takes them from this answer.
    // A flush the server asks for does not push while this Mac does not trust it (REQ-S-092): its own sync still does.
    const folder = s ? await syncFolder(sid, s, { noPush: enforcing() }) : null
    emit({ t: 'flushed', reqId, sid, ok: !!s, ...(folder ? { folder } : {}) })
  },
  async set({ sid, autoPush, autoAllow, allowAll, signed }) {
    const s = sessions.get(sid)
    if (!s) return
    // Only this Mac marks 전부 허용 as turned on by a signature; any other change takes the mark away (§2.4).
    if (autoAllow === true && !can(s, 'autoAllow', RUNNERS)) return void cannot(sid, s, '전부 허용')
    if (typeof autoAllow === 'boolean' || typeof allowAll === 'boolean') s.autoAllowSigned = !!signed && autoAllow === true
    if (typeof autoPush === 'boolean') Object.assign(s, { autoPush, folderAt: 0 })
    if (autoAllow === true && isClaude(s) && (await alive(s))) {
      // Allowing everything here only means something while the terminal itself asks: in another mode Claude
      // Code decides on its own, and what it refuses there never reaches the agent.
      const read = await cycleToMode(s, 'default')
      if (read && read !== 'default') {
        note(sid, `⚠️ 터미널을 manual 모드로 바꾸지 못해 전부 허용을 켜지 않았습니다 (지금 ${read} 모드). 화면을 확인하세요.`, 'warn')
        return publish(sid, s)
      }
    }
    if (typeof autoAllow === 'boolean') {
      // allowAll (REQ-F-796) rides on autoAllow: a server that does not say it turns on the safe one.
      const all = autoAllow && allowAll === true
      s.autoAllow = autoAllow
      s.allowAll = all
      log('info', 'session', `auto-allow ${autoAllow ? (all ? 'all' : 'on') : 'off'}`, sid)
      note(sid, !autoAllow ? '🔐 *전부 허용* 끔 · 권한 요청을 다시 버튼으로 묻습니다.' : all ? '🔴 *전부 허용* 켬 · 위험한 호출(폴더 밖 삭제·강제 push·sudo·비밀 파일)까지 묻지 않고 바로 허용하고, 허용한 내용은 여기에 남깁니다.' : '⚡ *안전한 전부 허용* 켬 · 권한 요청을 에이전트가 바로 허용하되 위험한 호출은 묻고, 허용한 내용은 여기에 남깁니다.')
      // Whatever is already asking is answered by the next look at the screen.
      if (autoAllow && s.card?.open && s.card.kind === 'permission') (foldCard(sid, s, '전부 허용으로 넘김'), (s.answered = null))
    }
    saveSessions()
    publish(sid, s)
  },
  async close({ sid, dropDir }) {
    const s = sessions.get(sid)
    if (!s) {
      if (dropDir) emit({ t: 'dirdrop', sid, ok: false, why: '이 맥이 그 세션을 몰라요' })
      return
    }
    // First: a reopening (refresh, revive) in flight sees it and does not leave a terminal behind (launchNow).
    s.closed = true
    trustRememberClosed(sid, s)
    await tmux('kill-session', '-t', `=${s.tmux}`)
    // A delegated session's folder that this agent made for it (1.390): checked here again, then deleted.
    if (dropDir) dropMadeDir(sid, s.cwd, dropDir)
    else forgetMadeDir(sid)
    // Its folder may be offered for the Trash later (REQ-F-837), after the server has forgotten the session.
    rememberEnded(s.cwd)
    trashMdFile(sid, s)
    dropSwitchFile(sid, s)
    resetRuntime(s)
    sessions.delete(sid)
    forgetLinked(sid)
    saveSessions()
    fs.rmSync(path.join(STATE_DIR, 'prompts', `${sid}.txt`), { force: true })
    // Another runner's mirror is made from its own record, which stays: the copy goes with the session.
    if (!isClaude(s)) fs.rmSync(mirrorPath(sid), { force: true })
    // ended: closed for good, so a server that did not ask (both linked, REQ-F-924) closes its copy too.
    emit({ t: 'closed', sid, ended: true })
    agentHook('session.close', sid, s.cwd)
  },
  /** The session now runs on another host: stop it here and forget it. The transcript file stays. */
  async release({ sid }) {
    const s = sessions.get(sid)
    if (!s) return
    // While both are linked the server that says so is only not told about it any more (REQ-F-924).
    if (lf.active && lf.both && origin()) return letGo(origin(), sid)
    s.closed = true
    await tmux('kill-session', '-t', `=${s.tmux}`)
    resetRuntime(s)
    sessions.delete(sid)
    forgetLinked(sid)
    saveSessions()
    fs.rmSync(path.join(STATE_DIR, 'prompts', `${sid}.txt`), { force: true })
    log('info', 'release', '다른 호스트로 옮겨져 이 기기에서 내려놓음', sid)
  },
  async setting({ sid, kind, value }) {
    const s = sessions.get(sid)
    // A codex session's sandbox and approval (REQ-F-854): kept, and taken the next time it opens (codex has no way to
    // change them in a running terminal that the agent can drive).
    if (kind === 'codexMode') {
      if (!s || s.runner !== 'codex') return void (s && cannot(sid, s, 'codexMode'))
      const m = parseCodexMode(String(value ?? ''))
      if (!m) return void toast(sid, 'codex 샌드박스·승인 모드가 올바르지 않아요')
      s.codexMode = codexModeStr(m)
      if (!s.codexMode) delete s.codexMode
      saveSessions()
      toast(sid, '샌드박스·승인 모드를 바꿨어요. 다음에 다시 열 때(codex resume) 그 모드로 떠요')
      return void publish(sid, s)
    }
    // A codex session's model (REQ-F-930): kept, and taken the next time it opens (`-m`), as its effort is. Not
    // s.model: that is the model it runs now, which the page shows.
    if (kind === 'codexModel') {
      if (!s || s.runner !== 'codex') return void (s && cannot(sid, s, 'codexModel'))
      const v = String(value ?? '')
      if (v && !codexModelOk(v)) return void toast(sid, 'codex 모델 이름이 올바르지 않아요')
      s.codexModel = v
      saveSessions()
      toast(sid, `모델을 ${v || 'Codex 기본값'}(으)로 바꿨어요. 다음에 다시 열 때(codex resume) 적용돼요`)
      return void publish(sid, s)
    }
    // A codex session's effort (REQ-F-889): kept, and taken the next time it opens, as its mode is.
    if (kind === 'codexEffort') {
      if (!s || s.runner !== 'codex') return void (s && cannot(sid, s, 'codexEffort'))
      const v = String(value ?? '')
      if (v && !codexEffortOk(v)) return void toast(sid, 'codex 생각 수준이 올바르지 않아요')
      if (v) s.codexEffort = v
      else delete s.codexEffort
      saveSessions()
      toast(sid, `생각 수준을 ${v || 'Codex 기본값'}(으)로 바꿨어요. 다음에 다시 열 때(codex resume) 적용돼요`)
      return void publish(sid, s)
    }
    if (s && !can(s, kind, RUNNERS)) return void cannot(sid, s, String(kind))
    if (s) await setSetting(sid, s, kind, String(value ?? ''))
    if (s) publish(sid, s)
  },
  /** now: reopen at once. later: when the running work is done. cancel: forget the reservation. */
  /** How many background tasks the server counts for this session: a pending refresh waits for none. */
  bg({ sid, n }) {
    const s = sessions.get(sid)
    if (!s) return
    s.bgCount = Number(n) || 0
    if (!trustOn()) maybeRefresh(sid, s)
  },
  async refresh({ sid, when, sysPrompt, interrupted, bg, routing }) {
    const s = sessions.get(sid)
    if (!s) return
    // What runs in the background is cut off by reopening: the session that comes back is told what it lost.
    // While trust is on, what was cut off is what this Mac counted, and the server's count is not taken (§5.3).
    if (trustOn()) ((interrupted = ownBg(s).map((t) => t.label)), (bg = undefined))
    if (when !== 'cancel' && Array.isArray(interrupted) && interrupted.length) s.interrupted = interrupted.slice(0, 20).map((x) => String(x).slice(0, 200))
    // A reopened session takes the default prompt as it is now, and the model routing (a server before it sent none).
    if (typeof sysPrompt === 'string') s.sysPrompt = sysPrompt.slice(0, 8000)
    if (routing !== undefined && when !== 'cancel') setRouting(s, routing)
    if (typeof bg === 'number') s.bgCount = bg
    if (when === 'cancel') {
      if (s.refreshAfter) toast(sid, '새로고침 예약을 취소했어요')
      s.refreshAfter = false
      s.bgSaid = false
    } else if (when === 'later') {
      s.refreshAfter = true
      if (s.turn) note(sid, '⏳ 작업이 끝나면 새로고침합니다. 그동안 보낸 메시지는 붙잡아 두었다가 다시 연 세션에 넘깁니다.')
      maybeRefresh(sid, s)
    } else await refresh(sid, s)
    if (s.closed) return
    saveSessions()
    publish(sid, s)
    if (when === 'cancel') releaseHeld(sid, s, 'refresh cancelled')
  },
  /** A second session that starts from a copy of this conversation, in the same folder. The original goes on. */
  async fork({ reqId, sid, newSid, sysPrompt, launch: defaults, copyLog, routing }) {
    const from = sessions.get(sid)
    try {
      if (trustOn()) {
        if (!safeConvId(newSid) || sessions.has(newSid)) throw new Error('새 세션 id 가 올바르지 않아요')
        defaults = undefined
      }
      if (!from) throw new Error('이 맥에 그 세션이 없습니다')
      if (!can(from, 'fork', RUNNERS)) throw new Error('이 실행기의 세션은 복제할 수 없어요')
      // A session that is being reopened is copied once it is back: its transcript is in use until then.
      for (let i = 0; i < 60 && from.refreshing; i++) await sleep(500)
      tail(sid, from)
      if (!isClaude(from)) return void (await forkCodex(reqId, sid, from, { newSid, sysPrompt, copyLog }))
      const s = { cwd: from.cwd, autoPush: from.autoPush, conv: newSid, sysPrompt: String(sysPrompt ?? from.sysPrompt ?? '').slice(0, 8000), ...(from.model ? { model: from.model } : {}), ...(from.effort ? { effort: from.effort } : {}), ...(from.mode ? { mode: from.mode } : {}), ...(from.chrome === false ? { chrome: false } : {}), ...(from.account ? { account: from.account } : {}), ...launchOver(defaults) }
      keepSignedAllow(s, from)
      setRouting(s, routing === undefined ? from.routing : routing)
      // Copied while the original works: that work stays the original's, and the copy is told so (sessionPrompt).
      if (from.turn || from.running?.size) s.forkOf = sid.slice(0, 8)
      resetRuntime(s)
      sessions.set(newSid, s)
      try {
        await launch(newSid, s, ['--resume', from.conv || sid, '--fork-session', '--session-id', newSid, ...settingsArgs(s)])
      } catch (e) {
        sessions.delete(newSid)
        throw e
      }
      saveSessions()
      // The log so far comes along, its cards not (their buttons belong to the original); and the ids of the copied
      // lines, which the server does not draw a second time (REQ-S-069).
      if (Number.isInteger(copyLog)) storeFor(hereLink()).copy(sid, newSid, copyLog)
      let uuids = []
      try {
        uuids = [...fs.readFileSync(transcriptPath(from, sid), 'utf8').matchAll(/"uuid":"([0-9a-f-]{36})"/g)].map((m) => m[1])
      } catch {}
      emit({ t: 'opened', reqId, sid: newSid, ok: true, cwd: s.cwd, warnings: [], account: s.account ?? '', uuids })
      agentHook('session.create', newSid, s.cwd)
    } catch (e) {
      log('error', 'fork', `세션을 복제하지 못함: ${e.message}`, sid)
      emit({ t: 'opened', reqId, sid: newSid, ok: false, error: e.message })
    }
  },
  /**
   * A light copy: the session writes what matters into SESSION.md, and a new session starts from that file
   * instead of from the whole conversation. The original goes on in its terminal.
   */
  async lightfork({ reqId, sid, newSid, sysPrompt, mode, launch: defaults, routing }) {
    if (trustOn()) {
      if (!safeConvId(newSid) || sessions.has(newSid)) return emit({ t: 'opened', reqId, sid: newSid, ok: false, error: '새 세션 id 가 올바르지 않아요' })
      defaults = undefined
      routing = undefined
    }
    const from = sessions.get(sid)
    const fail = (error, more = {}) => emit({ t: 'opened', reqId, sid: newSid, ok: false, error, ...more })
    if (!from) return fail('이 맥에 그 세션이 없습니다')
    if (!can(from, 'lightfork', RUNNERS)) return fail('이 실행기의 세션은 가벼운 복제를 할 수 없어요')
    if (from.lightforking) return fail('이미 가벼운 복제를 하고 있습니다')
    from.lightforking = true
    try {
      // The session's own hand-over file: SESSION.md, or SESSION-<id8>.md when that one is another session's.
      const name = mdFileOf(sid, from, { claim: true })
      const file = path.join(from.cwd, name)
      const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
      let content = ''
      if (mode === 'cut') content = before
      else {
        note(sid, mode === 'shrink' ? `📝 ${name} 를 줄여 달라고 요청했어요…` : `📝 지금까지 대화를 ${name} 에 정리해 달라고 요청했어요…`)
        await inject(sid, from, mode === 'shrink' ? `${name} 를 ${kb(mdMaxOf(from))} 안으로 줄여 다시 써 주세요. 다음 세션이 바로 이어받을 핵심만 남기세요.` : `지금까지의 대화를 이어받을 다음 세션이 읽을 ${name} 파일을 이 폴더에 써 주세요(있으면 덮어쓰기). 다른 이름의 SESSION*.md 는 다른 세션의 것이니 건드리지 마세요. 무엇을 하고 있었는지, 왜, 지금 어디까지 됐는지, 내린 결정과 이유, 관련 파일, 다음에 할 일을 정리해 주세요. ${kb(mdMaxOf(from))} 를 넘기지 마세요.`)
        // Written when the same non-empty content is read twice in a row, a second apart.
        let last = ''
        for (const start = Date.now(); Date.now() - start < 180_000; ) {
          await sleep(1000)
          const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
          if (now.trim() && now !== before && now === last && !from.turn) {
            content = now
            break
          }
          last = now
        }
      }
      if (!content.trim()) throw new Error(mode === 'cut' ? `${name} 가 없어요` : `${name} 를 3분 넘게 쓰지 못했어요. 직접 작성을 요청하거나 다시 시도하세요.`)
      // Too long to hand over whole: the person chooses between a shorter one and its first part. Not cut silently.
      const bytes = Buffer.byteLength(content)
      const max = mdMaxOf(from)
      if (bytes > max && mode !== 'cut') return fail(`${name} 가 너무 커요`, { tooBig: bytes, max, name })
      if (bytes > max) content = Buffer.from(content).subarray(0, max).toString('utf8').replace(/\uFFFD+$/, '')
      // The new session carries the work on, so the file goes with it; the original, if used again, gets its own.
      const s = { cwd: from.cwd, autoPush: from.autoPush, conv: newSid, mdFile: name, sysPrompt: String(sysPrompt ?? from.sysPrompt ?? '').slice(0, 8000), ...(from.model ? { model: from.model } : {}), ...(from.effort ? { effort: from.effort } : {}), ...(from.mode ? { mode: from.mode } : {}), ...(from.chrome === false ? { chrome: false } : {}), ...(from.account ? { account: from.account } : {}), ...launchOver(defaults) }
      keepSignedAllow(s, from)
      setRouting(s, routing === undefined ? from.routing : routing)
      resetRuntime(s)
      sessions.set(newSid, s)
      try {
        // The hand-over is pasted once the session is up, not passed on the command line: tmux refuses a command
        // that long ("command too long"), which made every light copy of a big SESSION.md fail.
        await launch(newSid, s, ['--session-id', newSid, ...settingsArgs(s)])
        hold(newSid, s, `[이전 대화에서 이어감 — 원래 세션: ${sid.slice(0, 8)}, 같은 내용이 이 폴더의 ${name} 에 있습니다. 이 세션의 인수인계 파일은 앞으로도 ${name} 입니다]\n\n${content}`)
        // Up already (its start was seen while launching) or not yet: either way it goes in once the prompt is there.
        releaseHeld(newSid, s, 'handover')
      } catch (e) {
        sessions.delete(newSid)
        throw e
      }
      from.handedOffTo = newSid
      delete from.mdFile
      saveSessions()
      note(sid, '🧵 가벼운 새 세션으로 넘겼어요. 이 세션은 휴면으로 두고 claude 를 내려요. 열면 이어서 시작해요.')
      publish(sid, from)
      emit({ t: 'opened', reqId, sid: newSid, ok: true, cwd: s.cwd, warnings: [], account: s.account ?? '' })
      agentHook('session.create', newSid, s.cwd)
    } catch (e) {
      log('error', 'lightfork', e.message, sid)
      note(sid, `❌ 가벼운 복제로 새 세션을 열지 못했어요. ${e.message}`, 'warn')
      fail(e.message)
    } finally {
      from.lightforking = false
    }
  },
  /**
   * 대화 기록 정리 (REQ-F-793): a compaction shrinks the context but only adds to the transcript, so a long session
   * grows past the 100 MB where the page stops taking text. What came before the last compaction is never read again
   * (trimTranscript): it is moved out to TRIMMED_DIR whole, and the session is opened again on what is left. The
   * page's log keeps every line: the trimmed file is read on from its end, nothing is sent again.
   */
  async trimlog({ reqId, sid }) {
    const s = sessions.get(sid)
    const mb = (n) => `${(n / 1048576).toFixed(1)}MB`
    try {
      if (!s) throw new Error('이 맥에 그 세션이 없습니다')
      if (!can(s, 'trim', RUNNERS)) throw new Error('이 실행기의 세션은 대화 기록을 정리할 수 없어요')
      if (isLinked(s.account)) throw new Error('연결한 폴더의 대화 기록은 bridge 가 고치지 않아요(그 폴더를 쓰는 도구의 기록이에요)')
      if (s.turn || s.wait || s.refreshing || s.lightforking || s.launching || s.alive === false) throw new Error('쉬고 있는 세션만 기록을 정리할 수 있어요')
      const file = transcriptPath(s, sid)
      if (!trimTranscript(fs.readFileSync(file, 'utf8'))) throw new Error('압축한 적이 없어 덜어 낼 기록이 없어요. 먼저 "지금 압축" 을 하세요')
      s.refreshing = true
      try {
        // Stopped first: a running Claude Code would go on writing into the file that is moved away.
        tail(sid, s)
        await tmux('kill-session', '-t', `=${s.tmux}`)
        tail(sid, s)
        const text = fs.readFileSync(file, 'utf8')
        const kept = trimTranscript(text)
        const backup = path.join(TRIMMED_DIR, `${path.basename(file, '.jsonl')}-${Date.now()}.jsonl`)
        fs.mkdirSync(TRIMMED_DIR, { recursive: true })
        fs.writeFileSync(`${file}.trim`, kept)
        fs.renameSync(file, backup)
        fs.renameSync(`${file}.trim`, file)
        // Read on from the new end: the lines kept were all sent already. Numbering goes on where it was (the server
        // counts every line it was sent), so the file's first line is now line lineBase, kept for a later rewind.
        s.lineBase = s.lineNo - (kept.match(/\n/g)?.length ?? 0)
        saveSessions()
        s.offset = fs.statSync(file).size
        s.size = s.offset
        const before = Buffer.byteLength(text)
        log('info', 'trimlog', `${mb(before)} → ${mb(s.size)}, 원본 ${backup}`, sid)
        note(sid, `🧹 대화 기록을 정리했어요: ${mb(before)} → ${mb(s.size)}. 마지막 압축 앞부분은 맥의 ${TRIMMED_DIR.startsWith(`${HOME}/`) ? `~${TRIMMED_DIR.slice(HOME.length)}` : TRIMMED_DIR}/ 에 그대로 두었어요. 이 화면의 대화는 그대로예요.`)
        await launch(sid, s, ['--resume', s.conv || sid, ...settingsArgs(s)])
        setTimeout(() => releaseHeld(sid, s, 'trimmed'), 2500)
        emit({ t: 'trimlog', reqId, ok: true, before, after: s.size })
      } finally {
        s.refreshing = false
        if (!s.closed) publish(sid, s)
      }
    } catch (e) {
      log('error', 'trimlog', e.message, sid)
      emit({ t: 'trimlog', reqId, ok: false, error: e.message })
    }
  },
  /** What ending the session and throwing its folder away would lose, per repository. Nothing is touched. */
  async trashinfo({ reqId, sid }) {
    const s = sessions.get(sid)
    try {
      if (!s) throw new Error('이 맥에 그 세션이 없습니다')
      trashable(s.cwd, sid)
      const repos = []
      const walk = (dir, depth) => {
        if (fs.existsSync(path.join(dir, '.git'))) repos.push(dir)
        if (depth >= 2) return
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') walk(path.join(dir, e.name), depth + 1)
      }
      walk(s.cwd, 0)
      const out = []
      for (const dir of repos.slice(0, 30)) {
        const lines = (r) => r.out.split('\n').filter((l) => l.trim()).length
        out.push({ dir: dir === HOME || dir.startsWith(`${HOME}/`) ? `~${dir.slice(HOME.length)}` : dir, uncommitted: lines(await git(dir, 'status', '--porcelain')), unpushed: lines(await git(dir, 'log', '--branches', '--not', '--remotes', '--oneline')) })
      }
      emit({ t: 'trashinfo', reqId, ok: true, cwd: s.cwd === HOME || s.cwd.startsWith(`${HOME}/`) ? `~${s.cwd.slice(HOME.length)}` : s.cwd, repos: out })
    } catch (e) {
      emit({ t: 'trashinfo', reqId, ok: false, error: e.message })
    }
  },
  /** End the session and move its folder to the Trash. Moved, never deleted: it can be put back. */
  async trash({ reqId, sid }) {
    const s = sessions.get(sid)
    try {
      if (!s) throw new Error('이 맥에 그 세션이 없습니다')
      const { real, bin } = trashable(s.cwd, sid)
      // An outer disk's Trash may not be there yet. macOS keeps <disk>/.Trashes write-only for all (1333), as Finder does.
      if (!fs.existsSync(bin)) {
        const outer = !real.startsWith(`${fs.realpathSync(HOME)}/`)
        if (outer && process.platform === 'darwin' && !fs.existsSync(path.dirname(bin))) {
          fs.mkdirSync(path.dirname(bin))
          fs.chmodSync(path.dirname(bin), 0o1333)
        }
        fs.mkdirSync(bin, { recursive: true, mode: 0o700 })
      }
      await tmux('kill-session', '-t', `=${s.tmux}`)
      await sleep(500)
      let to = path.join(bin, path.basename(s.cwd))
      if (fs.existsSync(to)) to = `${to} ${new Date().toISOString().replace(/[:.]/g, '-')}`
      fs.renameSync(s.cwd, to)
      // The freedesktop top-directory Trash notes where each item came from, relative to the disk's top.
      if (process.platform !== 'darwin' && path.basename(bin) === 'files' && path.basename(path.dirname(bin)).startsWith('.Trash-')) {
        try {
          const info = path.join(path.dirname(bin), 'info')
          fs.mkdirSync(info, { recursive: true })
          fs.writeFileSync(path.join(info, `${path.basename(to)}.trashinfo`), `[Trash Info]\nPath=${encodeURI(path.relative(path.dirname(path.dirname(bin)), real))}\nDeletionDate=${new Date().toISOString().slice(0, 19)}\n`)
        } catch {}
      }
      resetRuntime(s)
      sessions.delete(sid)
      saveSessions()
      log('info', 'trash', `폴더(${s.cwd.length}자)를 휴지통으로 옮기고 종료`, sid)
      emit({ t: 'trashed', reqId, ok: true, to })
    } catch (e) {
      log('error', 'trash', e.message, sid)
      emit({ t: 'trashed', reqId, ok: false, error: e.message })
    }
  },
  /** 디스크 관리 (REQ-F-801): `info` · `scan` · `clean` · `trash`. Only the owner's page asks (server ownHost). */
  async disk({ reqId, op, id, path: where, paths, shared }) {
    try {
      emit({ t: 'disk', reqId, ok: true, ...(await diskOp(op, id, where, paths, shared)) })
    } catch (e) {
      log('warn', 'disk', e.message)
      emit({ t: 'disk', reqId, ok: false, error: e.message })
    }
  },
  /**
   * 세션 정리 (IF-263): the policy and holds for one batch. Asked by the page (reqId): the report goes back to it;
   * else it is the hourly one this agent asked for, and the report is sent on its own.
   */
  async tidyRun(run) {
    // The server's policy may stop sessions by itself: while trust is on it only suggests (REQ-S-093).
    if (trustOn() && run && tidyPolicyOf(run.policy).mode === 'auto') run = { ...run, policy: { ...(run.policy ?? {}), mode: 'suggest' } }
    await tidyOnce(run, (report, error) => {
      // Kept for a server that links later (REQ-F-927): only the one that asked is answered.
      if (report) lastTidyReport = report
      if (run.reqId) emit({ t: 'tidyRun', reqId: run.reqId, ok: !!report, ...(report ? { report } : { error }) })
      else if (report) emit({ t: 'tidyReport', report })
    })
  },
  /** Stops the claude of the sessions named, by hand (REQ-F-839): the days do not count, the work in them does. */
  async tidyStop({ reqId, sids, holds, rest }) {
    const results = []
    for (const sid of (Array.isArray(sids) ? sids : []).slice(0, 200)) {
      const s = sessions.get(sid)
      if (!s) {
        results.push({ sid, ok: false, error: '이 맥에 그 세션이 없어요' })
        continue
      }
      const f = idleFacts(sid, s, holds?.[sid])
      const v = idleStopWhy(f, Date.now(), { mode: 'auto' }, true)
      if (v.act !== 'stop') {
        results.push({ sid, ok: false, error: v.why })
        continue
      }
      try {
        await sleepSession(sid, s, Math.floor((Date.now() - f.lastHumanAt) / DAY_MS), rest === true)
        results.push({ sid, ok: true })
      } catch (e) {
        results.push({ sid, ok: false, error: String(e.message).slice(0, 200) })
      }
    }
    emit({ t: 'tidyStop', reqId, ok: true, results })
  },
  /** Moves the folders and transcripts named to the Trash, each judged again here (REQ-F-839, IF-263). */
  async tidyTrash({ reqId, items }) {
    const results = []
    const home = fs.realpathSync(HOME)
    for (const it of (Array.isArray(items) ? items : []).slice(0, 200)) {
      const where = typeof it?.path === 'string' ? it.path : ''
      try {
        const real = diskPath(where)
        if (!fs.existsSync(real)) throw new Error('그 항목이 없어요')
        let why
        if (it.kind === 'transcript') why = transcriptTrashWhy(real)
        else {
          const used = sessionPlaces().flatMap((x) => x.dirs)
          why = folderHeld(real, used) ? '열린 세션이 쓰는 중' : diskTrashable(real, { home, keep: keptDirs(), sessions: sessionDirs(), platform: process.platform })
        }
        if (why) throw new Error(why)
        const r = await moveToTrash(real)
        // A conversation keeps its tool results and sub-agents in a folder of the same name: it goes with it.
        const side = real.slice(0, -6)
        if (it.kind === 'transcript' && fs.existsSync(side) && fs.statSync(side).isDirectory()) await moveToTrash(side)
        log('info', 'tidy', `휴지통으로 옮김(${it.kind === 'transcript' ? '대화 기록' : '폴더'}, ${((r.size ?? 0) / 1e6).toFixed(1)}MB)`)
        results.push({ path: where, ok: true, size: r.size ?? 0, to: r.to })
      } catch (e) {
        results.push({ path: where, ok: false, error: String(e.message).slice(0, 200) })
      }
    }
    emit({ t: 'tidyTrash', reqId, ok: true, results })
  },
  /** AGENTS.md (or CLAUDE.md) of the working folder: what the session was told to follow. */
  /** The person's own pull requests (created, and merged), for the usage statistics. Read only; 100 at a time, ten pages at most. */
  async prsearch({ reqId }) {
    const search = async (q) => {
      const out = []
      let after = null
      for (let page = 0; page < 10; page++) {
        const query = 'query($q:String!,$after:String){search(query:$q,type:ISSUE,first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{... on PullRequest{url createdAt mergedAt additions deletions}}}}'
        const r = await run('gh', ['api', 'graphql', '-f', `query=${query}`, '-f', `q=${q}`, ...(after ? ['-f', `after=${after}`] : [])], { timeout: 30_000 })
        if (!r.ok) throw new Error(r.err || 'gh 가 답하지 않았어요')
        const got = JSON.parse(r.out).data.search
        out.push(...got.nodes.filter((n) => n && n.url))
        if (!got.pageInfo.hasNextPage) break
        after = got.pageInfo.endCursor
      }
      return out
    }
    try {
      const [merged, created] = await Promise.all([search('is:pr author:@me is:merged'), search('is:pr author:@me')])
      const byUrl = new Map()
      for (const p of created) byUrl.set(p.url, { url: p.url, createdAt: p.createdAt, additions: p.additions, deletions: p.deletions })
      for (const p of merged) byUrl.set(p.url, { url: p.url, createdAt: p.createdAt, mergedAt: p.mergedAt ?? undefined, additions: p.additions, deletions: p.deletions })
      emit({ t: 'prsearch', reqId, ok: true, prs: [...byUrl.values()].slice(0, 2000) })
    } catch (e) {
      emit({ t: 'prsearch', reqId, ok: false, error: e.message })
    }
  },
  /** Where a few pull requests stand (open, draft, merged, closed, or not found), for the PR chips. Read only. */
  async prstates({ reqId, urls }) {
    const list = (Array.isArray(urls) ? urls : []).filter((u) => /^https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(String(u))).slice(0, 8)
    const prs = await Promise.all(
      list.map(async (url) => {
        const r = await run('gh', ['pr', 'view', url, '--json', 'number,title,state,isDraft'], { timeout: 12_000 })
        try {
          const j = JSON.parse(r.out)
          return { url, number: j.number, title: String(j.title ?? '').slice(0, 120), state: j.isDraft && j.state === 'OPEN' ? 'DRAFT' : String(j.state) }
        } catch {
          return { url, number: Number(url.split('/').pop()), title: '', state: 'MISSING' }
        }
      }),
    )
    emit({ t: 'prstates', reqId, ok: true, prs })
  },
  readfile({ reqId, sid, which }) {
    const s = sessions.get(sid)
    // The session's own hand-over file (SESSION.md or SESSION-<id8>.md), shown from its gauge.
    if (which === 'session') {
      // The name its gauge shows (looked at every ten seconds), else worked out now.
      const name = s && (s.mdName ?? mdFileOf(sid, s))
      const file = name && path.join(s.cwd, name)
      const content = file ? readPlain(file, 512 * 1024, s.cwd) : null
      if (typeof content === 'string') return emit({ t: 'file', reqId, ok: true, name, path: file, content })
      return emit({ t: 'file', reqId, ok: false, error: `이 세션의 ${name || 'SESSION.md'} 가 아직 없어요` })
    }
    for (const name of ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']) {
      const file = s && path.join(s.cwd, name)
      const content = file ? readPlain(file, 512 * 1024, s.cwd) : null
      if (typeof content === 'string') return emit({ t: 'file', reqId, ok: true, name, path: file, content })
    }
    emit({ t: 'file', reqId, ok: false, error: '이 폴더에 AGENTS.md 나 CLAUDE.md 가 없어요' })
  },
  /** A picture on this Mac that an answer names by its path (a screenshot it took), for the page to show. */
  readimage({ reqId, path: want }) {
    const file = String(want ?? '').replace(/^~(?=\/)/, HOME)
    const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
    const type = types[/\.([a-z]+)$/i.exec(file)?.[1]?.toLowerCase()]
    if (!path.isAbsolute(file) || !type) return emit({ t: 'image', reqId, ok: false, error: '그림 파일 경로가 아니에요' })
    // Only where a session's pictures are: its folders, the pictures sent to it, temporary files (a screenshot it
    // took). An answer that names some other picture on this Mac does not send it to the server (R1-L8).
    const roots = [path.join(STATE_DIR, 'images'), os.tmpdir(), '/tmp', '/private/tmp', ...[...sessions.values()].filter((x) => x.alive !== false && x.cwd && path.resolve(x.cwd) !== HOME).map((x) => x.cwd)]
    if (!insideAny(file, roots)) return emit({ t: 'image', reqId, ok: false, error: '세션 폴더나 임시 폴더 밖의 그림은 보이지 않아요' })
    try {
      const st = fs.statSync(file)
      if (!st.isFile() || st.size > 8 * 1024 * 1024) return emit({ t: 'image', reqId, ok: false, error: '그림이 너무 커요' })
      const bytes = fs.readFileSync(file)
      // Only what really is a picture: the extension alone could name any file.
      const magic = bytes.subarray(0, 12).toString('latin1')
      const real = magic.startsWith('\x89PNG') ? 'image/png' : magic.startsWith('\xff\xd8\xff') ? 'image/jpeg' : magic.startsWith('GIF8') ? 'image/gif' : magic.startsWith('RIFF') && magic.slice(8) === 'WEBP' ? 'image/webp' : null
      if (!real) return emit({ t: 'image', reqId, ok: false, error: '그림 파일이 아니에요' })
      emit({ t: 'image', reqId, ok: true, type: real, data: bytes.toString('base64') })
    } catch {
      emit({ t: 'image', reqId, ok: false, error: '그 파일이 없어요' })
    }
  },
  /**
   * 스냅샷 (REQ-F-881): a page as this Mac renders it, for the in-app browser sheet of a phone. ego lite first
   * (`ego-browser nodejs`, 1.469): the person's own browser, signed in where they are, already running, so no
   * profile lock. Without it, or when it fails, a headless Chrome of a throwaway profile (never the link's
   * ~/.claude-bridge/browser, which is signed in to the site; never Chrome's own profile, locked while Chrome runs)
   * with --dump-dom. The pictures are read here too, so the server never learns them. What goes back is sealed when
   * sealing is on (sealOut): the screen opens it and reads it itself, the server only passes it on. The address is
   * the one the person's device signed (TRUST_CLASS snapshot), so a server cannot make this Mac open another.
   */
  async snapshot({ reqId, sid, url, parts, rid, wide }) {
    // Since 1.526 (REQ-F-906, REQ-S-110): a Mac with a paired device always seals a snapshot (trust seal on or not),
    // and never sends one plain when it cannot; in pieces of about SNAP_PIECE (`parts`, a server that relays them),
    // the drawing kept on this disk first when there is one, then the one drawn now. The address may come sealed by
    // the device (then the server never saw it either).
    const devices = hereLink().kind === 'site' && trust.devices().length > 0
    const seal = devices ? trust.sealer() : null
    const fail = (error) => emit({ t: 'snapshot', reqId, sid, ok: false, error: seal ? seal(String(error), sid) : error })
    if (devices && !seal) return fail('이 맥에 봉인 열쇠가 없어 스냅샷을 봉인하지 못했어요. 평문으로 대신 보내지 않아요 — 맥 터미널에서 trust 상태를 확인해 주세요')
    const inPieces = parts === 1 || parts === true
    const id = typeof rid === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(rid) ? rid : ''
    if (inPieces && !id) return fail('스냅샷 요청 번호가 올바르지 않아요')
    let asked = String(url ?? '')
    if (hasSeal(asked)) {
      const opened = trust.openText(asked, sid)
      if (opened === null) return fail('봉인된 주소를 이 맥의 열쇠로 풀지 못했어요')
      asked = opened
    }
    let page
    try {
      page = new URL(asked)
    } catch {}
    if (!page || (page.protocol !== 'http:' && page.protocol !== 'https:')) return fail('http(s) 주소만 스냅샷으로 열 수 있어요')
    // 내부 주소 막기 (REQ-S-111, 1.527): not this site, not this Mac's network, by name or by what it resolves to.
    const guard = snapshotGuard()
    const refusal = await urlRefusal(page.href, { guard, own: [SITE_ORIGIN] })
    if (refusal) return fail(refusal)
    const cache = snapshotCache()
    // 데스크톱으로 보기 (REQ-F-922): drawn in a laptop's window, kept apart from the phone-wide drawing.
    const view = wide === true ? { w: SNAPSHOT_WIDE_W, h: SNAPSHOT_WIDE_H } : { w: SNAPSHOT_VIEW_W, h: SNAPSHOT_VIEW_H }
    const keyOf = (href) => (wide === true ? `wide ${href}` : href)
    let sent = 0
    const send = (gen, s) => {
      const list = snapPieces({ sid, rid: id, gen, payload: snapPayload(s) })
      for (const p of list) emit({ t: 'snappart', snap: reqId, sid, ...(seal ? { sealed: seal(p, sid) } : { plain: p }) })
      sent += list.length
    }
    if (inPieces && cache) {
      const kept = cache.get(keyOf(page.href))
      try {
        if (kept) send(0, { ...kept, asked: page.href })
      } catch (e) {
        log('warn', 'snapshot', snapLogText(`저장된 화면을 보내지 못함 (${e.message})`), sid)
      }
    }
    if (!EGO_BIN && !CHROME_BIN) return fail(`이 맥에 ego lite 도 Chrome 도 없어서 스냅샷을 만들 수 없어요. ${CHROME_FIX}`)
    if (snapshotsRunning >= SNAPSHOT_PARALLEL) return fail('스냅샷을 이미 만드는 중이에요. 잠시 뒤에 다시 해 주세요')
    snapshotsRunning++
    try {
      let r = null
      let via = 'ego'
      let egoWhy = ''
      if (EGO_BIN) {
        try {
          r = await egoSnapshot(page, reqId, guard, view)
        } catch (e) {
          // Turned away on purpose (the page led to this Mac's network): Chrome is not asked to try.
          if (e.code === 'CB_PRIVATE') return fail(e.message)
          egoWhy = e.message
          // Addresses stay out of the log (REQ-S-111 (5)): a Mac that does not seal sends its log plain.
          log('warn', 'snapshot', snapLogText(`ego lite 로 못 그려 Chrome 으로 (${egoWhy})`), sid)
        }
      }
      if (!r) {
        if (!CHROME_BIN) return fail(`ego lite 로 페이지를 그리지 못했어요 (${egoWhy})`)
        via = 'chrome'
        r = await chromeSnapshot(page, guard, view)
      }
      if (r.refusedCount) log('info', 'snapshot', `페이지가 부른 내부 주소 ${r.refusedCount}개를 막았어요`, sid)
      if (r.html.length > SNAPSHOT_HTML_MAX) return fail('페이지가 너무 커서 스냅샷으로 못 열어요')
      const css = await snapshotCss(r.html, r.url, r.css, guard)
      const { images, big } = await snapshotImages(r.html, r.url, r.images, cssImageUrls([...Object.values(css), ...inlineStyles(r.html, r.url)]), r.big, guard)
      const s = { url: r.url, asked: page.href, html: r.html, images, big, css, width: r.width || 0, via, at: Date.now() }
      if (cache)
        try {
          cache.put(keyOf(page.href), s)
        } catch (e) {
          log('warn', 'snapshot', snapLogText(`저장하지 못함 (${e.message})`), sid)
        }
      if (inPieces) {
        send(1, s)
        return emit({ t: 'snapshot', reqId, sid, ok: true, parts: sent })
      }
      // The whole page in one answer (a server before 1.526), sealed for a paired device whether or not sealing is on.
      let msg = { t: 'snapshot', reqId, sid, ok: true, url: r.url, html: r.html, images, big, css, width: r.width || 0, via }
      if (seal && !trustSealing()) msg = sealOut(msg, seal)
      emit(msg)
    } catch (e) {
      fail(e.message)
    } finally {
      snapshotsRunning--
    }
  },
  /**
   * What this folder can call with a slash:the person's own skills and commands, the project's (this folder and
   * the ones above it, up to home), and enabled plugins'. The same name is kept once.
   */
  /**
   * One request to a web server a session started, for a page on another device (the site's local preview). Only
   * to the ports the scan found: nothing else listening on this Mac is reachable this way.
   */
  /**
   * Stop a web server the session started (the computer button's 끄기): SIGTERM to the process that listens, SIGKILL
   * if it is still there after 3 s. Only a process the scan found for this session, still listening on that port.
   */
  async killserver({ reqId, sid, port }) {
    const server = sessions.get(sid)?.servers?.find((x) => x.port === Number(port))
    if (!server) return emit({ t: 'killserver', reqId, ok: false, error: `이 세션이 띄운 ${port} 포트 서버가 없어요` })
    // The scan may be ten seconds old: the pid must still be the one listening (a pid can be reused).
    const now = await run('lsof', ['-nP', `-iTCP:${server.port}`, '-sTCP:LISTEN', '-t'])
    if (!now.out.split('\n').map(Number).includes(server.pid)) return emit({ t: 'killserver', reqId, ok: false, error: `localhost:${port} 서버가 이미 꺼졌어요` })
    const alivePid = () => {
      try {
        return process.kill(server.pid, 0), true
      } catch {
        return false
      }
    }
    try {
      process.kill(server.pid, 'SIGTERM')
    } catch (e) {
      return emit({ t: 'killserver', reqId, ok: false, error: `끄지 못했어요 (${e.code})` })
    }
    for (let i = 0; i < 30 && alivePid(); i++) await sleep(100)
    const forced = alivePid()
    if (forced) process.kill(server.pid, 'SIGKILL')
    log('info', 'servers', `localhost:${port} 서버를 끔 (pid ${server.pid}${forced ? ', SIGKILL' : ''})`, sid)
    emit({ t: 'killserver', reqId, ok: true, note: `localhost:${port} 서버를 껐어요` })
    // The button goes at once, not at the next scan.
    serversAt = Date.now()
    await sleep(300)
    await scanServers().catch(() => {})
  },
  /**
   * One end of a local preview's WebSocket (a dev server's HMR): open it to localhost, pass messages both ways,
   * close it. Commands carry a number per socket: the bridge tab hands them over in parallel, so they may arrive
   * out of order and are put back in order here.
   */
  ws(cmd) {
    // Kept by the server that opened it: two linked servers may pick the same id (REQ-F-924).
    const link = hereLink()
    const id = `${link.kind}:${String(cmd.id)}`
    let c = wsConns.get(id)
    if (!c) wsConns.set(id, (c = { ws: null, next: 0, waiting: new Map(), link, id: String(cmd.id) }))
    c.waiting.set(Number(cmd.seq) || 0, cmd)
    while (c.waiting.has(c.next)) {
      const m = c.waiting.get(c.next)
      c.waiting.delete(c.next++)
      wsStep(id, c, m)
    }
  },
  async http({ reqId, port, method, path: want, headers, body }) {
    const server = [...sessions.values()].flatMap((s) => s.servers ?? []).find((x) => x.port === Number(port))
    if (!server) return emit({ t: 'http', reqId, ok: false, error: `이 맥에 세션이 띄운 ${port} 포트 서버가 없어요` })
    const m = /^[A-Z]{3,7}$/.test(String(method)) ? method : 'GET'
    try {
      const r = await fetch(`http://${server.host}:${server.port}${String(want).startsWith('/') ? want : '/'}`, {
        method: m,
        headers: Object.fromEntries(Object.entries(headers ?? {}).filter(([k, v]) => typeof v === 'string' && /^[a-z0-9-]+$/.test(k))),
        body: body && m !== 'GET' && m !== 'HEAD' ? Buffer.from(body, 'base64') : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(60_000),
      })
      const chunks = []
      let size = 0
      for await (const c of r.body ?? []) {
        size += c.length
        if (size > HTTP_MAX) return r.body.cancel().catch(() => {}), emit({ t: 'http', reqId, ok: false, status: 502, error: `응답이 ${HTTP_MAX / 1048576}MB 를 넘어요` })
        chunks.push(c)
      }
      // fetch has already undone the compression and the chunking: those headers no longer describe the body.
      const out = [...r.headers].filter(([k]) => !/^(content-encoding|content-length|transfer-encoding|connection|keep-alive|set-cookie)$/i.test(k))
      emit({ t: 'http', reqId, ok: true, status: r.status, headers: out, cookies: r.headers.getSetCookie(), body: Buffer.concat(chunks).toString('base64') })
    } catch (e) {
      emit({ t: 'http', reqId, ok: false, status: 502, error: `localhost:${port} 가 답하지 않아요 (${e.cause?.code ?? e.name})` })
    }
  },
  /** The models this Mac's Claude Code offers (its own catalog), for the site's model list. */
  async models({ reqId }) {
    emit({ t: 'models', reqId, ...(await claudeModels()) })
  },

  async skills({ reqId, sid }) {
    const s = sessions.get(sid)
    if (!s) return emit({ t: 'skills', reqId, ok: false, error: '이 맥에 그 세션이 없습니다' })
    if (!can(s, 'skills', RUNNERS)) return emit({ t: 'skills', reqId, ok: false, error: '이 실행기의 세션에는 스킬 목록이 없어요' })
    try {
      // Counted across every conversation on this Mac, kept between calls: only what was added is read again.
      skillUsage ??= new SkillUsage({ statePath: path.join(STATE_DIR, 'skill-usage.json'), projectsDir: path.join(CLAUDE_DIR, 'projects') })
      await (skillUsageRun ??= skillUsage.update().finally(() => (skillUsageRun = null)))
      const menu = skillMenu(availableSkills(s.cwd, { home: HOME, claudeDir: CLAUDE_DIR }), skillUsage.counts())
      const cut = (list) => list.slice(0, 300)
      emit({ t: 'skills', reqId, ok: true, menu: { direct: cut(menu.direct), auto: cut(menu.auto), other: cut(menu.other) } })
    } catch (e) {
      emit({ t: 'skills', reqId, ok: false, error: e.message })
    }
  },

  /**
   * A side question: `/btw` answers from what the session already knows, in a panel over the terminal, and
   * leaves nothing in the conversation. It is typed even while the session works; the answer is read off the
   * panel, and the panel is closed.
   */
  async btw({ reqId, sid, text }) {
    const s = sessions.get(sid)
    if (!s) return emit({ t: 'btw', reqId, ok: false, error: '이 맥에 그 세션이 없습니다' })
    if (!can(s, 'btw', RUNNERS)) return emit({ t: 'btw', reqId, ok: false, error: '이 실행기의 세션에서는 /btw 를 쓸 수 없어요' })
    const q = String(trustText(text, sid) ?? '').replace(/\s+/g, ' ').trim().slice(0, 2000)
    await tmux('send-keys', '-t', pane(s), '-l', `/btw ${q}`)
    await sleep(200)
    await term.sendKeys(pane(s), ['Enter'])
    // The panel: a ▔ rule, the question echoed, the answer indented under it, and a footer with "Esc to close".
    let answer = ''
    let last = ''
    for (const start = Date.now(); Date.now() - start < 60_000; ) {
      await sleep(400)
      const lines = (await term.capture(pane(s))).split('\n')
      const foot = lines.findLastIndex((l) => /Esc to close/.test(l))
      const head = lines.findLastIndex((l, i) => i < foot && /^\s*\/btw\s/.test(l))
      if (foot < 0 || head < 0) continue
      const body = lines.slice(head + 1, foot).map((l) => l.replace(/^ {0,6}/, '')).join('\n').trim()
      // Still thinking: the panel shows only a spinner line. That is not the answer.
      if (/^\S\s*Answering…?$/.test(body)) continue
      // Read when the same non-empty text is seen twice: it is written as it is generated.
      if (body && body === last) {
        answer = body
        break
      }
      last = body
    }
    await term.sendKeys(pane(s), ['Escape'])
    answer ||= last
    emit(answer ? { t: 'btw', reqId, ok: true, answer } : { t: 'btw', reqId, ok: false, error: '답을 화면에서 읽지 못했어요. 화면을 확인하세요' })
  },
  /**
   * 로컬 어댑터 (REQ-F-893): an extension's page calls an action of an adapter this Mac's owner installed
   * (adapters.mjs). op list: the extension's actions here; op status: what became of a request id; else run it.
   * The outcome is in state (done, failed, refused, unknown, running, none); ok is false only when this broke.
   */
  async adapter(cmd) {
    const { reqId, op, ext, action, access, requestId, sid } = cmd
    // ext, requestId and sid ride in the reply so a sealing Mac binds the outcome to them (trust.mjs sealOut, REQ-S-101).
    const tag = { t: 'adapter', reqId, ext: String(ext ?? '').slice(0, 32), ...(typeof requestId === 'string' ? { requestId: requestId.slice(0, 64) } : {}), ...(typeof sid === 'string' && sid ? { sid } : {}) }
    if (op === 'list') return emit({ ...tag, ok: true, ...adapters.list(ext) })
    if (op === 'status') return emit({ ...tag, ok: true, ...adapters.status(ext, requestId) })
    // In enforce only a call the page signed gets here (trustGate), rebuilt from the signature: inputJ is the text
    // whose hash was signed, sealed for this session while sealing.
    const got = adapterInput(cmd, (t) => trustText(t, sid))
    if (got.error) return emit({ ...tag, ok: true, state: 'refused', code: 'bad-input', error: got.error })
    // A closed session is no longer here: the call still goes, without its folder.
    const s = sid ? sessions.get(sid) : null
    log('info', 'adapter', `${String(ext).slice(0, 32)} ${String(action).slice(0, 64)} (${access === 'write' ? '쓰기' : '읽기'}${cmd.signed ? ', 서명' : ''})`, sid)
    emit({ ...tag, ok: true, ...(await adapters.call({ ext, action, access, input: got.input, requestId, sid, cwd: s?.cwd })) })
  },
  /** The folders under a path on this Mac, for choosing where a new session works. Names only, never contents. */
  dirs({ reqId, path: where }) {
    try {
      const dir = fs.realpathSync(expandHome(where || '~'))
      const dirs = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
        .map((e) => ({ name: e.name, git: fs.existsSync(path.join(dir, e.name, '.git')) }))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 500)
      const shown = dir === HOME || dir.startsWith(`${HOME}/`) ? `~${dir.slice(HOME.length)}` : dir
      emit({ t: 'dirs', reqId, ok: true, path: shown, parent: dir === '/' ? null : path.dirname(shown === '~' ? HOME : shown), dirs })
    } catch (e) {
      emit({ t: 'dirs', reqId, ok: false, error: e.code === 'ENOENT' ? '그 폴더가 없어요' : e.code === 'EACCES' || e.code === 'EPERM' ? '폴더를 읽을 권한이 없어요' : e.message })
    }
  },
  /**
   * The Claude Code conversations on this Mac that no bridge session holds: started in a terminal, or by another
   * tool. Newest first. Only the start and the end of each file are read (a transcript can be large).
   */
  recent({ reqId, exclude, include }) {
    try {
      // Asked for by id (a prepared list of conversations to carry on): listed however old they are.
      const wanted = new Set((Array.isArray(include) ? include : []).map(String))
      const skip = new Set([...(Array.isArray(exclude) ? exclude : []), ...[...sessions.values()].map((s) => s.conv)].map(String))
      const files = []
      // Every account's conversations: each is listed with the account it is in, and taken in that account.
      for (const { account, dir: root } of allProjects()) {
        if (!fs.existsSync(root)) continue
        for (const d of fs.readdirSync(root, { withFileTypes: true })) {
          if (!d.isDirectory()) continue
          const dir = path.join(root, d.name)
          for (const f of fs.readdirSync(dir)) {
            const m = /^([0-9a-f-]{36})\.jsonl$/.exec(f)
            if (!m || skip.has(m[1])) continue
            try {
              const st = fs.statSync(path.join(dir, f))
              if (st.size > 0) files.push({ conv: m[1], file: path.join(dir, f), mtime: st.mtimeMs, size: st.size, account })
            } catch {}
          }
        }
      }
      files.sort((a, b) => b.mtime - a.mtime)
      const list = []
      for (const f of [...files.slice(0, 80), ...files.slice(80).filter((x) => wanted.has(x.conv))]) {
        const info = conversationInfo(f.file, f.size)
        if (!info.cwd) continue
        list.push({ conv: f.conv, cwd: info.cwd, title: info.title, first: info.first, last: info.last, mtime: f.mtime, size: f.size, active: Date.now() - f.mtime < 60_000, exists: fs.existsSync(info.cwd), account: f.account })
      }
      // Codex's conversations too (REQ-F-853), once codex can be run here: taken with `codex resume`.
      if (codexVersion) {
        const held = new Set([...skip, ...[...sessions.values()].map((s) => s.rollout).filter(Boolean)])
        const rolls = listRollouts(codexRoot()).filter((r) => !held.has(r.id))
        let shown = 0
        for (const r of rolls) {
          if (shown >= 40 && !wanted.has(r.id)) continue
          const info = rolloutInfo(r.file, r.size)
          if (info.id !== r.id || !info.cwd || !info.user || !info.first) continue
          shown++
          list.push({ conv: r.id, cwd: info.cwd, title: '', first: info.first, last: info.last, mtime: r.mtime, size: r.size, active: Date.now() - r.mtime < 60_000, exists: fs.existsSync(info.cwd), account: '', runner: 'codex' })
        }
        list.sort((a, b) => b.mtime - a.mtime)
      }
      emit({ t: 'recent', reqId, ok: true, home: HOME, conversations: list })
    } catch (e) {
      emit({ t: 'recent', reqId, ok: false, error: e.code === 'ENOENT' ? '이 맥에 Claude Code 대화 기록이 없어요' : e.message })
    }
  },
  /** Take a conversation this Mac already has into a bridge session: `claude --resume` in its own folder. */
  async adopt({ reqId, sid, conv, cwd, autoPush, sysPrompt, routing, signed, runner, codexMode }) {
    try {
      // The server names the session and the signature does not cover it: one that is a path, or one already here, is
      // not taken, as for new and open (REQ-S-092, 1.412).
      if (trustOn() && (!safeConvId(sid) || sessions.has(sid))) throw new Error('세션 id 가 올바르지 않아요')
      // A codex conversation (REQ-F-853): the runner is signed with the conversation and its folder.
      if (runner === 'codex') return await adoptCodex(reqId, sid, { conv, cwd, autoPush, sysPrompt, codexMode })
      if (runner !== undefined && runner !== 'claude') throw new Error('이 맥에서 그 실행기를 쓸 수 없어요')
      if (!/^[0-9a-f-]{36}$/.test(String(conv))) throw new Error('대화 id 가 올바르지 않습니다')
      if ([...sessions.values()].some((x) => x.conv === conv)) throw new Error('이미 bridge 세션으로 열려 있는 대화입니다')
      const want = expandHome(String(cwd || ''))
      if (!want || !fs.existsSync(want) || !fs.statSync(want).isDirectory()) throw new Error(`이 대화의 폴더가 이 맥에 없습니다: ${cwd}`)
      // Looked for in every account: the session runs in the account whose folder has the conversation.
      let file = null
      let account = ''
      for (const { account: a, dir: root } of allProjects()) {
        if (!fs.existsSync(root)) continue
        file = [path.join(projectDir(want, a), `${conv}.jsonl`), ...fs.readdirSync(root).map((d) => path.join(root, d, `${conv}.jsonl`))].find((f) => fs.existsSync(f))
        if (file) {
          account = a
          break
        }
      }
      if (!file) throw new Error('이 맥에서 그 대화의 기록을 찾지 못했습니다')
      // A signed adopt (trust, REQ-S-091) names a folder: the transcript must have been written there, so a server
      // cannot pair a real conversation id with another folder.
      if (signed) {
        const st = fs.statSync(file)
        const was = conversationInfo(file, st.size).cwd
        let same = false
        try {
          same = !!was && fs.realpathSync(expandHome(was)) === fs.realpathSync(want)
        } catch {}
        if (!same) throw new Error('서명한 폴더와 대화 기록의 폴더가 달라요. 목록을 새로 고쳐 다시 가져와 주세요')
      }
      // Another tool (or a terminal) may be writing it right now: two claude on one transcript split the
      // conversation. Checked in every account's folder, the default ~/.claude too.
      const dir = accountDir(account)
      if ((dir && convLive(dir, conv)) || Date.now() - fs.statSync(file).mtimeMs < 60_000) throw new Error('다른 도구(터미널 등)가 이 대화를 지금 쓰는 중이에요. 그쪽에서 끝난 뒤(1분 뒤) 다시 가져와 주세요')
      if (isLinked(account)) {
        const why = linkedLaunchWhy(account)
        if (why) throw new Error(why)
      }
      const s = { cwd: fs.realpathSync(want), autoPush: autoPush !== false, conv, transcript: file, sysPrompt: String(sysPrompt ?? '').slice(0, 8000), ...(account ? { account } : {}) }
      setRouting(s, routing)
      // The whole conversation so far is read and synced from its first line: the server's copy is what a move
      // to another Mac resumes from.
      Object.assign(s, { offset: 0, lineNo: 0, skips: {} })
      resetRuntime(s)
      sessions.set(sid, s)
      try {
        await launch(sid, s, ['--resume', conv, ...settingsArgs(s)])
      } catch (e) {
        sessions.delete(sid)
        throw e
      }
      saveSessions()
      log('info', 'adopt', `폴더(${s.cwd.length}자)의 대화 ${conv.slice(0, 8)} 를 이어서 엶`, sid)
      emit({ t: 'opened', reqId, sid, ok: true, cwd: s.cwd, warnings: [], account })
      agentHook('session.create', sid, s.cwd)
    } catch (e) {
      log('error', 'adopt', `대화를 가져오지 못함: ${e.message}`, sid)
      emit({ t: 'opened', reqId, sid, ok: false, error: e.message })
    }
  },
  /** Claude accounts on this Mac (설정 → Claude 계정): list, add, rename, sign in and out, sync, remove. */
  async account({ reqId, op, id, name, code, dir: typed }) {
    const done = (more = {}) => emit({ t: 'account', reqId, ok: true, accounts: accountList(), ...more })
    try {
      if (op === 'list') return (await refreshAccounts(), done())
      if (op === 'add') {
        const label = accountName(name)
        if (!label) throw new Error('계정 이름을 적어 주세요')
        if (accounts.length >= 10) throw new Error('계정은 10개까지 더할 수 있어요')
        const nid = newAccountId()
        const dir = path.join(STATE_DIR, 'accounts', nid)
        const linked = prepareAccountDir(dir, { mainDir: CLAUDE_DIR, mainConfig: MAIN_CONFIG })
        accounts.push({ id: nid, name: label, dir })
        saveAccounts()
        log('info', 'account', `Claude 계정 추가: ${label} (공유: ${linked.join(', ') || '없음'})`)
        await refreshAccounts(nid)
        return done({ id: nid })
      }
      if (op === 'link') {
        // 폴더 연결: another tool's Claude Code config folder, used as it is. Nothing is linked, copied or written there.
        const label = accountName(name)
        if (!label) throw new Error('계정 이름을 적어 주세요')
        if (accounts.length >= 10) throw new Error('계정은 10개까지 더할 수 있어요')
        const p = linkPath(typed, HOME)
        const why = linkDirWhy(p, { home: HOME, mainDir: CLAUDE_DIR, stateDir: STATE_DIR, accountDirs: accounts.map((a) => a.dir) })
        if (why) throw new Error(why)
        // The sign-in is named after the folder string itself (keychainService): of the ways to write this folder,
        // the one the keychain has an item for is the one the other tool uses.
        let chosen = p
        for (const w of linkCandidates(p)) {
          if (await hasKeychainItem(keychainService(w))) {
            chosen = w
            break
          }
        }
        const nid = newAccountId()
        // `real`: where it led when linked, with the disk's case; a launch refuses when the path leads elsewhere later.
        accounts.push({ id: nid, name: label, dir: chosen, external: true, real: realNative(chosen) })
        saveAccounts()
        log('info', 'account', `설정 폴더를 계정으로 연결: ${label}`)
        await refreshAccounts(nid)
        return done({ id: nid, notes: linkedSettingsNotes(chosen) })
      }
      if (!safeAccountId(id) || accountDir(id) === null) throw new Error('이 맥에 그 Claude 계정이 없어요')
      if (isLinked(id) && ['login', 'code', 'logout', 'sync'].includes(op)) throw new Error(LINKED_REFUSE)
      const busy = [...sessions.values()].filter((s) => (s.account ?? '') === id)
      if (op === 'rename') {
        const label = accountName(name)
        if (!label) throw new Error('계정 이름을 적어 주세요')
        if (!id) (config.mainAccountName = label), writeJson(configPath, config)
        else (accounts.find((a) => a.id === id).name = label), saveAccounts()
        emit({ t: 'accounts', accounts: accountList() })
        return done()
      }
      if (op === 'login') {
        const url = await startLogin(id)
        log('info', 'account', `Claude 계정 로그인 시작: ${id || '기본'}`)
        return done({ url })
      }
      if (op === 'code') {
        if (!safeLoginCode(code)) throw new Error('붙여 넣은 코드가 올바르지 않아요. 로그인 화면에 나온 코드를 그대로 붙여 넣어 주세요')
        const same = await finishLogin(id, code)
        // The code is never logged; nor the address: only whether the account stayed the same.
        log(same === false ? 'warn' : 'info', 'account', `Claude 계정 로그인 완료: ${id || '기본'}${same === true ? ' (같은 계정)' : same === false ? ' (다른 계정으로 로그인됨)' : ''}`)
        return done({ same })
      }
      if (op === 'cancel') {
        if (logins.get(id)?.finishing) throw new Error('붙여 넣은 코드를 확인하는 중이에요. 끝난 뒤 다시 해 주세요')
        await endLogin(id)
        return done()
      }
      if (op === 'logout') {
        const r = await runClaude(['auth', 'logout'], accountEnvOf(id))
        await refreshAccounts(id)
        if (!r.ok) throw new Error(`로그아웃하지 못했어요: ${r.err.slice(0, 200)}`)
        log('info', 'account', `Claude 계정 로그아웃: ${id || '기본'}`)
        return done()
      }
      if (op === 'sync') {
        if (!id) throw new Error('기본 계정이 원본이라 맞출 게 없어요')
        // Claude Code writes its .claude.json while it runs: it would put back what was just copied.
        if (busy.some((s) => s.alive)) throw new Error('이 계정으로 도는 세션이 있어요. 그 세션들을 끝내거나 다른 계정으로 옮긴 뒤 다시 해 주세요')
        prepareAccountDir(accountDir(id), { mainDir: CLAUDE_DIR, mainConfig: MAIN_CONFIG })
        syncAccountConfig(accountDir(id), MAIN_CONFIG)
        log('info', 'account', `Claude 계정 공유 설정 다시 맞춤: ${id}`)
        return done()
      }
      if (op === 'remove') {
        if (!id) throw new Error('기본 계정은 뺄 수 없어요')
        if (busy.length) throw new Error(`이 계정을 쓰는 세션이 ${busy.length}개 있어요. 다른 계정으로 옮기거나 끝낸 뒤 빼 주세요`)
        if (isLinked(id)) {
          // 연결 해제: only off the list. Not signed out, the folder not moved: it is the other tool's.
          accounts = accounts.filter((a) => a.id !== id)
          saveAccounts()
          accountAuth.delete(id)
          log('info', 'account', `연결한 설정 폴더를 목록에서 뺌: ${id} (폴더는 그대로)`)
          emit({ t: 'accounts', accounts: accountList() })
          return done()
        }
        // Signed out first, so the keychain item goes too. The folder (its conversations) is kept aside, not deleted.
        await runClaude(['auth', 'logout'], accountEnvOf(id))
        const dir = accountDir(id)
        const aside = path.join(STATE_DIR, 'accounts-removed', `${id}-${Date.now()}`)
        fs.mkdirSync(path.dirname(aside), { recursive: true, mode: 0o700 })
        fs.renameSync(dir, aside)
        accounts = accounts.filter((a) => a.id !== id)
        saveAccounts()
        accountAuth.delete(id)
        log('info', 'account', `Claude 계정 뺌: ${id} (폴더는 accounts-removed 에 둠)`)
        emit({ t: 'accounts', accounts: accountList() })
        return done()
      }
      throw new Error('모르는 계정 동작이에요')
    } catch (e) {
      log('warn', 'account', `${op}: ${e.message}`)
      emit({ t: 'account', reqId, ok: false, error: e.message, accounts: accountList() })
    }
  },
  /** ChatGPT sign-in for codex (REQ-F-929): status, login (device code), cancel, logout. */
  async codexLogin({ reqId, op }) {
    const done = (extra = {}) => emit({ t: 'codexLogin', reqId, ok: true, auth: codexAuthBrief(), ...extra })
    try {
      if (!codexVersion) throw new Error('이 맥에서 codex 를 쓸 수 없어요 (설치돼 있지 않거나 응답하지 않아요)')
      if (op === 'status') {
        await checkCodexAuth()
        return done()
      }
      if (op === 'login') {
        await startCodexSignIn()
        return done()
      }
      if (op === 'cancel') {
        stopCodexSignIn()
        pushCodexAuth()
        return done()
      }
      if (op === 'logout') {
        stopCodexSignIn()
        const r = await new Promise((resolve) => execFile(CODEX_BIN, ['logout'], { timeout: 15_000, env: codexEnv() }, (err, out, errOut) => resolve({ ok: !err, err: lastWords(`${out ?? ''}\n${errOut ?? ''}`) || String(err?.message ?? '') })))
        await checkCodexAuth()
        if (!r.ok && codexAuth.loggedIn) throw new Error(`로그아웃하지 못했어요: ${r.err.slice(0, 200)}`)
        log('info', 'account', 'Codex ChatGPT 로그아웃')
        return done()
      }
      throw new Error('모르는 계정 동작이에요')
    } catch (e) {
      log('warn', 'account', `codex ${op}: ${e.message}`)
      emit({ t: 'codexLogin', reqId, ok: false, error: e.message, auth: codexAuthBrief() })
    }
  },
  /** 헤드리스 연동 모드: keep a headless browser on the site's bridge page. `login` is a one-time sign-in link. */
  /**
   * A recording from the input box to words (REQ-F-754): the page sends it, the words go back, and the page sends
   * them like anything typed. Nothing here touches a session.
   */
  /**
   * 맥 언어팩 번역 (REQ-F-897): English lines from a page whose browser has no translator of its own, to Korean with
   * this Mac's Translation language pack. A sealing Mac takes none: the lines would come plain from the server.
   */
  async translate({ reqId, texts }) {
    if (trustSealing()) return emit({ t: 'translate', reqId, ok: false, code: 'sealed', error: '대화를 봉인하는 맥이라 번역을 받지 않아요' })
    try {
      const list = (Array.isArray(texts) ? texts : []).slice(0, 200).map((x) => String(x ?? '').slice(0, 4000))
      translator ??= new MacTranslator({ dir: path.join(STATE_DIR, 'bin'), log })
      emit({ t: 'translate', reqId, ok: true, ...(await translator.translate(list)) })
    } catch (e) {
      emit({ t: 'translate', reqId, ok: false, code: e.code || 'error', error: e.message })
    }
  },
  async talk({ reqId, op, text, rate, engine }) {
    try {
      // macOS reads with its own voice; a Linux machine with Supertonic (REQ-F-908).
      talkVoice ??= process.platform === 'darwin' ? new SayVoice() : new SupertonicVoice({ dir: STATE_DIR, log })
      talkJudge ??= new Judge({ bin: CLAUDE_BIN, env: claudeEnv(), log })
      // The server asks for 소희 only on a Mac that said it has her (caps talkVoice, REQ-F-911).
      const voice = (op === 'tts' || op === 'warm') && engine === 'qwen' && hasQwen(STATE_DIR) ? (qwenVoice ??= new QwenVoice({ dir: STATE_DIR, log })) : talkVoice
      // A sealing Mac's paired device sends the words sealed (1.548): opened here, never seen by the server.
      if (typeof text === 'string') text = trustText(text)
      const r = await talkRun({ op, text, rate }, { voice, judge: talkJudge, gate: talkGate })
      // How long a sentence took against how long it sounds, and at what reading speed, to see when reading falls behind
      // or is not as fast as asked (no words logged).
      if (op === 'tts') log('info', 'talk', `목소리 ${String(text ?? '').length}자 ${r.ms}ms → 소리 ${wavSeconds(r.audio)}초 ${talkRate(rate)}배 (${r.engine})`)
      emit({ t: 'talk', reqId, op, ok: true, ...r })
    } catch (e) {
      if (!e.code) log('error', 'talk', `실패: ${e.stack || e.message}`)
      emit({ t: 'talk', reqId, op, ok: false, code: e.code || 'error', error: String(e.message).slice(0, 300) })
    }
  },
  async voice({ reqId, audio, opts, heard }) {
    try {
      const dir = whisperDir()
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      whisper ??= new LocalWhisper({ dir, log })
      const r = await voiceTranscribe(Buffer.from(String(audio ?? ''), 'base64'), opts, { dir, local: whisper, log, heard })
      emit({ t: 'voice', reqId, ok: true, ...r })
    } catch (e) {
      if (!e.code) log('error', 'voice', `실패: ${e.stack || e.message}`)
      emit({ t: 'voice', reqId, ok: false, code: e.code || 'error', error: e.message })
    }
  },

  async background({ reqId, on, login, proxy }) {
    config.background = !!on
    // proxy: the server takes only its proxy's header sign-in (REQ-F-833): no one-time address, and a page that
    // does not link is most likely at the proxy's sign-in page.
    if (on) config.backgroundProxy = proxy === true
    writeJson(configPath, config)
    if (on) {
      // Exactly the site's own QR sign-in address: the agent key goes on it (R1-M7).
      const ok = siteLogin(login, config.site)
      if (ok) bg.login = ok
      bg.restarts = 0
      if (!bg.visible) {
        await stopBackground()
        startBackground()
      }
    } else {
      endVisibleLogin('헤드리스 연동 모드를 꺼서 보이는 창을 닫음')
      bg.loginNeed = null
      stopBackground()
    }
    emit({ t: 'background', reqId, ok: !on || !!bg.child || !!bg.visible, ...backgroundState(), ...(on && !bg.child && !bg.visible ? { error: bg.error ?? '헤드리스 연동 모드의 브라우저를 띄우지 못했습니다' } : {}) })
    health().catch(() => {})
  },
  /** "지금 복구" from the site: one repair, now. */
  async heal({ reqId, action }) {
    let text = ''
    if (action === 'background-restart') {
      if (!config.background) text = '헤드리스 연동 모드가 꺼져 있어요'
      else {
        bg.restarts = 0
        stopBackground()
        setTimeout(startBackground, 2000)
        text = '헤드리스 브라우저를 다시 띄워요'
      }
    } else if (action === 'visible-login') {
      const r = await startVisibleLogin()
      if (!r.ok) return emit({ t: 'heal', reqId, ok: false, error: r.error })
      text = r.note
    } else if (action === 'awake-apply') {
      lidActive = !config.keepLidAwake
      if (keepAwake && !config.keepAwake) keepAwake.kill()
      await applyAwake()
      text = '잠자기 설정을 다시 적용했어요'
    } else if (action === 'check') {
      await runChecks()
      text = '다시 점검했어요'
    } else if (action === 'restart') {
      if (!unattended) text = '터미널에서 실행 중인 에이전트는 사이트에서 다시 시작할 수 없어요'
      else {
        // launchd starts it again. Work in progress is handed over (writeHandoff); only the agent's own few-second actions are waited for.
        restartWanted = Date.now()
        text = '에이전트를 다시 시작해요(일하는 세션은 그대로 이어져요)'
      }
    } else if (action === 'rekey') {
      const why = rotateKey('사이트에서 요청', 'site')
      if (why) return emit({ t: 'heal', reqId, ok: false, error: why })
      text = '에이전트 키를 새로 만들어 연동 탭에 넘겼어요. 다른 브라우저의 연동 탭은 15분 안에 새로고침하거나 연동 링크를 다시 열어 주세요'
    } else return emit({ t: 'heal', reqId, ok: false, error: '모르는 복구 동작이에요' })
    repaired(action, `사이트에서 요청: ${text}`)
    emit({ t: 'heal', reqId, ok: true, note: text })
    health().catch(() => {})
  },
  /** The site's switches for staying awake. Kept in agent.json; applied at once. */
  async awake({ reqId, idle, lid }) {
    if (typeof idle === 'boolean') config.keepAwake = idle
    if (typeof lid === 'boolean') config.keepLidAwake = lid
    writeJson(configPath, config)
    await applyAwake().catch((e) => log('error', 'awake', e.message))
    const ready = await lidReady()
    emit({ t: 'awake', reqId, ok: !(config.keepLidAwake && !lidActive), idle: !!keepAwake, lid: lidActive, lidReady: ready, ...(config.keepLidAwake && !lidActive ? { error: ready ? '덮개 닫힘 잠자기를 막지 못했어요. 에이전트 로그를 확인해 주세요' : '덮개를 닫아도 켜 두려면 그 맥의 터미널에서 한 번 설정해야 해요. 명령은 맥 화면의 안내에서 복사할 수 있어요' } : {}) })
    health().catch(() => {})
  },
  /** The site's choice of when sessions compact (REQ-F-775): a number of tokens, or null for Claude Code's own. */
  compact({ reqId, window }) {
    if (window !== null && !compactWindowOf(window)) return emit({ t: 'compact', reqId, ok: false, error: `압축 시점은 ${COMPACT_MIN.toLocaleString()}~${COMPACT_MAX.toLocaleString()} 토큰이에요` })
    if (window === null) delete config.compactWindow
    else config.compactWindow = window
    writeJson(configPath, config)
    writeHookSettings()
    log('info', 'compact', window ? `자동 압축 시점 ${window} 토큰` : '자동 압축 시점: Claude Code 설정을 따름')
    emit({ t: 'compact', reqId, ok: true, window: compactWindowOf(config.compactWindow) })
    health().catch(() => {})
  },
  /** Say where the session stands, even if nothing changed since it was last said. */
  report({ sid }) {
    const s = sessions.get(sid)
    if (s) ((s.statusKey = null), publish(sid, s))
  },
  /** The server hands out a newer agent: keep it until the sessions are at rest, then become it. */
  update({ build, files, msig, seq }) {
    if (build === BUILD) return
    if (noAutoUpdate) return log('info', 'update', `새 버전(${build})이 있지만 --no-auto-update 로 켜져 있어 그대로 둠`)
    // A checkout being worked on is not an installation: its files are the developer's, not the server's.
    if (path.resolve(AGENT_DIR) !== path.resolve(STATE_DIR)) return log('info', 'update', `새 버전(${build})이 있지만 설치본(${STATE_DIR})이 아닌 곳에서 실행 중이라 그대로 둠`)
    if (config.updateTried?.build === build && Date.now() - config.updateTried.at < 600_000) return
    const names = Object.keys(files ?? {})
    if (!names.includes('agent.mjs') || names.some((n) => !/^[a-z]+\.mjs$/.test(n) || typeof files[n] !== 'string')) return log('error', 'update', '받은 업데이트의 파일 목록이 올바르지 않음')
    // What arrived must be exactly what the server says it serves.
    const got = names.reduce((h, n) => h.update(files[n]), crypto.createHash('sha1')).digest('hex').slice(0, 12)
    if (got !== build) return log('error', 'update', `받은 파일의 지문(${got})이 서버가 말한 것(${build})과 달라 버림`)
    // Signed by the maintainer, not just served by the server: a server or a site page that is broken into cannot
    // hand this agent code of its own (R1-I1). The signature covers every file's name, length and SHA-256 (R5-H1,
    // R5-M1), after a number that only grows: an older signed agent is not taken back (R5-L1).
    // Each refusal is said once in ten minutes: the server offers the same update on every reconnect (R7-L3).
    const refuse = (why) => {
      const key = `${got}|${why}`
      if (lastRefusal?.key === key && Date.now() - lastRefusal.at < 600_000) return
      lastRefusal = { key, at: Date.now() }
      log('error', 'update', why)
    }
    if (!manifestSigned(files, seq, msig)) return refuse(`새 버전(${got})에 관리자 서명이 없거나 맞지 않아 버림`)
    // Also against an update already taken and waiting to be put in place (R8-I1).
    const floor = Math.max(config.updateSeq ?? 0, pendingUpdate?.seq ?? 0)
    if (seq < floor) return refuse(`새 버전(${got})이 지금 것보다 먼저 서명된 것(${seq} < ${floor})이라 버림`)
    // While trust is on, never back to an agent without it or with an older one (REQ-S-095).
    const keeps = trustOn() ? updateKeepsTrust(files, seq, config.updateSeq) : null
    if (keeps) return refuse(`새 버전(${got})을 버림: 서버를 믿지 않는 모드에서 ${keeps}`)
    // The same one offered again on a reconnect while it waits for the night: kept as it is (when it came, 지금 업데이트).
    if (pendingUpdate?.build === build) return
    // The number is kept only once the update is in place (applyUpdate): a failed install leaves it, so the version
    // before can still be sent to this Mac (R7-L1).
    pendingUpdate = { build, files, seq, at: Date.now(), now: false, dueAt: null }
    const p = updatePolicyOf(config.update)
    log('info', 'update', `새 버전 ${build} 을 받음(관리자 서명 확인 · 순번 ${seq}). ${p.mode === 'always' ? '곧 바꿉니다' : `${p.from}~${p.to}시 사이에 바꿉니다(사이트에서 지금 바꿀 수도 있음)`}(일하는 세션은 그대로 이어짐)`)
    health().catch(() => {})
  },
  /**
   * A local screen bundle the server passes on (REQ-F-844): taken only when this Mac takes them, signed by the
   * maintainer and newer than what it has (LOCAL-UI-DESIGN §2.6). The server can send or hold it back, nothing more.
   */
  localui({ doc, sig, bundle }) {
    const v = localUiNow()
    if (!v.on || !v.ota) return
    // Like agent updates: a checkout being worked on, or --no-auto-update, keeps the screen it has.
    if (noAutoUpdate || path.resolve(AGENT_DIR) !== path.resolve(STATE_DIR)) return log('info', 'localui', `새 화면 묶음이 왔지만 ${noAutoUpdate ? '--no-auto-update 라' : '설치본이 아닌 곳에서 실행 중이라'} 그대로 둠`)
    const r = localUi.offer({ doc, sig, bundle })
    if (r.result === 'installed') helloAll()
    else if (r.result !== 'same') log(r.result === 'verify_failed' ? 'error' : 'info', 'localui', `받은 화면 묶음을 쓰지 않음: ${r.result}${r.why ? ` (${r.why})` : ''}${r.seq ? ` (순번 ${r.seq} ≤ ${r.floor})` : ''}`)
  },
  /** When this Mac takes a new agent (REQ-F-832): only at night (from~to o'clock) or as soon as it arrives. */
  updatePolicy({ reqId, mode, from, to, skipBusy }) {
    const error = updatePolicyError({ mode, from, to, skipBusy })
    if (error) return emit({ t: 'updatePolicy', reqId, ok: false, error })
    // An older page sends no skipBusy: what was set stays.
    config.update = { mode, from, to, skipBusy: skipBusy ?? updatePolicyOf(config.update).skipBusy }
    writeJson(configPath, config)
    log('info', 'update', mode === 'always' ? '업데이트: 받는 대로 바꿈' : `업데이트: ${from}~${to}시 사이에만 바꿈${config.update.skipBusy ? '(작업 중인 세션이 있으면 다음 날로)' : ''}`)
    emit({ t: 'updatePolicy', reqId, ok: true, ...updatePolicyOf(config.update) })
    health().catch(() => {})
  },
  /**
   * 정비 재부팅 정책 (REQ-F-884): kept in agent.json `reboot`. Turning it on is refused while the Mac would not come
   * back by itself after a restart (자동 로그인, FileVault, 헤드리스 연동, launchd). `watch` stays as it was.
   */
  async rebootPolicy({ reqId, on, day, from, to, minClones, minFreeGB, failMin }) {
    const p = { on, day, from, to, minClones, minFreeGB, ...(failMin !== undefined ? { failMin } : {}) }
    const error = rebootPolicyError(p)
    if (error) return emit({ t: 'rebootPolicy', reqId, ok: false, error })
    if (on) {
      const pre = rebootReasons(await rebootGather(true).catch(() => null))
      if (pre.length) return emit({ t: 'rebootPolicy', reqId, ok: false, error: `켤 수 없어요: ${pre.join(' / ')}` })
    }
    const watch = config.reboot?.watch
    config.reboot = { ...rebootPolicyOf({ ...config.reboot, ...p }), ...(watch !== undefined ? { watch } : {}) }
    writeJson(configPath, config)
    const r = rebootPolicyOf(config.reboot)
    log('info', 'reboot', r.on ? `정비 재부팅: ${'일월화수목금토'[r.day]}요일 ${r.from}~${r.to}시, 복제본 ${r.minClones}개 이상 또는 남은 공간 ${r.minFreeGB}GB 미만일 때(아직 스스로 재부팅하지는 않음)` : '정비 재부팅: 꺼짐')
    emit({ t: 'rebootPolicy', reqId, ok: true, ...r })
    health().catch(() => {})
  },
  /** 지금 재부팅 (REQ-F-884): refused with the list of what is working, or what would keep the Mac from coming back. */
  async rebootNow({ reqId }) {
    const r = await rebootNow('사이트에서 지금 재부팅').catch((e) => ({ error: e.message }))
    emit({ t: 'rebootNow', reqId, ...(r.error ? { ok: false, error: r.error } : { ok: true, id: r.id }) })
    health().catch(() => {})
  },
  /** 지금 업데이트 (REQ-F-832): put the update already taken in place now, whatever the policy says. */
  updateNow({ reqId }) {
    if (!pendingUpdate) return emit({ t: 'updateNow', reqId, ok: false, error: noAutoUpdate ? '이 맥은 자동 업데이트가 꺼져 있어요(--no-auto-update)' : '받아 둔 새 버전이 없어요' })
    pendingUpdate.now = true
    log('info', 'update', `사이트의 요청으로 새 버전 ${pendingUpdate.build} 을 지금 바꿉니다`)
    emit({ t: 'updateNow', reqId, ok: true, build: pendingUpdate.build })
  },
  /** Pairing and the device list (REQ-S-090). Nothing here can pair a device: only the Mac's terminal confirms. */
  trust({ reqId, op, id, c, pid, spub, dpub, nb, name, d }) {
    const reply = (x) => emit({ t: 'trust', reqId, ok: true, ...x })
    try {
      const mode = trustMode()
      if (op === 'info') return reply({ info: trustInfo() })
      if (op === 'pair1') return reply(trust.pair1({ c }, mode))
      if (op === 'pair3') return reply(trust.pair3({ pid, spub, dpub, nb, name }))
      if (op === 'pair4') return reply(trust.pair4({ pid }))
      if (op === 'keys') return reply(trust.wrapFor(String(d ?? '')))
      if (op === 'remove') {
        if (!trust.remove(String(id ?? ''))) throw new Error('그런 기기가 없어요')
        log('info', 'trust', `기기 해제: ${id}`)
        helloAll()
        return reply({ info: trustInfo() })
      }
      throw new Error('모르는 요청이에요')
    } catch (e) {
      emit({ t: 'trust', reqId, ok: false, error: e.message })
    }
  },
  resync({ sid, lines }) {
    const s = sessions.get(sid)
    if (s) rewind(s, hereLink(), lines)
  },
}

/**
 * A new agent key (R1-M8). It goes straight to the linked tab over its own stream from 127.0.0.1, never through the
 * server, and that tab keeps it where every page of the site in this browser reads it. The old key still opens the
 * agent for OLD_KEY_MS, for tabs of other browsers on this Mac. The headless browser, when it is not the linked tab,
 * is started again with the new key on its address. Returns why it could not, or null.
 */
function rotateKey(reason, why) {
  if (!client || !clientRekey) return '키를 넘겨받을 수 있는 연동 탭이 연결돼 있지 않아요(연동 페이지를 새로고침한 뒤 다시 해 주세요)'
  const key = crypto.randomBytes(24).toString('base64url')
  config.oldKey = { key: config.key, until: Date.now() + OLD_KEY_MS }
  config.retiredKeys = retireKey(config.retiredKeys, config.key)
  config.key = key
  config.keyGen = KEY_GEN
  config.keyAt = Date.now()
  config.keyLog = noteRekey(config.keyLog, config.keyAt, why)
  writeJson(configPath, config)
  client.write(`data: ${JSON.stringify({ t: 'rekey', key })}\n\n`)
  clientOldKey = false
  log('info', 'link', `에이전트 키를 바꿈 (${reason})`)
  if (config.background && !clientBg) {
    bg.restarts = 0
    stopBackground()
    setTimeout(startBackground, 2000)
  }
  return null
}

/**
 * The key changes by itself once it is KEY_ROTATE_MS old (1.319, REQ-S-083), the same way as `rekey`: one that got
 * copied somewhere (a pasted `ps`, a transcript) stops working within a day. When is keyRotateDue's to say.
 */
function autoRotateKey() {
  if (!client) return
  if (!keyRotateDue({ now: Date.now(), keyAt: config.keyAt, oldUntil: config.oldKey?.until, linked: clientOldKey ? 'old' : 'current', rekey: clientRekey })) return
  rotateKey('하루가 지나 자동으로 바꿈', 'auto')
}

/** The key's state for the operator page: no key or key print, only when it changed and how the tabs follow it. */
const keyState = () => ({
  gen: config.keyGen ?? 1,
  latest: KEY_GEN,
  at: config.keyAt ?? null,
  oldUntil: config.oldKey && Date.now() < config.oldKey.until ? config.oldKey.until : null,
  next: (config.keyAt ?? 0) + KEY_ROTATE_MS,
  log: (config.keyLog ?? []).map((e) => ({ at: e.at, why: e.why, took: e.took ?? null, result: rekeyResult(e, Date.now(), OLD_KEY_MS) })),
  retired: (config.retiredKeys ?? []).length,
  linked: client ? (clientOldKey ? 'old' : 'current') : null,
  stale: stats.staleKey ?? null,
  reopen: stats.reopen ?? null,
})

/** When the link page was last opened again in each browser, for a tab that came back with a retired key. */
const reopened = new Map()
const REOPEN_MS = 10 * 60_000
/**
 * A tab came with a key this agent retired: its browser was closed while the key changed and cannot get the new one
 * by itself. The link page opens in that browser with the current key, on this Mac only (the key never goes through
 * the server), and every tab of that browser takes it from there. At most once per REOPEN_MS per browser, never
 * while a tab is linked (it already has the current key; another page would not help the stale tab, 1.330: one tab
 * that kept coming with a retired key opened the page every 10 minutes, a pile of tabs), and once per retired key.
 */
/**
 * The headless browser came with a retired key (it lost the new one): started again, it opens with the current key.
 * At most once per REOPEN_MS, so a request that only says bg=1 cannot keep restarting it.
 */
function restartBgForKey() {
  if (Date.now() - (reopened.get('headless') ?? 0) < REOPEN_MS) return
  reopened.set('headless', Date.now())
  log('info', 'link', '헤드리스 브라우저가 예전 키로 와서 새 키로 다시 띄움')
  bg.restarts = 0
  stopBackground()
  setTimeout(startBackground, 2000)
}
function reopenLink(ua, key) {
  const app = browserApp(ua)
  stats.staleKey = { at: Date.now(), app }
  if (!app || process.platform !== 'darwin' || !config.site) return
  const once = `${app} ${keyPrint(key)}`
  if (client || siteBlocked() || reopened.has(once) || Date.now() - (reopened.get(app) ?? 0) < REOPEN_MS) return
  reopened.set(app, Date.now())
  reopened.set(once, Date.now())
  execFile('open', ['-b', app, bridgeLink()], (err) => {
    stats.reopen = { at: Date.now(), app, ok: !err }
    log(err ? 'warn' : 'info', 'link', err ? `예전 키로 온 ${app} 에 연동 페이지를 다시 열지 못함` : `예전 키로 온 ${app} 에 연동 페이지를 새 키로 다시 엶`)
  })
}

// ---------- 디스크 관리 (REQ-F-801) ----------

const tilde = (p) => (p === HOME ? '~' : p.startsWith(`${HOME}/`) ? `~${p.slice(HOME.length)}` : p)
/** A path the page sent (`~/…` or absolute), inside the home folder, with its parent folders resolved. */
function diskPath(where) {
  const raw = String(where ?? '~')
  if (raw.includes('\0') || raw.length > 4096) throw new Error('경로가 올바르지 않아요')
  const abs = path.resolve(raw === '~' ? HOME : raw.startsWith('~/') ? path.join(HOME, raw.slice(2)) : raw)
  const home = fs.realpathSync(HOME)
  if (abs === HOME || abs === home) return home
  if (!fs.existsSync(path.dirname(abs))) throw new Error('그 폴더가 없어요')
  // The disk's own case, so `~/.CLAUDE` is the kept `~/.claude` and not another folder. The last name is not followed
  // (a link is moved as the link), only spelled the way the folder lists it.
  const parent = fs.realpathSync.native(path.dirname(abs))
  const base = path.basename(abs)
  let names = []
  try {
    names = fs.readdirSync(parent)
  } catch {}
  const spelled = names.includes(base) ? base : (names.filter((n) => n.toLowerCase() === base.toLowerCase()).length === 1 ? names.find((n) => n.toLowerCase() === base.toLowerCase()) : base)
  const real = path.join(parent, spelled)
  if (real !== home && !real.startsWith(`${home}/`)) throw new Error('홈 폴더 안만 볼 수 있어요')
  return real
}
/** How much a folder takes (du, one filesystem), or null when it could not be read in DISK_DU_MS. */
const DISK_DU_MS = 120_000
async function diskSize(p) {
  if (!fs.existsSync(p)) return null
  const r = await run('du', ['-skx', p], { timeout: DISK_DU_MS })
  return duBytes(r.out)
}
/** Runs `fn` over `list`, `n` at a time. */
async function inTurns(list, n, fn) {
  const out = new Array(list.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) {
      const i = next++
      out[i] = await fn(list[i], i)
    }
  }))
  return out
}
/** Empties a folder, leaving the folder. `writable`: make it writable first (Go's module cache is read-only). */
async function emptyDir(dir, writable) {
  if (!fs.existsSync(dir)) return
  if (writable) await run('chmod', ['-R', 'u+w', dir], { timeout: DISK_DU_MS })
  for (const e of fs.readdirSync(dir)) fs.rmSync(path.join(dir, e), { recursive: true, force: true })
}
// A linked folder (폴더 연결) is kept like the main config folder: the disk tidy-up never offers it, nor anything in it.
const keptDirs = () => [CLAUDE_DIR, STATE_DIR, AGENT_DIR, ...accounts.filter((a) => a.external).map((a) => a.dir)].map(realNative)
const sessionDirs = () => [...sessions.values()].map((s) => (s.cwd && fs.existsSync(s.cwd) ? fs.realpathSync(s.cwd) : s.cwd)).filter(Boolean)
/**
 * Every session with the folders it is in and whether its claude still runs (REQ-F-805): the one it started in and
 * the one it works in now, from its hooks or, for one that has not sent any since, the end of its transcript.
 */
function sessionPlaces() {
  const real = (d) => (fs.existsSync(d) ? fs.realpathSync(d) : d)
  return [...sessions].filter(([, s]) => s.cwd).map(([sid, s]) => {
    let here = s.here
    if (!here) {
      try {
        const f = s.transcript || path.join(projectDir(s.cwd, s.account ?? ''), `${s.conv || sid}.jsonl`)
        const fd = fs.openSync(f, 'r')
        const size = fs.fstatSync(fd).size
        const buf = Buffer.alloc(Math.min(size, 65_536))
        fs.readSync(fd, buf, 0, buf.length, size - buf.length)
        fs.closeSync(fd)
        here = lastCwd(buf.toString('utf8'))
      } catch {}
    }
    return { sid, dirs: [...new Set([s.cwd, here].filter(Boolean).map(real))], alive: s.alive !== false }
  })
}
const DISK_SCAN_MAX = 100

/**
 * The git repositories under the home folder (REQ-F-802): folders holding a `.git` folder, four levels down at most,
 * not inside dot folders, node_modules, ~/Library or a guarded folder, plus those of the open sessions. Not inside a
 * repository found (its worktrees come from git itself).
 */
async function findRepos(home) {
  const guarded = new Set(guardedDirs(home, process.platform))
  const found = new Set()
  let seen = 0
  const walk = (dir, depth) => {
    if (depth > 4 || seen > 20_000) return
    seen++
    let ents
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    if (ents.some((e) => e.name === '.git' && e.isDirectory())) return void found.add(dir)
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue
      const p = path.join(dir, e.name)
      if (guarded.has(p) || p === path.join(home, 'Library')) continue
      walk(p, depth + 1)
    }
  }
  walk(home, 0)
  for (const cwd of sessionDirs()) {
    const r = await git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    if (r.ok && r.out.endsWith('/.git')) found.add(path.dirname(r.out))
  }
  return [...found]
}
/** The branch a repository merges into: origin's HEAD, else origin/main · origin/master · main · master. */
async function baseRef(repo) {
  const r = await git(repo, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')
  if (r.ok && r.out) return r.out
  for (const ref of ['origin/main', 'origin/master', 'main', 'master']) if ((await git(repo, 'rev-parse', '--verify', '--quiet', ref)).ok) return ref
  return null
}
/** One repository's worktrees with whether each can go (worktreeWhy). `fetch`: bring the default branch up to date first. */
async function repoWorktrees(repo, fetch) {
  const list = await git(repo, 'worktree', 'list', '--porcelain')
  if (!list.ok) return []
  const wts = parseWorktrees(list.out)
  if (!wts.length) return []
  if (fetch) await run('git', [...GIT_SAFE, '-C', repo, 'fetch', '--quiet', 'origin'], { timeout: 30_000 })
  const base = await baseRef(repo)
  const places = sessionPlaces()
  return inTurns(wts, 4, async (w) => {
    const item = { repo: tilde(repo), path: tilde(w.path), branch: w.branch, base, size: null }
    if (w.prunable || !fs.existsSync(w.path)) return { ...item, gone: true, removable: true }
    // When it was last used, read before anything below: a plain `git status` rewrites the index and would make
    // every worktree look just used. Hence `--no-optional-locks` too.
    let touched = 0
    const gd = await git(w.path, 'rev-parse', '--path-format=absolute', '--git-dir')
    for (const f of ['index', 'HEAD', 'logs/HEAD']) {
      try {
        touched = Math.max(touched, fs.statSync(path.join(gd.out, f)).mtimeMs)
      } catch {}
    }
    const merged = !!base && !!w.head && (await git(repo, 'merge-base', '--is-ancestor', w.head, base)).ok
    const st = await run('git', [...GIT_SAFE, '--no-optional-locks', '-C', w.path, 'status', '--porcelain', '--untracked-files=normal'])
    const real = fs.realpathSync(w.path)
    // Only a session whose claude still runs holds a worktree: one that ended is listed, and told if it goes.
    const linked = worktreeSessions(real, places)
    const why = worktreeWhy({ merged, dirty: !st.ok || !!st.out, locked: w.locked, active: linked.some((x) => x.alive), touched, now: Date.now() })
    return { ...item, size: await diskSize(w.path), merged, removable: !why, sessions: linked, ...(why ? { why } : {}) }
  })
}

/**
 * Tells each session that worked in a worktree just removed (REQ-F-805): a line in its view now, and, kept with the
 * session, a note in its system prompt the next time it starts (sessionPrompt), in a folder made again for it.
 */
function worktreeGone(w, repo) {
  const abs = path.join(HOME, w.path.slice(2))
  for (const x of w.sessions ?? []) {
    const s = sessions.get(x.sid)
    if (!s) continue
    delete s.here
    s.worktreeGone = { path: w.path, repo: tilde(repo), ...(w.branch ? { branch: w.branch } : {}), ...(w.base ? { base: w.base } : {}), at: Date.now() }
    note(x.sid, `🧹 이 세션이 쓰던 worktree ${w.path.split('/').pop()} 는 머지돼서 디스크 관리에서 정리됐어요. 다시 열면 빈 폴더에서 이어지고, 세션에게도 그렇게 알려요.`, 'warn')
  }
  if (w.sessions?.length) saveSessions()
  log('info', 'disk', `정리한 worktree ${path.basename(abs)} 를 세션 ${w.sessions?.length ?? 0}개에 알림`)
}

/**
 * 공유 디스크 보기 (REQ-F-888): the shared path the server named with info, read by a child process with a time
 * limit (SHARED_PROBE_SCRIPT), so a network mount that stops answering never holds the agent. Only measures: nothing
 * on the shared disk is offered for removal. Linux tells a network mount by its statfs type, macOS by `mount`.
 */
async function sharedDisk(where) {
  if (typeof where !== 'string' || !where.startsWith('/') || where.length > 4096) return null
  const probe = await new Promise((resolve) => {
    let out = ''
    let done = false
    const finish = (v) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(v)
    }
    const child = spawn(process.execPath, ['-e', SHARED_PROBE_SCRIPT, where, HOME], { stdio: ['ignore', 'pipe', 'ignore'] })
    // A child held by a mount that does not answer may not end even when killed: the answer does not wait for it.
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {}
      child.unref()
      finish(null)
    }, SHARED_PROBE_MS)
    child.stdout.on('data', (b) => (out += b))
    child.on('error', () => finish(null))
    child.on('close', () => {
      try {
        finish(JSON.parse(out))
      } catch {
        finish(null)
      }
    })
  })
  let kind = null
  if (probe?.dir) {
    if (process.platform === 'linux') kind = fsTypeKind(probe.st?.type)
    else if (process.platform === 'darwin') {
      const m = await run('/sbin/mount', [], { timeout: 5000 })
      kind = m.ok ? macMountKind(m.out, probe.real ?? where) : null
    }
  }
  return sharedDiskOf(where, probe, kind)
}

async function diskOp(op, id, where, paths, shared) {
  const home = fs.realpathSync(HOME)
  if (op === 'info') {
    let disk = null
    try {
      disk = diskUse(fs.statfsSync(HOME))
    } catch {}
    const sharedNow = sharedDisk(shared).catch(() => null)
    const caches = await inTurns(diskCaches(home, process.platform, STATE_DIR), 4, async (c) => {
      const there = c.paths.filter((p) => fs.existsSync(p))
      if (!there.length) return null
      const sizes = await Promise.all(there.map(diskSize))
      return { id: c.id, title: c.title, where: there.map(tilde), size: sizes.every((x) => x == null) ? null : sizes.reduce((a, b) => a + (b ?? 0), 0), irreversible: !!c.irreversible }
    })
    const sh = await sharedNow
    return { disk, caches: caches.filter(Boolean), trash: tilde(trashDir(home, process.platform)), ...(sh ? { shared: sh } : {}) }
  }
  // The shared disk alone (REQ-F-888, 1.485): what the page shows as soon as it opens, without measuring the caches.
  if (op === 'shared') return sharedOnly(await sharedDisk(shared).catch(() => null))
  if (op === 'scan') {
    const dir = diskPath(where)
    if (!fs.statSync(dir).isDirectory()) throw new Error('폴더가 아니에요')
    const guarded = guardedDirs(home, process.platform)
    // diskPath resolves the parent folders only: the folder itself may be a link out of the home folder.
    const scanWhy = diskScanWhy(fs.realpathSync(dir), { home, platform: process.platform })
    if (scanWhy) throw new Error(scanWhy)
    const opts = { home, keep: keptDirs(), sessions: sessionDirs(), platform: process.platform }
    // A personal folder (REQ-F-887) is read only by child processes with a time limit: macOS may hold the read on a
    // permission prompt, which would stop the agent itself if it read the folder.
    if (personalDir(fs.realpathSync(dir), { home, platform: process.platform })) {
      const real = fs.realpathSync(dir)
      // macOS du refuses -a with -d (a usage error that listed nothing): find sizes each item under it instead.
      const [du, ls] = await Promise.all([run('/usr/bin/find', [real, '-mindepth', '1', '-maxdepth', '1', '-exec', 'du', '-skx', '{}', '+'], { timeout: 360_000 }), run('/bin/ls', ['-1AF', real], { timeout: 30_000 })])
      if (!du.out && !ls.out) throw new Error(/not permitted/i.test(du.err + ls.err) ? '이 기기의 에이전트에 이 폴더를 읽을 권한이 없어요(전체 디스크 접근 권한)' : '폴더를 읽지 못했어요(시간 초과)')
      const items = duItems(real, du.out, ls.out).map((it) => {
        const why = diskTrashable(path.join(dir, it.name), opts)
        return { ...it, path: tilde(path.join(dir, it.name)), trashable: !why, ...(why ? { why } : {}) }
      })
      items.sort((a, b) => (b.size ?? -1) - (a.size ?? -1))
      return { path: tilde(dir), parent: dir === home ? null : tilde(path.dirname(dir)), count: items.length, items: items.slice(0, DISK_SCAN_MAX), ...(/not permitted/i.test(du.err) ? { partial: true } : {}) }
    }
    const ents = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 5000)
    const personal = personalDirs(home, process.platform)
    const items = await inTurns(ents, 6, async (e) => {
      const p = path.join(dir, e.name)
      const item = { name: e.name, path: tilde(p), kind: e.isSymbolicLink() ? 'link' : e.isDirectory() ? 'dir' : 'file', size: null }
      const why = diskTrashable(p, opts)
      item.trashable = !why
      if (why) item.why = why
      try {
        if (item.kind !== 'dir') item.size = fs.lstatSync(p).blocks * 512
        else if (personal.includes(p)) (item.size = await diskSize(p)), (item.personal = true)
        else if (guarded.includes(p)) item.guarded = true
        else if (guarded.some((g) => g.startsWith(`${p}/`))) item.partial = true
        else item.size = await diskSize(p)
      } catch {}
      return item
    })
    items.sort((a, b) => (b.size ?? -1) - (a.size ?? -1))
    return { path: tilde(dir), parent: dir === home ? null : tilde(path.dirname(dir)), count: items.length, items: items.slice(0, DISK_SCAN_MAX) }
  }
  if (op === 'worktrees') {
    const repos = await findRepos(home)
    const lists = await inTurns(repos, 3, (r) => repoWorktrees(r, true))
    return { repos: repos.length, worktrees: lists.flat() }
  }
  // Removes the worktrees named, each judged again here: `git worktree remove` (never forced, so git itself refuses
  // one with changes), then its branch with `git branch -d` (only when merged), then `git worktree prune`.
  if (op === 'prune') {
    const want = new Set((Array.isArray(paths) ? paths : []).filter((x) => typeof x === 'string').slice(0, 200))
    if (!want.size) throw new Error('정리할 worktree 가 없어요')
    const repos = await findRepos(home)
    const results = []
    for (const repo of repos) {
      const wts = (await repoWorktrees(repo, false)).filter((w) => want.has(w.path))
      if (!wts.length) continue
      for (const w of wts) {
        if (!w.removable) {
          results.push({ path: w.path, ok: false, error: w.why })
          continue
        }
        const abs = path.join(home, w.path.slice(2))
        const r = w.gone ? { ok: true } : await git(repo, 'worktree', 'remove', abs)
        if (r.ok && w.branch) await git(repo, 'branch', '-d', w.branch)
        if (r.ok) worktreeGone(w, repo)
        results.push({ path: w.path, ok: r.ok, freed: r.ok ? (w.size ?? 0) : 0, ...(r.ok ? {} : { error: r.err.slice(0, 300) }) })
      }
      await git(repo, 'worktree', 'prune')
    }
    for (const x of want) if (!results.some((r) => r.path === x)) results.push({ path: x, ok: false, error: '그 worktree 를 찾지 못했어요' })
    const freed = results.reduce((a, r) => a + (r.freed ?? 0), 0)
    log('info', 'disk', `머지된 worktree ${results.filter((r) => r.ok).length}개 정리: ${(freed / 1e9).toFixed(2)}GB`)
    return { results, freed }
  }
  if (op === 'clean') {
    const c = diskCaches(home, process.platform, STATE_DIR).find((x) => x.id === id)
    if (!c) throw new Error('모르는 항목이에요')
    const size = async () => (await Promise.all(c.paths.map(diskSize))).reduce((a, b) => a + (b ?? 0), 0)
    const before = await size()
    for (const p of c.paths) {
      try {
        await emptyDir(p, c.how === 'readonly')
      } catch (e) {
        if (e.code === 'EPERM' || e.code === 'EACCES') throw new Error(`${c.title} 을 비울 권한이 없어요${c.how === 'trash' && process.platform === 'darwin' ? '(시스템 설정 → 개인정보 보호 → 전체 디스크 접근 권한에 node 를 더해 주세요)' : ''}`)
        throw e
      }
    }
    const after = await size()
    const freed = Math.max(0, before - after)
    log('info', 'disk', `${c.title} 비움: ${(freed / 1e9).toFixed(2)}GB`)
    return { id: c.id, freed, size: after }
  }
  if (op === 'trash') {
    const real = diskPath(where)
    try {
      fs.lstatSync(real)
    } catch {
      throw new Error('그 항목이 없어요')
    }
    const why = diskTrashable(real, { home, keep: keptDirs(), sessions: sessionDirs(), platform: process.platform })
    if (why) throw new Error(why)
    const r = await moveToTrash(real)
    log('info', 'disk', `휴지통으로 옮김(${real.length}자, ${((r.size ?? 0) / 1e9).toFixed(2)}GB)`)
    return r
  }
  // 깊게 찾기 (REQ-F-885): measuring only. What it finds is cleared by clones · docker below, or trash (ignored folders).
  if (op === 'probe') {
    let used = null
    try {
      const s = fs.statfsSync(HOME)
      used = (s.blocks - s.bfree) * s.bsize
    } catch {}
    const roots = [HOME, ...(process.platform === 'darwin' ? ['/Applications', '/Library', '/opt/homebrew', '/usr/local'] : ['/opt', '/usr/local'])].filter((p) => fs.existsSync(p))
    const measured = await inTurns(roots, 3, async (p) => ({ path: tilde(p), size: await deepSize(p) }))
    const known = measured.reduce((a, m) => a + (m.size ?? 0), 0)
    const cl = await clonesNow()
    const clones = []
    for (const c of cl.list) {
      let g = clones.find((x) => x.app === c.app)
      if (!g) clones.push((g = { app: c.app, count: 0, inUse: 0, removable: 0, oldest: c.mtimeMs, newest: c.mtimeMs }))
      g.count++
      if (c.why === '실행 중인 앱이 쓰는 중') g.inUse++
      if (!c.why) g.removable++
      g.oldest = Math.min(g.oldest, c.mtimeMs)
      g.newest = Math.max(g.newest, c.mtimeMs)
    }
    return { disk: (() => { try { return diskUse(fs.statfsSync(HOME)) } catch { return null } })(), gap: { used, measured, unexplained: used == null ? null : Math.max(0, used - known) }, clones, docker: await dockerNow(), ignored: await ignoredNow(home), hidden: await hiddenNow(home, cl) }
  }
  // Removes the clones of one app (id: its folder under X) that no running app has open and that are over an hour old.
  if (op === 'clones') {
    if (!CLONE_DIR_RE.test(String(id ?? ''))) throw new Error('모르는 항목이에요')
    const cl = await clonesNow()
    if (!cl.x) throw new Error('이 기기에는 앱 복제본 폴더가 없어요')
    if (!cl.checked) throw new Error('어느 앱이 복제본을 쓰는지 확인하지 못해 지우지 않았어요')
    const before = freeBytes()
    let removed = 0
    let kept = 0
    for (const c of cl.list.filter((x) => x.app === id)) {
      if (c.why) {
        kept++
        continue
      }
      // removeClone checks the real paths again right before removing: a link swapped in since the listing is kept.
      try {
        if (removeClone(cl.x, c.app, c.name)) removed++
        else kept++
      } catch {
        kept++
      }
    }
    const after = freeBytes()
    const freed = before != null && after != null ? Math.max(0, after - before) : null
    log('info', 'disk', `앱 복제본 ${removed}개 지움(남김 ${kept}): ${((freed ?? 0) / 1e9).toFixed(2)}GB`)
    return { id, removed, kept, freed }
  }
  // Docker's leftovers: failed containers with nothing mounted, images no container uses, then the VM disk trimmed
  // (colima) so the Mac gets the space back. Volumes are never touched.
  if (op === 'docker') {
    const d = binOf('docker')
    if (!d) throw new Error('이 기기에 docker 가 없어요')
    const now1 = await dockerNow()
    if (now1?.error) throw new Error(`docker 에 닿지 못했어요: ${now1.error}`)
    const before = freeBytes()
    let containers = 0
    for (const c of now1.leftovers) if ((await run(d, ['rm', c.id], { timeout: 120_000, env: binEnv(d) })).ok) containers++
    const pr = await run(d, ['image', 'prune', '-af'], { timeout: 600_000, env: binEnv(d) })
    let trimmed = null
    const col = process.platform === 'darwin' ? binOf('colima') : null
    if (col && (await run(col, ['status'], { timeout: 60_000, env: binEnv(col) })).ok) trimmed = (await run(col, ['ssh', '--', 'sudo', 'fstrim', '-a'], { timeout: 600_000, env: binEnv(col) })).ok
    const after = freeBytes()
    const freed = before != null && after != null ? Math.max(0, after - before) : null
    log('info', 'disk', `docker 정리: 컨테이너 ${containers}개, 이미지 정리 ${pr.ok ? '됨' : '실패'}, fstrim ${trimmed == null ? '없음' : trimmed ? '됨' : '실패'}: ${((freed ?? 0) / 1e9).toFixed(2)}GB`)
    return { containers, images: pr.ok ? (pr.out.split('\n').pop() ?? '') : `실패: ${pr.err.slice(0, 200)}`, trimmed, freed }
  }
  throw new Error('모르는 동작이에요')
}

// ---------- 깊게 찾기 (REQ-F-885) ----------

const freeBytes = () => {
  try {
    const s = fs.statfsSync(HOME)
    return s.bavail * s.bsize
  } catch {
    return null
  }
}
/** A big folder (the home folder itself) may take minutes: du with a longer limit than diskSize. */
async function deepSize(p) {
  const r = await run('du', ['-skx', p], { timeout: 300_000 })
  return duBytes(r.out)
}
/** A tool where the package managers put it: the agent's PATH (launchd) may not have /opt/homebrew/bin. */
const binOf = (name) => ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].map((d) => path.join(d, name)).find((p) => fs.existsSync(p)) ?? null
const binEnv = (bin) => ({ PATH: `${path.dirname(bin)}:/usr/bin:/bin:/usr/sbin:/sbin` })
/**
 * The app clones under the per-user X folder (macOS only), each judged by cloneWhy. `checked`: lsof answered, so
 * which clones are open is known; without it nothing is removed.
 */
async function clonesNow() {
  if (process.platform !== 'darwin') return { x: null, list: [], checked: false }
  const t = await run('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'])
  if (!t.ok || !t.out) return { x: null, list: [], checked: false }
  let x
  try {
    // lsof names files by their real path (/private/var/…), not /var/….
    x = fs.realpathSync(userXDir(t.out))
  } catch {
    return { x: null, list: [], checked: false }
  }
  const lsof = await run('/usr/sbin/lsof', ['-n', '-F', 'n'], { timeout: 90_000 })
  const open = openClones(lsof.out, x)
  const now = Date.now()
  // cloneEntries leaves out an app folder or clone that is a link or leads out of X: never listed, never removed.
  const list = cloneEntries(x).map((c) => {
    const why = cloneWhy({ inUse: open.has(`${c.app}/${c.name}`), mtimeMs: c.mtimeMs, now })
    return { ...c, ...(why ? { why } : {}) }
  })
  return { x, list, checked: !!lsof.out }
}
/** Docker as it stands: the leftovers dockerLeftovers picks, `docker system df`, and colima's VM disk. Null without docker. */
async function dockerNow() {
  const d = binOf('docker')
  if (!d) return null
  const ps = await run(d, ['ps', '-a', '--size', '--format', '{{json .}}'], { timeout: 120_000, env: binEnv(d) })
  if (!ps.ok) return { error: ps.err.slice(0, 200) }
  const df = await run(d, ['system', 'df', '--format', '{{json .}}'], { timeout: 120_000, env: binEnv(d) })
  const types = df.out
    .split('\n')
    .map((l) => {
      try {
        const t = JSON.parse(l)
        return { type: String(t.Type ?? ''), total: String(t.TotalCount ?? ''), active: String(t.Active ?? ''), size: String(t.Size ?? ''), reclaimable: String(t.Reclaimable ?? '') }
      } catch {
        return null
      }
    })
    .filter(Boolean)
  const disks = path.join(HOME, '.colima', '_lima', '_disks')
  let vm = []
  try {
    vm = await inTurns(fs.readdirSync(disks), 2, async (n) => ({ path: tilde(path.join(disks, n)), size: await diskSize(path.join(disks, n)) }))
  } catch {}
  return { leftovers: dockerLeftovers(ps.out), df: types, vm }
}
/**
 * Where df counts space the measured folders do not show (REQ-F-887): the APFS volumes (System, Preboot, VM, …), local
 * snapshots, the per-user temporary folder (app clones, caches), Docker Desktop's disk file, and the personal folders
 * (sizes only here). Each is read by a child process with a time limit; what cannot be read is null.
 */
async function hiddenNow(home, cl) {
  if (process.platform !== 'darwin') return null
  const sz = async (p) => (fs.existsSync(p) ? duBytes((await run('du', ['-skx', p], { timeout: 300_000 })).out) : null)
  const list = await run('/bin/sh', ['-c', '/usr/sbin/diskutil apfs list -plist | /usr/bin/plutil -convert json -o - -'], { timeout: 60_000 })
  let volumes = null
  try {
    volumes = apfsVolumes(JSON.parse(list.out))
  } catch {}
  const snaps = await run('/usr/bin/tmutil', ['listlocalsnapshots', '/'], { timeout: 60_000 })
  const temp = cl?.x ? path.dirname(cl.x) : null
  const clones = cl?.x ? await inTurns([...new Set(cl.list.map((c) => c.app))], 2, async (app) => ({ app, size: await sz(path.join(cl.x, app)) })) : []
  const raw = path.join(home, 'Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw')
  const st = await run('/usr/bin/stat', ['-f', '%b %z', raw], { timeout: 30_000 })
  const [blocks, logical] = st.out.split(' ').map(Number)
  const personal = await inTurns(personalDirs(home, 'darwin'), 2, async (p) => ({ path: tilde(p), size: await sz(p) }))
  return {
    volumes,
    snapshots: snaps.ok ? snapshotCount(snaps.out) : null,
    temp: temp ? { path: temp, size: await sz(temp) } : null,
    clones,
    dockerDesktop: st.ok && Number.isFinite(blocks) ? { path: tilde(raw), size: blocks * 512, max: logical } : null,
    personal,
  }
}
/** Folders git ignores in the repositories under home, 200 MB and up, biggest first (30), each with whether trash takes it. */
async function ignoredNow(home) {
  const repos = await findRepos(home)
  const opts = { home, keep: keptDirs(), sessions: sessionDirs(), platform: process.platform }
  const found = (await inTurns(repos, 3, async (repo) => {
    const r = await git(repo, 'ls-files', '-o', '-i', '--exclude-standard', '--directory')
    const dirs = ignoredDirs(r.out, 50).map((rel) => path.join(repo, rel))
    return inTurns(dirs, 4, async (p) => {
      const size = await diskSize(p)
      if (!(size >= 200e6)) return null
      const why = diskTrashable(p, opts)
      return { repo: tilde(repo), path: tilde(p), size, deps: path.basename(p) === 'node_modules', trashable: !why, ...(why ? { why } : {}) }
    })
  })).flat().filter(Boolean)
  return found.sort((a, b) => b.size - a.size).slice(0, 30)
}

/** Moves a file or folder to this Mac's Trash (never deletes): `~/.Trash`, or the freedesktop Trash with its note. */
async function moveToTrash(real) {
  const home = fs.realpathSync(HOME)
  const st = fs.lstatSync(real)
  const size = st.isDirectory() && !st.isSymbolicLink() ? await diskSize(real) : st.blocks * 512
  const bin = trashDir(home, process.platform)
  fs.mkdirSync(bin, { recursive: true })
  let to = path.join(bin, path.basename(real))
  if (fs.existsSync(to)) to = `${to} ${new Date().toISOString().replace(/[:.]/g, '-')}`
  fs.renameSync(real, to)
  // The freedesktop Trash wants a note of where each item came from, so a file manager can put it back.
  if (process.platform !== 'darwin') {
    const info = path.join(path.dirname(bin), 'info')
    fs.mkdirSync(info, { recursive: true })
    fs.writeFileSync(path.join(info, `${path.basename(to)}.trashinfo`), `[Trash Info]\nPath=${encodeURI(real)}\nDeletionDate=${new Date().toISOString().slice(0, 19)}\n`)
  }
  return { to: tilde(to), size }
}

// ---------- 세션 정리 (REQ-F-835~838) ----------
// Every hour the agent asks the server for the policy and what only the server knows (locks, auto-response, who
// waits on whom, the last input it took), works out which sessions sat idle, which folders and transcripts nobody
// uses, does only the automatic steps (stop a claude after a notice, move a clean old folder to the Trash) and
// reports the rest for the disk page. The judgements are guard.mjs's (idleStopWhy, restAct, folderTidyWhy, …).

const madeDirsPath = path.join(STATE_DIR, 'made-dirs.json')
/** sid → the folder `new` made for a delegated session and the base it is under (real paths), until it closes. */
function rememberMadeDir(sid, dir, base) {
  try {
    const rec = { dir: fs.realpathSync(dir), base: fs.realpathSync(base), at: Date.now() }
    const all = readJson(madeDirsPath, {})
    all[sid] = rec
    // Kept small: the oldest go first.
    const keys = Object.keys(all).sort((a, b) => (all[a]?.at ?? 0) - (all[b]?.at ?? 0))
    for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete all[k]
    writeJson(madeDirsPath, all)
  } catch (e) {
    log('warn', 'new', `만든 폴더를 기록하지 못함: ${e.message}`, sid)
  }
}
function forgetMadeDir(sid) {
  const all = readJson(madeDirsPath, {})
  if (!all || !(sid in all)) return
  delete all[sid]
  writeJson(madeDirsPath, all)
}
/** Deletes the folder recorded for sid when every check passes; the server hears either way. Never the transcript. */
function dropMadeDir(sid, cwd, asked) {
  const rec = readJson(madeDirsPath, {})?.[sid]
  let why = madeDirWhy(rec, cwd, HOME)
  if (!why && path.resolve(String(asked)) !== rec.dir) why = '서버가 말한 폴더가 기록과 달라요'
  if (!why) {
    try {
      fs.rmSync(rec.dir, { recursive: true, force: true })
    } catch (e) {
      why = `지우지 못했어요: ${e.code || e.message}`
    }
  }
  forgetMadeDir(sid)
  if (why) log('warn', 'close', `맡긴 세션 폴더를 남김: ${why}`, sid)
  else log('info', 'close', `맡긴 세션 폴더를 지움: ${rec.dir}`, sid)
  emit({ t: 'dirdrop', sid, ok: !why, why, dir: rec?.dir ?? '' })
}

const endedPath = path.join(STATE_DIR, 'tidy-ended.json')
/** Folders of sessions this agent closed, newest first: after the server forgets a session its folder is still known. */
function rememberEnded(cwd) {
  if (!cwd) return
  const list = readJson(endedPath, []).filter((x) => x?.cwd && x.cwd !== cwd)
  writeJson(endedPath, [{ cwd, at: Date.now() }, ...list].slice(0, 500))
}

/** Marks in tidy-ended.json the folders of the server's ended favourites; returns every folder so marked. */
function keepEndedFavorites(ended) {
  const list = readJson(endedPath, [])
  if (!Array.isArray(list)) return []
  let changed = false
  for (const e of ended) {
    if (!e?.favorite || typeof e.cwd !== 'string' || !e.cwd) continue
    const x = list.find((y) => y?.cwd === e.cwd)
    if (x && !x.favorite) x.favorite = changed = true
    else if (!x) list.unshift({ cwd: e.cwd, at: Number(e.closedAt) || Date.now(), favorite: (changed = true) })
  }
  if (changed) writeJson(endedPath, list.slice(0, 500))
  return list.filter((x) => x?.favorite && x.cwd).map((x) => x.cwd)
}

/** Reads a file backwards in 4 MiB pieces until `find` answers for the text read so far (whole lines only). */
function scanBack(file, finds) {
  const fd = fs.openSync(file, 'r')
  const out = finds.map(() => null)
  try {
    let pos = fs.fstatSync(fd).size
    let rest = ''
    let read = 0
    while (pos > 0 && out.some((x) => x == null) && read < 64 * 1024 * 1024) {
      const n = Math.min(4 * 1024 * 1024, pos)
      pos -= n
      read += n
      const buf = Buffer.alloc(n)
      fs.readSync(fd, buf, 0, n, pos)
      const text = buf.toString('utf8') + rest
      const cut = pos > 0 ? text.indexOf('\n') : -1
      rest = cut >= 0 ? text.slice(0, cut) : ''
      const whole = cut >= 0 ? text.slice(cut + 1) : text
      finds.forEach((f, i) => {
        if (out[i] == null) out[i] = f(whole)
      })
    }
  } finally {
    fs.closeSync(fd)
  }
  return out
}
/** A transcript's last human line and last assistant line, kept while the file has the same size and time. */
const lineCache = new Map()
function transcriptTimes(file) {
  let st
  try {
    st = fs.statSync(file)
  } catch {
    return { human: null, turn: null }
  }
  const key = `${st.size}:${st.mtimeMs}`
  const hit = lineCache.get(file)
  if (hit?.key === key) return hit
  let human = null
  let turn = null
  try {
    ;[human, turn] = scanBack(file, [lastHumanLine, lastTurnLine])
  } catch {}
  const v = { key, human, turn }
  lineCache.set(file, v)
  return v
}

/** What idleStopWhy needs about one session, from this agent, the server's holds and its transcript. */
function idleFacts(sid, s, hold = {}) {
  const t = transcriptTimes(transcriptPath(s, sid))
  const launched = Number(s.launchedAt) || null
  const humanAt = Math.max(Number(hold.humanAt) || 0, t.human ?? 0)
  return {
    alive: s.alive !== false,
    lastHumanAt: humanAt || launched || Date.now(),
    from: humanAt ? (t.human && t.human >= (Number(hold.humanAt) || 0) ? 'transcript' : 'server') : 'launch',
    lastTurnAt: s.turnEndAt ?? t.turn ?? null,
    noticeAt: s.tidyNoticeAt ?? null,
    favorite: !!hold.favorite,
    keepAlive: !!hold.keepAlive,
    locked: !!hold.locked,
    reportAuto: !!hold.reportAuto,
    delegate: !!hold.delegate,
    resting: !!hold.resting,
    turn: !!s.turn,
    waiting: !!(s.wait || s.card?.open),
    changing: !!(s.starting || s.launching || s.reviving || s.refreshing || s.lightforking),
  }
}

/** Stops a session's claude and leaves the session (REQ-F-835 rule 5): a message to it opens it again where it was. */
async function sleepSession(sid, s, days, rest = false) {
  s.alive = false
  s.tidyStoppedAt = Date.now()
  delete s.tidyNoticeAt
  await tmux('kill-session', '-t', `=${s.tmux}`)
  if (s.card?.open) foldCard(sid, s, '세션이 끝남')
  s.turn = null
  s.running = new Map()
  s.wait = null
  setPreview(sid, s, '')
  saveSessions()
  // Put to rest by hand (REQ-F-501, 1.396) says so; the tidy's own stop says the days.
  note(sid, rest ? restStoppedText : tidyStoppedText(days))
  log('info', 'tidy', rest ? '휴면으로 두어 claude 를 내림' : `사람 입력이 ${days}일 없어 claude 를 내림`, sid)
  publish(sid, s)
}

const realOr = (p) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return p
  }
}
const insideOf = (p, dir) => p === dir || p.startsWith(`${dir}/`)
const expandTilde = (p) => (p === '~' ? HOME : String(p).startsWith('~/') ? path.join(HOME, String(p).slice(2)) : String(p))

/** A folder's newest change and the git repositories (and worktrees) in it, walking at most 20,000 entries. */
async function folderFacts(dir) {
  let lastAt = 0
  let seen = 0
  const gits = []
  const walk = (d, depth) => {
    if (seen > 20_000 || depth > 12) return
    let ents
    try {
      ents = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of ents) {
      if (++seen > 20_000) return
      const p = path.join(d, e.name)
      if (e.name === '.git') {
        gits.push({ dir: d, worktree: !e.isDirectory() })
        continue
      }
      try {
        lastAt = Math.max(lastAt, fs.lstatSync(p).mtimeMs)
      } catch {}
      if (e.isDirectory() && !e.isSymbolicLink()) walk(p, depth + 1)
    }
  }
  try {
    lastAt = fs.statSync(dir).mtimeMs
  } catch {}
  walk(dir, 0)
  // Not walked to the end: nothing says it is old.
  if (seen > 20_000) lastAt = Date.now()
  const repos = await inTurns(gits, 3, async (g) => {
    if (g.worktree) return { worktree: true }
    const st = await run('git', [...GIT_SAFE, '--no-optional-locks', '-C', g.dir, 'status', '--porcelain'])
    const un = await git(g.dir, 'log', '--branches', '--not', '--remotes', '--oneline')
    const stash = await git(g.dir, 'stash', 'list')
    const lines = (r) => (r.ok && r.out ? r.out.split('\n').length : 0)
    // A repository git cannot read is kept, as if it had changes.
    return { dirty: !st.ok || !!st.out, unpushed: lines(un), stash: lines(stash) }
  })
  return { lastAt, repos }
}

/** The folders no open session uses, each judged (REQ-F-837 rules 1~4). */
async function tidyFolders(policy, roots, ended, now) {
  const home = fs.realpathSync(HOME)
  const used = sessionPlaces().flatMap((x) => x.dirs)
  // An ended favourite keeps its folder out of the tidy as an open session does (REQ-F-837 rule 1, REQ-F-782 rule 6),
  // also after the server forgets it (7 days): its mark is kept in tidy-ended.json until another session ends there.
  const favorites = keepEndedFavorites(Array.isArray(ended) ? ended : []).map((c) => realOr(expandTilde(c)))
  const inUse = (p) => folderHeld(p, used) || folderHeld(p, favorites)
  const rootList = (Array.isArray(roots) && roots.length ? roots : ['~/bridge/works']).map((r) => realOr(expandTilde(r)))
  const endedAt = new Map()
  for (const e of [...(Array.isArray(ended) ? ended : []), ...readJson(endedPath, [])]) {
    const c = realOr(expandTilde(e?.cwd ?? ''))
    const at = Number(e?.closedAt ?? e?.at) || 0
    if (c && at > (endedAt.get(c) ?? 0)) endedAt.set(c, at)
  }
  const cands = new Map()
  for (const root of rootList) {
    let groups = []
    try {
      groups = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())
    } catch {
      continue
    }
    for (const g of groups) {
      let names = []
      try {
        names = fs.readdirSync(path.join(root, g.name), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink())
      } catch {
        continue
      }
      for (const n of names) cands.set(path.join(root, g.name, n.name), 'works')
    }
  }
  for (const c of endedAt.keys()) if (!cands.has(c) && fs.existsSync(c) && !rootList.some((r) => insideOf(c, r))) cands.set(c, 'ended')
  const opts = () => ({ home, keep: keptDirs(), sessions: sessionDirs(), platform: process.platform })
  const list = []
  for (const [dir, kind] of cands) {
    if (inUse(dir)) continue
    const trashWhy = diskTrashable(dir, opts())
    // What could never go (the home folder's own children, secrets…) is not offered either.
    if (trashWhy && kind === 'ended') continue
    list.push({ dir, kind, trashWhy })
  }
  const judged = await inTurns(list, 3, async (x) => {
    const facts = await folderFacts(x.dir)
    const v = folderTidyWhy({ kind: x.kind, trashWhy: x.trashWhy, repos: facts.repos, lastAt: facts.lastAt, endedAt: endedAt.get(x.dir) ?? null }, now, policy)
    return { dir: x.dir, path: tilde(x.dir), kind: x.kind, size: await diskSize(x.dir), lastAt: facts.lastAt, auto: v.auto, why: v.why, trashable: !x.trashWhy }
  })
  return judged.sort((a, b) => (b.size ?? 0) - (a.size ?? 0))
}

/** Every transcript folder bridge may tidy: the main Claude account's and each added one's, never a linked folder's. */
const transcriptRoots = () => [...new Set([projectsOf(''), ...accounts.filter((a) => !a.external).map((a) => projectsOf(a.id))])].filter((d) => fs.existsSync(d))

/** Big old transcripts no open session uses (REQ-F-837 rule 5), biggest first, 50 at most. */
function tidyTranscripts(policy, now) {
  const p = tidyPolicyOf(policy)
  const open = new Set([...sessions].flatMap(([sid, s]) => [s.conv, sid]).filter(Boolean))
  const out = []
  for (const root of transcriptRoots()) {
    let dirs = []
    try {
      dirs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())
    } catch {
      continue
    }
    for (const d of dirs) {
      let files = []
      try {
        files = fs.readdirSync(path.join(root, d.name)).filter((f) => f.endsWith('.jsonl'))
      } catch {
        continue
      }
      for (const f of files) {
        const file = path.join(root, d.name, f)
        let st
        try {
          st = fs.statSync(file)
        } catch {
          continue
        }
        if (st.size < p.transcriptMB * 1024 * 1024) continue
        const conv = f.slice(0, -6)
        let lastAt = null
        try {
          ;[lastAt] = scanBack(file, [lastAnyLine])
        } catch {}
        const t = { size: st.size, lastAt: lastAt ?? st.mtimeMs, open: open.has(conv) }
        const why = transcriptTidyWhy(t, now, policy)
        if (why) out.push({ path: tilde(file), conv, size: st.size, lastAt: t.lastAt, why })
      }
    }
  }
  return out.sort((a, b) => b.size - a.size).slice(0, 50)
}

/** Which transcript a page may move: `<projects>/<folder>/<uuid>.jsonl` of a conversation no open session has. */
function transcriptTrashWhy(file) {
  const real = realOr(file)
  const root = transcriptRoots().map(realOr).find((r) => path.dirname(path.dirname(real)) === r)
  if (!root || !/^[0-9a-f-]{36}\.jsonl$/.test(path.basename(real))) return '대화 기록 파일이 아니에요'
  const conv = path.basename(real).slice(0, -6)
  if ([...sessions].some(([sid, s]) => s.conv === conv || sid === conv)) return '열린 세션의 대화예요'
  return null
}

let tidyBusy = false
let tidyLastAt = 0
/**
 * One run (REQ-F-838): judge, act on what is automatic, report. `run` is what the server sent (IF-263 tidyRun).
 * In the suggest mode nothing is touched; the report says what would have been done.
 */
async function tidyBatch(run) {
  const policy = tidyPolicyOf(run?.policy)
  const holds = run?.holds && typeof run.holds === 'object' ? run.holds : {}
  const now = Date.now()
  const auto = policy.mode === 'auto'
  const done = { noticed: [], stopped: [], trashed: [], failed: [] }
  const would = { stop: 0, trash: 0, bytes: 0 }
  const rows = []
  if (policy.mode !== 'off') {
    for (const [sid, s] of sessions) {
      if (s.closed) continue
      const f = idleFacts(sid, s, holds[sid])
      const idleDays = Math.floor((now - f.lastHumanAt) / DAY_MS)
      const v = idleStopWhy(f, now, policy)
      const r = restAct(f, now, policy)
      let act = v.act
      // Held for good (a favourite, or pinned): a notice already given is void, so letting go later starts afresh
      // with a new notice a day ahead instead of a stop due at once (REQ-F-835 rule 7).
      if ((f.favorite || f.keepAlive) && s.tidyNoticeAt) {
        delete s.tidyNoticeAt
        saveSessions()
      }
      if (act === 'notice') {
        s.tidyNoticeAt = now
        saveSessions()
        note(sid, tidyNoticeText(idleDays, v.stopAt), 'warn')
        done.noticed.push(sid)
      } else if (act === 'stop') {
        // Judged again on what is true this moment: a turn may have started or a message come in since.
        const again = idleStopWhy(idleFacts(sid, s, holds[sid]), Date.now(), policy)
        if (again.act === 'stop') {
          try {
            await sleepSession(sid, s, idleDays)
            done.stopped.push({ sid, idleDays })
          } catch (e) {
            done.failed.push({ what: sid, error: String(e.message).slice(0, 200) })
          }
        } else act = again.act
      } else if (act === 'suggest') would.stop++
      // A session is listed once it is near its stop, or held there, or due a rest or a close.
      if (act || v.why || r.rest || r.close) {
        rows.push({ sid, alive: f.alive, lastHumanAt: f.lastHumanAt, from: f.from, idleDays, act, why: v.why, stopAt: v.stopAt, rest: r.rest, close: r.close })
      } else if (s.tidyNoticeAt && s.tidyNoticeAt < f.lastHumanAt) {
        // Input came after the notice: it is over.
        delete s.tidyNoticeAt
        saveSessions()
      }
    }
  }
  let folders = []
  let transcripts = []
  if (policy.mode !== 'off') {
    try {
      folders = await tidyFolders(policy, run?.roots, run?.ended, now)
    } catch (e) {
      done.failed.push({ what: 'folders', error: String(e.message).slice(0, 200) })
    }
    for (const f of folders.filter((x) => x.auto)) {
      if (!auto) {
        would.trash++
        would.bytes += f.size ?? 0
        continue
      }
      if (done.trashed.length >= 50) break
      // Looked at again just before: a session may have opened in it since the walk.
      const used = sessionPlaces().flatMap((x) => x.dirs)
      const why = folderHeld(f.dir, used) ? '열린 세션이 쓰는 중' : diskTrashable(f.dir, { home: fs.realpathSync(HOME), keep: keptDirs(), sessions: sessionDirs(), platform: process.platform })
      if (why) {
        f.auto = false
        f.why = why
        continue
      }
      try {
        const r = await moveToTrash(f.dir)
        done.trashed.push({ path: f.path, size: r.size ?? f.size ?? 0 })
        f.gone = true
      } catch (e) {
        done.failed.push({ what: f.path, error: String(e.message).slice(0, 200) })
      }
    }
    try {
      transcripts = tidyTranscripts(policy, now)
    } catch (e) {
      done.failed.push({ what: 'transcripts', error: String(e.message).slice(0, 200) })
    }
  }
  const d = new Date(now)
  const local = { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, hour: d.getHours() }
  const report = {
    at: now,
    local,
    mode: policy.mode,
    platform: process.platform,
    sessions: rows,
    folders: folders.filter((f) => !f.gone).slice(0, 200).map(({ dir, ...f }) => f),
    transcripts,
    done,
    would,
  }
  log('info', 'tidy', `정리(${policy.mode}): 세션 후보 ${rows.length} · 예고 ${done.noticed.length} · 내림 ${done.stopped.length} · 폴더 제안 ${report.folders.length} · 휴지통 ${done.trashed.length} · 대화 기록 제안 ${transcripts.length}${auto ? '' : ` · 자동이었다면 세션 ${would.stop}·폴더 ${would.trash}`}`)
  return report
}

/** Runs one batch unless one is running; the report goes back as `reply` says. */
async function tidyOnce(run, reply) {
  if (tidyBusy) return reply(null, '정리를 계산하는 중이에요. 잠시 뒤에 다시 해 주세요')
  tidyBusy = true
  tidyLastAt = Date.now()
  try {
    reply(await tidyBatch(run))
  } catch (e) {
    log('error', 'tidy', `정리 실패: ${e.message}`)
    reply(null, String(e.message).slice(0, 300))
  } finally {
    tidyBusy = false
  }
}

/**
 * Folders that are never thrown away: the home folder, anything above it, and where Claude and this agent keep their
 * own files. A folder on an external or network disk (outerMount) goes to that disk's own Trash, never the disk's top
 * two levels (the disk itself and, say, the shared folder's parent). Returns the real path and the Trash it goes to.
 */
function trashable(dir, sid) {
  const f = path.resolve(dir)
  const real = fs.existsSync(f) && fs.statSync(f).isDirectory() ? fs.realpathSync(f) : null
  const home = fs.realpathSync(HOME)
  if (!real) throw new Error('폴더가 없어요')
  let bin = path.join(home, '.Trash')
  if (!real.startsWith(`${home}/`)) {
    const top = real === home ? null : outerMount(real, { home, platform: process.platform })
    if (!top) throw new Error('홈 폴더나 외장 디스크 밖이라서 버릴 수 없어요')
    if (path.relative(top, real).split(path.sep).length < 3) throw new Error('외장 디스크 맨 위 두 단계 폴더는 버릴 수 없어요')
    bin = outerTrashDir(top, process.platform, process.getuid?.() ?? 0)
    const binTop = path.dirname(bin)
    if (real === binTop || real.startsWith(`${binTop}/`)) throw new Error('이미 휴지통 안에 있어요')
  } else if (path.dirname(real) === home) throw new Error('홈 바로 아래 폴더는 버릴 수 없어요')
  if (real === bin || real.startsWith(`${bin}/`)) throw new Error('이미 휴지통 안에 있어요')
  // What the agent and Claude Code themselves live in, wherever that is.
  for (const keep of [CLAUDE_DIR, STATE_DIR, AGENT_DIR].map((d) => (fs.existsSync(d) ? fs.realpathSync(d) : d))) {
    if (real === keep || keep.startsWith(`${real}/`)) throw new Error('기본 세션 폴더는 버릴 수 없어요')
  }
  for (const [id, o] of sessions) {
    if (id !== sid && o.cwd && !o.closed && path.resolve(o.cwd) === f) throw new Error('다른 살아 있는 세션이 쓰는 폴더라 버릴 수 없어요')
    if (id !== sid && o.cwd && !o.closed && path.resolve(o.cwd).startsWith(`${f}/`)) throw new Error('다른 살아 있는 세션의 작업 폴더가 들어 있어 버릴 수 없어요')
  }
  return { real, bin }
}

// ---------- health ----------

/** What the server needs to tell whether this agent is well: tools, load, link, and each session's sync position. */
async function health() {
  // Problems are re-checked every minute so a fix shows up by itself; a healthy Mac only every ten.
  if (Date.now() - checkedAt > (checks.some((c) => c.level !== 'ok') ? 60_000 : 600_000)) await runChecks()
  const list = []
  for (const [sid, s] of sessions) {
    let size = null
    try {
      size = fs.statSync(transcriptPath(s, sid)).size
    } catch {}
    list.push({ id: sid, cwd: s.cwd, tmux: s.tmux, mux: muxOf(s), alive: s.alive ?? null, phase: phaseOf(s), hooks: !!s.hooks, held: s.held?.length ?? 0, lines: s.lineNo ?? 0, offset: s.offset ?? 0, transcriptBytes: size, folderAt: s.folderAt || null, autoPush: s.autoPush !== false, pushError: Object.values(s.pushError ?? {}).filter(Boolean)[0] ?? null })
  }
  emit({
    t: 'health',
    version: VERSION,
    uptime: Date.now() - STARTED,
    tools: stats.tools,
    checks,
    checkedAt,
    keepAwake: !!keepAwake,
    background: backgroundState(),
    features: await features(),
    voice: voiceStatus({ dir: whisperDir(), local: whisper }),
    repairs: repairs.slice(0, 30),
    compactWindow: compactWindowOf(config.compactWindow),
    // When this Mac takes a new agent and the one waiting for that, if any (REQ-F-832).
    update: { ...updatePolicyOf(config.update), off: !!noAutoUpdate, busy: sessionsWorking(), pending: pendingUpdate ? { build: pendingUpdate.build, at: pendingUpdate.at, now: !!pendingUpdate.now } : null },
    // 정비 재부팅 (REQ-F-884): the policy, the facts (read every few minutes at most) and what would stop it now.
    reboot: await rebootHealth(),
    awake: { idle: !!config.keepAwake, idleActive: !!keepAwake, lid: !!config.keepLidAwake, lidActive, lidReady: await lidReady(), kind: config.kind },
    load: os.loadavg()[0],
    memFree: os.freemem(),
    memTotal: os.totalmem(),
    sys: await sysUse(),
    rss: process.memoryUsage().rss,
    sent: stats.sent,
    commands: stats.commands,
    lastCommand: stats.lastCommand,
    lastError: stats.lastError,
    lastTail: stats.lastTail,
    pageConnectedAt: stats.pageConnectedAt,
    pageConnects: stats.pageConnects,
    keyState: keyState(),
    pendingLogs: pendingLogs.length,
    sessions: list,
  })
}
setInterval(() => anyWelcomed() && health().catch((e) => log('error', 'health', e.message)), HEALTH_MS)
// 세션 정리 (REQ-F-838): ten minutes after the agent starts, then every hour, it asks the server for a batch (tidyAsk →
// tidyRun). A server that does not know it just never answers.
const tidyStartAt = Date.now()
setInterval(() => {
  if (!anyWelcomed() || tidyBusy) return
  if (tidyLastAt ? Date.now() - tidyLastAt < TIDY_MS : Date.now() - tidyStartAt < TIDY_FIRST_MS) return
  tidyLastAt = Date.now()
  emit({ t: 'tidyAsk' })
}, 60_000).unref()

/** The last `os.cpus()` reading, so each health report says how busy the CPU was since the one before. */
let cpuPrev = os.cpus()
/** This machine's CPU, memory and disk in use (1.322, REQ-F-800), for the site's host page and the operator page. */
async function sysUse() {
  const cur = os.cpus()
  const cpu = cpuBusy(cpuPrev, cur)
  cpuPrev = cur
  let memUsed = null
  if (process.platform === 'darwin') memUsed = macMemUsed((await run('/usr/bin/vm_stat', [])).out)
  else if (process.platform === 'linux') memUsed = linuxMemUsed(readPlain('/proc/meminfo', 64_000) ?? '')
  let disk = null
  try {
    disk = diskUse(fs.statfsSync(HOME))
  } catch {}
  return { cpu, cores: cur.length, memUsed: memUsed ?? os.totalmem() - os.freemem(), memTotal: os.totalmem(), disk, battery: await batteryUse() }
}

/** The last `ioreg` battery reading and when: wear changes over weeks, so it is read again only every 10 minutes. */
let ioregBattery = { at: 0, text: '' }
/** This machine's battery (REQ-F-806): charge, power, time left and wear; null when it cannot be read. */
async function batteryUse() {
  try {
    if (process.platform === 'darwin') {
      const pmset = (await run('/usr/bin/pmset', ['-g', 'batt'])).out
      if (/InternalBattery/.test(pmset) && Date.now() - ioregBattery.at > 600_000) ioregBattery = { at: Date.now(), text: (await run('/usr/sbin/ioreg', ['-rn', 'AppleSmartBattery'])).out }
      return macBattery(pmset, ioregBattery.text)
    }
    if (process.platform === 'linux') {
      const root = '/sys/class/power_supply'
      const files = ['type', 'present', 'online', 'capacity', 'status', 'cycle_count', 'energy_now', 'energy_full', 'energy_full_design', 'power_now', 'charge_now', 'charge_full', 'charge_full_design', 'current_now']
      const supplies = (fs.existsSync(root) ? fs.readdirSync(root) : []).map((name) => Object.fromEntries(files.map((f) => [f, readPlain(path.join(root, name, f), 4096)]).filter(([, v]) => v != null)))
      return linuxBattery(supplies)
    }
  } catch {}
  return null
}

// ---------- TestFlight (REQ-F-781) ----------

/** What scripts/testflight.sh last wrote on a Mac that uploads the iOS app: only its one line, overwritten each run. */
const TESTFLIGHT_RESULT = path.join(STATE_DIR, 'testflight', 'result')
/** `YYYY-MM-DD HH:MM:SS 올림 <sha7> build <N>` (local time) as { build, at }; a failed run's line is not one. */
function testflightUpload(text) {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d) 올림 [0-9a-f]{7,40} build (\d+)\s*$/m.exec(String(text))
  if (!m) return null
  const at = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime()
  return Number.isFinite(at) ? { build: Number(m[7]), at } : null
}
let testflightSent = ''
/** Told at each welcome (sent = '') and whenever the file says something new; the server keeps it only from an operator. */
function reportTestflight() {
  let v = null
  try {
    v = testflightUpload(fs.readFileSync(TESTFLIGHT_RESULT, 'utf8'))
  } catch {}
  const key = v ? `${v.build}@${v.at}` : ''
  if (!v || key === testflightSent) return
  testflightSent = key
  emit({ t: 'testflight', ...v })
}
setInterval(() => anyWelcomed() && reportTestflight(), 60_000)

// ---------- checks ----------

/** Run `claude` as a plain command: a Claude Code session that started this agent must not leak into it. */
const claudeEnv = () => {
  const env = { ...process.env }
  delete env.CLAUDECODE
  return env
}
const runClaudeOnce = (argv, env = {}) => new Promise((resolve) => execFile(CLAUDE_BIN, argv, { timeout: 20_000, env: { ...claudeEnv(), ...env }, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, code: err?.code, out: String(stdout).trim(), err: String(stderr).trim() || (err ? String(err.message) : '') })))
/**
 * Claude Code's model catalog: the answer to `initialize` from a print-mode session that is given no prompt, so
 * nothing is sent to a model. Ended as soon as the answer is read (30 s at most).
 */
function claudeModels() {
  return new Promise((resolve) => {
    const child = spawn(CLAUDE_BIN, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd: HOME, env: claudeEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
    let buf = ''
    let done = false
    const finish = (r) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        child.stdin.end()
        child.kill('SIGTERM')
      } catch {}
      resolve(r)
    }
    const timer = setTimeout(() => finish({ ok: false, error: '30초 안에 모델 목록을 주지 않았습니다' }), 30_000)
    child.on('error', (e) => finish({ ok: false, error: `claude 를 실행하지 못했습니다: ${e.message}` }))
    child.on('exit', () => finish({ ok: false, error: '모델 목록을 주기 전에 claude 가 끝났습니다' }))
    child.stdin.on('error', () => {})
    child.stdout.on('data', (d) => {
      buf += d
      for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        let j
        try {
          j = JSON.parse(line)
        } catch {
          continue
        }
        if (j.type !== 'control_response' || j.response?.request_id !== 'models') continue
        const r = j.response.response ?? {}
        if (j.response.subtype !== 'success' || !Array.isArray(r.models)) return finish({ ok: false, error: j.response.error || '모델 목록이 비어 있습니다' })
        const text = (v, n) => String(v ?? '').slice(0, n)
        return finish({ ok: true, version: text(r.claude_code_version, 40), models: r.models.slice(0, 60).map((m) => ({ value: text(m.value, 80), resolved: text(m.resolvedModel ?? m.value, 80), name: text(m.displayName ?? m.value, 80), description: text(m.description, 200) })) })
      }
    })
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } })}\n`)
  })
}
/** Claude Code replaces its own binary when it updates: a "not found" in that instant is retried once. */
async function runClaude(argv, env) {
  const r = await runClaudeOnce(argv, env)
  if (r.ok || r.code !== 'ENOENT') return r
  await sleep(1500)
  return runClaudeOnce(argv, env)
}

// ---------- Claude accounts: sign-in and status ----------

/** The environment that points claude at an account's config folder. The main one keeps what the agent has. */
const accountEnvOf = (id) => (id ? { CLAUDE_CONFIG_DIR: accountDir(id) } : process.env.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: CLAUDE_DIR } : {})

/** Every account as the page shows it: its name, its sign-in, and how many of this Mac's sessions use it. */
function accountList() {
  const used = (id) => [...sessions.values()].filter((s) => (s.account ?? '') === id).length
  // A linked folder says where it is, except while this Mac seals what it sends (REQ-S-095): no new plain field then.
  const linked = (a) => (a.external ? { external: true, missing: !fs.existsSync(a.dir), ...(siteSeals() ? {} : { dir: tilde(a.dir) }) } : {})
  return [{ id: '', name: config.mainAccountName || '기본 계정', main: true }, ...accounts.map((a) => ({ id: a.id, name: a.name, main: false, ...linked(a) }))].map((a) => ({ ...a, ...(accountAuth.get(a.id) ?? { loggedIn: null }), sessions: used(a.id), signingIn: logins.has(a.id), ...(lastLogins.has(a.id) ? { renewedAt: lastLogins.get(a.id).at, sameAccount: lastLogins.get(a.id).same } : {}) }))
}
/** Whether the login keychain has an item of that name. The secret itself is not read, so nothing is asked. */
const hasKeychainItem = async (service) => process.platform === 'darwin' && (await run('security', ['find-generic-password', '-s', service], { timeout: 10_000 })).ok
/** Asks each account (or one) who is signed in, then tells the server. */
async function refreshAccounts(only) {
  for (const a of [{ id: '' }, ...accounts]) {
    if (only !== undefined && a.id !== only) continue
    // A linked folder is only read: `claude auth status` writes migrations, a lock and backups into its folder.
    if (a.external) accountAuth.set(a.id, await linkedAuth(a.dir, hasKeychainItem))
    else accountAuth.set(a.id, authOf((await runClaude(['auth', 'status', '--json'], accountEnvOf(a.id))).out))
  }
  emit({ t: 'accounts', accounts: accountList() })
}
/** How long before a sign-in ends (loginExpiresAt) the Mac's check warns: 7 days. */
const LOGIN_WARN_MS = 7 * 86_400_000
/** Read again every 6 hours, so each sign-in's end date (loginExpiresAt) and the server's warning stay current. */
const ACCOUNT_REFRESH_MS = 6 * 3600_000
setInterval(() => {
  if (!doctorOnly) refreshAccounts().catch((e) => log('warn', 'account', `계정 상태를 읽지 못함: ${e.message}`))
}, ACCOUNT_REFRESH_MS).unref?.()

const loginTmux = (id) => `cb-login-${config.hostId.slice(0, 4)}-${id || 'main'}`
/** The last lines of a sign-in screen, masked (maskLogin): no address, code, e-mail address or token. */
const loginTail = (screen, code) => maskLogin(screen, code).split('\n').filter((l) => l.trim() && l.trim() !== '***').slice(-4).join(' / ') || '출력 없음'
/** The config file that names an account's signed-in address (oauthAccount): the main one's, or the folder's own. */
const accountConfigOf = (id) => (id ? path.join(accountDir(id), '.claude.json') : MAIN_CONFIG)
/** Closes a sign-in's terminal and forgets it. */
async function endLogin(id) {
  const l = logins.get(id)
  if (l?.timer) clearTimeout(l.timer)
  logins.delete(id)
  await tmux('kill-session', '-t', `=${loginTmux(id)}`)
}

/**
 * Starts `claude auth login --claudeai` for an account in a terminal of its own and returns the sign-in address it
 * prints. The person opens it on any device, signs in, and pastes the code they are shown back on the page
 * (finishLogin). BROWSER points at a command that does nothing, so no browser opens on the Mac itself. Starting
 * again closes the last one first: its address no longer works, and only the new one is shown. It waits
 * LOGIN_WAIT_S (30 minutes) for the code, then the terminal is closed. Nothing in the settings is changed.
 */
async function startLogin(id) {
  const name = loginTmux(id)
  // A code being checked in that terminal now (finishLogin): a new one would take its name and be closed with it.
  if (logins.get(id)?.finishing) throw new Error('붙여 넣은 코드를 확인하는 중이에요. 끝난 뒤 다시 해 주세요')
  await endLogin(id)
  const mux = newMux()
  placeTerminal(name, mux)
  const env = Object.entries({ ...accountEnvOf(id), BROWSER: '/usr/bin/true' }).flatMap(([k, v]) => ['-e', `${k}=${v}`])
  const before = accountHashOf(accountConfigOf(id))
  const r = await tmux('new-session', '-d', '-s', name, '-x', '200', '-y', '50', ...env, loginCommand(CLAUDE_BIN, ttyPrefix(mux), shq))
  if (!r.ok) throw new Error(`${mux}: ${r.err}`)
  let screen = ''
  for (let i = 0; i < 40; i++) {
    await sleep(500)
    // -J joins the address that the terminal wrapped onto several lines.
    screen = await tmuxRaw('capture-pane', '-p', '-J', '-t', `=${name}:`)
    const url = loginUrlOf(screen)
    if (url) {
      const at = Date.now()
      // The agent's own limit as well, for a Mac without perl (loginCommand): the same 30 minutes.
      const timer = setTimeout(() => {
        if (logins.get(id)?.at !== at) return
        log('info', 'account', `Claude 로그인 ${Math.round(LOGIN_WAIT_S / 60)}분 동안 코드가 오지 않아 로그인 창을 닫음: ${id || '기본'}`)
        endLogin(id).then(() => emit({ t: 'accounts', accounts: accountList() }))
      }, LOGIN_WAIT_S * 1000)
      timer.unref?.()
      logins.set(id, { name, at, before, timer })
      return url
    }
    if (loginResult(screen).code !== null) break
  }
  await tmux('kill-session', '-t', `=${name}`)
  throw new Error(`로그인 주소를 받지 못했어요: ${loginTail(screen)}`)
}
/**
 * Types the code from the sign-in page (`<code>#<state>`, pasted whole) into the waiting `claude auth login` and
 * presses Enter, waits for it to end, and reads the sign-in again. It worked when claude ended with 0 and said
 * "Login successful" (or, said in other words, `auth status` reads signed in). Returns whether the account is the
 * one signed in before (sameAccountOf), or null when there was none before.
 */
async function finishLogin(id, code) {
  const l = logins.get(id)
  if (!l) throw new Error('로그인을 먼저 시작해 주세요')
  if (l.finishing) throw new Error('붙여 넣은 코드를 확인하는 중이에요')
  // From here the 30-minute timer no longer closes it: a code sent just before the end is checked to its end.
  l.finishing = true
  clearTimeout(l.timer)
  const typed = await tmux('send-keys', '-t', `=${l.name}:`, '-l', code.trim())
  if (!typed.ok) {
    await endLogin(id)
    throw new Error(`로그인 창이 닫혔어요(${Math.round(LOGIN_WAIT_S / 60)}분이 지났을 수 있어요). 로그인을 다시 시작해 주세요`)
  }
  await sleep(300)
  await tmux('send-keys', '-t', `=${l.name}:`, 'Enter')
  let screen = ''
  for (let i = 0; i < 60; i++) {
    await sleep(500)
    screen = await tmuxRaw('capture-pane', '-p', '-J', '-t', `=${l.name}:`)
    if (loginResult(screen).code !== null) break
  }
  const end = loginResult(screen)
  await endLogin(id)
  await refreshAccounts(id)
  const signedIn = accountAuth.get(id)?.loggedIn === true
  if (end.code !== 0 || !(end.said || signedIn)) throw new Error(`로그인하지 못했어요${end.code ? ` (종료 코드 ${end.code})` : end.code === null ? ' (30초 안에 끝나지 않음)' : ''}: ${loginTail(screen, code)}`)
  if (!signedIn) throw new Error('로그인은 끝났지만 claude auth status 가 로그인으로 읽히지 않아요. 잠시 뒤 다시 확인해 주세요')
  const same = sameAccountOf(l.before, accountHashOf(accountConfigOf(id)))
  lastLogins.set(id, { at: Date.now(), same })
  emit({ t: 'accounts', accounts: accountList() })
  return same
}

/**
 * Everything that has to be true on this Mac for sessions to work, each with what to do when it is not.
 * `blocks` checks stop a session from starting; the rest are warnings.
 * @type {Array<{ id: string, level: 'ok'|'warn'|'fail', title: string, detail: string, fix?: string, blocks?: boolean }>}
 */
let checks = []
let checkedAt = 0

async function runChecks() {
  const out = []
  const add = (id, level, title, detail, fix, blocks) => out.push({ id, level, title, detail, ...(level !== 'ok' && fix ? { fix } : {}), ...(blocks ? { blocks: true } : {}) })

  const startedAt = Date.now()
  // zeropty is where new sessions run (REQ-F-794); tmux is what they fall back to, and where older sessions stay.
  zeroptyReady = zeroptyInstalled(ZP)
  const zv = zeroptyReady ? await run(ZP.bin, ['-V']) : null
  stats.tools.zeropty = zv?.ok ? ZEROPTY.version : null
  const keepTmux = config.mux === 'tmux'
  if (!ZEROPTY) add('zeropty', 'warn', 'zeropty', `이 시스템(${process.platform}-${process.arch})용 zeropty 는 아직 없습니다. 세션은 tmux 로 엽니다`)
  else if (zv?.ok) add('zeropty', 'ok', 'zeropty', `${ZEROPTY.version}${keepTmux ? ' (이 기기는 tmux 로 고정: --mux tmux)' : ''}`)
  else if (!needsZeropty({ force: config.mux, sessions: sessions.values() })) add('zeropty', 'ok', 'zeropty', '이 기기는 tmux 로 고정: zeropty 를 받지 않습니다 (--mux auto 로 풀기)')
  else add('zeropty', 'warn', 'zeropty', zeroptyReady ? `${ZEROPTY.version} 가 실행되지 않습니다. 새 세션은 tmux 로 엽니다` : `${ZEROPTY.version} 를 아직 받지 못했습니다. 새 세션은 tmux 로 엽니다 (에이전트가 다시 받아 봅니다)`)
  const tm = await run('tmux', ['-V'])
  stats.tools.tmux = tm.ok ? tm.out : null
  const tmuxFix = IS_MAC ? 'brew install tmux' : 'sudo apt install tmux'
  if (tm.ok) add('tmux', 'ok', 'tmux', tm.out)
  else if (zv?.ok && !keepTmux) add('tmux', 'warn', 'tmux', '설치돼 있지 않습니다. 세션은 zeropty 에서 돌고, tmux 는 zeropty 가 안 될 때의 대비입니다', tmuxFix)
  else add('tmux', 'fail', 'tmux', '설치돼 있지 않습니다. zeropty 가 없거나 tmux 로 고정해 세션은 tmux 안에서 돕니다', tmuxFix, true)

  const gt = await run('git', ['--version'])
  stats.tools.git = gt.ok ? gt.out : null
  if (gt.ok) add('git', 'ok', 'git', gt.out)
  else add('git', 'warn', 'git', /xcode-select|xcrun|developer tools/i.test(gt.err) ? 'Xcode 명령줄 도구가 설치돼 있지 않아 git 을 쓸 수 없습니다. 브랜치·커밋 싱크와 자동 push 가 빠집니다' : '설치돼 있지 않습니다. 브랜치·커밋 싱크와 자동 push 가 빠집니다', IS_MAC ? 'xcode-select --install' : 'sudo apt install git')

  const cv = await runClaude(['--version'])
  stats.tools.claude = cv.ok ? cv.out.split('\n')[0].slice(0, 60) : null
  // Started by `start` from cron or Raycast: their short PATH, when no terminal run saved a longer one, hides the tools.
  const unseen = [...(!tm.ok && (keepTmux || !zv?.ok) ? ['tmux'] : []), ...(!cv.ok ? ['claude'] : [])]
  if (detached && unseen.length) add('start-path', 'warn', '`start` 의 PATH', `${unseen.join('·')} 를 찾지 못했습니다. ${config.launchEnv ? '터미널에서 마지막으로 실행했을 때 저장한 PATH 에도 없습니다' : '터미널에서 실행한 적이 없어 부른 쪽(cron·Raycast)의 PATH 를 씁니다'}`, `터미널에서 node ${SELF} 를 한 번 실행해 PATH 를 저장한 뒤 다시 start`)
  if (!cv.ok) add('claude', 'fail', 'claude', `실행할 수 없습니다 (${cv.err.split('\n')[0].slice(0, 120)})`, 'curl -fsSL https://claude.ai/install.sh | bash', true)
  else {
    add('claude', 'ok', 'claude', stats.tools.claude)
    const help = await runClaude(['--help'])
    if (help.ok && !(help.out.includes('--session-id') && help.out.includes('--resume'))) add('claude-version', 'fail', 'claude 버전', '이 버전에는 --session-id 또는 --resume 이 없어 세션을 시작하거나 옮길 수 없습니다', 'claude update', true)
    const auth = await runClaude(['auth', 'status'])
    let info = null
    try {
      info = JSON.parse(auth.out)
    } catch {}
    if (info?.projectsDirectory) projectsDir = info.projectsDirectory
    // Within 7 days of its end (loginExpiresAt) a sign-in is a warning: sessions and what runs on them stop with it.
    const exp = authOf(auth.out).expiresAt
    const left = exp ? exp - Date.now() : null
    const until = exp ? new Date(exp).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) : ''
    if (info?.loggedIn === true && left !== null && left < LOGIN_WARN_MS) add('claude-login', 'warn', 'claude 로그인', left <= 0 ? `로그인이 끝났습니다 (${until})` : `로그인이 ${until}에 끝납니다 (${Math.ceil(left / 86_400_000)}일 남음)`, '기기 화면의 "로그인 갱신" 으로 다시 로그인')
    else if (info?.loggedIn === true) add('claude-login', 'ok', 'claude 로그인', `로그인됨 (${info.authMethod ?? '확인됨'})${until ? ` · ${until}까지` : ''}`)
    else if (info?.loggedIn === false) add('claude-login', 'fail', 'claude 로그인', '로그인돼 있지 않습니다. 세션을 열면 로그인 화면에서 멈춥니다', '이 기기의 터미널에서 claude 를 실행하고 /login', true)
    else add('claude-login', 'warn', 'claude 로그인', '로그인 상태를 확인하지 못했습니다 (이 버전은 `claude auth status` 가 없을 수 있음)', '이 기기의 터미널에서 claude 를 한 번 실행해 로그인돼 있는지 확인')
  }

  for (const [id, title, dir] of [['state-dir', '에이전트 폴더', STATE_DIR], ['claude-dir', 'claude 기록 폴더', projectsDir]]) {
    try {
      if (!doctorOnly) fs.mkdirSync(dir, { recursive: true })
      else if (!fs.existsSync(dir)) {
        add(id, 'ok', title, `${dir} (아직 없음, 처음 켤 때 만들어짐)`)
        continue
      }
      fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK)
      add(id, 'ok', title, dir)
    } catch (e) {
      add(id, 'fail', title, `${dir} 에 쓸 수 없습니다 (${e.code})`, `chmod u+rwx ${shq(dir)}`, true)
    }
  }

  try {
    const st = fs.statfsSync(HOME)
    const free = st.bavail * st.bsize
    const gb = `${(free / 1e9).toFixed(1)}GB 남음`
    free < 1e9 ? add('disk', 'fail', '디스크', `${gb}. 대화 기록을 쓰지 못할 수 있습니다`, '디스크 공간을 1GB 이상 비워 주세요') : free < 5e9 ? add('disk', 'warn', '디스크', gb, '디스크 공간이 얼마 남지 않았습니다') : add('disk', 'ok', '디스크', gb)
  } catch {}

  if (process.platform === 'darwin') {
    const pm = await run('/usr/bin/pmset', ['-g'])
    const sleepMin = Number(/^\s*sleep\s+(\d+)/m.exec(pm.out)?.[1] ?? 0)
    if (config.keepAwake) add('sleep', keepAwake ? 'ok' : 'warn', '잠자기', keepAwake ? '에이전트가 켜져 있는 동안 잠들지 않게 막는 중 (화면은 꺼질 수 있음)' : 'caffeinate 를 실행하지 못했습니다')
    else if (sleepMin > 0) add('sleep', 'warn', '잠자기', `이 맥은 ${sleepMin}분 동안 쓰지 않으면 잠듭니다. 잠들면 연결이 끊기고 세션이 멈춥니다`, '사이트의 기기 화면에서 "잠자기 막기" 를 켜면 에이전트가 켜진 동안 잠들지 않습니다 (맥북은 "덮개를 닫아도 켜 두기" 도 켜야 합니다)')
    else add('sleep', 'ok', '잠자기', '자동으로 잠들지 않게 설정돼 있음')

    const chrome = ['/Applications/Google Chrome.app', path.join(HOME, 'Applications/Google Chrome.app')].some((p) => fs.existsSync(p))
    chrome ? add('browser', 'ok', '브라우저', 'Chrome 있음') : add('browser', 'warn', '브라우저', 'Chrome 이 없습니다. Safari 는 연동 페이지가 이 맥의 에이전트(127.0.0.1)에 붙는 것을 막을 수 있습니다', 'Chrome 을 설치하고 연동 링크를 Chrome 에서 열기')
  }

  // agent.json hooks: a wrong entry is skipped, said here; a command that cannot run is said too.
  {
    const { out, bad } = hookList(config.hooks, expandHome)
    const missing = Object.values(out).flat().filter((run) => {
      try {
        fs.accessSync(run, fs.constants.X_OK)
        return false
      } catch {
        return true
      }
    })
    if (bad.length || missing.length) add('hooks', 'warn', '훅', [...bad, ...missing.map((r) => `실행할 수 없는 명령: ${r}`)].join(' · '), 'agent.json 의 hooks 를 고치기')
    else if (Object.keys(out).length) add('hooks', 'ok', '훅', Object.entries(out).map(([n, r]) => `${n} ${r.length}개`).join(', '))
  }
  // supervisor none: this Mac is meant to have no service (an outside supervisor calls `start`), but one is there.
  if (config.supervisor === 'none' && fs.existsSync(SERVICE_FILE) && serviceCmd !== 'install') add('supervisor', 'warn', '서비스', 'agent.json 의 supervisor 가 none 인데 백그라운드 서비스가 설치돼 있습니다', `node ${SELF} service uninstall`)
  if (process.platform === 'darwin') {
    if (asService || serviceCmd === 'install') add('service', 'ok', '실행 방식', '백그라운드 서비스 (로그인하면 자동으로 켜짐)')
    else if (detached) add('service', 'ok', '실행 방식', '`start` 로 실행 (터미널 없이)')
    else if (doctorOnly) add('service', 'ok', '실행 방식', fs.existsSync(PLIST) ? '백그라운드 서비스가 설치돼 있음' : '백그라운드 서비스가 설치돼 있지 않음')
    else add('service', 'warn', '실행 방식', '터미널에서 실행 중입니다. 이 터미널을 닫으면 에이전트가 꺼집니다', `node ${SELF} service install 로 설치하면 터미널 없이 로그인할 때 자동으로 켜집니다`)
  }

  if (IS_LINUX) {
    // A user's systemd services end with the user's last login and wait for a login after a reboot, unless lingering.
    const linger = lingerOn()
    if (asService || serviceCmd === 'install' || (doctorOnly && fs.existsSync(UNIT))) {
      if (linger === false) add('service', 'warn', '실행 방식', '백그라운드 서비스(systemd --user) · 로그아웃하면 멈추고, 재부팅 뒤에는 로그인해야 켜집니다', LINGER_FIX)
      else add('service', 'ok', '실행 방식', `백그라운드 서비스(systemd --user)${linger ? ' · 부팅하면 켜짐' : ''}`)
    } else if (detached) add('service', 'ok', '실행 방식', '`start` 로 실행 (터미널 없이)')
    else if (doctorOnly) add('service', 'ok', '실행 방식', '백그라운드 서비스가 설치돼 있지 않음')
    else add('service', 'warn', '실행 방식', '터미널에서 실행 중입니다. 이 터미널을 닫으면 에이전트가 꺼집니다', `node ${SELF} service install`)
    // No browser tab on a server: the headless one (헤드리스 연동 모드) is what links it.
    CHROME_BIN ? add('browser', 'ok', '브라우저', `${path.basename(CHROME_BIN)} 있음 (헤드리스 연동 모드에 씀)`) : add('browser', 'warn', '브라우저', 'Chrome·Chromium 이 없습니다. 화면 없이 연동하려면 헤드리스 연동 모드에 필요합니다', CHROME_FIX)
  }

  // Say it once when something breaks and once when it is fixed, not on every round.
  const before = new Map(checks.map((c) => [c.id, c]))
  for (const c of out) {
    const was = before.get(c.id)?.level
    if (c.level !== 'ok' && was !== c.level) log(c.level === 'fail' ? 'error' : 'warn', 'check', `${c.title}: ${c.detail}${c.fix ? ` → ${c.fix}` : ''}`)
    if (c.level === 'ok' && was && was !== 'ok') log('info', 'check', `해결됨 — ${c.title}: ${c.detail}`)
  }
  checks = out
  checkedAt = zeroptyAt >= startedAt ? 0 : Date.now()
  return out
}

/** Refuse to start a session with a message that says what to fix, instead of a spawn error. */
async function requireReady() {
  const blocking = (await runChecks()).filter((c) => c.blocks && c.level === 'fail')
  if (blocking.length) throw new Error(`이 맥에서 먼저 해결할 것이 있습니다 — ${blocking.map((c) => `${c.title}: ${c.detail}${c.fix ? ` (해결: ${c.fix})` : ''}`).join(' / ')}`)
}

function printChecks() {
  console.log('점검:')
  for (const c of checks) console.log(`  ${c.level === 'ok' ? '✓' : c.level === 'warn' ? '!' : '✗'} ${c.title}: ${c.detail}${c.fix ? `\n      → ${c.fix}` : ''}`)
}

// ---------- staying awake ----------
// Two switches, set from the site per host (and kept in agent.json):
// - keepAwake: no idle sleep while the agent runs (caffeinate -i). The display may still turn off.
// - keepLidAwake: no sleep when a MacBook's lid is closed (pmset disablesleep 1), the display turned off when it closes
//   (watchLid). That needs root: a sudoers rule
//   that allows exactly "pmset -a disablesleep 0|1" is set up once from a terminal (`agent.mjs awake setup`).
//   Whatever the agent turned on it turns off when it stops, and on start if it is no longer wanted.
let keepAwake = null
const SUDOERS = '/etc/sudoers.d/claude-bridge-pmset'
const pmsetSleep = (on) => run('/usr/bin/sudo', ['-n', '/usr/bin/pmset', '-a', 'disablesleep', on ? '1' : '0'])
/** Whether this agent may switch lid sleep without a password (the sudoers rule is in place). */
async function lidReady() {
  if (process.platform !== 'darwin') return false
  return (await run('/usr/bin/sudo', ['-n', '-l', '/usr/bin/pmset', '-a', 'disablesleep', '1'])).ok
}
let lidActive = false
async function applyAwake() {
  if (process.platform !== 'darwin' || doctorOnly) return
  if (config.keepAwake && !keepAwake) {
    keepAwake = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' })
    keepAwake.on('error', () => (keepAwake = null))
    keepAwake.on('exit', () => (keepAwake = null))
  } else if (!config.keepAwake && keepAwake) {
    keepAwake.kill()
    keepAwake = null
  }
  const wantLid = !!config.keepLidAwake
  if (wantLid !== lidActive || (!wantLid && config.lidApplied)) {
    if (wantLid && !(await lidReady())) return log('warn', 'awake', '덮개를 닫아도 켜 두려면 터미널에서 한 번 설정해야 합니다: node ~/.claude-bridge/agent.mjs awake setup')
    const r = await pmsetSleep(wantLid)
    if (!r.ok) return log('error', 'awake', `덮개 닫힘 잠자기를 ${wantLid ? '막지' : '되돌리지'} 못함: ${r.err}`)
    lidActive = wantLid
    config.lidApplied = wantLid
    writeJson(configPath, config)
    log('info', 'awake', wantLid ? '덮개를 닫아도 잠들지 않게 함' : '덮개를 닫으면 잠들게 되돌림')
  }
}
/** What was turned on for the lid is turned off when the agent stops: a closed MacBook must not stay awake for nothing. */
function releaseLid() {
  if (!keepBrowser) stopBackground()
  if (!lidActive) return
  try {
    execFileSync('/usr/bin/sudo', ['-n', '/usr/bin/pmset', '-a', 'disablesleep', '0'], { stdio: 'ignore', timeout: 5000 })
    config.lidApplied = false
    writeJson(configPath, config)
  } catch {}
  lidActive = false
}
/**
 * With lid sleep turned off (disablesleep 1), closing a MacBook's lid no longer sleeps the Mac, and macOS also
 * leaves the built-in display lit behind the closed lid: it heats up and burns battery for nothing. So while
 * the lid is kept awake, the agent looks at the lid every few seconds and, once it is closed, sleeps the display
 * only (pmset displaysleepnow, no root needed) — again every minute it stays closed, in case something woke it.
 */
const LID_MS = 3_000
let lidClosed = false
let lidDimmedAt = 0
async function watchLid() {
  if (!lidActive) return void (lidClosed = false)
  const r = await run('/usr/sbin/ioreg', ['-r', '-k', 'AppleClamshellState', '-d', '1'], { timeout: 5_000 })
  const closed = /"AppleClamshellState"\s*=\s*Yes/.test(r.out)
  if (closed && (!lidClosed || Date.now() - lidDimmedAt > 60_000)) {
    const s = await run('/usr/bin/pmset', ['displaysleepnow'], { timeout: 5_000 })
    lidDimmedAt = Date.now()
    if (!lidClosed) log(s.ok ? 'info' : 'warn', 'awake', s.ok ? '덮개가 닫혀 화면을 껐어요(맥은 켜 둠)' : `덮개가 닫혔는데 화면을 끄지 못함: ${s.err}`)
  }
  lidClosed = closed
}
// ---------- macOS 허락 창 ----------
// A privacy prompt of macOS (TCC) stops the tool that asked until someone at the Mac answers it, and nothing on the
// session's screen says so. While a session works, the agent looks at the window list every 30 s (about 0.1 s, no
// permission needed) and tells the server when such an alert opens or closes; the server pushes it to the phone.
const SYSDIALOG_MS = 30_000
const SYSDIALOG_JXA = 'ObjC.import("CoreGraphics");JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly,0))).map(w=>({o:w.kCGWindowOwnerName,l:w.kCGWindowLayer,b:w.kCGWindowBounds})))'
let sysDialogAt = 0
async function watchSysDialog() {
  const working = [...sessions.entries()].filter(([, s]) => s.turn).map(([sid]) => sid)
  if (!working.length && !sysDialogAt) return
  const out = await new Promise((resolve) => execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SYSDIALOG_JXA], { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : String(stdout))))
  if (out == null) return
  let open
  try { open = sysDialogOpen(JSON.parse(out)) } catch { return }
  if (open === !!sysDialogAt) return
  sysDialogAt = open ? Date.now() : 0
  emit({ t: 'sysdialog', on: open, at: Date.now(), sids: working })
  log(open ? 'warn' : 'info', 'sysdialog', open ? `맥에 시스템 허락 창이 떴어요(일하는 세션 ${working.length}개)` : '시스템 허락 창이 닫혔어요')
  if (open) for (const sid of working) note(sid, '⚠️ 맥에 시스템 허락 창이 떠 있어요. 맥에서 직접 눌러 주기 전까지 이 세션이 멈춰 있을 수 있어요', 'warn')
}

if (!doctorOnly && !serviceCmd && !linkOnly && !awakeCmd) {
  applyAwake().catch((e) => log('error', 'awake', e.message))
  setInterval(() => watchLid().catch(() => {}), LID_MS).unref()
  if (IS_MAC) setInterval(() => watchSysDialog().catch(() => {}), SYSDIALOG_MS).unref()
  process.on('exit', releaseLid)
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => (releaseLid(), process.exit(0)))
}

// ---------- 헤드리스 연동 모드: a headless browser keeps the bridge page ----------
// The link to the server is a page of the site running in a browser on this Mac (P2). 헤드리스 연동 모드 (switched
// per host from the site) has the agent keep such a page itself: this Mac's Chrome, headless, with a profile of
// its own (~/.claude-bridge/browser). It is signed in once with a one-time code the server hands over, and
// keeps the agent's port and key in that profile, so they are on its command line only the first time.
// Local network access from the site to 127.0.0.1 is allowed in that profile only (LocalNetworkAccessChecks):
// nobody is there to answer Chrome's question.
// On Linux: Google Chrome from its package, or Chromium (apt or snap).
const CHROME_BIN =
  (IS_MAC
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', path.join(HOME, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')]
    : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium']
  ).find((p) => fs.existsSync(p)) ?? null
// Not snap's Chromium: a snap may not write under a hidden folder of the home (~/.claude-bridge/browser).
const CHROME_FIX = IS_MAC ? 'Chrome 을 설치하세요: https://www.google.com/chrome' : 'Google Chrome 을 설치하세요: wget -qO /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && sudo apt install -y /tmp/chrome.deb'
const BG_PROFILE = path.join(STATE_DIR, 'browser')
// 스냅샷 (REQ-F-881, the `snapshot` command): how long the page's scripts may run, how long Chrome may take in
// all, the most of the rendered DOM passed on, and how many at once.
const SNAPSHOT_BUDGET_MS = 8_000
const SNAPSHOT_TIMEOUT_MS = 30_000
const SNAPSHOT_EGO_GOTO_MS = 15_000
const SNAPSHOT_EGO_TIMEOUT_MS = 30_000
const SNAPSHOT_IMG_FETCH_MS = 8_000
const SNAPSHOT_HTML_MAX = 3 * 1024 * 1024
const SNAPSHOT_PARALLEL = 2
let snapshotsRunning = 0
/** 스냅샷 저장 화면 (REQ-F-906): agent.json's `snapshotCache` ({days, mb}, false for none), read each time. */
const SNAP_CACHE_DIR = path.join(STATE_DIR, 'cache', 'snapshots')
function snapshotCache() {
  const c = snapCacheOf(readJson(configPath, {}))
  return c ? new SnapCache(SNAP_CACHE_DIR, c) : null
}
/** 내부 주소 막기 (REQ-S-111): agent.json's `snapshotGuard` ({allow: [...]}, false for off), read each time. */
const snapshotGuard = () => snapGuardOf(readJson(configPath, {}))
// ego lite's command (ego-browser), where its installer puts it: the agent runs under launchd with a short PATH.
const EGO_BIN = [...String(process.env.PATH ?? '').split(':').filter(Boolean), path.join(HOME, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'].map((d) => path.join(d, 'ego-browser')).find((p) => fs.existsSync(p)) ?? null

/**
 * A child's stdout (and stderr too with both) up to max bytes within ms; rejects with why. stdin is written once and
 * closed. ego-browser prints a script's console.log on stderr (seen with 0.6.2.9), so its result is read from both.
 */
function runCapture(bin, args, { input, max, ms, slow, big, gone, both, quit }) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', both ? 'pipe' : 'ignore'] })
    // Kept apart, joined at the end: chunks of the two streams would cut into each other's lines.
    const out = []
    const err = []
    let size = 0
    let done = false
    const end = (f) => (done ? undefined : ((done = true), clearTimeout(timer), f()))
    // quit: a signal the child is asked to stop with first (Chrome: SIGINT, so it removes its app clone, 1.553);
    // SIGKILL only if it is still there 3 s later.
    const stop = () => {
      if (!quit) return void child.kill('SIGKILL')
      child.kill(quit)
      const force = setTimeout(() => child.exitCode === null && child.signalCode === null && child.kill('SIGKILL'), 3000)
      force.unref()
    }
    const timer = setTimeout(() => end(() => (stop(), reject(new Error(slow)))), ms)
    const take = (parts) => (d) => {
      size += d.length
      if (size > max) return end(() => (stop(), reject(new Error(big))))
      parts.push(d)
    }
    child.stdout.on('data', take(out))
    if (both) child.stderr.on('data', take(err))
    child.on('error', (e) => end(() => reject(new Error(`${gone} (${e.code ?? e.message})`))))
    child.on('close', () => end(() => resolve(Buffer.concat(out).toString('utf8') + (both ? `\n${Buffer.concat(err).toString('utf8')}` : ''))))
    if (input !== undefined) {
      child.stdin.on('error', () => {})
      child.stdin.end(input)
    }
  })
}

/** The page through ego lite, drawn SNAPSHOT_VIEW_W wide: {url, html, images, css, width} (its own-origin pictures read with its cookies). */
async function egoSnapshot(page, reqId, guard, view = { w: SNAPSHOT_VIEW_W, h: SNAPSHOT_VIEW_H }) {
  const name = `cb-snapshot-${String(reqId ?? crypto.randomUUID()).replace(/[^A-Za-z0-9-]/g, '').slice(0, 12)}`
  const script = egoSnapshotScript({ name, url: page.href, budgetMs: SNAPSHOT_BUDGET_MS, gotoMs: SNAPSHOT_EGO_GOTO_MS, guard, own: [SITE_ORIGIN], view })
  const out = await runCapture(EGO_BIN, ['nodejs'], { input: script, max: 16 * 1024 * 1024, ms: SNAPSHOT_EGO_TIMEOUT_MS, slow: 'ego lite 가 너무 오래 걸려요', big: '페이지가 너무 커서 스냅샷으로 못 열어요', gone: 'ego-browser 를 띄우지 못했어요', both: true })
  const r = egoSnapshotResult(out)
  if (!r) throw new Error(`ego lite 가 결과를 주지 않았어요: ${out.trim().split('\n').pop()?.slice(0, 200) ?? ''}`)
  if (r.refused) throw Object.assign(new Error(r.refused), { code: 'CB_PRIVATE' })
  // The page still came, drawn in ego's own window width: say so, the width sent shows it.
  if (r.viewError) log('warn', 'snapshot', `ego lite 에 폭(${view.w}×${view.h})을 정하지 못해 창 폭 ${r.width} 로 그렸어요 (${r.viewError})`)
  return r
}

/**
 * How the agent asks for a snapshot's sheets and pictures (1.488): as the browser that drew the page would, with its
 * User-Agent and the page as Referer. Sites' bot walls turn away a bare request: coupang.com's CDN answered 403 to
 * node's fetch and to a User-Agent alone, 200 with both (seen on creco-macmini).
 */
async function snapshotHeaders(page, accept) {
  const ua = snapshotUserAgent(CHROME_BIN ? await chromeVersionOnce() : '', IS_MAC) || snapshotUserAgent('Chrome 140.0.0.0', IS_MAC)
  return { 'user-agent': ua, accept, 'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8', referer: String(page) }
}

/** `<chrome> --version`, asked once ('' when Chrome does not answer within 10 s). */
let chromeVersion = null
function chromeVersionOnce() {
  chromeVersion ??= new Promise((done) => execFile(CHROME_BIN, ['--version'], { timeout: 10_000 }, (err, out) => done(err ? '' : String(out))))
  return chromeVersion
}

/** The page through a headless Chrome of a throwaway profile: {url, html, images: {}, css: {}, width} (its window is SNAPSHOT_VIEW_W wide). */
async function chromeSnapshot(page, guard, view = { w: SNAPSHOT_VIEW_W, h: SNAPSHOT_VIEW_H }) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-snapshot-'))
  // Every request of this Chrome goes through a proxy here that turns away this Mac's network (REQ-S-111): the page,
  // its redirects, its frames and everything it loads. <-loopback> stops Chrome going to localhost by itself.
  const proxy = await snapProxy({ guard, own: [SITE_ORIGIN] })
  try {
    const ua = snapshotUserAgent(await chromeVersionOnce(), IS_MAC)
    const args = [...chromeArgs(profile, { mac: IS_MAC, headless: true }), ...(ua ? [`--user-agent=${ua}`] : []), `--proxy-server=http://127.0.0.1:${proxy.port}`, '--proxy-bypass-list=<-loopback>', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-gpu', '--disable-extensions', '--disable-sync', '--hide-scrollbars', `--window-size=${view.w},${view.h}`, `--virtual-time-budget=${SNAPSHOT_BUDGET_MS}`, '--dump-dom', page.href]
    const html = await runCapture(CHROME_BIN, args, { max: SNAPSHOT_HTML_MAX, ms: SNAPSHOT_TIMEOUT_MS, slow: '페이지를 그리는 데 너무 오래 걸려요', big: '페이지가 너무 커서 스냅샷으로 못 열어요', gone: 'Chrome 을 띄우지 못했어요', quit: CHROME_QUIT_SIGNAL })
    if (proxy.state.refused && chromeErrorPage(html)) throw Object.assign(new Error(PRIVATE_WHY), { code: 'CB_PRIVATE' })
    if (!html.trim()) throw new Error('페이지를 그리지 못했어요. 주소가 열리는지 확인해 주세요')
    return { url: page.href, html, images: {}, css: {}, width: view.w, ...(proxy.state.refused ? { refusedCount: proxy.state.refused } : {}) }
  } finally {
    await proxy.close()
    fs.rm(profile, { recursive: true, force: true }, () => {})
  }
}

/**
 * The page's style sheets as text by address, made ready (guard cssReady) (1.488): what the browser already read
 * (have, ego), the rest of the linked sheets read here without cookies, all at once within SNAPSHOT_IMG_FETCH_MS,
 * one level of @import put in front of the sheet that imports it, within the size limits.
 */
async function snapshotCss(html, pageUrl, have = {}, guard = snapshotGuard()) {
  const out = {}
  let total = 0
  const keep = (href, text) => {
    if (typeof text !== 'string' || text.length > SNAPSHOT_CSS_ONE_MAX || total + text.length > SNAPSHOT_CSS_ALL_MAX) return
    total += text.length
    out[href] = text
  }
  const read = async (href) => {
    try {
      // Every hop checked, and connected through the check (REQ-S-111): never this Mac's network.
      const r = await guardedGet(href, { headers: await snapshotHeaders(pageUrl, 'text/css,*/*;q=0.1'), ms: SNAPSHOT_IMG_FETCH_MS, max: SNAPSHOT_CSS_ONE_MAX * 4, guard, own: [SITE_ORIGIN] })
      const type = r.type
      if (!r.ok || (type && type !== 'text/css' && type !== 'text/plain')) return null
      const text = r.body.toString('utf8')
      return text.length > SNAPSHOT_CSS_ONE_MAX ? null : cssReady(text, r.url || href)
    } catch {
      return null
    }
  }
  for (const [href, text] of Object.entries(have)) {
    if (/^https?:/i.test(href)) keep(href, cssReady(text, href))
  }
  const want = snapshotSheetUrls(html, pageUrl).filter((u) => out[u] === undefined)
  const got = await Promise.all(want.map(async (href) => [href, await read(href)]))
  for (const [href, text] of got) if (text != null) keep(href, text)
  // @import: the imported sheets' text goes in front of the sheet (one level; a frame cannot fetch them).
  for (const [href, text] of Object.entries(out)) {
    const imps = cssImports(text).slice(0, 10)
    if (!imps.length) continue
    const parts = await Promise.all(imps.map(read))
    const add = parts.filter((t) => t != null).join('\n')
    if (add && total + add.length <= SNAPSHOT_CSS_ALL_MAX) {
      total += add.length
      out[href] = `${add}\n${text}`
    }
  }
  return out
}

/** The text of a page's own <style> elements, made ready on its address (their url(...) pictures go too). */
const inlineStyles = (html, pageUrl) => [...String(html).matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => cssReady(m[1], pageUrl))

/**
 * The page's pictures as data: addresses by their full address: what the browser already read (have, with the page's
 * cookies), the rest read here without cookies, all at once within SNAPSHOT_IMG_FETCH_MS, within the size limits.
 * A picture over SNAPSHOT_IMG_BIG is not sent (1.525): an <img>'s goes as its size (big, its header read by
 * imageSize; haveBig, what the browser saw), a style's (more) is left out.
 */
async function snapshotImages(html, pageUrl, have = {}, more = [], haveBig = {}, guard = snapshotGuard()) {
  const out = {}
  const big = bigSizes(haveBig)
  const imgs = new Set(snapshotImageUrls(html, pageUrl))
  let total = 0
  for (const [k, v] of Object.entries(have)) {
    if (typeof v !== 'string' || !/^data:image\/(png|jpeg|gif|webp|avif);base64,/.test(v)) continue
    // A data: address is the picture's bytes times 4/3.
    if (v.length > SNAPSHOT_IMG_BIG * 1.4) continue
    if (total + v.length > SNAPSHOT_IMG_ALL_MAX * 1.4) break
    total += v.length
    out[k] = v
  }
  const want = [...new Set([...imgs, ...more])].filter((u) => !out[u] && !big[u])
  const got = await Promise.all(
    want.map(async (src) => {
      try {
        const r = await guardedGet(src, { headers: await snapshotHeaders(pageUrl, 'image/avif,image/webp,image/png,image/*;q=0.8,*/*;q=0.5'), ms: SNAPSHOT_IMG_FETCH_MS, max: 16 * 1024 * 1024, guard, own: [SITE_ORIGIN] })
        const type = r.type
        if (!r.ok || !SNAPSHOT_IMG_TYPES.includes(type)) return null
        const bytes = r.body
        if (bytes.length > SNAPSHOT_IMG_BIG) {
          const size = imgs.has(src) ? imageSize(bytes) : null
          return size ? [src, null, size] : null
        }
        return [src, `data:${type};base64,${bytes.toString('base64')}`]
      } catch {
        return null
      }
    }),
  )
  for (const x of got) {
    if (x && !x[1]) {
      if (Object.keys(big).length < SNAPSHOT_BIG_COUNT) big[x[0]] = x[2]
      continue
    }
    if (!x || total + x[1].length > SNAPSHOT_IMG_ALL_MAX * 1.4) continue
    total += x[1].length
    out[x[0]] = x[1]
  }
  return { images: out, big }
}
/**
 * visible: the Chrome window `link --visible` opened on the same profile, for a person to pass the proxy's sign-in
 * (REQ-F-833). loginNeed: the headless page said the proxy turned it away ({since, why}), until a page links again.
 */
const bg = { child: null, startedAt: null, restarts: 0, error: null, login: null, timer: null, firstKey: false, visible: null, visibleAt: null, visibleTimer: null, loginNeed: null }
/**
 * A restart of the agent (an update, the site's "restart") leaves the headless browser running, and the next agent
 * takes it over: closing it dropped the link to the server for the seconds a new Chrome takes to load and link, and
 * every page showed the Mac as gone and back (badges, banners, a disabled composer). The page in it reaches the
 * agent again by itself (its EventSource reconnects).
 */
const BG_PID = path.join(STATE_DIR, 'browser.pid')
let keepBrowser = false
/**
 * The main process of a Chrome running on this profile, found by its command line. browser.pid can name a Chrome
 * that already ended while another still holds the profile (a new Chrome started while the old one was still
 * quitting ends at once with code 21, "profile in use", and its pid was written over the live one's): every new
 * start then ends with 21 again, for good. Such a Chrome is taken over instead.
 */
function profileChrome() {
  let out = ''
  try {
    out = execFileSync('/bin/ps', IS_MAC ? ['-axww', '-o', 'pid=,command='] : ['-e', '-ww', '-o', 'pid=,args='], { encoding: 'utf8', timeout: 5000 })
  } catch {}
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line)
    // Only the headless one: the visible sign-in window (REQ-F-833) runs on the same profile.
    if (m && m[2].includes(`--user-data-dir=${BG_PROFILE} `) && m[2].includes('--headless') && !m[2].includes('--type=')) return Number(m[1])
  }
  return 0
}
function adoptBackground() {
  let pid = Number(fs.existsSync(BG_PID) ? fs.readFileSync(BG_PID, 'utf8') : 0)
  let cmd = ''
  try {
    if (pid) cmd = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' })
  } catch {}
  // Only that Chrome of this profile: a pid can be another process's by now.
  if (!cmd.includes(`--user-data-dir=${BG_PROFILE}`)) {
    fs.rmSync(BG_PID, { force: true })
    pid = profileChrome()
    if (!pid) return null
    fs.writeFileSync(BG_PID, String(pid))
  }
  const child = Object.assign(new EventEmitter(), { pid, kill: (sig) => process.kill(pid, sig) })
  const watch = setInterval(() => {
    try {
      process.kill(pid, 0)
    } catch {
      clearInterval(watch)
      child.emit('exit', null)
    }
  }, 2000)
  watch.unref()
  log('info', 'background', `앞선 에이전트의 헤드리스 브라우저를 이어받음 (pid ${pid})`)
  return child
}
/** The address the headless browser is sent on to, once, from /bg-open (startBackground). */
let bgOpen = null
const BG_OPEN_MS = 2 * 60_000
/** Where /bg-open?t= goes: the address once and only with its token, else null. */
function takeBgOpen(t) {
  const o = bgOpen
  if (!o || Date.now() > o.until || typeof t !== 'string' || t.length !== o.t.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(o.t))) return null
  bgOpen = null
  return o.to
}
/**
 * The one-time first address of a link Chrome (headless or the visible sign-in window). Chrome's command line is for
 * anyone on the machine to see (`ps`, /proc): it gets a one-time address of this agent, which sends it on to the real
 * one with the key (REQ-S-081). Always the current key: a key the page took just before its browser was closed may
 * never have reached the profile on disk.
 */
function bgFirstAddress(start) {
  const fragment = `#port=${config.port}&key=${encodeURIComponent(config.key)}&bg=1`
  const t = crypto.randomBytes(16).toString('hex')
  bgOpen = { t, to: `${start ?? `${config.site}/bridge`}${fragment}`, until: Date.now() + BG_OPEN_MS }
  return `http://127.0.0.1:${config.port}/bg-open?t=${t}`
}
function startBackground() {
  if (bg.child || bg.visible || !config.background || doctorOnly || serviceCmd || linkOnly || awakeCmd) return
  if (!CHROME_BIN) return void (bg.error = IS_MAC ? 'Chrome 이 없습니다. https://www.google.com/chrome 에서 설치해 주세요' : `Chrome 이나 Chromium 이 없습니다. ${CHROME_FIX}`)
  const kept = bg.login ? null : adoptBackground()
  if (kept) return watchBackground(kept)
  const first = bgFirstAddress(bg.login)
  bg.login = null
  fs.mkdirSync(BG_PROFILE, { recursive: true, mode: 0o700 })
  // A headless Chrome cannot answer the keychain's prompt, and without the keychain it keeps no cookies, so the
  // sign-in would be gone after a restart. Cookies of this profile are kept under a fixed key instead
  // (--use-mock-keychain): the profile folder (0700) is then what holds the sign-in. On Linux the same for a
  // desktop's keyring, which a server does not have. agent.json chromeFlags can leave two flags out (chromeArgs).
  const child = spawn(CHROME_BIN, [...chromeArgs(BG_PROFILE, { mac: IS_MAC, headless: true, flags: config.chromeFlags }), first], { stdio: 'ignore', detached: true })
  if (child.pid) fs.writeFileSync(BG_PID, String(child.pid))
  log('info', 'background', `헤드리스 브라우저를 띄움 (pid ${child.pid})`)
  child.on('error', (e) => (bg.error = `Chrome 을 띄우지 못했습니다: ${e.message}`))
  watchBackground(child)
}
function watchBackground(child) {
  bg.child = child
  bg.startedAt = Date.now()
  bg.error = null
  child.on('exit', (code) => {
    if (bg.child !== child) return
    bg.child = null
    if (!config.background) return
    // Back after 5 s, then 10, 20, 40, 60 s at most: a Chrome that keeps dying must not spin.
    const wait = Math.min(60_000, 5_000 * 2 ** Math.min(bg.restarts, 4))
    bg.restarts++
    bg.error = `헤드리스 브라우저가 끝남 (코드 ${code}). ${Math.round(wait / 1000)}초 뒤 다시 띄웁니다`
    log('warn', 'background', bg.error)
    clearTimeout(bg.timer)
    bg.timer = setTimeout(startBackground, wait)
  })
}
/**
 * The sign-in address `agent.mjs headless` left (REQ-F-798): 헤드리스 연동 모드 goes on and its browser signs in with
 * it, as when the site turns the mode on. The file is taken once; an address that is not the site's is dropped.
 */
function takeHeadlessLogin() {
  let url = ''
  try {
    url = fs.readFileSync(HEADLESS_LOGIN, 'utf8').trim()
  } catch {
    return false
  }
  fs.rmSync(HEADLESS_LOGIN, { force: true })
  const ok = siteLogin(url, config.site)
  if (!ok) return void log('warn', 'background', 'headless 명령이 남긴 주소가 이 사이트의 로그인 주소가 아니라 버림')
  config.background = true
  writeJson(configPath, config)
  bg.login = ok
  bg.restarts = 0
  stopBackground()
  startBackground()
  log('info', 'background', 'headless 명령으로 받은 주소로 헤드리스 연동 모드를 켬')
  return true
}
function stopBackground() {
  clearTimeout(bg.timer)
  const child = bg.child
  bg.child = null
  fs.rmSync(BG_PID, { force: true })
  if (!child) return Promise.resolve()
  log('info', 'background', '헤드리스 브라우저를 닫음')
  return quitChrome(child)
}
/**
 * Chrome itself is asked to quit (CHROME_QUIT_SIGNAL, SIGINT, to its main process): it then writes its cookies, the
 * sign-in among them, and removes its app clone before it goes (SIGTERM left the clone, 1.553). Only if it is still
 * there 5 s later does its whole process group go. Resolves once it is gone (at most 8 s), so the profile is free for
 * the next Chrome.
 */
function quitChrome(child) {
  return new Promise((resolve) => {
    const done = setTimeout(resolve, 8000)
    done.unref()
    child.once('exit', () => (clearTimeout(force), clearTimeout(done), resolve()))
    try {
      child.kill(CHROME_QUIT_SIGNAL)
    } catch {}
    const force = setTimeout(() => {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {}
    }, 5000)
    force.unref()
  })
}

// ---------- the visible sign-in window (REQ-F-833) ----------
// A server that takes only its proxy's header sign-in (auth.headerOnly) sends the headless browser to the proxy's
// sign-in page, where nobody can answer. `link --visible` (or the site's button) opens the same profile in a visible
// Chrome window for a person to sign in: once its page has linked, the window is closed and the headless browser is
// started again on that profile, which now holds the proxy's cookies.
const VISIBLE_MS = 10 * 60_000
/** How long the signed-in window stays after its page linked, for Chrome to write the sign-in's cookies to disk. */
const VISIBLE_KEEP_MS = 40_000
/** Whether this machine can show a window: macOS, or a Linux desktop. */
const canShowWindow = () => IS_MAC || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
async function startVisibleLogin() {
  if (!CHROME_BIN) return { ok: false, error: IS_MAC ? 'Chrome 이 없습니다. https://www.google.com/chrome 에서 설치해 주세요' : `Chrome 이나 Chromium 이 없습니다. ${CHROME_FIX}` }
  if (!canShowWindow()) return { ok: false, error: '이 기기에는 창을 띄울 화면이 없어요. 화면 없는 기기는 보이는 창으로 로그인할 수 없어요' }
  if (bg.visible) return { ok: true, note: '보이는 Chrome 창이 이미 열려 있어요. 그 창에서 로그인을 마쳐 주세요' }
  // Signing in through a window means the site is behind a sign-in proxy: a page that does not link later is most
  // likely at its sign-in page again, and the agent says so (backgroundState).
  if (!config.background || !config.backgroundProxy) {
    config.background = true
    config.backgroundProxy = true
    writeJson(configPath, config)
  }
  bg.restarts = 0
  // The profile is one Chrome's at a time: the headless one goes first, and its cookies are written as it quits.
  await stopBackground()
  const prev = profileChrome()
  if (prev) {
    try {
      process.kill(prev, CHROME_QUIT_SIGNAL)
    } catch {}
    await new Promise((r) => setTimeout(r, 3000))
  }
  fs.mkdirSync(BG_PROFILE, { recursive: true, mode: 0o700 })
  const child = spawn(CHROME_BIN, [...chromeArgs(BG_PROFILE, { mac: IS_MAC, headless: false, flags: config.chromeFlags }), bgFirstAddress()], { stdio: 'ignore', detached: true })
  child.on('error', (e) => (bg.error = `Chrome 을 띄우지 못했습니다: ${e.message}`))
  bg.visible = child
  bg.visibleAt = Date.now()
  log('info', 'background', `프록시 로그인용 보이는 Chrome 창을 띄움 (pid ${child.pid})`)
  child.on('exit', () => {
    if (bg.visible !== child) return
    // Closed by the person before it linked, or by endVisibleLogin: the headless browser comes back either way.
    bg.visible = null
    clearTimeout(bg.visibleTimer)
    log('info', 'background', '보이는 Chrome 창이 닫혀 헤드리스 브라우저를 다시 띄움')
    setTimeout(startBackground, 1000)
  })
  clearTimeout(bg.visibleTimer)
  bg.visibleTimer = setTimeout(() => bg.visible === child && endVisibleLogin('10분 안에 연동되지 않아 보이는 창을 닫음'), VISIBLE_MS)
  bg.visibleTimer.unref?.()
  health().catch(() => {})
  return { ok: true, note: '이 기기에 Chrome 창을 띄웠어요. 그 창에서 프록시 로그인을 마치면 연동이 붙고, 40초쯤 뒤 창이 저절로 닫힌 뒤 헤드리스로 다시 이어져요(10분 안에 로그인해 주세요)' }
}
/** The visible window's job is done (its page linked) or given up: it closes, and its exit starts the headless one. */
function endVisibleLogin(why) {
  const child = bg.visible
  if (!child) return
  log('info', 'background', why)
  clearTimeout(bg.visibleTimer)
  quitChrome(child)
}
/** The headless page said the proxy turned it away (web/relay.js, REQ-F-833): kept until a page links again. */
function noteLoginNeed(why) {
  if (bg.loginNeed) return
  bg.loginNeed = { since: Date.now(), why: String(why || '').slice(0, 200) }
  log('warn', 'background', `헤드리스 브라우저가 프록시 로그인을 지나지 못함 (${bg.loginNeed.why}). 이 기기에서: node ${SELF} link --visible`)
  health().catch(() => {})
}
/** Linked through the background page, or still waiting for it (a sign-in that ran out shows here). */
function backgroundState() {
  const connected = !!client && clientBg
  const waiting = !!bg.child && !connected && bg.startedAt && Date.now() - bg.startedAt > 90_000
  const login = bg.loginNeed ? { login: 'required', loginSince: bg.loginNeed.since, loginWhy: bg.loginNeed.why } : {}
  const visible = bg.visible ? { visible: true, visibleSince: bg.visibleAt } : {}
  const waitText = config.backgroundProxy
    ? `헤드리스 브라우저가 90초 넘게 붙지 않았습니다. 프록시 로그인이 풀렸을 수 있으니 이 기기에서 node ${SELF} link --visible 로 다시 로그인해 주세요`
    : '헤드리스 브라우저가 90초 넘게 붙지 않았습니다. 로그인이 끝났을 수 있으니 기기 화면에서 "헤드리스 연동 모드" 를 껐다가 다시 켜 주세요'
  return { on: !!config.background, running: !!bg.child, connected, chrome: !!CHROME_BIN, since: bg.startedAt, restarts: bg.restarts, ...login, ...visible, error: bg.error ?? (waiting ? waitText : null) }
}

// ---------- diagnosis and self-repair ----------
// Every minute the agent looks at each of its parts and repairs what it can by itself: a caffeinate that died,
// lid sleep that drifted from what was asked, a headless browser that died or stopped linking. What only a person
// can do (sign in again, install a tool) is reported with how. The site shows both (health.features, repairs).
const repairs = []
const HEAL_MS = 60_000
let bgRepairAt = 0
let restartWanted = false
function repaired(id, text, ok = true) {
  repairs.unshift({ at: Date.now(), id, text, ok })
  repairs.splice(30)
  log(ok ? 'info' : 'warn', 'heal', text)
}
/** pmset's SleepDisabled as it is now: true, false, or null when it cannot be read. */
async function sleepDisabledNow() {
  if (process.platform !== 'darwin') return null
  const m = /SleepDisabled\s+(\d)/.exec((await run('/usr/bin/pmset', ['-g'])).out)
  return m ? m[1] === '1' : null
}
async function heal() {
  if (doctorOnly || serviceCmd || linkOnly || awakeCmd) return
  if (takeHeadlessLogin()) repaired('background', '이 기기 터미널에서 받은 로그인 주소로 헤드리스 연동 모드를 켬')
  if (config.keepAwake && !keepAwake && process.platform === 'darwin') {
    await applyAwake()
    repaired('awake', keepAwake ? '잠자기 막기(caffeinate)가 꺼져 있어 다시 띄움' : '잠자기 막기(caffeinate)를 다시 띄우지 못함', !!keepAwake)
  }
  if (config.keepLidAwake || lidActive) {
    const now = await sleepDisabledNow()
    if (now !== null && now !== !!config.keepLidAwake && (await lidReady())) {
      lidActive = !config.keepLidAwake
      await applyAwake()
      repaired('lid', `덮개 잠자기 설정이 바뀌어 있어(SleepDisabled ${now ? 1 : 0}) 다시 적용함`, lidActive === !!config.keepLidAwake)
    }
  }
  if (config.background && CHROME_BIN && !bg.visible && !(client && clientBg) && !siteBlocked()) {
    const since = bg.startedAt ?? 0
    if (!bg.child && Date.now() - since > 90_000) {
      startBackground()
      repaired('background', '헤드리스 브라우저가 떠 있지 않아 다시 띄움', !!bg.child)
    } else if (bg.child && Date.now() - since > 120_000 && Date.now() - bgRepairAt > 600_000) {
      // Up but not linking for two minutes: once in ten minutes, it is started again from scratch.
      bgRepairAt = Date.now()
      stopBackground()
      setTimeout(startBackground, 2000)
      repaired('background', '헤드리스 브라우저가 2분 넘게 연동하지 않아 다시 띄움')
    }
  }
}
if (!doctorOnly && !serviceCmd && !linkOnly && !awakeCmd) setInterval(() => heal().catch((e) => log('error', 'heal', e.message)), HEAL_MS).unref()

// A headless browser opened while the server was down (both came up after a power cut) stays on the gateway's error
// page: no relay runs there, so nothing on the page retries. While it is not linked the agent asks the server itself,
// and starts the browser again as soon as the server is back (REQ-F-937), without waiting for heal()'s ten minutes.
const SITE_LOOK_MS = 5_000
const SITE_LOOK_SLOW_MS = 30_000
let siteLook = { child: null, down: false, ups: 0 }
let siteLookAt = 0
let siteLooking = false
const waitsForSite = () => !!config.background && !!bg.child && !bg.visible && !(client && clientBg) && !siteBlocked()
async function lookAtSite() {
  if (siteLooking) return
  if (!waitsForSite()) return void (siteLook = { child: null, down: false, ups: 0 })
  const child = bg.child
  if (siteLook.child !== child) siteLook = { child, down: false, ups: 0 }
  // Not linked for long with the server up (signed out): restarting would not help, so it is asked less often.
  const every = siteLook.down || Date.now() - bg.startedAt < 120_000 ? SITE_LOOK_MS : SITE_LOOK_SLOW_MS
  if (Date.now() - siteLookAt < every - 500) return
  siteLookAt = Date.now()
  siteLooking = true
  const up = await siteAnswers(config.site)
  siteLooking = false
  if (bg.child !== child || !waitsForSite()) return
  const next = siteBack(siteLook, up)
  siteLook = { child, down: next.down, ups: next.ups }
  if (!next.restart) return
  // Only once the old Chrome is gone: started sooner, the closing one would be taken over as if it were running.
  stopBackground().then(startBackground)
  repaired('background', '서버가 다시 살아나 헤드리스 브라우저를 바로 다시 띄움')
}
if (!doctorOnly && !serviceCmd && !linkOnly && !awakeCmd) setInterval(() => lookAtSite().catch((e) => log('error', 'heal', e.message)), SITE_LOOK_MS).unref()
if (!doctorOnly && !serviceCmd && !linkOnly && !awakeCmd) setInterval(autoRotateKey, KEY_ROTATE_CHECK_MS).unref()

/**
 * Each part of the agent, where it stands, and what fixes it. state: ok | warn | fail | off.
 * action: what the site's "지금 복구" button runs (command heal), when there is one.
 */
async function features() {
  const out = []
  const add = (id, title, state, detail, extra = {}) => out.push({ id, title, state, detail, ...extra })
  const linkOk = client || siteBlocked()
  const siteText = clientBg ? '헤드리스 브라우저가 연동 중' : '브라우저 탭이 연동 중'
  add('link', '연동', linkOk ? 'ok' : 'fail', siteBlocked() ? `로컬 전체 화면(127.0.0.1:${lf.port})에 연동 중` : client ? `${siteText}${lf.active ? ` · 로컬 서버(127.0.0.1:${lf.port})에도 함께 연동 중` : ''}` : '연동 페이지가 붙어 있지 않음', linkOk ? {} : { fix: '이 맥의 Chrome 에서 사이트를 열거나 헤드리스 연동 모드를 켜세요' })
  const b = backgroundState()
  const visibleFix = `node ${SELF} link --visible`
  if (b.on && b.chrome && b.visible) add('background', '헤드리스 연동 모드', 'warn', '보이는 Chrome 창에서 프록시 로그인을 기다리는 중', { action: 'visible-login' })
  else if (b.on && b.chrome && b.login === 'required') add('background', '헤드리스 연동 모드', 'fail', `로그인 필요 · 헤드리스 브라우저가 프록시 로그인을 지나지 못함 (${b.loginWhy})`, { action: 'visible-login', fix: visibleFix })
  else add('background', '헤드리스 연동 모드', !b.on ? 'off' : !b.chrome ? 'fail' : b.connected ? 'ok' : b.error ? 'fail' : 'warn', !b.on ? '꺼짐' : !b.chrome ? 'Chrome 이 없음' : b.connected ? `연동 중 · 다시 띄운 횟수 ${b.restarts}` : (b.error ?? '띄우는 중이거나 연결을 기다리는 중'), { ...(b.on ? { action: config.backgroundProxy && !b.connected && canShowWindow() ? 'visible-login' : 'background-restart' } : {}), ...(!b.chrome ? { fix: CHROME_FIX } : b.on && !b.connected ? { fix: config.backgroundProxy ? visibleFix : '기기 화면에서 헤드리스 연동 모드를 껐다가 다시 켜세요(다시 로그인)' } : {}) })
  if (process.platform === 'darwin') {
    add('awake', '잠자기 막기', !config.keepAwake ? 'off' : keepAwake ? 'ok' : 'fail', !config.keepAwake ? '꺼짐 (쓰지 않으면 잠들 수 있음)' : keepAwake ? `caffeinate 실행 중 (pid ${keepAwake.pid})` : 'caffeinate 가 떠 있지 않음', config.keepAwake ? { action: 'awake-apply' } : {})
    const ready = await lidReady()
    const now = await sleepDisabledNow()
    if (config.kind === 'macbook' || config.keepLidAwake) {
      const st = !config.keepLidAwake ? 'off' : !ready ? 'fail' : now === true ? 'ok' : 'warn'
      add('lid', '덮개를 닫아도 켜 두기', st, !config.keepLidAwake ? `꺼짐${now ? ' (그런데 pmset SleepDisabled 가 1 임)' : ''}` : !ready ? '설정이 필요함' : now ? `pmset SleepDisabled 1 · ${lidClosed ? '덮개 닫힘 — 화면 끔' : '덮개 열림'}` : `pmset SleepDisabled ${now === false ? 0 : '?'} (다시 적용 필요)`, { ...(config.keepLidAwake ? { action: 'awake-apply' } : {}), ...(!ready && config.keepLidAwake ? { fix: 'node ~/.claude-bridge/agent.mjs awake setup' } : {}) })
    }
  }
  const offChrome = [...sessions.values()].filter((x) => x.chrome === false).length
  add('chrome', 'Claude in Chrome', config.chrome === false ? 'off' : 'ok', config.chrome === false ? '꺼짐 (새 세션을 --chrome 없이 띄움)' : `새 세션을 --chrome 으로 띄움${offChrome ? ` · 이 세션만 끈 것 ${offChrome}개` : ''}`, config.chrome === false ? { fix: '에이전트를 --chrome 으로 한 번 띄우면 켜져요(agent.json 의 chrome)' } : {})
  if (process.platform === 'linux') {
    const desk = deskPaths(STATE_DIR)
    const broken = deskOn(desk) && !deskInstalled(desk)
    add('screen', '가상 화면 조작', !deskOn(desk) ? 'off' : broken ? 'warn' : 'ok', !deskOn(desk) ? '꺼짐' : broken ? '다시 설치해야 함' : '새 세션마다 자기 가상 화면을 씀 (OpenDive)', deskOn(desk) && !broken ? {} : { fix: `node ${SELF} screen on` })
  }
  const list = [...sessions.values()]
  const alive = list.filter((x) => x.alive).length
  const deaf = list.filter((x) => x.alive && !x.hooks && !x.starting && Date.now() - (x.launchedAt ?? 0) > 120_000).length
  add('sessions', '세션', deaf ? 'warn' : 'ok', `살아 있음 ${alive} · 멈춤 ${list.length - alive}${deaf ? ` · 훅이 오지 않는 세션 ${deaf}` : ''}`, deaf ? { fix: '그 세션의 메뉴에서 새로고침하세요(훅 설정을 다시 읽음)' } : {})
  const bad = checks.filter((c) => c.level !== 'ok')
  add('checks', '도구·환경 점검', bad.some((c) => c.level === 'fail') ? 'fail' : bad.length ? 'warn' : 'ok', bad.length ? bad.map((c) => `${c.title}: ${c.detail}`).join(' / ') : `모두 정상 (${checks.length}개)`, { action: 'check', ...(bad.find((c) => c.fix) ? { fix: bad.find((c) => c.fix).fix } : {}) })
  const up = updatePolicyOf(config.update)
  const upWhen = up.mode === 'always' ? '받는 대로 바꿈' : `${up.from}~${up.to}시에 바꿈${up.skipBusy ? '(작업 중이면 다음 날)' : ''}`
  const upHour = new Date().getHours()
  const upBusy = pendingUpdate && !pendingUpdate.now && updateDue(up, upHour) && !updateDue(up, upHour, false, sessionsWorking())
  add('update', '자동 업데이트', noAutoUpdate ? 'off' : pendingUpdate ? 'warn' : 'ok', noAutoUpdate ? '꺼짐 (--no-auto-update)' : pendingUpdate ? `새 버전 ${pendingUpdate.build ?? ''} 을 받음 · ${upBusy ? '작업 중인 세션이 쉬면 바꿈' : pendingUpdate.now || updateDue(up, upHour) ? '곧 바꿈' : upWhen}` : `build ${BUILD} · ${upWhen}`)
  // The key that opens this agent to the site's pages: when it was made, and a button to change it (R1-M8).
  const lastKey = config.keyLog?.[0]
  const lastKeyResult = lastKey ? rekeyResult(lastKey, Date.now(), OLD_KEY_MS) : null
  add('key', '에이전트 키', (config.keyGen ?? 1) < KEY_GEN || lastKeyResult === 'missed' ? 'warn' : 'ok', (config.keyGen ?? 1) < KEY_GEN ? '1.140 이전에 만든 키 · 연동 탭이 이어지면 한 번 바꿔요' : `${config.keyAt ? `${new Date(config.keyAt).toLocaleString('sv-SE').slice(0, 16)} 에 바꿈` : '새 키'}${lastKeyResult === 'took' ? ' · 연동 탭이 새 키를 받음' : lastKeyResult === 'missed' ? ' · 연동 탭이 새 키로 오지 않음(키 바꾸기를 다시 눌러 주세요)' : lastKeyResult === 'waiting' ? ' · 연동 탭이 새 키를 받는 중' : ''} · 하루마다 스스로 바꿈${config.oldKey && Date.now() < config.oldKey.until ? ' · 이전 키는 곧 끝남' : ''}`, { action: 'rekey' })
  add('agent', '에이전트', 'ok', `${asService ? '백그라운드 서비스' : detached ? '`start` 로 실행' : '터미널에서 실행'} · 켜진 지 ${Math.round((Date.now() - STARTED) / 60_000)}분 · 메모리 ${Math.round(process.memoryUsage().rss / 1e6)}MB${restartWanted ? ' · 세션이 쉬면 다시 시작함' : ''}`, unattended ? { action: 'restart' } : {})
  return out
}

// ---------- self-update ----------

let pendingUpdate = null
/** The last update refusal logged, so the same one is not logged on every reconnect. */
let lastRefusal = null
/** Nothing in flight that lives only in this process: a turn, a held message, an open card, an unverified send. */
const atRest = () => [...sessions.values()].every((s) => !s.turn && !s.held?.length && !s.card?.open && !s.check && !s.starting)
/**
 * Whether the agent itself is in the middle of something that takes a few seconds and cannot be picked up again
 * by a new process: checking that a message started a turn, starting or reopening a session, a light copy. A turn
 * that is going on, an open card or held messages are not in the way (they are handed over, see handoff).
 * Waiting for every session to rest meant waiting forever: there is nearly always one at work, and a session
 * stuck on a dialog the old agent could not read kept the very fix for it from arriving.
 */
/** whisper.cpp kept up between recordings (voice.mjs); stopped with the agent. */
let whisper = null
let translator = null
/** 대화 모드 (REQ-F-907): the voice and the small model, made at the first use. */
let talkVoice = null
/** 소희 (REQ-F-911): kept up only on the Mac the server asks to read for the person's sessions. */
let qwenVoice = null
let talkJudge = null
/** How much 대화 모드 this Mac takes at once and in a minute (1.548). */
const talkGate = new TalkGate()
const whisperDir = () => path.join(STATE_DIR, 'whisper')
process.on('exit', () => whisper?.stop())
/** A session in the middle of a turn (REQ-F-832 skipBusy): a night update waits for it, or for the next night. */
const sessionsWorking = () => [...sessions.values()].some((s) => s.alive && s.turn)
const midAction = () => [...sessions.values()].some((s) => s.check || s.starting || s.refreshing || s.lightforking)
/** How long an update or a restart waits for those few-second actions before going anyway. */
const RESTART_WAIT_MS = 60_000

// ---------- 정비 재부팅 (REQ-F-884): facts, the policy, 지금 재부팅 and its failure ----------
// The schedule (rebootWhy) is only shown for now: nothing restarts the Mac by itself yet. After a boot the record is
// only marked back; comparing and reopening sessions come later.

const rebootPath = path.join(STATE_DIR, 'reboot.json')
/** How long the facts read for a restart are kept: launchctl, colima and the clone folder are not read more often. */
const REBOOT_FACTS_MS = 5 * 60_000
const COLIMA_BINS = ['/opt/homebrew/bin/colima', '/usr/local/bin/colima']
let rebootFacts = { at: 0, v: null, busy: null }
/** reboot.json as last read or written. */
let rebootRec = readJson(rebootPath, null)
/** When this Mac booted (ms), read at start: a running agent has not been through a restart since. */
let bootAt = null

/** The Chrome clones, free GB, launchd jobs, Docker and what a restart needs to come back; cached REBOOT_FACTS_MS. */
async function rebootGather(force = false) {
  if (!IS_MAC) return null
  if (!force && rebootFacts.v && Date.now() - rebootFacts.at < REBOOT_FACTS_MS) return rebootFacts.v
  if (rebootFacts.busy) return rebootFacts.busy
  rebootFacts.busy = (async () => {
    const colima = COLIMA_BINS.find((b) => fs.existsSync(b))
    const [tmp, lc, auto, fv, dk] = await Promise.all([
      run('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { timeout: 5_000 }),
      run('/bin/launchctl', ['list'], { timeout: 10_000 }),
      run('/usr/bin/defaults', ['read', '/Library/Preferences/com.apple.loginwindow', 'autoLoginUser'], { timeout: 5_000 }),
      run('/usr/bin/fdesetup', ['status'], { timeout: 5_000 }),
      colima ? run(colima, ['status'], { timeout: 10_000, env: { PATH: `${path.dirname(colima)}:${process.env.PATH ?? '/usr/bin:/bin'}` } }) : null,
    ])
    let clones = null
    if (tmp.ok && tmp.out) {
      const dir = chromeCloneDir(tmp.out)
      try {
        clones = fs.readdirSync(dir).length
      } catch (e) {
        // No clone folder in a readable X folder: Chrome has left none.
        if (e.code === 'ENOENT' && fs.existsSync(path.dirname(dir))) clones = 0
      }
    }
    let freeGB = null
    try {
      const d = diskUse(fs.statfsSync(HOME))
      if (d) freeGB = Math.round(d.avail / 1e9)
    } catch {}
    const v = { clones, freeGB, services: lc.ok ? launchctlList(lc.out, rebootWatchOf(config.reboot)) : null, docker: dk ? (dk.ok ? 'running' : 'stopped') : null, autoLoginUser: auto.ok ? auto.out : '', fileVault: fv.out }
    rebootFacts = { at: Date.now(), v, busy: null }
    return v
  })().finally(() => (rebootFacts.busy = null))
  return rebootFacts.busy
}

/** Why this Mac would not come back by itself after a restart (rebootPreflight, and the agent not under launchd). */
function rebootReasons(f) {
  if (!IS_MAC) return ['정비 재부팅은 macOS 에서만 해요']
  if (!f) return ['재부팅에 필요한 것을 아직 확인하지 못했어요']
  const out = rebootPreflight({ user: os.userInfo().username, autoLoginUser: f.autoLoginUser, fileVault: f.fileVault, background: !!config.background })
  if (!asService) out.push('에이전트가 백그라운드 서비스(launchd)로 돌고 있지 않아요: 재부팅 뒤 다시 뜨지 않아요')
  return out
}

/** What keeps the Mac from restarting now, from the sessions as they are (rebootBlockers). */
function rebootBlocking() {
  const list = []
  for (const [sid, s] of sessions) {
    if (s.closed) continue
    list.push({
      name: path.basename(s.cwd || '') || sid.slice(0, 8),
      working: !!((s.alive && s.turn) || s.check),
      bg: trustOn() ? ownBg(s).length : (s.bgCount ?? 0),
      waiting: !!s.wait,
      card: !!s.card?.open,
      launching: !!(s.launching || s.starting || s.refreshing || s.lightforking),
    })
  }
  if (delegating.size) list.push({ name: '이 맥', delegating: delegating.size })
  return rebootBlockers(list)
}

/** health's `reboot`: the policy, the facts, what would stop it now, the last restart asked for. */
async function rebootHealth() {
  const policy = rebootPolicyOf(config.reboot)
  if (!IS_MAC) return { ...policy, supported: false, facts: null, preflight: [], blockers: [], due: null, last: null }
  // Not waited for: a stale look is refreshed for the next report, so health is never held up by launchctl or colima.
  if (Date.now() - rebootFacts.at >= REBOOT_FACTS_MS) rebootGather().catch(() => {})
  const f = rebootFacts.v
  const facts = { clones: f?.clones ?? null, freeGB: f?.freeGB ?? null, docker: f?.docker ?? null }
  const d = new Date()
  return { ...policy, supported: true, facts, preflight: rebootReasons(f), blockers: rebootBlocking(), due: rebootWhy(policy, { day: d.getDay(), hour: d.getHours() }, facts), last: rebootSummary(rebootRec) }
}

function rebootSave(rec) {
  rebootRec = rec
  writeJson(rebootPath, rec)
}

/** When this Mac booted, from sysctl (CB_BOOTTIME stands in for it in tests). */
async function readBootTime() {
  if (process.env.CB_BOOTTIME) return bootTimeFrom(process.env.CB_BOOTTIME)
  if (!IS_MAC) return null
  return bootTimeFrom('', (await run('/usr/sbin/sysctl', ['-n', 'kern.boottime'], { timeout: 5_000 })).out)
}

/** At start: a restart asked for that the Mac has since booted from is marked back. Nothing more yet. */
async function rebootOnStart() {
  bootAt = await readBootTime()
  if (bootAt == null) bootAt = await new Promise((r) => setTimeout(r, 30_000)).then(readBootTime)
  const rec = rebootRec
  // 'failed' too: a restart command that timed out (or a failure timer) may still have restarted the Mac.
  if (!['requested', 'failed'].includes(rec?.phase) || rebootPhase({ ...rec, phase: 'requested' }, bootAt, Date.now(), rec.failMin) !== 'back') return
  rebootSave({ ...rec, phase: 'back', backAt: Date.now(), bootAfter: bootAt })
  log('info', 'reboot', `정비 재부팅에서 돌아왔어요(${rec.reason || '이유 없음'}, 요청 ${new Date(rec.requestedAt).toISOString()})`)
}

/** Every tick while a restart is asked for: past failMin minutes without a boot, it failed, and the phone is told. */
function rebootWatch() {
  const rec = rebootRec
  // Without this boot's time it cannot tell a Mac that came back from one that never went: say nothing.
  if (bootAt == null || rec?.phase !== 'requested' || rebootPhase(rec, bootAt, Date.now(), rec.failMin) !== 'failed') return
  const min = rebootPolicyOf({ failMin: rec.failMin }).failMin
  rebootSave({ ...rec, phase: 'failed', failedAt: Date.now(), error: `${min}분 안에 재부팅되지 않음` })
  log('warn', 'reboot', `정비 재부팅이 ${min}분 안에 되지 않았어요(저장하지 않은 문서 창 등이 막았을 수 있어요)`)
  emit({ t: 'rebootFailed', id: rec.id, min, at: Date.now() })
}

/**
 * 지금 재부팅: refused while anything is working or the Mac would not come back by itself; otherwise reboot.json
 * (what to compare and reopen after), sessions.json, and the restart (CB_REBOOT_CMD stands in for it in tests).
 */
let rebootAsking = false
async function rebootNow(reason) {
  if (!IS_MAC) return { error: '정비 재부팅은 macOS 에서만 해요' }
  // A second request while the first is still looking (up to 10 s) would pass the check below and restart twice.
  if (rebootAsking || rebootPhase(rebootRec, bootAt, Date.now(), rebootRec?.failMin) === 'waiting') return { error: '이미 재부팅을 요청했어요. 끝나기를 기다리는 중이에요' }
  rebootAsking = true
  try {
    return await rebootNowOnce(reason)
  } finally {
    rebootAsking = false
  }
}

async function rebootNowOnce(reason) {
  const f = await rebootGather(true)
  const pre = rebootReasons(f)
  if (pre.length) return { error: `재부팅 뒤 스스로 돌아오지 못해요: ${pre.join(' / ')}` }
  const blockers = rebootBlocking()
  if (blockers.length) return { error: `지금은 재부팅할 수 없어요: ${blockers.join(' / ')}` }
  const policy = rebootPolicyOf(config.reboot)
  const rec = {
    id: crypto.randomUUID(),
    phase: 'requested',
    reason: String(reason || '사이트에서 지금 재부팅').slice(0, 200),
    requestedAt: Date.now(),
    failMin: policy.failMin,
    bootBefore: bootAt,
    before: { services: f.services ?? {}, docker: f.docker, clones: f.clones, freeGB: f.freeGB },
    resume: [...sessions].map(([sid, s]) => ({ sid, conv: s.conv ?? null, cwd: s.cwd ?? null, runner: s.runner ?? 'claude', account: s.account ?? null, closed: !!s.closed, sleeping: s.alive === false, moved: false })),
  }
  rebootSave(rec)
  saveSessions()
  log('warn', 'reboot', `정비 재부팅을 시작해요: ${rec.reason}`)
  const cmd = process.env.CB_REBOOT_CMD
  const r = cmd ? await run('/bin/sh', ['-c', cmd], { timeout: 20_000 }) : await run('/usr/bin/osascript', ['-e', 'tell application "System Events" to restart'], { timeout: 20_000 })
  if (!r.ok) {
    const error = `재부팅 명령이 실패했어요: ${r.err.slice(0, 200)}`
    rebootSave({ ...rec, phase: 'failed', failedAt: Date.now(), error })
    log('error', 'reboot', error)
    return { error }
  }
  return { id: rec.id }
}

/**
 * Run with node --experimental-vm-modules --input-type=module -e LINK_CHECK <entry>: links <entry> and every file
 * it imports without running any of them, so a missing file or a missing named export fails here instead of at
 * the next start. A node without vm.SourceTextModule skips the check rather than refuse every update.
 */
const LINK_CHECK = `
import vm from 'node:vm'
import fs from 'node:fs'
import path from 'node:path'
if (vm.SourceTextModule) {
  const mods = new Map()
  const local = (file) => mods.get(file) ?? mods.set(file, new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), { identifier: file })).get(file)
  const linker = async (spec, from) => {
    if (!spec.startsWith('.')) {
      if (!mods.has(spec)) {
        const ns = await import(spec)
        const names = Object.keys(ns)
        mods.set(spec, new vm.SyntheticModule(names, function () { for (const n of names) this.setExport(n, ns[n]) }, { identifier: spec }))
      }
      return mods.get(spec)
    }
    const file = path.resolve(path.dirname(from.identifier), spec)
    if (!fs.existsSync(file)) throw new Error(path.basename(from.identifier) + ' 이 가져오는 ' + spec + ' 이 업데이트에 없음')
    return local(file)
  }
  await local(path.resolve(process.argv[1])).link(linker)
}
`

/**
 * Replace this agent's files and start again. Sessions run in tmux and are not touched; what would be lost is
 * only what this process remembers about a turn in progress, which is why it waits for a quiet moment.
 */
async function applyUpdate() {
  const { build, files, seq } = pendingUpdate
  pendingUpdate = null
  // Taken while trust was off, put in place after it was turned on: checked again (REQ-S-095).
  const keeps = trustOn() ? updateKeepsTrust(files, seq, config.updateSeq) : null
  if (keeps) return log('error', 'update', `받아 둔 새 버전(${build})을 깔지 않음: 서버를 믿지 않는 모드에서 ${keeps}`)
  config.updateTried = { build, at: Date.now() }
  writeJson(configPath, config)
  const tmp = fs.mkdtempSync(path.join(STATE_DIR, '.update-'))
  try {
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(tmp, name), text)
      // A file that does not even parse must never replace one that runs.
      execFileSync(process.execPath, ['--check', path.join(tmp, name)], { stdio: 'pipe' })
    }
    // Nor one that parses but cannot start: an import of a file the update left out killed the agent for good
    // (launchd runs agent.mjs itself, so nothing of ours runs to roll it back).
    execFileSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', LINK_CHECK, path.join(tmp, 'agent.mjs')], { stdio: 'pipe', timeout: 20_000 })
    for (const name of Object.keys(files)) fs.renameSync(path.join(tmp, name), path.join(AGENT_DIR, name))
    if (Number.isSafeInteger(seq)) config.updateSeq = seq
    writeJson(configPath, config)
  } catch (e) {
    log('error', 'update', `업데이트를 적용하지 못함 (지금 버전으로 계속): ${String(e.stderr || e.message).slice(0, 300)}`)
    return
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  log('info', 'update', `build ${BUILD} → ${build} 로 바꿈. 다시 시작합니다`)
  saveSessions()
  writeHandoff()
  keepBrowser = true
  flushLogs()
  await sleep(700)
  // The service is brought back by launchd. In a terminal the agent starts its own successor, once the port is free.
  if (asService) process.exit(0)
  startSuccessor()
}

/** In a terminal or under `start` the agent starts its own successor once the port is free (launchd does it for the service). */
function startSuccessor() {
  client?.end()
  server.closeAllConnections?.()
  server.close(() => {
    // A `start` child keeps writing to detached.log and stays detached, so the successor does too.
    const out = detached ? fs.openSync(path.join(STATE_DIR, 'detached.log'), 'a', 0o600) : null
    spawn(process.execPath, [SELF, config.site, '--no-open', ...(detached ? ['--detached'] : []), ...(config.keepAwake ? ['--keep-awake'] : [])], { stdio: out === null ? 'inherit' : ['ignore', out, out], detached: true }).unref()
    process.exit(0)
  })
}

// ---------- conversations on this Mac ----------

/** Where a conversation ran, what it is called and how it started and ended, from the first and last 64 KB. */
function conversationInfo(file, size) {
  const read = (from, len) => {
    const fd = fs.openSync(file, 'r')
    try {
      const buf = Buffer.alloc(Math.min(len, size))
      const n = fs.readSync(fd, buf, 0, buf.length, from)
      return buf.subarray(0, n).toString('utf8').split('\n')
    } finally {
      fs.closeSync(fd)
    }
  }
  const parse = (l) => {
    try {
      return JSON.parse(l)
    } catch {
      return null
    }
  }
  const said = (o) => {
    if (o?.type !== 'user' || o.isMeta || o.isSidechain || o.isCompactSummary) return ''
    const c = o.message?.content
    const t = typeof c === 'string' ? c : Array.isArray(c) ? (c.find((x) => x.type === 'text')?.text ?? '') : ''
    return /^\s*</.test(t) || /^Caveat: /.test(t) ? '' : t.replace(/\s+/g, ' ').trim().slice(0, 160)
  }
  const head = read(0, 65536).map(parse).filter(Boolean)
  const end = (size > 65536 ? read(size - 65536, 65536).slice(1) : []).map(parse).filter(Boolean)
  const all = [...head, ...end]
  const named = all.filter((o) => (o.type === 'custom-title' && o.customTitle) || (o.type === 'ai-title' && o.aiTitle)).at(-1)
  return {
    cwd: all.find((o) => typeof o.cwd === 'string')?.cwd ?? '',
    title: String(named?.customTitle ?? named?.aiTitle ?? '').slice(0, 80),
    first: head.map(said).find(Boolean) ?? '',
    last: [...all].reverse().map(said).find(Boolean) ?? '',
  }
}

// ---------- after a restart of the Mac ----------

/**
 * When each session was last seen running is written down every minute; one that ended is crossed out at once.
 * So after the Mac restarts, a session whose terminal is gone but was running until shortly before is one the
 * restart took: it is opened again on the same conversation. One that a person ended is left alone.
 */
const REVIVE_WITHIN = 12 * 3_600_000
const REVIVE_MAX = 5
setInterval(async () => {
  let changed = false
  for (const s of sessions.values()) {
    if (s.reviving || s.refreshing || s.starting) continue
    if (await alive(s)) {
      if (Date.now() - (s.aliveAt ?? 0) > 50_000) (s.aliveAt = Date.now()), (changed = true)
    } else if (s.aliveAt) (delete s.aliveAt), (changed = true)
  }
  if (changed) saveSessions()
}, 60_000).unref()

async function reviveAfterRestart() {
  const due = []
  for (const [sid, s] of sessions) if (s.aliveAt && Date.now() - s.aliveAt < REVIVE_WITHIN && !(await alive(s))) due.push([sid, s])
  due.sort((a, b) => b[1].aliveAt - a[1].aliveAt)
  for (const [sid, s] of due.slice(REVIVE_MAX)) {
    delete s.aliveAt
    log('warn', 'revive', `다시 켜진 뒤 되살릴 세션이 ${REVIVE_MAX}개를 넘어 이 세션은 그대로 둠 (글을 보내면 다시 열림)`, sid)
  }
  for (const [sid, s] of due.slice(0, REVIVE_MAX)) {
    s.reviving = true
    log('info', 'revive', `맥이 다시 켜진 것 같아 같은 대화로 다시 엶 (마지막으로 살아 있던 때: ${new Date(s.aliveAt).toLocaleString('ko-KR')})`, sid)
    try {
      await refresh(sid, s)
      // Said in the conversation now if the page is linked, else as soon as it is (welcome).
      if (await alive(s)) anyWelcomed() ? note(sid, '🔁 맥이 다시 켜져서 세션을 같은 대화로 다시 열었어요.') : (s.revived = true)
    } finally {
      s.reviving = false
    }
  }
  if (due.length) saveSessions()
}

// ---------- the web servers a session started ----------
//
// A session that runs a dev server (npm run dev, python -m http.server) gets a computer button on its page: the
// page opens http://localhost:<port> itself on this Mac, or through the site (the `http` command) anywhere else.
// A server is the session's when its process descends from the session's terminal; failing that, when it runs in the
// session's folder or in a folder inside it of the same git repository (the closest session folder wins).

const SERVERS_MS = 10_000
/** The largest answer the `http` command carries back (it goes as base64 through the bridge tab). */
const HTTP_MAX = 16 * 1024 * 1024
let serversAt = 0
let scanning = false
/** `${pid}:${port}` -> { http, title, at }: whether a listener answers HTTP, asked once a minute. */
const probed = new Map()

/** A local preview's WebSockets to localhost: '<link kind>:<id>' -> { ws, next, waiting, link, id }. */
const wsConns = new Map()
/** The ids of the WebSockets one linked server opened, as it named them. */
const wsIdsOf = (link) => [...wsConns.values()].filter((c) => c.link === link).map((c) => c.id)

function wsStep(id, c, m) {
  // To the server that opened it, whichever command or socket event says it.
  const say = (msg) => emitTo(c.link, { t: 'ws', id: c.id, ...msg })
  if (m.op === 'open') {
    const server = [...sessions.values()].flatMap((s) => s.servers ?? []).find((x) => x.port === Number(m.port))
    if (!server) return wsConns.delete(id), say({ op: 'error', error: `이 맥에 세션이 띄운 ${m.port} 포트 서버가 없어요` })
    if (typeof WebSocket !== 'function') return wsConns.delete(id), say({ op: 'error', error: '이 맥의 Node 에 WebSocket 이 없어요(22 이상)' })
    let ws
    try {
      ws = c.ws = new WebSocket(`ws://${server.host}:${server.port}${String(m.path).startsWith('/') ? m.path : '/'}`, (m.protocols ?? []).map(String))
    } catch (e) {
      return wsConns.delete(id), say({ op: 'error', error: e.message })
    }
    ws.binaryType = 'arraybuffer'
    let opened = false
    ws.onopen = () => ((opened = true), say({ op: 'open', protocol: ws.protocol }))
    ws.onmessage = (e) => (typeof e.data === 'string' ? say({ op: 'msg', data: e.data }) : say({ op: 'msg', binary: true, data: Buffer.from(e.data).toString('base64') }))
    ws.onclose = (e) => wsConns.get(id) === c && (wsConns.delete(id), say(opened ? { op: 'close', code: e.code, reason: e.reason } : { op: 'error', error: `localhost:${server.port} 가 웹소켓을 받지 않아요` }))
    ws.onerror = () => {}
    return
  }
  if (m.op === 'send' && c.ws?.readyState === 1) return void c.ws.send(m.binary ? Buffer.from(String(m.data), 'base64') : String(m.data))
  if (m.op === 'close') {
    wsConns.delete(id)
    const code = Number(m.code)
    try {
      c.ws?.close(code === 1000 || (code >= 3000 && code < 5000) ? code : 1000)
    } catch {}
  }
}

async function probe(host, port) {
  try {
    const r = await fetch(`http://${host}:${port}/`, { redirect: 'manual', signal: AbortSignal.timeout(1500) })
    let title = ''
    if (/html/i.test(r.headers.get('content-type') ?? '')) title = /<title[^>]*>([^<]{1,120})/i.exec((await r.text()).slice(0, 65_536))?.[1]?.trim() ?? ''
    else r.body?.cancel().catch(() => {})
    return { http: true, title }
  } catch {
    return { http: false, title: '' }
  }
}

async function scanServers() {
  if (scanning || ![...sessions.values()].some((s) => s.alive !== false)) return
  scanning = true
  try {
    // Listening sockets that a browser on this Mac reaches as localhost: loopback or every address.
    const ls = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'], { timeout: 10_000 })
    const byPort = new Map()
    let pid = 0
    for (const line of ls.out.split('\n')) {
      if (line[0] === 'p') pid = Number(line.slice(1))
      const m = line[0] === 'n' && /^(.*):(\d+)$/.exec(line.slice(1))
      if (!m || !['*', '127.0.0.1', '[::1]', '0.0.0.0', '[::]'].includes(m[1])) continue
      const port = Number(m[2])
      if (pid === process.pid || port === config.port) continue
      const prev = byPort.get(port)
      // Asked for by number: 127.0.0.1 when the server listens there at all, [::1] only when that is all it has.
      if (!prev || (prev.host === '[::1]' && m[1] !== '[::1]')) byPort.set(port, { pid, port, host: m[1] === '[::1]' ? '[::1]' : '127.0.0.1' })
    }
    const found = [...byPort.values()]
    const ps = await run('ps', ['-A', '-o', 'pid=,ppid='])
    const parent = new Map(ps.out.split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((r) => r.length === 2))
    const pids = [...new Set(found.map((f) => f.pid))]
    const cwds = new Map()
    if (pids.length) {
      const c = await run('lsof', ['-a', '-d', 'cwd', '-p', pids.join(','), '-Fpn'], { timeout: 10_000 })
      let p = 0
      for (const line of c.out.split('\n')) line[0] === 'p' ? (p = Number(line.slice(1))) : line[0] === 'n' && cwds.set(p, line.slice(1))
    }
    // Whose terminal each server descends from: that session's alone, whatever its folder says.
    const live = [...sessions].filter(([, s]) => s.alive !== false)
    const panes = new Map()
    for (const [sid, s] of live) panes.set(Number((await tmux('display-message', '-p', '-t', pane(s), '#{pane_pid}')).out) || 0, sid)
    const owner = new Map()
    for (const f of found) {
      for (let p = f.pid, n = 0; p > 1 && n < 64 && !owner.has(f); p = parent.get(p) ?? 0, n++) if (panes.has(p)) owner.set(f, panes.get(p))
    }
    // The rest by folder: the session's folder itself, or a folder inside it in the same git repository. A session in a
    // folder of projects (~/projects) does not get every project's server; the closest session folder wins.
    const top = new Map()
    const gitTop = async (dir) => {
      if (!top.has(dir)) top.set(dir, (await git(dir, 'rev-parse', '--show-toplevel')).out || null)
      return top.get(dir)
    }
    for (const f of found) {
      const cwd = cwds.get(f.pid)
      if (owner.has(f) || !cwd) continue
      let best = null
      for (const [sid, s] of live) {
        // Home or / says nothing: every server is in there.
        const folder = s.cwd && s.cwd !== HOME && s.cwd !== '/' ? path.resolve(s.cwd) : null
        if (!folder || !(cwd === folder || cwd.startsWith(`${folder}/`))) continue
        if (cwd !== folder && (!(await gitTop(cwd)) || (await gitTop(cwd)) !== (await gitTop(folder)))) continue
        if (!best || folder.length > best.len) best = { sid, len: folder.length }
      }
      if (best) owner.set(f, best.sid)
    }
    // Asked only of servers a session started: every other program listening on this Mac is left alone (R1-I5).
    for (const f of found.filter((x) => owner.has(x))) {
      const k = `${f.pid}:${f.port}`
      if (!probed.has(k) || Date.now() - probed.get(k).at > 60_000) probed.set(k, { ...(await probe(f.host, f.port)), at: Date.now() })
    }
    for (const k of probed.keys()) if (!found.some((f) => owner.has(f) && `${f.pid}:${f.port}` === k)) probed.delete(k)
    for (const [sid, s] of live) {
      const mine = found.filter((f) => owner.get(f) === sid && probed.get(`${f.pid}:${f.port}`)?.http)
      const servers = mine.sort((a, b) => a.port - b.port).map((f) => ({ port: f.port, host: f.host, pid: f.pid, title: probed.get(`${f.pid}:${f.port}`).title }))
      if (JSON.stringify(servers) !== JSON.stringify(s.servers ?? [])) (s.servers = servers), publish(sid, s)
    }
  } finally {
    scanning = false
  }
}

// ---------- loops ----------

let ticking = false
let foldersBusy = 0
setInterval(async () => {
  if (ticking || !anyWelcomed()) return
  ticking = true
  try {
    // Only when it is due (REQ-F-832): the night window, `always`, or 지금 업데이트. The 60 s wait for the agent's own
    // few-second actions counts from then, not from when the update came (hours earlier at night).
    if (pendingUpdate && updateDue(updatePolicyOf(config.update), new Date().getHours(), pendingUpdate.now, sessionsWorking())) {
      pendingUpdate.dueAt ??= Date.now()
      if (!midAction() || Date.now() - pendingUpdate.dueAt > RESTART_WAIT_MS) return await applyUpdate()
    }
    if (restartWanted && (!midAction() || Date.now() - restartWanted > RESTART_WAIT_MS)) {
      log('info', 'agent', asService ? '사이트의 요청으로 다시 시작합니다 (launchd 가 다시 띄움)' : '사이트의 요청으로 다시 시작합니다 (후속 프로세스를 띄움)')
      saveSessions()
      writeHandoff()
      keepBrowser = true
      releaseLid()
      if (!asService) return setTimeout(startSuccessor, 300)
      return setTimeout(() => process.exit(0), 300)
    }
    try {
      rebootWatch()
    } catch (e) {
      log('error', 'reboot', e.message)
    }
    // Not waited for: lsof can take a second, and the conversations must not.
    if (Date.now() - serversAt >= SERVERS_MS) (serversAt = Date.now()), scanServers().catch((e) => log('warn', 'servers', e.message))
    for (const [sid, s] of sessions) {
      if (Date.now() - (s.statusAt ?? 0) >= STATUS_MS) {
        s.statusAt = Date.now()
        // What is known is still said on time (a server that just linked waits for it): only the look waits.
        if (lookDue(s)) await watch(sid, s)
        else publish(sid, s)
      }
      await readPreview(sid, s)
      // Not waited for either: one folder of 36 repositories took 25 s (git and `gh pr view` per repository), and a
      // Mac with 90 sessions took 139 s a round. One sync per session at a time, a few sessions at once.
      if (s.alive && !s.folderBusy && foldersBusy < FOLDER_PAR && Date.now() - (s.folderAt ?? 0) >= FOLDER_MS) {
        s.folderBusy = true
        foldersBusy++
        syncFolder(sid, s)
          .catch((e) => log('warn', 'folder', e.message, sid))
          .finally(() => {
            s.folderBusy = false
            foldersBusy--
          })
      }
    }
  } catch (e) {
    log('error', 'tick', e.stack || e.message)
  } finally {
    ticking = false
  }
}, TAIL_MS)

// The conversations have their own timer (REQ-F-386): a reply that reached the transcript goes out within 700 ms,
// whatever the screen reads and folder syncs of the other sessions are doing. tail() is synchronous (file reads only).
setInterval(() => {
  // Leaving (update, restart): the handoff already holds the offsets the next agent starts from.
  if (keepBrowser || !anyWelcomed()) return
  stats.lastTail = Date.now()
  for (const [sid, s] of sessions) {
    try {
      tail(sid, s)
    } catch (e) {
      log('error', 'tail', e.stack || e.message, sid)
    }
  }
}, TAIL_MS)

// ---------- http (loopback only) ----------

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin
  // The local screen first: its own page, at this address, with its own sign-in (REQ-S-097).
  if (/^\/local(\/|$|\?)/.test(req.url ?? '')) {
    try {
      return await localHttp(req, res, new URL(req.url, 'http://127.0.0.1'))
    } catch (e) {
      log('error', 'localui', e.stack || e.message)
      if (!res.headersSent) res.writeHead(500).end()
      return
    }
  }
  // Only the configured site's pages may talk to this agent.
  if (origin && origin !== SITE_ORIGIN) return res.writeHead(403).end()
  const cors = {
    'Access-Control-Allow-Origin': SITE_ORIGIN,
    'Access-Control-Allow-Headers': 'content-type, x-bridge-key',
    'Access-Control-Allow-Private-Network': 'true',
    Vary: 'Origin',
  }
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()
  const url = new URL(req.url, 'http://127.0.0.1')
  const key = req.headers['x-bridge-key'] || url.searchParams.get('key') || ''
  // Compared as bytes: a key of the right length in characters but not in bytes must not throw (and end the agent).
  const given = Buffer.from(String(key))
  const same = (k) => {
    const mine = Buffer.from(k)
    return given.length === mine.length && crypto.timingSafeEqual(given, mine)
  }
  // A hook may also come with the agent's key: a session started before the hook key keeps sending that until it ends.
  const hookPath = req.method === 'POST' && (url.pathname === '/hook' || url.pathname === '/statusline' || url.pathname === '/delegate' || url.pathname === '/askpass' || url.pathname === '/visible-login')
  // While this Mac does not trust the server, the bridge tab's key (which the server's page holds) opens no hook
  // entrance: a forged hook could switch a session's conversation or release held messages (REQ-S-094).
  const relayKey = same(config.key) || (config.oldKey && Date.now() < config.oldKey.until && same(config.oldKey.key))
  const keyOk = (relayKey && !(hookPath && trustOn())) || (hookPath && same(config.hookKey))
  // The headless browser's first address (startBackground): no key with it, its one-time token is the proof.
  if (req.method === 'GET' && url.pathname === '/bg-open') {
    const to = takeBgOpen(url.searchParams.get('t'))
    return to ? res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end() : res.writeHead(404).end()
  }
  // Lets a second agent started on the same port recognise this one. Says nothing else.
  if (req.method === 'GET' && url.pathname === '/ping') return res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end('{"agent":"claude-bridge"}')
  // The first request on the new key after a change: the change is taken up (REQ-S-084). Hooks use their own key.
  if (same(config.key)) {
    const kl = noteTook(config.keyLog, Date.now())
    if (kl !== config.keyLog) {
      config.keyLog = kl
      writeJson(configPath, config)
      log('info', 'link', `연동 탭이 새 키로 옴 (바꾸고 ${Math.round((kl[0].took - kl[0].at) / 1000)}초 뒤)`)
    }
  }
  if (!keyOk) {
    if (key && !trustOn() && (config.retiredKeys ?? []).includes(keyPrint(key))) {
      if (url.searchParams.get('bg') === '1' && config.background) restartBgForKey()
      else reopenLink(req.headers['user-agent'], key)
    }
    return res.writeHead(401, cors).end()
  }
  // 로컬로 바꾸기 버튼 (REQ-F-926): the site's page in this Mac's own browser (it holds this agent's key) asks it to
  // switch to its local server, as `local --full on` at its terminal does, and gets the one-time link to open.
  if (req.method === 'POST' && url.pathname === '/localfull/on') return localFullFromPage(res, cors)
  // Which host this is, for a page of the site on this Mac: it opens a session's localhost server directly.
  if (req.method === 'GET' && url.pathname === '/host') return res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify({ hostId: config.hostId }))

  // Claude Code's hooks, from this Mac only (with the hook key, read by curl from a file).
  if (req.method === 'POST' && url.pathname === '/hook') {
    const chunks = []
    for await (const c of req) chunks.push(c)
    let ev = null
    try {
      ev = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {}
    const sid = url.searchParams.get('sid') || ''
    // Answered before the hook is handled: Claude Code waits on this answer to run the tool.
    let answer = null
    try {
      if (ev?.hook_event_name === 'PreToolUse') answer = await langGuard(sid, ev)
      else if (ev?.hook_event_name === 'PermissionRequest') answer = autoAllowAnswer(sid, ev)
    } catch (e) {
      log('warn', 'lang', e.message, sid)
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer ?? {}))
    try {
      if (!ev) throw new Error('JSON 이 아님')
      await onHook(sid, ev)
    } catch (e) {
      log('warn', 'hook', `훅을 처리하지 못함: ${e.message}`)
    }
    return
  }
  // A video or other file for a message, from the bridge tab (REQ-F-761, REQ-F-830): saved with the pictures, where a session may read.
  if (req.method === 'POST' && url.pathname === '/file') {
    if (trustOn() && trustMode() === 'enforce') {
      trust.audit('refused /file')
      return void res.writeHead(403, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, error: '이 맥은 서버를 믿지 않는 모드라 영상·파일을 받지 않아요' }))
    }
    try {
      const file = await saveIncomingFile({ id: url.searchParams.get('id') || '', name: url.searchParams.get('name'), sid: url.searchParams.get('sid'), body: req })
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, path: file }))
    } catch (e) {
      res.writeHead(e.code === 400 ? 400 : 413, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, error: e.message }))
    }
    return
  }
  // sudo in a session, through its helper (agent/guard.mjs askpassScript): the password, once the server says this
  // session may have it (REQ-F-764). Nothing printed, and sudo fails as it would without a terminal, otherwise.
  if (req.method === 'POST' && url.pathname === '/askpass') {
    for await (const _ of req);
    const sid = url.searchParams.get('sid') || ''
    const s = sessions.get(sid)
    if (!s) return void res.writeHead(403).end()
    if (enforcing()) return (note(sid, '🔐 이 맥은 서버를 믿지 않는 모드라 sudo 에 비밀번호를 넘기지 않아요.', 'warn'), void res.writeHead(403).end())
    const what = s.lastTool?.name === 'Bash' ? String(s.lastTool.input?.command ?? '') : ''
    // The kept password goes only to a sudo the guard saw in the command (REQ-F-759 asked about it). One it could not
    // read (`s\udo`, `su""do`, `$x`, inside a script) asks for the password again, kept or not (1.411).
    const seen = s.lastTool?.name === 'Bash' && riskyCall(s.lastTool) === SUDO_WHY
    const a = await sudoAsk(sid, seen ? what : `(명령에 sudo 가 보이지 않음) ${what || 'sudo'}`, { fresh: !seen })
    if (!a.ok || !sudoPass) {
      note(sid, `🔐 sudo 에 비밀번호를 넘기지 않았어요: ${a.error ?? '관리자 권한이 닫혔어요'}`, 'warn')
      return void res.writeHead(403).end()
    }
    log('info', 'sudo', '세션의 sudo 에 관리자 비밀번호를 넘김', sid)
    return void res.writeHead(200, { 'Content-Type': 'text/plain' }).end(sudoPass.pw)
  }
  // The bridge MCP server of a session asks here (REQ-F-760); the server does the work and answers 'delegated'.
  if (req.method === 'POST' && url.pathname === '/delegate') {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const sid = url.searchParams.get('sid') || ''
    let b = null
    try {
      b = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {}
    const answer = !sessions.has(sid) ? { ok: false, error: '이 세션을 에이전트가 모릅니다' } : !b || typeof b.op !== 'string' ? { ok: false, error: '요청이 올바르지 않아요' } : b.op === 'attach' ? attachFile(sid, b.args) : b.op === 'read_session' ? await readSession(sid, b.args) : await delegate(sid, b.op, b.args)
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer))
    return
  }
  if (req.method === 'POST' && url.pathname === '/statusline') {
    const chunks = []
    for await (const c of req) chunks.push(c)
    let line = 'claude'
    try {
      const d = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const sid = url.searchParams.get('sid') || ''
      const s = sessions.get(sid)
      const pct = (v) => (typeof v === 'number' ? Math.round(v) : null)
      const usage = { context: pct(d.context_window?.used_percentage), window: Number(d.context_window?.context_window_size) || null, fiveHour: pct(d.rate_limits?.five_hour?.used_percentage), week: pct(d.rate_limits?.seven_day?.used_percentage), fiveHourResetsAt: Number(d.rate_limits?.five_hour?.resets_at) * 1000 || null, weekResetsAt: Number(d.rate_limits?.seven_day?.resets_at) * 1000 || null, cost: typeof d.cost?.total_cost_usd === 'number' ? Math.round(d.cost.total_cost_usd * 100) / 100 : null }
      if (s) {
        s.usage = usage
        if (d.effort?.level) s.effort = String(d.effort.level)
        if (usage.context != null) s.context = `${usage.context}%`
        publish(sid, s)
      }
      line = [d.model?.display_name, usage.cost != null ? `$${usage.cost}` : null, usage.context != null ? `ctx ${usage.context}%` : null].filter(Boolean).join(' · ') || 'claude'
    } catch {}
    return res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(line)
  }
  // `link --visible` on this machine (REQ-F-833): the same as the site's "보이는 창으로 로그인".
  if (req.method === 'POST' && url.pathname === '/visible-login') {
    const r = await startVisibleLogin()
    if (r.ok) repaired('background', `이 기기 터미널에서 요청: ${r.note}`)
    return res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(r))
  }
  // The headless page says the proxy turned its requests away (web/relay.js): only a background page is listened to.
  if (req.method === 'POST' && url.pathname === '/login-state') {
    let b = {}
    try {
      const chunks = []
      for await (const c of req) if (chunks.push(c) > 16) break
      b = JSON.parse(Buffer.concat(chunks).toString('utf8').slice(0, 4096))
    } catch {}
    if (b?.required === true && clientBg && (url.searchParams.get('tab') || '') === clientTab) noteLoginNeed(b.why)
    return res.writeHead(204, cors).end()
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
    // One tab at a time. A tab the agent just opened (takeover) wins; any other tab is turned away while the
    // current one is alive, so a forgotten tab's automatic reconnect cannot pull the agent away from it.
    // While this Mac is on its local server (local --full), no tab of the site links it: one link at a time (REQ-F-900).
    // With local --full both the site stays linked beside it (REQ-F-924).
    if (siteBlocked()) return res.end('data: {"t":"busy","local":true}\n\n')
    const tab = url.searchParams.get('tab') || ''
    const isBg = url.searchParams.get('bg') === '1'
    const alive = client && Date.now() - clientSeen < 45_000
    // While 헤드리스 연동 모드 is on, the headless browser's tab holds the link: a visible tab, even one the
    // agent opened, waits behind it (else the two would take the link from each other in turn).
    // `headless` tells the page the link is in good hands, so it says nothing instead of a warning.
    // Not while the headless page is stuck at the proxy's sign-in (REQ-F-833): a visible tab of the site that still
    // gets through takes the link, and with it the "로그인 필요" report reaches the server.
    if (alive && clientTab !== tab && clientBg && !isBg && bg.loginNeed) log('info', 'link', '헤드리스 페이지가 로그인 필요라 보이는 탭이 연동을 넘겨받음')
    else if (alive && clientTab !== tab && clientBg && !isBg && config.background) return res.end('data: {"t":"busy","headless":true}\n\n')
    else
    if (alive && clientTab !== tab && !isBg && url.searchParams.get('takeover') !== '1') return res.end(`data: ${JSON.stringify({ t: 'busy', ...(clientBg ? { headless: true } : {}) })}\n\n`)
    client?.end('data: {"t":"replaced"}\n\n')
    client = res
    clientTab = tab
    clientBg = isBg
    clientRekey = url.searchParams.get('rekey') === '1'
    clientOldKey = !same(config.key)
    // Asked again when the timer fires: two tabs linking within those 3 s would otherwise change the key twice, and
    // the second change drops the first key at once instead of letting it work OLD_KEY_MS longer.
    if ((config.keyGen ?? 1) < KEY_GEN && clientRekey) setTimeout(() => (config.keyGen ?? 1) < KEY_GEN && rotateKey('1.140 이전에 만든 키라 한 번 바꿈', 'gen'), 3000).unref?.()
    // The headless browser keeps the page it opened, so its relay can be older than the site's and never offer to
    // take a new key. Started again (once per agent build) it loads the current page, and the key changes then.
    else if ((config.keyGen ?? 1) < KEY_GEN && isBg && config.background && config.bgRelayRestart !== BUILD) {
      config.bgRelayRestart = BUILD
      writeJson(configPath, config)
      log('info', 'link', '헤드리스 연동 페이지가 옛 버전이라 다시 띄움 (에이전트 키를 바꾸려고)')
      setTimeout(() => {
        bg.restarts = 0
        stopBackground()
        setTimeout(startBackground, 2000)
      }, 3000).unref?.()
    }
    clientSeen = Date.now()
    for (const s of sessions.values()) s.statusKey = null
    log('info', 'link', '연동 페이지 연결됨')
    Object.assign(stats, { pageConnectedAt: Date.now(), pageConnects: stats.pageConnects + 1 })
    // A named event the page can hear (a comment line is invisible to it): silence then means a stalled stream.
    const ping = setInterval(() => res.write('event: beat\ndata: 1\n\n'), 5_000)
    req.on('close', () => {
      clearInterval(ping)
      if (client === res) {
        client = null
        resetLink(siteLink)
        log('warn', 'link', '연동 페이지 끊김')
      }
    })
    return hello(siteLink)
  }
  if (req.method === 'POST' && url.pathname === '/cmd') {
    const chunks = []
    let size = 0
    for await (const c of req) {
      size += c.length
      if (size > 256 * 1024 * 1024) return res.writeHead(413, cors).end()
      chunks.push(c)
    }
    let cmd
    try {
      cmd = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return res.writeHead(400, cors).end()
    }
    // A tab of the site has no say while this Mac is on its local server (local --full).
    if (siteBlocked()) return res.writeHead(409, { ...cors, 'Content-Type': 'application/json' }).end('{"ok":false,"error":"로컬 전체 화면으로 연동 중"}')
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end('{"ok":true}')
    if ((url.searchParams.get('tab') || clientTab) === clientTab) clientSeen = Date.now()
    return runCommand(cmd)
  }
  res.writeHead(404, cors).end()
})

/**
 * A command from the linked server: through the bridge tab (/cmd), or from this Mac's own local server (local: the
 * local --full relay). The site's commands pass the trust gate; the local server's are the person at this Mac's, who
 * came in through a one-time link from its terminal, as on the local screen (REQ-S-105): not asked for a device's
 * signature, marked as this Mac's own, and written to trust's log while trust is on.
 */
async function runCommand(cmd, { local = false } = {}) {
  if (!cmd || typeof cmd !== 'object') return
  const fn = commands[cmd.t]
  if (!fn) return
  // Run as that link's (REQ-F-924): its answers go back to it alone, its logs and line counts are its own.
  return via.run(local ? localLink : siteLink, () => runLinked(cmd, fn, local))
}
async function runLinked(cmd, fn, local) {
  if (local) {
    delete cmd.signed
    cmd.signed = 'local'
  } else {
    // Signed by a paired device, or not run at all, while this Mac does not trust the server (REQ-S-091).
    cmd = trustGate(cmd)
    if (!cmd) return
  }
  const quiet = ['voice', 'welcome', 'rehello', 'groups', 'marks', 'screen', 'resync', 'ping', 'check', 'report', 'dirs', 'trashinfo', 'disk', 'skills', 'readfile', 'http', 'ws', 'log', 'putimg', 'events', 'img', 'forget', 'export', 'adapter', 'translate', 'talk'].includes(cmd.t)
  if (local && !quiet && trustOn()) trust.audit(`localfull ${cmd.t}${cmd.sid ? ` ${String(cmd.sid).slice(0, 8)}` : ''}`)
  if (cmd.t !== 'ping') ((stats.commands++), (stats.lastCommand = { t: cmd.t, sid: cmd.sid, ts: Date.now() }))
  if (!quiet) log('info', cmd.t, cmd.t === 'send' ? `글 ${String(cmd.text).length}자${cmd.files?.length ? ` + 그림 ${cmd.files.length}장` : ''}` : cmd.t === 'key' ? cmd.keys.join(' ') : cmd.t === 'answer' ? `${cmd.n}번` : cmd.cwd ? `폴더 ${String(cmd.cwd).length}자` : '요청 받음', cmd.sid)
  try {
    await fn(cmd)
  } catch (e) {
    log('error', cmd.t, `실패: ${e.stack || e.message}`, cmd.sid)
    emit({ t: 'error', sid: cmd.sid, reqId: cmd.reqId, message: e.message })
  }
  if (typeof cmd.sid === 'string' && sessions.has(cmd.sid)) knownBy(origin(), cmd.sid, REOPENS.has(cmd.t))
}
/** Commands that start a session here, or open an ended one again (resume). */
const REOPENS = new Set(['new', 'open'])
/**
 * A server sent a command about this session, so it has it: no sessadd to it (REQ-F-924). One that started it here
 * (new, or resume of one ended) is told again to the other, to open it there if it ended there (a server opens only
 * one of this Mac's that is closed, so telling one that is open changes nothing).
 */
function knownBy(link, sid, started) {
  if (!link) return
  link.known.add(sid)
  // Only on a Mac set to link both (agent.json localFull.both stays after local --full off): no mark on others.
  if (!started || !localFullNow().both) return
  const s = sessions.get(sid)
  // The other server even when it is not linked now, or local --full is off: told when both are linked again
  // (commands.welcome, announceSessions; only they read it). Kept with the session across a restart.
  for (const l of [siteLink, localLink]) {
    if (l === link) continue
    l.hidden.delete(sid)
    l.known.delete(sid)
    l.asked.delete(sid)
    reopenOf(s).add(l.kind)
  }
  saveSessions()
}
/** The servers a session is to be told to open again (REQ-F-924): a Set, from sessions.json's list too. */
function reopenOf(s) {
  if (!(s.reopenFor instanceof Set)) s.reopenFor = new Set((Array.isArray(s.reopenFor) ? s.reopenFor : []).filter((k) => k === 'site' || k === 'local'))
  return s.reopenFor
}
/** A session gone from this Mac: no server is taken to know it any more, so one opened again is told anew. */
function forgetLinked(sid) {
  for (const l of [siteLink, localLink]) (l.known.delete(sid), l.asked.delete(sid))
}

if (doctorOnly) {
  await runChecks()
  printChecks()
  const bad = checks.filter((c) => c.level === 'fail')
  console.log(bad.length ? `\n해결할 것 ${bad.length}개. 고친 뒤 다시 실행해 보세요.` : '\n세션을 시작할 수 있는 상태입니다.')
  process.exit(bad.length ? 1 : 0)
}

if (serviceCmd === 'install') {
  if (!IS_MAC && !IS_LINUX) {
    console.error('백그라운드 서비스 설치는 macOS 와 Linux(systemd) 에서만 됩니다.')
    process.exit(1)
  }
  if (IS_LINUX && !systemctl('--version').ok) {
    console.error('systemctl --user 를 쓸 수 없습니다. systemd 가 없는 시스템이면 에이전트를 터미널에서 직접 실행해 주세요 (install.sh 에 --foreground).')
    process.exit(1)
  }
  // Asked for by name: the service goes in and supervisor none goes back to the default (auto).
  if (config.supervisor === 'none') {
    delete config.supervisor
    writeJson(configPath, config)
    console.log('agent.json 의 supervisor: none 을 지우고 서비스를 설치합니다.')
  }
  await runChecks()
  printChecks()
  // Whatever agent runs now (one left in a terminal, or an older service) gives way to the service.
  serviceOff()
  const oldPid = Number(readJson(PID_FILE, 0))
  // A pid file can outlive its process and the number can be reused: only an agent is ever signalled.
  if (oldPid && oldPid !== process.pid && pidCommand(oldPid).includes('agent.mjs')) {
    try {
      process.kill(oldPid, 'SIGTERM')
    } catch {}
  }
  for (let i = 0; i < 20 && (await pingAgent()); i++) await sleep(250)
  // launchd and systemd start programs with a bare PATH: the service gets the one this terminal has, where tmux, git and claude were found.
  const env = { PATH: process.env.PATH, HOME, LANG: process.env.LANG || 'en_US.UTF-8', ...(process.env.CLAUDE_BRIDGE_HOME ? { CLAUDE_BRIDGE_HOME: STATE_DIR } : {}), ...(process.env.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: CLAUDE_DIR } : {}), ...(process.env.CLAUDE_BRIDGE_LABEL ? { CLAUDE_BRIDGE_LABEL: LABEL } : {}) }
  // The `node` on PATH rather than the resolved binary: a Homebrew upgrade moves the latter to a new versioned folder.
  const found = (await run('/usr/bin/which', ['node'])).out
  const nodePath = found && fs.existsSync(found) ? found : process.execPath
  const logFile = path.join(STATE_DIR, 'service.log')
  fs.mkdirSync(path.dirname(SERVICE_FILE), { recursive: true })
  let boot
  if (IS_MAC) {
    const x = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    fs.writeFileSync(
      PLIST,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${x(LABEL)}</string>
  <key>ProgramArguments</key><array><string>${x(nodePath)}</string><string>${x(SELF)}</string><string>--service</string></array>
  <key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => `<key>${x(k)}</key><string>${x(v)}</string>`).join('')}</dict>
  <key>WorkingDirectory</key><string>${x(HOME)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${x(logFile)}</string>
  <key>StandardErrorPath</key><string>${x(logFile)}</string>
</dict></plist>
`,
    )
    boot = launchctl('bootstrap', DOMAIN, PLIST)
    if (!boot.ok && !serviceLoaded()) launchctl('load', '-w', PLIST)
  } else {
    fs.writeFileSync(UNIT, systemdUnit({ node: nodePath, self: SELF, home: HOME, log: logFile, env }))
    systemctl('daemon-reload')
    boot = systemctl('enable', '--now', `${LABEL}.service`)
  }
  let up = false
  for (let i = 0; i < 40 && !up; i++) {
    await sleep(250)
    // The service moves to the next port when this one is taken, and writes that down.
    config.port = readJson(configPath, config).port
    up = await pingAgent()
  }
  if (!up) {
    console.error(`\n서비스를 등록했지만 에이전트가 응답하지 않습니다. 로그를 확인해 주세요: ${logFile}\n  ${boot.ok ? '' : boot.out.trim()}`)
    process.exit(1)
  }
  if (IS_MAC)
    console.log(`
백그라운드 서비스로 설치했습니다. 이 터미널은 닫아도 됩니다.
  · 맥에 로그인하면 에이전트가 자동으로 켜집니다. 화면에는 아무것도 뜨지 않습니다.
  · 에이전트는 혼자서는 바깥과 통신하지 않습니다. 이 맥의 브라우저에 연동 페이지를 열어 둔 동안만 사이트에 연결됩니다:
      ${config.site}/bridge
  · 상태: node ${SELF} service status     제거: node ${SELF} service uninstall
`)
  else {
    const linger = lingerOn()
    console.log(`
백그라운드 서비스(systemd --user)로 설치했습니다. 이 터미널은 닫아도 됩니다.${linger === false ? `
  · 지금은 로그아웃하면 서비스도 멈추고, 재부팅 뒤에는 로그인해야 켜집니다. 늘 켜 두려면 (관리자 권한):
      ${LINGER_FIX}` : ''}
  · 에이전트는 혼자서는 바깥과 통신하지 않고, 이 기기의 브라우저에 열린 연동 페이지를 거쳐 사이트에 붙습니다.
    화면 없는 서버라면 헤드리스 브라우저(Chrome 또는 Chromium)가 그 페이지를 엽니다:
      1. 다른 기기에서 ${config.site} 에 로그인 → 기기 → "화면 없는 기기 연결" 에서 로그인 주소 만들기 (5분, 한 번)
      2. 이 서버에서: node ${SELF} headless '<로그인 주소>'
  · 상태: node ${SELF} service status     제거: node ${SELF} service uninstall
`)
  }
  if (!noOpen && IS_MAC) spawn('open', [bridgeLink()], { stdio: 'ignore', detached: true }).unref()
  process.exit(0)
}

let portTries = 0
server.on('error', async (e) => {
  if (e.code !== 'EADDRINUSE') {
    console.error(e.message)
    process.exit(1)
  }
  const ours = await fetch(`http://127.0.0.1:${config.port}/ping`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null)
  // A `start` child never moves to the next port: a second agent beside the first is what `start` must not make.
  if (detached) {
    console.error(`포트 ${config.port} 을 이미 쓰고 있어 끝냅니다${ours?.agent === 'claude-bridge' ? ' (에이전트가 이미 켜져 있음)' : ''}.`)
    process.exit(1)
  }
  if (ours?.agent === 'claude-bridge') {
    console.error(`이 맥에 에이전트가 이미 켜져 있습니다 (포트 ${config.port}). 백그라운드 서비스로 설치했다면 따로 켤 필요가 없습니다.\n  상태: node ${SELF} service status     링크 다시 열기: node ${SELF} link`)
    process.exit(1)
  }
  if (++portTries > 10) {
    console.error(`포트 ${config.port} 근처에 빈 포트가 없습니다. --port 로 직접 정해 주세요.`)
    process.exit(1)
  }
  console.log(`포트 ${config.port} 은 다른 프로그램이 쓰고 있어 ${config.port + 1} 로 바꿉니다.`)
  config.port++
  writeJson(configPath, config)
  server.listen(config.port, '127.0.0.1')
})
server.on('listening', async () => {
  const link = bridgeLink()
  fs.writeFileSync(PID_FILE, String(process.pid))
  console.log(`claude-bridge agent ${VERSION} — ${config.name} (${KINDS[config.kind]})`)
  log('info', 'agent', `시작: ${config.name} (${config.kind}), node ${process.version}, 포트 ${config.port}, build ${BUILD}`)
  // A new version may hook more events (PermissionRequest for 전부 허용): sessions already running read the file too.
  writeHookSettings()
  // In the background: the agent works without it, and new sessions start in tmux until it is there.
  logOldSocket()
  ensureZeropty().catch((e) => log('warn', 'zeropty', e.message))
  await runChecks()
  printChecks()
  reviveAfterRestart().catch((e) => log('error', 'revive', e.message))
  rebootOnStart().catch((e) => log('error', 'reboot', e.message))
  takeHeadlessLogin()
  // A browser left running for this agent while 헤드리스 연동 모드 was turned off in between: it goes.
  if (!config.background && !doctorOnly && !serviceCmd && !linkOnly && !awakeCmd && (bg.child = adoptBackground())) stopBackground()
  startBackground()
  // The link carries this agent's key. A terminal shows it to the person who ran the agent; the background
  // service writes to a log file, where a key has no business: there it says how to open the link instead.
  if (unattended && IS_LINUX) console.log(`\n127.0.0.1:${config.port} 에서 듣는 중. ${config.background ? '헤드리스 연동 모드로 연결합니다.' : `헤드리스 연동 모드가 꺼져 있습니다. 켜려면: node ${SELF} headless '<로그인 주소>' (사이트의 기기 → "화면 없는 기기 연결")`}\n`)
  else if (unattended) console.log(`\n127.0.0.1:${config.port} 에서 듣는 중. 이 맥의 브라우저(Chrome)에 ${config.site}/bridge 를 열어 두세요.\n처음 연동하는 브라우저라면 터미널에서: node ${path.join(STATE_DIR, 'agent.mjs')} link\n`)
  else console.log(`\n127.0.0.1:${config.port} 에서 듣는 중. 이 맥의 브라우저(Chrome)에 아래 연동 페이지를 열어 두세요:\n\n  ${link}\n`)
  if (!noOpen && !unattended && process.platform === 'darwin') {
    // The person's own default browser, where they are signed in to the site, unless that is Safari,
    // which may refuse the page's connection to 127.0.0.1: then Chrome, when it is installed.
    const handlers = await run('/usr/bin/defaults', ['read', 'com.apple.LaunchServices/com.apple.launchservices.secure', 'LSHandlers'])
    const https = /LSHandlerRoleAll = "([^"]+)";\s*LSHandlerURLScheme = https;/.exec(handlers.out)?.[1] ?? 'com.apple.safari'
    const chrome = checks.find((c) => c.id === 'browser')?.level === 'ok'
    spawn('open', /safari/i.test(https) && chrome ? ['-a', 'Google Chrome', link] : [link], { stdio: 'ignore', detached: true }).unref()
  }
  setTimeout(() => {
    if (!client && !unattended) console.log('연동 페이지가 아직 연결되지 않았습니다. 위 링크를 Chrome 에서 열고, 사이트에 로그인돼 있는지, Chrome 이 "로컬 네트워크의 기기에 연결" 을 물으면 허용했는지 확인해 주세요.')
  }, 45_000)
})
server.listen(config.port, '127.0.0.1')
