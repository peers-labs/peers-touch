package service

import "unicode/utf8"

// truncateUTF8Bytes truncates text to at most maxBytes bytes while keeping the
// result on a valid UTF-8 boundary. The boolean reports whether truncation
// happened.
func truncateUTF8Bytes(text string, maxBytes int64) (string, bool) {
	if maxBytes <= 0 || int64(len([]byte(text))) <= maxBytes {
		return text, false
	}
	limit := int(maxBytes)
	if limit > len(text) {
		limit = len(text)
	}
	for limit > 0 && !utf8.ValidString(text[:limit]) {
		limit--
	}
	return text[:limit], true
}
