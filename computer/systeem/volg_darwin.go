//go:build darwin && cgo

package systeem

import (
	"context"
	"strings"
	"time"

	"github.com/fsnotify/fsevents"
)

// Volg zegt dat er iets veranderde in een map of ergens daaronder.
func Volg(ctx context.Context, pad, zonder string, seintje func()) error {
	dev, err := fsevents.DeviceForPath(pad)
	if err != nil {
		return err
	}
	s := &fsevents.EventStream{Paths: []string{pad}, Latency: 500 * time.Millisecond, Device: dev, EventID: fsevents.LatestEventID(), Flags: fsevents.FileEvents | fsevents.WatchRoot}
	if err := s.Start(); err != nil {
		return err
	}
	defer s.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case l := <-s.Events:
			for _, e := range l {
				if !strings.Contains(e.Path+"/", "/"+zonder+"/") {
					seintje()
					break
				}
			}
		}
	}
}
