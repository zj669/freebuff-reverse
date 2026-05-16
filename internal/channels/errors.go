package channels

import (
	"errors"
	"fmt"
)

var ErrAccountUnavailable = errors.New("channels: account unavailable for requested session")

func AccountUnavailablef(format string, args ...any) error {
	if format == "" {
		return ErrAccountUnavailable
	}
	return fmt.Errorf("%w: "+format, append([]any{ErrAccountUnavailable}, args...)...)
}
