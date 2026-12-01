package oss

import (
	"errors"
	"strconv"
	"strings"

	"github.com/peers-labs/peers-touch/station/frame/core/facility/storage"
)

// A single inclusive HTTP range is served by the original authorized file
// reader. Multipart ranges are rejected rather than expanding server memory.
func parseFileRange(header string, size int64) (*storage.Range, error) {
	if header == "" {
		return nil, nil
	}
	invalid := errors.New("requested file range is not satisfiable")
	if size <= 0 || len(header) > 96 || !strings.HasPrefix(header, "bytes=") {
		return nil, invalid
	}
	first, last, ok := strings.Cut(strings.TrimPrefix(header, "bytes="), "-")
	if !ok {
		return nil, invalid
	}
	number := func(value string) (int64, error) {
		if value == "" || strings.IndexFunc(value, func(r rune) bool { return r < '0' || r > '9' }) >= 0 {
			return 0, invalid
		}
		return strconv.ParseInt(value, 10, 64)
	}
	if first == "" {
		length, err := number(last)
		if err != nil || length <= 0 {
			return nil, invalid
		}
		if length > size {
			length = size
		}
		return &storage.Range{Start: size - length, End: size - 1}, nil
	}
	start, err := number(first)
	if err != nil || start >= size {
		return nil, invalid
	}
	end := size - 1
	if last != "" {
		end, err = number(last)
		if err != nil || end < start {
			return nil, invalid
		}
		if end >= size {
			end = size - 1
		}
	}
	return &storage.Range{Start: start, End: end}, nil
}
