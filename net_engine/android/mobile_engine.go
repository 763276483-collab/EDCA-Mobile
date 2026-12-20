// Package edcatsnet provides a gomobile-bindable, userspace-only Tailscale tsnet
// engine for the EDCA Android app.
//
// Security & architecture invariants:
//   - Pure userspace networking (no Android VpnService / system VPN required).
//   - Does not require the official Tailscale app to be installed.
//   - Never embeds auth keys; interactive auth URL is surfaced via StatusJSON().
//   - Reserves ControlURL for future self-hosted coordination servers (e.g. Headscale).
//   - Strictly restricts health/echo test calls to discovered peers, the configured
//     prototype port, and /edca-proto/health or /edca-proto/echo paths.
//   - Refuses port 47821 (real EDCA desktop daemon) and disables HTTP redirects.
package edcatsnet

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	"tailscale.com/tsnet"
)

const (
	defaultProtoPort   = 47841
	forbiddenEDCAPort  = 47821
	allowedHealthPath  = "/edca-proto/health"
	allowedEchoPath    = "/edca-proto/echo"
	defaultHostname    = "edca-mobile-proto"
	maxResponseBodyLen = 128 * 1024
)

// PeerInfo summarizes a discovered node on the private overlay network.
type PeerInfo struct {
	ID           string   `json:"id"`
	Hostname     string   `json:"hostname"`
	DNSName      string   `json:"dns_name"`
	TailscaleIPs []string `json:"tailscale_ips"`
	Online       bool     `json:"online"`
	OS           string   `json:"os"`
}

// Status reports lifecycle, auth URL, identity, and peer discovery state.
type Status struct {
	State        string     `json:"state"` // stopped, starting, needs_login, running, error
	Mode         string     `json:"mode"`  // tsnet, mock
	BackendState string     `json:"backend_state"`
	AuthURL      string     `json:"auth_url,omitempty"`
	Hostname     string     `json:"hostname"`
	SelfDNSName  string     `json:"self_dns_name,omitempty"`
	TailscaleIPs []string   `json:"tailscale_ips"`
	ControlURL   string     `json:"control_url"`
	ProtoPort    int        `json:"proto_port"`
	StateDir     string     `json:"state_dir"`
	Peers        []PeerInfo `json:"peers"`
	LastError    string     `json:"last_error,omitempty"`
	UpdatedAt    string     `json:"updated_at"`
}

// ProbeResult captures the outcome of a health or echo request to a peer.
type ProbeResult struct {
	OK          bool           `json:"ok"`
	Action      string         `json:"action"` // health, echo
	TargetURL   string         `json:"target_url"`
	StatusCode  int            `json:"status_code,omitempty"`
	LatencyMS   int64          `json:"latency_ms"`
	Response    map[string]any `json:"response,omitempty"`
	Error       string         `json:"error,omitempty"`
	Mode        string         `json:"mode"`
	Simulated   bool           `json:"simulated"`
	RequestedAt string         `json:"requested_at"`
}

// Engine wraps either a real userspace tsnet.Server or a loopback-only mock server.
// All exported signatures use gomobile-compatible primitive types.
type Engine struct {
	stateDir   string
	hostname   string
	controlURL string
	protoPort  int
	mockMode   bool

	mu             sync.RWMutex
	server         *tsnet.Server
	businessClient *http.Client
	mockServer     *http.Server
	mockLn         net.Listener
	watchCancel    context.CancelFunc
	status         Status
}

// NewEngine creates an unstarted EDCA mobile tsnet Engine with persistent state in stateDir.
func NewEngine(stateDir, hostname, controlURL string, protoPort int, mockMode bool) (*Engine, error) {
	dir := strings.TrimSpace(stateDir)
	if dir == "" {
		return nil, errors.New("stateDir is required for persistent mobile tsnet state")
	}
	absDir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(absDir, 0o700); err != nil {
		return nil, err
	}

	host := strings.TrimSpace(hostname)
	if host == "" {
		host = defaultHostname
	}
	if protoPort == forbiddenEDCAPort {
		return nil, fmt.Errorf("forbidden: port %d is reserved for EDCA desktop daemon", forbiddenEDCAPort)
	}
	if protoPort <= 0 {
		protoPort = defaultProtoPort
	}

	mode := "tsnet"
	if mockMode {
		mode = "mock"
	}

	return &Engine{
		stateDir:   absDir,
		hostname:   host,
		controlURL: strings.TrimSpace(controlURL),
		protoPort:  protoPort,
		mockMode:   mockMode,
		status: Status{
			State:        "stopped",
			Mode:         mode,
			BackendState: "Stopped",
			Hostname:     host,
			TailscaleIPs: []string{},
			ControlURL:   strings.TrimSpace(controlURL),
			ProtoPort:    protoPort,
			StateDir:     absDir,
			Peers:        []PeerInfo{},
			UpdatedAt:    nowISO(),
		},
	}, nil
}

