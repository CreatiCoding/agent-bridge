package main

import (
	"encoding/json"
	"strconv"
)

// 내 목소리만 (REQ-F-928): on the operator's voice server (REQ-F-917) the person records their own voice once
// (설정 → 음성 → 내 목소리), and each phrase is then checked there before it is written: another person's voice, or
// the person's with someone else's over it, is not written. The recordings and the voiceprint stay on the voice
// server's Mac; this server only passes them on and keeps which mode the person chose. Off unless the operator turns
// features.voiceprint on and has a voice server; never for a machine that seals or one paired with this device (the
// same rule as 소희, clayFor). The words are never logged, nor is the sound kept here.

// VP_MODES: off (not checked), log (checked, the score logged, every phrase written: to learn the person's scores
// before anything is dropped), filter (another voice, or a mix, is not written).
var VP_MODES = []string{"off", "log", "filter"}

// VP_KINDS: what a recording is. enroll makes the voiceprint; solo, mix and other are kept beside it to tune the
// thresholds with (the person alone, the person with another voice over them, only other voices).
var VP_KINDS = []string{"enroll", "solo", "mix", "other"}

const VP_AUDIO_MAX = 2 * 1024 * 1024 // base64 of a 25 s phrase at 16 kHz is ~1.1 MB

func voiceprintOn() bool {
	return cfgOn("features.voiceprint") && cfgOn("features.voice") && clayBase() != ""
}

// vpWho: the person as the voice server knows them, not their login.
func vpWho(uid string) string {
	return sha256hexs("agent-bridge voiceprint " + uid)[:32]
}

func vpMode(uid string) string {
	if m, ok := mget(prefsOf(uid)["voiceprint"], "mode").(string); ok && contains(VP_MODES, m) {
		return m
	}
	return "off"
}

func needVoiceprint() {
	if !voiceprintOn() {
		refuse(403, FEATURE_OFF)
	}
}

// vpAsk: the voice server's answer as an object, or nil (it is not there, or said no).
func vpAsk(path string, body M) (M, int) {
	r := clayPost("/v1/voiceprint/"+path, body, 64*1024)
	if r.status == 0 || r.err != nil {
		return nil, 0
	}
	var out M
	if json.Unmarshal(r.body, &out) != nil {
		return nil, r.status
	}
	return out, r.status
}

func vpStatus(uid string) M {
	r, status := vpAsk("status", M{"who": vpWho(uid)})
	out := M{"ok": true, "mode": vpMode(uid), "reachable": status == 200}
	if status == 200 {
		out["enrolled"] = r["enrolled"] == true
		if f, ok := r["sec"].(float64); ok {
			out["sec"] = f
		}
		samples := M{}
		for _, k := range VP_KINDS[1:] {
			if f, ok := mget(r["samples"], k).(float64); ok {
				samples[k] = f
			}
		}
		out["samples"] = samples
	}
	return out
}

