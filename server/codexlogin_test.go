package main

import "testing"

// AC-1855 (REQ-F-929): what a Mac says of codex's sign-in is kept only in its known shape.
func TestCleanCodexAuth(t *testing.T) {
	if cleanCodexAuth(nil) != nil || cleanCodexAuth("x") != nil {
		t.Fatal("not an object: nothing kept")
	}
	a := asM(cleanCodexAuth(map[string]any{"loggedIn": true, "method": "chatgpt", "signingIn": false, "extra": "x"}))
	if a["loggedIn"] != true || a["method"] != "chatgpt" || a["signingIn"] != false || a["extra"] != nil || a["url"] != nil {
		t.Fatalf("signed in: %v", a)
	}
	a = asM(cleanCodexAuth(map[string]any{"loggedIn": "yes", "method": "weird"}))
	if a["loggedIn"] != nil || a["method"] != "" {
		t.Fatalf("unknown values: %v", a)
	}
	a = asM(cleanCodexAuth(map[string]any{"loggedIn": false, "signingIn": true, "url": "https://auth.openai.com/codex/device", "code": "AB12-CD3EF", "expiresAt": 1.0e12}))
	if a["url"] != "https://auth.openai.com/codex/device" || a["code"] != "AB12-CD3EF" || a["expiresAt"] != 1.0e12 {
		t.Fatalf("signing in: %v", a)
	}
	for _, bad := range []M{
		{"signingIn": true, "url": "https://evil.example/codex", "code": "AB12-CD3EF"},
		{"signingIn": true, "url": "javascript:alert(1)", "code": "AB12-CD3EF"},
		{"signingIn": true, "url": "https://auth.openai.com/codex/device", "code": "<b>x</b>"},
		{"signingIn": false, "url": "https://auth.openai.com/codex/device", "code": "AB12-CD3EF"},
	} {
		if a := asM(cleanCodexAuth(map[string]any(bad))); a["url"] != nil || a["code"] != nil {
			t.Fatalf("kept a bad address or code: %v", a)
		}
	}
}
