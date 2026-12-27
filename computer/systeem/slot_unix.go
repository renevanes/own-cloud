//go:build !windows

package systeem

import (
	"os"

	"golang.org/x/sys/unix"
)

func opSlot(f *os.File) bool { return unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB) == nil }
