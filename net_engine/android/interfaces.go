package edcatsnet

import (
	"encoding/json"
	"fmt"
	"net"
	"runtime"
	"sync/atomic"
	"tailscale.com/net/netmon"
)

// Keep Android callbacks out of Go network threads. Java pushes interface data
// before startup and on status refresh. Never persist addresses.
var snapshot atomic.Value

func init() {
	if runtime.GOOS == "android" {
		netmon.RegisterInterfaceGetter(func() ([]netmon.Interface, error) {
			raw, _ := snapshot.Load().(string)
			return parseInterfaces(raw)
		})
	}
}

func UpdateInterfaces(raw string) error {
	rows, err := parseInterfaces(raw)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return fmt.Errorf("Android has no active network interfaces")
	}
	snapshot.Store(raw)
	return nil
}

func parseInterfaces(snapshot string) ([]netmon.Interface, error) {
	var rows []struct {
		Name                              string
		Index, MTU                        int
		Loopback, Multicast, PointToPoint bool
		Addresses                         []string
	}
	if err := json.Unmarshal([]byte(snapshot), &rows); err != nil {
		return nil, fmt.Errorf("Android network interface query failed")
	}
	out := make([]netmon.Interface, 0, len(rows))
	for _, row := range rows {
		if row.Index <= 0 || row.Name == "" {
			continue
		}
		flags := net.FlagUp | net.FlagRunning
		if row.Loopback {
			flags |= net.FlagLoopback
		}
		if row.Multicast {
			flags |= net.FlagMulticast
		}
		if row.PointToPoint {
			flags |= net.FlagPointToPoint
		}
		iface := netmon.Interface{Interface: &net.Interface{Index: row.Index, Name: row.Name, MTU: row.MTU, Flags: flags}, AltAddrs: []net.Addr{}}
		for _, addr := range row.Addresses {
			ip, network, err := net.ParseCIDR(addr)
			if err != nil {
				continue
			}
			network.IP = ip
			iface.AltAddrs = append(iface.AltAddrs, network)
		}
		out = append(out, iface)
	}
	return out, nil
}
