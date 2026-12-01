// Codex 의 ChatGPT 로그인 (REQ-F-929): `codex login status` and `codex login --device-auth` read off their output.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCodexLoginStatus, parseDeviceAuth, lastWords, CODEX_LOGIN_URL_RE } from '../../agent/codex.mjs'
import { classOf } from '../../agent/trust.mjs'

// As codex 0.167 prints it (colours on), with a made-up code.
const DEVICE = [
  'Welcome to Codex [v\x1b[90m0.167.0\x1b[0m]',
  "\x1b[90mOpenAI's command-line coding agent\x1b[0m",
  '',
  'Follow these steps to sign in with ChatGPT using device code authorization:',
  '',
  '1. Open this link in your browser and sign in to your account',
  '   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m',
  '',
  '2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m',
  '   \x1b[94mAB12-CD3EF\x1b[0m',
  '',
  '\x1b[90mContinue only if you started this login in Codex. If a website or another person gave you this code, cancel.\x1b[0m',
].join('\n')

test('AC-1854 login status: ChatGPT, API key, signed out, and words it does not know', () => {
  assert.deepEqual(parseCodexLoginStatus('Logged in using ChatGPT\n'), { loggedIn: true, method: 'chatgpt' })
  assert.deepEqual(parseCodexLoginStatus('Logged in using an API key - sk-proj-***ABCDE\n'), { loggedIn: true, method: 'apikey' })
  assert.deepEqual(parseCodexLoginStatus('Not logged in\n'), { loggedIn: false, method: '' })
  assert.deepEqual(parseCodexLoginStatus(''), { loggedIn: null, method: '' })
  assert.deepEqual(parseCodexLoginStatus('Error: something else'), { loggedIn: null, method: '' })
})

test('AC-1854 device sign-in: the address and the code once both are printed, colours taken off', () => {
  assert.deepEqual(parseDeviceAuth(DEVICE), { url: 'https://auth.openai.com/codex/device', code: 'AB12-CD3EF', minutes: 15 })
  // Only the address so far: not yet.
  assert.equal(parseDeviceAuth(DEVICE.split('2. Enter')[0]), null)
  // An address that is not OpenAI's or ChatGPT's own https page is never shown.
  assert.equal(parseDeviceAuth(DEVICE.replace('https://auth.openai.com/codex/device', 'https://evil.example/codex')), null)
  assert.equal(parseDeviceAuth(DEVICE.replace('https://auth.openai.com', 'http://auth.openai.com')), null)
  assert.ok(CODEX_LOGIN_URL_RE.test('https://chatgpt.com/codex/device'))
  assert.ok(!CODEX_LOGIN_URL_RE.test('https://openai.com.evil.example/x'))
})

test('AC-1854 a failed sign-in says its last line', () => {
  assert.equal(lastWords('Welcome\n\nError: device code login is not enabled\n\n'), 'Error: device code login is not enabled')
  assert.equal(lastWords(''), '')
})

test('AC-1855 trust: status only reads; signing in or out is off while trust is on', () => {
  assert.equal(classOf({ t: 'codexLogin', op: 'status' }), 'free')
  assert.equal(classOf({ t: 'codexLogin', op: 'login' }), 'off')
  assert.equal(classOf({ t: 'codexLogin', op: 'logout' }), 'off')
  assert.equal(classOf({ t: 'codexLogin', op: 'cancel' }), 'off')
})
