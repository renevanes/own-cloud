//go:build !windows

package gelijk

// OpenLuik: op een Mac en op Linux kan dit nog niet. Een Mac laat het alleen toe aan programma's met een gekochte handtekening van Apple.
func OpenLuik(Keuze, string, func() Wolk, func()) (*Luik, error) { return nil, ErrKanNietLeeg }
func MaakGewoon(string) error                                    { return nil }
