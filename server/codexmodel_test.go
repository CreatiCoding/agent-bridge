// AC-1860 (1.570): a Codex session's model, picked from the models its Mac lists (REQ-F-930).
package main

import "testing"

func TestCleanRunnerModels(t *testing.T) {
	got := cleanRunners([]any{M{"id": "codex", "name": "Codex", "caps": []any{"cards"}, "models": []any{
		M{"id": "gpt-6.2-sol", "name": "GPT-6.2-Sol"},
		M{"id": "gpt-6.2-sol", "name": "again"},
		M{"id": "claude-opus-5-5", "name": "x"},
		M{"id": "a b", "name": "x"},
		M{"id": "gpt-6-luna"},
	}}}).([]any)
	ms := asArr(mget(got[0], "models"))
	eq(t, len(ms), 2, "중복·Claude·이상한 이름은 버린다")
	eq(t, mstr(ms[1], "name"), "gpt-6-luna", "이름이 없으면 id")
	many := []any{}
	for i := 0; i < 40; i++ {
		many = append(many, M{"id": "m-" + string(rune('a'+i%26)) + string(rune('a'+i/26))})
	}
	got = cleanRunners([]any{M{"id": "codex", "name": "Codex", "models": many}}).([]any)
	eq(t, len(asArr(mget(got[0], "models"))), CODEX_MODELS_MAX, "30개까지")
	got = cleanRunners([]any{M{"id": "codex", "name": "Codex"}}).([]any)
	eq(t, mget(got[0], "models"), nil, "목록이 없으면 싣지 않는다")
}

func TestCodexModelValue(t *testing.T) {
	eq(t, codexModel(nil), "", "없음은 기본값")
	eq(t, codexModel(""), "", "빈 값은 기본값")
	eq(t, codexModel("gpt-6.2-astra"), "gpt-6.2-astra", "codex 모델")
	for _, bad := range []any{"claude-opus-5-5", "a b", 3} {
		eq(t, refused(func() { codexModel(bad) }), 400, "codex 모델이 아니면 400")
	}
}
