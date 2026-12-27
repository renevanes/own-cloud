//go:build !windows

package main

import (
	"os"
	"os/exec"
	"syscall"
)

func zetVersie(string) {}

// start gaat in dit proces verder met een andere versie.
func start(pad, thuis string, a []string) error {
	return syscall.Exec(pad, append([]string{pad}, a...), append(os.Environ(), "EIGEN_CLOUD_PROGRAMMA="+thuis))
}
func startLos(pad string, a []string) error { return exec.Command(pad, a...).Start() }
