package edcatsnet

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Keep the pool scoped to the current tsnet identity, including its private dialer.
func newBusinessClient(client *http.Client) *http.Client {
	client.Timeout = 40 * time.Second
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	if transport, ok := client.Transport.(*http.Transport); ok {
		transport.IdleConnTimeout = 45 * time.Second
		transport.MaxIdleConns = 4
	}
	return client
}

func (e *Engine) Business(peerID, payload string) string {
	fail := func(code int, msg string) string {
		return mustJSON(map[string]any{"status": code, "data": map[string]string{"error": msg}})
	}
	e.mu.RLock()
	st, client := cloneStatus(e.status), e.businessClient
	e.mu.RUnlock()
	if e.mockMode || client == nil || st.State != "running" || peerID == "" {
		return fail(503, "link_unavailable")
	}
	if len(payload) > 128<<10 || !json.Valid([]byte(payload)) {
		return fail(413, "invalid_request_size")
	}
	var host string
	for _, p := range st.Peers {
		if p.ID == peerID {
			for _, a := range p.TailscaleIPs {
				if ip := net.ParseIP(a); ip != nil && !ip.IsLoopback() {
					host = ip.String()
					break
				}
			}
			break
		}
	}
	if host == "" || st.ProtoPort == forbiddenEDCAPort {
		return fail(503, "peer_unavailable")
	}
	url := "http://" + net.JoinHostPort(host, strconv.Itoa(st.ProtoPort)) + "/edca-link/request"
	resp, err := client.Post(url, "application/json", strings.NewReader(payload))
	if err != nil {
		return fail(503, "desktop_unreachable")
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, (8<<20)+1))
	if len(b) > 8<<20 {
		return fail(413, "response_too_large")
	}
	if err != nil || !json.Valid(b) || resp.StatusCode/100 == 3 {
		return fail(502, "desktop_update_required")
	}
	return mustJSON(map[string]any{"status": resp.StatusCode, "data": json.RawMessage(b)})
}
