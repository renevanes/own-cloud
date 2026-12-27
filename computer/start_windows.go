package main

import (
	"os"
	"os/exec"

	"eigencloud/computer/systeem"
)

func zetVersie(v string) { systeem.Versie = v }

// start begint een andere versie; dit proces stopt daarna.
func start(pad, thuis string, a []string) error {
	c := exec.Command(pad, a...)
	c.Env = append(os.Environ(), "EIGEN_CLOUD_PROGRAMMA="+thuis)
	return c.Start()
}
func startLos(pad string, a []string) error { return exec.Command(pad, a...).Start() }
