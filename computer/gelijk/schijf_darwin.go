package gelijk

import "golang.org/x/sys/unix"

func verplaatsVrij(van, naar string) error { return unix.RenamexNp(van, naar, unix.RENAME_EXCL) }
