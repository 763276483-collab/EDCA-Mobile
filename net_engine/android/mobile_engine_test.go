package edcatsnet

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestValidateProbeURL(t *testing.T) {
	allowed := map[string]struct{}{
		"100.64.0.2":                 {},
		"edca-desktop.tailnet.local": {},
	}
	const protoPort = 47841

	tests := []struct {
		name    string
		raw     string
		path    string
		wantErr string
	}{
		{"allows health on peer ip", "http://100.64.0.2:47841/edca-proto/health", allowedHealthPath, ""},
		{"allows echo on peer dns", "http://EDCA-DESKTOP.tailnet.local.:47841/edca-proto/echo", allowedEchoPath, ""},
		{"blocks port 47821", "http://100.64.0.2:47821/edca-proto/health", allowedHealthPath, "47821"},
		{"blocks wrong port", "http://100.64.0.2:9000/edca-proto/health", allowedHealthPath, "does not match prototype port"},
		{"blocks wrong path", "http://100.64.0.2:47841/other", allowedHealthPath, "path must be"},
		{"blocks unknown host", "http://example.com:47841/edca-proto/echo", allowedEchoPath, "not a discovered peer"},
		{"blocks userinfo", "http://u:p@100.64.0.2:47841/edca-proto/echo", allowedEchoPath, "userinfo"},
		{"blocks query string", "http://100.64.0.2:47841/edca-proto/echo?a=1", allowedEchoPath, "query parameters"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, err := validateProbeURL(tc.raw, protoPort, tc.path, allowed)
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("expected error containing %q, got %v", tc.wantErr, err)
			}
		})
	}
}

func TestMockEngineHealthAndEcho(t *testing.T) {
	eng, err := NewEngine(t.TempDir(), "edca-mobile-test", "", 47841, true)
	if err != nil {
		t.Fatalf("NewEngine failed: %v", err)
	}
	statusRaw, err := eng.Start()
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer func() { _, _ = eng.Stop() }()

	var st Status
	if err := json.Unmarshal([]byte(statusRaw), &st); err != nil {
		t.Fatalf("invalid status JSON: %v", err)
	}
	if st.State != "running" || st.ProtoPort <= 0 {
		t.Fatalf("unexpected status: %+v", st)
	}

	healthRaw := eng.TestHealth(fmt.Sprintf("http://127.0.0.1:%d/edca-proto/health", st.ProtoPort))
	var health ProbeResult
	if err := json.Unmarshal([]byte(healthRaw), &health); err != nil {
		t.Fatalf("invalid health JSON: %v", err)
	}
	if !health.OK || !health.Simulated {
		t.Fatalf("TestHealth failed: %+v", health)
	}

	echoRaw := eng.TestEcho(fmt.Sprintf("http://127.0.0.1:%d/edca-proto/echo", st.ProtoPort), "hello from android")
	var echo ProbeResult
	if err := json.Unmarshal([]byte(echoRaw), &echo); err != nil {
		t.Fatalf("invalid echo JSON: %v", err)
	}
	if !echo.OK || !echo.Simulated {
		t.Fatalf("TestEcho failed: %+v", echo)
	}

	blockedRaw := eng.TestHealth("http://127.0.0.1:47821/edca-proto/health")
	var blocked ProbeResult
	_ = json.Unmarshal([]byte(blockedRaw), &blocked)
	if blocked.OK || !strings.Contains(blocked.Error, "47821") {
		t.Fatalf("expected 47821 blocked, got %+v", blocked)
	}
}
