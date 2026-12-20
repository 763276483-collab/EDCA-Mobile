package edcatsnet

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestBusinessReuse(t *testing.T) {
	var dials atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/edca-link/request" {
			t.Error("unexpected endpoint")
		}
		w.Write([]byte("{\"ok\":true}"))
	}))
	defer srv.Close()
	tr := &http.Transport{DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
		dials.Add(1)
		return (&net.Dialer{}).DialContext(ctx, network, srv.Listener.Addr().String())
	}}
	e := &Engine{businessClient: newBusinessClient(&http.Client{Transport: tr}), status: Status{State: "running", ProtoPort: 47841, Peers: []PeerInfo{{ID: "pc", TailscaleIPs: []string{"100.64.0.2"}}}}}
	for i := 0; i < 5; i++ {
		if got := e.Business("pc", "{}"); !strings.Contains(got, `"status":200`) {
			t.Fatal(got)
		}
	}
	if dials.Load() != 1 {
		t.Fatalf("dials: %d", dials.Load())
	}
	if !strings.Contains(e.Business("other", "{}"), "peer_unavailable") {
		t.Fatal("unknown peer")
	}
	e.Stop()
	if !strings.Contains(e.Business("pc", "{}"), "link_unavailable") {
		t.Fatal("stopped client")
	}
}