// Start launches the userspace tsnet engine (or loopback mock engine) and returns StatusJSON.
func (e *Engine) Start() (string, error) {
	if e.mockMode {
		if err := e.startMock(); err != nil {
			return e.StatusJSON(), err
		}
		return e.StatusJSON(), nil
	}

	e.mu.Lock()
	if e.server != nil {
		e.mu.Unlock()
		return e.StatusJSON(), nil
	}
	// The Android :tsnet service owns this process. Server.Dir alone does
	// not configure the separate sockstat logger in ipnlocal.
	if runtime.GOOS == "android" {
		if err := prepareLogDir(e.stateDir); err != nil {
			e.status.State = "error"
			e.status.LastError = err.Error()
			e.status.UpdatedAt = nowISO()
			e.mu.Unlock()
			return e.StatusJSON(), err
		}
	}
	s := &tsnet.Server{
		Dir:        e.stateDir,
		Hostname:   e.hostname,
		ControlURL: e.controlURL,
		Ephemeral:  false,
		Logf:       func(format string, args ...any) {},
	}
	watchCtx, cancel := context.WithCancel(context.Background())
	e.server = s
	e.businessClient = newBusinessClient(s.HTTPClient())
	e.watchCancel = cancel
	e.status.State = "starting"
	e.status.BackendState = "Starting"
	e.status.LastError = ""
	e.status.UpdatedAt = nowISO()
	e.mu.Unlock()

	if runtime.GOOS == "android" {
		// Capture only a private Go crash report, never send it to the network.
		if f, err := os.OpenFile(filepath.Join(e.stateDir, "last-crash.tmp"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600); err == nil {
			_ = debug.SetCrashOutput(f, debug.CrashOptions{})
			_ = f.Close()
		}
	}
	if err := guardedStart(s); err != nil {
		e.mu.Lock()
		e.status.State = "error"
		e.status.LastError = err.Error()
		e.status.UpdatedAt = nowISO()
		e.server = nil
		e.businessClient = nil
		e.watchCancel = nil
		e.mu.Unlock()
		cancel()
		_ = s.Close()
		return e.StatusJSON(), err
	}

	go e.watchIPN(watchCtx, s)
	return e.StatusJSON(), nil
}

func (e *Engine) startMock() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.mockServer != nil {
		return nil
	}
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", 0))
	if err != nil {
		return err
	}
	actualPort := ln.Addr().(*net.TCPAddr).Port
	srv := &http.Server{
		Handler:           buildMockProtoHandler(e.hostname),
		ReadHeaderTimeout: 5 * time.Second,
	}
	e.mockLn = ln
	e.mockServer = srv
	e.status.State = "running"
	e.status.BackendState = "Running"
	e.status.ProtoPort = actualPort
	e.status.SelfDNSName = fmt.Sprintf("%s.mock.local.", e.hostname)
	e.status.TailscaleIPs = []string{"127.0.0.1"}
	e.status.Peers = []PeerInfo{
		{
			ID:           "mock-mobile-self",
			Hostname:     e.hostname,
			DNSName:      e.status.SelfDNSName,
			TailscaleIPs: []string{"127.0.0.1"},
			Online:       true,
			OS:           "android-mock",
		},
		{
			ID:           "mock-desktop-peer",
			Hostname:     "edca-desktop-mock",
			DNSName:      "edca-desktop-mock.mock.local.",
			TailscaleIPs: []string{"100.64.0.2"},
			Online:       true,
			OS:           "windows-mock",
		},
	}
	e.status.LastError = ""
	e.status.UpdatedAt = nowISO()
	go func() { _ = srv.Serve(ln) }()
	return nil
}

// Stop shuts down the engine cleanly and clears transient peer state.
func (e *Engine) Stop() (string, error) {
	e.mu.Lock()
	cancel := e.watchCancel
	s := e.server
	client := e.businessClient
	e.businessClient = nil
	mockSrv := e.mockServer
	mockLn := e.mockLn
	e.watchCancel = nil
	e.server = nil
	e.mockServer = nil
	e.mockLn = nil
	e.status.State = "stopped"
	e.status.BackendState = "Stopped"
	e.status.AuthURL = ""
	e.status.TailscaleIPs = []string{}
	e.status.Peers = []PeerInfo{}
	e.status.ProtoPort = e.protoPort
	e.status.UpdatedAt = nowISO()
	e.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	if client != nil {
		client.CloseIdleConnections()
	}
	var retErr error
	if mockSrv != nil {
		ctx, c := context.WithTimeout(context.Background(), 3*time.Second)
		defer c()
		_ = mockSrv.Shutdown(ctx)
	}
	if mockLn != nil {
		_ = mockLn.Close()
	}
	if s != nil {
		retErr = s.Close()
	}
	return e.StatusJSON(), retErr
}

