// AC-1858 (1.569): a session switched from Claude Code to Codex showed "Codex · Opus 5.5": the Claude model asked
// for at the start (launchModel) outranks the model that answers, and a GPT model, of no Claude family, never
// cleared it.
package main

import "testing"

func TestLaunchModelDroppedForAnotherRunnersModel(t *testing.T) {
	meta := titleTestSession(t, "model-switch", M{"launchModel": "claude-opus-5-5"})
	withLock(func() { convert(meta, []string{answerLine("네.", "gpt-6.2-sol")}) })
	eq(t, meta.str("launchModel"), "", "Claude 가 아닌 모델이 답하면 처음 고른 Claude 모델은 버린다")
	eq(t, meta.str("model"), "gpt-6.2-sol", "답한 모델이 보인다")

	// The same family, another version: what was asked for stays (an alias answered by its full id).
	meta = titleTestSession(t, "model-same", M{"launchModel": "opus"})
	withLock(func() { convert(meta, []string{answerLine("네.", "claude-opus-5-5")}) })
	eq(t, meta.str("launchModel"), "opus", "같은 계열이면 그대로")

	// A Codex session: what answered is shown, the GPT model asked for before included (1.571).
	meta = titleTestSession(t, "model-codex", M{"launchModel": "gpt-6.2-astra", "runner": "codex"})
	withLock(func() { convert(meta, []string{answerLine("네.", "gpt-6.2-sol")}) })
	eq(t, meta.str("launchModel"), "", "Codex 세션은 답한 모델을 보인다")
	eq(t, meta.str("model"), "gpt-6.2-sol", "답한 모델")

	// Another Claude family: stale, as before.
	meta = titleTestSession(t, "model-other", M{"launchModel": "claude-opus-5-5"})
	withLock(func() { convert(meta, []string{answerLine("네.", "claude-sonnet-5-5")}) })
	eq(t, meta.str("launchModel"), "", "다른 Claude 계열이면 버린다")
}
