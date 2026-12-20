package edcatsnet

import (
	"net"
	"testing"
)

func TestInterfaces(t *testing.T) {
	rows, err := parseInterfaces(`[{"Name":"wlan0","Index":2,"MTU":1500,"Multicast":true,"Addresses":["192.168.2.13/24","fe80::12/64","invalid"]},{"Name":"lo","Index":1,"Loopback":true}]`)
	if err != nil || len(rows) != 2 || rows[0].Flags&net.FlagUp == 0 || !rows[1].IsLoopback() {
		t.Fatal(rows, err)
	}
	ips, err := rows[0].Addrs()
	if err != nil || len(ips) != 2 || ips[0].String() != "192.168.2.13/24" || ips[1].String() != "fe80::12/64" {
		t.Fatal(ips, err)
	}
	if rows[1].AltAddrs == nil {
		t.Fatal("must not fall back to netlink")
	}
	if _, err := parseInterfaces(""); err == nil {
		t.Fatal("missing error")
	}
}