// StatusJSON returns the current Engine status encoded as JSON.
func (e *Engine) StatusJSON() string {
	e.mu.RLock()
	st := cloneStatus(e.status)
	e.mu.RUnlock()
	return mustJSON(st)
}

// PeersJSON returns the discovered peers encoded as JSON.
func (e *Engine) PeersJSON() string {
	e.mu.RLock()
	st := cloneStatus(e.status)
	e.mu.RUnlock()
	return mustJSON(map[string]any{
		"ok":    true,
		"peers": st.Peers,
	})
}

// TestHealth sends a GET request to /edca-proto/health on a discovered peer.
func (e *Engine) TestHealth(targetURL string) string {
	return e.doProbe("health", http.MethodGet, allowedHealthPath, targetURL, "")
}

// TestEcho sends a POST JSON request to /edca-proto/echo on a discovered peer.
func (e *Engine) TestEcho(targetURL, message string) string {
	return e.doProbe("echo", http.MethodPost, allowedEchoPath, targetURL, message)
}

func (e *Engine) doProbe(action, method, requiredPath, targetURL, message string) string {
	mode := "tsnet"
	if e.mockMode {
		mode = "mock"
	}
	res := ProbeResult{
		Action:      action,
		TargetURL:   targetURL,
		Mode:        mode,
		Simulated:   e.mockMode,
		RequestedAt: nowISO(),
	}

	e.mu.RLock()
	st := cloneStatus(e.status)
	s := e.server
	e.mu.RUnlock()

	if e.mockMode {
		if st.State != "running" {
			res.Error = "mock engine is not running"
			return mustJSON(res)
		}
	} else if s == nil {
		res.Error = "tsnet engine is not running"
		return mustJSON(res)
	}

	u, err := validateProbeURL(targetURL, st.ProtoPort, requiredPath, buildAllowedHosts(st))
	if err != nil {
		res.Error = err.Error()
		return mustJSON(res)
	}

	var client *http.Client
	if e.mockMode {
		client = &http.Client{Timeout: 5 * time.Second}
	} else {
		client = s.HTTPClient()
		client.Timeout = 10 * time.Second
	}
	client.CheckRedirect = func(_ *http.Request, _ []*http.Request) error {
		return http.ErrUseLastResponse
	}

	var body io.Reader
	if method == http.MethodPost {
		payload, _ := json.Marshal(map[string]any{
			"message": message,
			"sent_at": nowISO(),
			"source":  "edca-mobile",
		})
		body = bytes.NewReader(payload)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, u.String(), body)
	if err != nil {
		res.Error = err.Error()
		return mustJSON(res)
	}
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/json")
	}

	start := time.Now()
	resp, err := client.Do(req)
	res.LatencyMS = time.Since(start).Milliseconds()
	if err != nil {
		res.Error = err.Error()
		return mustJSON(res)
	}
	defer resp.Body.Close()

	res.StatusCode = resp.StatusCode
	var decoded map[string]any
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxResponseBodyLen)).Decode(&decoded); err == nil {
		res.Response = decoded
	}
	res.OK = resp.StatusCode >= 200 && resp.StatusCode < 300
	if !res.OK {
		res.Error = fmt.Sprintf("peer returned HTTP %d", resp.StatusCode)
	}
	return mustJSON(res)
}

func (e *Engine) watchIPN(ctx context.Context, s *tsnet.Server) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()

	e.refreshIPNStatus(ctx, s)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			e.refreshIPNStatus(ctx, s)
		}
	}
}

