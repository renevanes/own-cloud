package gelijk

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"
)

func TestTijdelijk(t *testing.T) {
	x := nieuweProef(t)
	for i := range 60 {
		x.c.schrijf(fmt.Sprintf("Beelden/%d.jpg", i), fmt.Sprintf("foto %d", i))
	}
	x.maakLicht()
	x.gelijk()
	eind := time.Now().Add(70 * time.Second)
	keer, mis := 0, 0
	for ; time.Now().Before(eind); keer++ {
		var w sync.WaitGroup
		plek := make(chan struct{}, 5)
		for i := range 60 {
			w.Add(1)
			go func() {
				defer w.Done()
				pad := x.naar(fmt.Sprintf("Beelden/%d.jpg", i))
				if err := x.p.s.vul(context.Background(), pad); err != nil {
					t.Errorf("vul %v", err)
				}
				plek <- struct{}{}
				defer func() { <-plek }()
				for poging := range 8 {
					d, err := kijk(pad)
					if err != nil {
						t.Errorf("kijk %v", err)
						return
					}
					m, err := x.p.s.wie(pad)
					if err != nil {
						t.Errorf("wie %v", err)
						return
					}
					n := &Knoop{soort: bestand, grootte: d.grootte, mtime: d.mtime, inode: d.inode, gemerkt: true}
					err = x.p.s.leeg(context.Background(), pad, n, m)
					if err == nil {
						break
					}
					mis++
					t.Logf("ronde %d bestand %d poging %d: %v; %s", keer, i, poging, err, wieHeeft(pad))
					time.Sleep(time.Duration(50<<(2*min(poging, 3))) * time.Millisecond)
				}
			}()
		}
		w.Wait()
	}
	t.Logf("%d rondes, %d keer mis", keer, mis)
}