// apiVoiceprint: GET the person's voiceprint state; POST {op: add, kind, audio} records, {op: check, audio} says
// at once whether a phrase is the person alone (not kept), {op: mode, mode} chooses, {op: delete} forgets every
// recording and the voiceprint on the voice server.
func apiVoiceprint(res *Res, req *Req, uid string, get, post bool) {
	needVoiceprint()
	if get {
		jsonRes(res, 200, vpStatus(uid))
		return
	}
	if !post {
		refuse(405, "지원하지 않는 요청입니다")
	}
	b := body(req, VP_AUDIO_MAX+4096)
	switch strField(b, "op") {
	case "mode":
		m := strField(b, "mode")
		if !contains(VP_MODES, m) {
			refuse(400, "mode 는 off, log, filter 중 하나예요")
		}
		p := asM(prefsOf(uid)["voiceprint"])
		if p == nil {
			p = M{}
		}
		p["mode"] = m
		prefsOf(uid)["voiceprint"] = p
		savePrefs(uid)
		jsonRes(res, 200, vpStatus(uid))
	case "add":
		kind := strField(b, "kind")
		if !contains(VP_KINDS, kind) {
			refuse(400, "kind 는 enroll, solo, mix, other 중 하나예요")
		}
		audio := strField(b, "audio")
		if audio == "" || len(audio) > VP_AUDIO_MAX || !b64Re.MatchString(audio) {
			refuse(400, "녹음이 비었거나 너무 길어요")
		}
		r, status := vpAsk("add", M{"who": vpWho(uid), "kind": kind, "audio": audio})
		if status != 200 {
			refuseX(502, orStr(r["error"], "목소리 서버가 녹음을 받지 못했어요"), M{"code": "voiceprint"})
		}
		logLine("voice", "내 목소리 녹음 "+kind+" "+strconv.FormatFloat(jsNum(r["sec"]), 'f', 1, 64)+"초")
		jsonRes(res, 200, vpStatus(uid))
	case "check":
		// 확인해 보기 (1.565): the verdict on one phrase, shown at once; the phrase is not kept.
		audio := strField(b, "audio")
		if audio == "" || len(audio) > VP_AUDIO_MAX || !b64Re.MatchString(audio) {
			refuse(400, "녹음이 비었거나 너무 길어요")
		}
		r, status := vpAsk("check", M{"who": vpWho(uid), "audio": audio})
		if status != 200 {
			refuseX(502, orStr(r["error"], "목소리 서버가 확인하지 못했어요"), M{"code": "voiceprint"})
		}
		out := M{"ok": true, "enrolled": r["enrolled"] == true, "verdict": strField(r, "verdict")}
		for _, k := range []string{"score", "overlap", "speech", "sec", "ms"} {
			if f, ok := r[k].(float64); ok {
				out[k] = f
			}
		}
		logLine("voice", "내 목소리 확인해 보기 "+strconv.FormatFloat(jsNum(r["sec"]), 'f', 1, 64)+"초 → "+strField(r, "verdict"))
		jsonRes(res, 200, out)
	case "delete":
		if _, status := vpAsk("delete", M{"who": vpWho(uid)}); status != 200 {
			refuse(502, "목소리 서버에서 지우지 못했어요. 잠시 뒤 다시 해 주세요")
		}
		if p := asM(prefsOf(uid)["voiceprint"]); p != nil {
			p["mode"] = "off"
			prefsOf(uid)["voiceprint"] = p
			savePrefs(uid)
		}
		logLine("voice", "내 목소리 녹음 모두 지움")
		jsonRes(res, 200, vpStatus(uid))
	default:
		refuse(400, "op 는 add, check, mode, delete 중 하나예요")
	}
}

// vpCheck: before a phrase is written, whether it is the person alone. Refuses (422, code notme) only in filter
// mode and only when the voice server said so; when it cannot tell (not enrolled, not reachable, too short) the
// phrase goes on as before.
func vpCheck(uid string, meta *Sess, away bool, audio string) {
	if !voiceprintOn() || !clayFor(meta, away) {
		return
	}
	mode := vpMode(uid)
	if mode == "off" {
		return
	}
	r, status := vpAsk("check", M{"who": vpWho(uid), "audio": audio})
	if status != 200 {
		logLine("voice", "내 목소리 확인 못 함 "+strconv.Itoa(status))
		return
	}
	verdict := strField(r, "verdict")
	if r["enrolled"] == false {
		return
	}
	logLine("voice", "내 목소리 확인 "+strconv.FormatFloat(jsNum(r["sec"]), 'f', 1, 64)+"초 점수 "+strconv.FormatFloat(jsNum(r["score"]), 'f', 2, 64)+" 겹침 "+strconv.FormatFloat(jsNum(r["overlap"]), 'f', 2, 64)+" → "+verdict+" ("+mode+", "+strconv.FormatFloat(jsNum(r["ms"]), 'f', 0, 64)+"ms)")
	if mode == "filter" && (verdict == "other" || verdict == "mix") {
		why := "다른 사람 목소리라 받아쓰지 않았어요"
		if verdict == "mix" {
			why = "다른 목소리가 섞여 받아쓰지 않았어요"
		}
		refuseX(422, why, M{"code": "notme", "why": verdict})
	}
}

func jsNum(v any) float64 {
	f, _ := v.(float64)
	return f
}
