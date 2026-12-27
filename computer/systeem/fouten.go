package systeem

import "errors"

// ErrSleep: het programma draait nog vanaf de schijfkopie of de map met downloads.
var ErrSleep = errors.New("sleep het programma eerst naar Apps")
