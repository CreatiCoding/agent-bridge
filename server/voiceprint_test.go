package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// withVoiceServer: a fake voice server answering the voiceprint routes with verdict, and the env that points at it.
func withVoiceServer(t *testing.T, verdict *string) *[]M {
	t.Helper()
	got := &[]M{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b M
		_ = json.NewDecoder(r.Body).Decode(&b)
		b["path"], b["auth"] = r.URL.Path, r.Header.Get("Authorization")
		lockFree := mu.TryLock()
		if lockFree {
			mu.Unlock()
		}
		b["lockFree"] = lockFree
		*got = append(*got, b)
		switch r.URL.Path {
		case "/v1/voiceprint/status":
			_, _ = w.Write([]byte(`{"ok":true,"enrolled":true,"sec":31.5,"samples":{"solo":3,"mix":1,"other":0}}`))
		case "/v1/voiceprint/add", "/v1/voiceprint/delete":
			_, _ = w.Write([]byte(`{"ok":true,"sec":2.5}`))
		case "/v1/voiceprint/check":
			_, _ = w.Write([]byte(`{"ok":true,"enrolled":true,"verdict":"` + *verdict + `","score":0.31,"overlap":0.4,"sec":2.1,"ms":12}`))
		default:
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(srv.Close)
	keepEnv := env
	t.Cleanup(func() { env = keepEnv })
	env = func(k string) string {
		switch k {
		case "CLAY_TTS_URL":
			return srv.URL
		case "CLAY_TTS_KEY":
			return "k-123"
		}
		return keepEnv(k)
	}
	keepD := DATA
	DATA = t.TempDir() // the mode is saved with the person's prefs
	keep, had := prefsCache["u1"]
	t.Cleanup(func() {
		DATA = keepD
		withLock(func() {
			if had {
				prefsCache["u1"] = keep
			} else {
				delete(prefsCache, "u1")
			}
		})
	})
	withLock(func() { prefsCache["u1"] = M{"groups": []any{}, "loose": []any{}, "voice": M{"on": true}} })
	return got
}

func vpCall(t *testing.T, method, path, body string) (int, M) {
	t.Helper()
	code, out := extCall(t, method, path, body, map[string]string{"Origin": "http://localhost"}, "u1")
	var m M
	_ = json.Unmarshal([]byte(out), &m)
	return code, m
}

// AC-1852: 내 목소리만 is off unless features.voiceprint, voice and a voice server are all there; on, the page
// records to the voice server under a name that is not the login, chooses a mode, and deletes everything.
func TestVoiceprintOptInAndRecording(t *testing.T) {
	verdict := "me"
	got := withVoiceServer(t, &verdict)
	withCfg(t, "features:\n  voice: true\n")
	ok(t, !voiceprintOn(), "flag 없으면 꺼짐")
	code, _ := vpCall(t, "GET", "/api/voiceprint", "")
	eq(t, code, 403)
	withCfg(t, "features:\n  voiceprint: true\n")
	ok(t, !voiceprintOn(), "voice 가 꺼져 있으면 꺼짐")
	withCfg(t, "features:\n  voice: true\n  voiceprint: true\n")
	ok(t, voiceprintOn(), "셋 다 있으면 켜짐")
	eq(t, featuresOf()["voiceprint"], true)

	code, m := vpCall(t, "GET", "/api/voiceprint", "")
	eq(t, code, 200)
	eq(t, m["mode"], "off")
	eq(t, m["enrolled"], true)
	eq(t, mget(m["samples"], "solo"), 3.0)

	code, _ = vpCall(t, "POST", "/api/voiceprint", `{"op":"add","kind":"enroll","audio":"UklGRg=="}`)
	eq(t, code, 200)
	add := (*got)[len(*got)-2] // add, then the status it answers with
	eq(t, add["path"], "/v1/voiceprint/add")
	eq(t, add["auth"], "Bearer k-123")
	eq(t, add["kind"], "enroll")
	eq(t, add["who"], any(vpWho("u1")))
	ok(t, !strings.Contains(add["who"].(string), "u1") && len(add["who"].(string)) == 32, "로그인이 아닌 이름")
	eq(t, add["lockFree"], true)

	code, _ = vpCall(t, "POST", "/api/voiceprint", `{"op":"add","kind":"bogus","audio":"UklGRg=="}`)
	eq(t, code, 400)
	code, _ = vpCall(t, "POST", "/api/voiceprint", `{"op":"mode","mode":"loud"}`)
	eq(t, code, 400)
	code, m = vpCall(t, "POST", "/api/voiceprint", `{"op":"mode","mode":"filter"}`)
	eq(t, code, 200)
	eq(t, m["mode"], "filter")
	eq(t, vpMode("u1"), "filter")

	// 확인해 보기 (1.565): the verdict at once, from the check route, nothing kept.
	verdict = "other"
	code, m = vpCall(t, "POST", "/api/voiceprint", `{"op":"check","audio":"UklGRg=="}`)
	eq(t, code, 200)
	eq(t, m["verdict"], "other")
	eq(t, m["score"], 0.31)
	eq(t, m["enrolled"], true)
	eq(t, (*got)[len(*got)-1]["path"], "/v1/voiceprint/check")
	eq(t, (*got)[len(*got)-1]["who"], any(vpWho("u1")))
	code, _ = vpCall(t, "POST", "/api/voiceprint", `{"op":"check","audio":""}`)
	eq(t, code, 400)

	code, m = vpCall(t, "POST", "/api/voiceprint", `{"op":"delete"}`)
	eq(t, code, 200)
	eq(t, m["mode"], "off")
	eq(t, (*got)[len(*got)-2]["path"], "/v1/voiceprint/delete")
}

// AC-1853: each phrase is checked before it is written: log mode writes everything and only logs the verdict;
// filter mode does not write another voice or a mix (422 notme); a sealed machine's phrase is never sent.
func TestVoiceprintChecksEachPhrase(t *testing.T) {
	verdict := "other"
	got := withVoiceServer(t, &verdict)
	withCfg(t, "features:\n  voice: true\n  voiceprint: true\n")
	s1, _ := withFindMacs(t, func(cmd M) M {
		if cmd["t"] != "voice" {
			return nil
		}
		return M{"t": "voice", "ok": true, "raw": "안녕", "text": "안녕", "sec": 1.0}
	}, nil)
	voice := func() (int, M) {
		return vpCall(t, "POST", "/api/sessions/s-open/voice", `{"audio":"UklGRg==","away":true}`)
	}

	// off: not asked at all.
	code, _ := voice()
	eq(t, code, 200)
	eq(t, len(*got), 0)

	withLock(func() { prefsCache["u1"]["voiceprint"] = M{"mode": "log"} })
	code, m := voice()
	eq(t, code, 200)
	eq(t, m["text"], "안녕")
	eq(t, (*got)[0]["path"], "/v1/voiceprint/check")
	eq(t, (*got)[0]["audio"], "UklGRg==")
	eq(t, (*got)[0]["lockFree"], true)

	withLock(func() { prefsCache["u1"]["voiceprint"] = M{"mode": "filter"} })
	sent := len(s1.sent)
	code, _ = voice()
	eq(t, code, 422)
	eq(t, len(s1.sent), sent) // the Mac was not asked to write it
	// extCall drops a refusal's body: what the page reads (code, why) from the refusal itself.
	refusal := func() *Refuse {
		var rf *Refuse
		func() {
			defer func() { rf, _ = recover().(*Refuse) }()
			withLock(func() { vpCheck("u1", sessions.Val("s-open"), true, "UklGRg==") })
		}()
		return rf
	}
	rf := refusal()
	ok(t, rf != nil && rf.Status == 422, "거절")
	eq(t, rf.Extra["code"], "notme")
	eq(t, rf.Extra["why"], "other")
	verdict = "mix"
	code, _ = voice()
	eq(t, code, 422)
	eq(t, refusal().Extra["why"], "mix")
	verdict = "me"
	code, _ = voice()
	eq(t, code, 200)
	verdict = "short"
	code, _ = voice()
	eq(t, code, 200)

	// A phrase from this device's paired machine is not sent to the voice server.
	n := len(*got)
	code, _ = vpCall(t, "POST", "/api/sessions/s-open/voice", `{"audio":"UklGRg==","away":false}`)
	eq(t, code, 200)
	eq(t, len(*got), n)
}
