package gelijk

// Op Windows doen de proeven het met het echte werk.
func proefLuik(k Keuze, w Wolk) (*Luik, error) {
	return OpenLuik(k, "1.0", func() Wolk { return w }, func() {})
}
func geschreven(string) {}