func (e *Engine) refreshIPNStatus(ctx context.Context, s *tsnet.Server) {
	lc, err := s.LocalClient()
	if err != nil {
		return
	}
	qCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	st, err := lc.Status(qCtx)
	if err != nil {
		return
	}

	ips := make([]string, 0, len(st.TailscaleIPs))
	for _, ip := range st.TailscaleIPs {
		ips = append(ips, ip.String())
	}
	peers := make([]PeerInfo, 0, len(st.Peer))
	for _, p := range st.Peer {
		pips := make([]string, 0, len(p.TailscaleIPs))
		for _, ip := range p.TailscaleIPs {
			pips = append(pips, ip.String())
		}
		peers = append(peers, PeerInfo{
			ID:           string(p.ID),
			Hostname:     p.HostName,
			DNSName:      p.DNSName,
			TailscaleIPs: pips,
			Online:       p.Online,
			OS:           p.OS,
		})
	}
	selfDNS := ""
	if st.Self != nil {
		selfDNS = st.Self.DNSName
	}

	e.mu.Lock()
	defer e.mu.Unlock()
	e.status.BackendState = st.BackendState
	e.status.AuthURL = st.AuthURL
	e.status.SelfDNSName = selfDNS
	e.status.TailscaleIPs = ips
	e.status.Peers = peers
	e.status.UpdatedAt = nowISO()

	switch st.BackendState {
	case "NeedsLogin":
		e.status.State = "needs_login"
	case "Running":
		e.status.State = "running"
		e.status.AuthURL = ""
	case "Stopped":
		e.status.State = "stopped"
	default:
		e.status.State = "starting"
	}
}

func buildMockProtoHandler(hostname string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc(allowedHealthPath, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":        true,
			"service":   "edca-tsnet-proto-mobile-mock",
			"hostname":  hostname,
			"mode":      "mock",
			"mock_data": true,
			"timestamp": nowISO(),
		})
	})
	mux.HandleFunc(allowedEchoPath, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
			return
		}
		var payload map[string]any
		_ = json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&payload)
		if payload == nil {
			payload = map[string]any{}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":          true,
			"echo":        payload,
			"server_host": hostname,
			"mode":        "mock",
			"mock_data":   true,
			"timestamp":   nowISO(),
		})
	})
	return mux
}

func validateProbeURL(raw string, expectedPort int, requiredPath string, allowedHosts map[string]struct{}) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, errors.New("target_url must be a valid http:// or https:// URL")
	}
	if u.User != nil {
		return nil, errors.New("forbidden: userinfo is not allowed in target_url")
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("forbidden: query parameters and fragments are not allowed in target_url")
	}
	portStr := u.Port()
	if portStr == "" {
		return nil, errors.New("forbidden: target_url must explicitly specify the prototype port")
	}
	if portStr == strconv.Itoa(forbiddenEDCAPort) {
		return nil, fmt.Errorf("forbidden: refusing to connect to EDCA daemon port %d", forbiddenEDCAPort)
	}
	port, err := strconv.Atoi(portStr)
	if err != nil || port <= 0 || port > 65535 {
		return nil, errors.New("invalid port in target_url")
	}
	if expectedPort > 0 && port != expectedPort {
		return nil, fmt.Errorf("forbidden: target_url port %d does not match prototype port %d", port, expectedPort)
	}
	if u.Path != requiredPath {
		return nil, fmt.Errorf("forbidden: target_url path must be %s", requiredPath)
	}
	host := normalizeHost(u.Hostname())
	if _, ok := allowedHosts[host]; !ok {
		return nil, fmt.Errorf("forbidden: target host %q is not a discovered peer", host)
	}
	return u, nil
}

func buildAllowedHosts(st Status) map[string]struct{} {
	hosts := make(map[string]struct{})
	add := func(h string) {
		n := normalizeHost(h)
		if n != "" {
			hosts[n] = struct{}{}
		}
	}
	for _, ip := range st.TailscaleIPs {
		add(ip)
	}
	add(st.SelfDNSName)
	for _, p := range st.Peers {
		add(p.DNSName)
		for _, ip := range p.TailscaleIPs {
			add(ip)
		}
	}
	return hosts
}

func normalizeHost(h string) string {
	return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(h)), ".")
}

func cloneStatus(st Status) Status {
	cp := st
	cp.TailscaleIPs = append([]string{}, st.TailscaleIPs...)
	cp.Peers = make([]PeerInfo, len(st.Peers))
	for i, p := range st.Peers {
		cp.Peers[i] = p
		cp.Peers[i].TailscaleIPs = append([]string{}, p.TailscaleIPs...)
	}
	return cp
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return `{"ok":false,"error":"json marshal failed"}`
	}
	return string(b)
}

func nowISO() string {
	return time.Now().UTC().Format(time.RFC3339)
}

// Report only the failing function names, never panic values or argument data.
func guardedStart(s *tsnet.Server) (err error) {
	defer func() {
		if r := recover(); r != nil {
			var pcs [12]uintptr
			n := runtime.Callers(3, pcs[:])
			name := "unknown"
			for _, pc := range pcs[:n] {
				if f := runtime.FuncForPC(pc); f != nil && strings.HasPrefix(f.Name(), "tailscale.com/") {
					name = f.Name()
					break
				}
			}
			err = fmt.Errorf("tsnet panic (%T) at %s", r, name)
		}
	}()
	return s.Start()
}
