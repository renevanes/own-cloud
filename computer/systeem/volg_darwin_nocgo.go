//go:build darwin && !cgo

package systeem

import (
	"context"
	"errors"
)

// Volg kan niet zonder de bibliotheek van Apple zelf; dan kijkt het programma om de zoveel tijd.
func Volg(context.Context, string, string, func()) error { return errors.ErrUnsupported }
