package gelijk

import "golang.org/x/sys/unix"

func verplaatsVrij(van, naar string) error {
	return unix.Renameat2(unix.AT_FDCWD, van, unix.AT_FDCWD, naar, unix.RENAME_NOREPLACE)
}
