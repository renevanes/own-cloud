//go:build !windows

package gelijk

// OpenLuik: op een Mac en op Linux kan dit nog niet. Een Mac laat het alleen toe aan programma's met een gekochte handtekening van Apple.
func OpenLuik(Keuze, Bord, func() Wolk, func()) (*Luik, error) { return nil, ErrKanNietLeeg }
func MaakGewoon(Keuze) error                                   { return nil }
func KanLeeg() bool                                            { return false }
