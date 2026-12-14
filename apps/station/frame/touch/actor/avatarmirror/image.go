package avatarmirror

import (
	"errors"
	"mime"
	"strings"
)

// ErrUnsupportedImage is returned when the fetched bytes are not a supported
// raster avatar image or the declared Content-Type disagrees with the magic
// bytes.
var ErrUnsupportedImage = errors.New("avatarmirror: unsupported or non-image content")

// maxAvatarBytes is the hard response cap enforced while reading. Avatars are
// small raster images; 5 MiB is generous while still bounding memory.
const MaxAvatarBytes int64 = 5 << 20

// imageFormat describes one accepted raster format.
type imageFormat struct {
	ContentType string
	Ext         string
}

var (
	formatPNG  = imageFormat{ContentType: "image/png", Ext: ".png"}
	formatJPEG = imageFormat{ContentType: "image/jpeg", Ext: ".jpg"}
	formatGIF  = imageFormat{ContentType: "image/gif", Ext: ".gif"}
	formatWEBP = imageFormat{ContentType: "image/webp", Ext: ".webp"}
)

// sniffImage identifies the format from magic bytes only.
func sniffImage(b []byte) (imageFormat, bool) {
	switch {
	case len(b) >= 8 && string(b[:8]) == "\x89PNG\r\n\x1a\n":
		return formatPNG, true
	case len(b) >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF:
		return formatJPEG, true
	case len(b) >= 6 && (string(b[:6]) == "GIF87a" || string(b[:6]) == "GIF89a"):
		return formatGIF, true
	case len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		return formatWEBP, true
	default:
		return imageFormat{}, false
	}
}

// validateImage enforces both the declared Content-Type (must be image/*)
// and the magic-byte signature (must be png/jpeg/webp/gif). It returns the
// canonical content type and extension derived from the actual bytes so the
// stored object never inherits a lying header.
func validateImage(declaredContentType string, body []byte) (contentType string, ext string, err error) {
	declared, _, parseErr := mime.ParseMediaType(strings.TrimSpace(declaredContentType))
	if parseErr != nil || !strings.HasPrefix(strings.ToLower(declared), "image/") {
		return "", "", ErrUnsupportedImage
	}
	format, ok := sniffImage(body)
	if !ok {
		return "", "", ErrUnsupportedImage
	}
	// The declared type must be one of the supported image families. A
	// mismatch (e.g. image/png header with JPEG bytes) is rejected rather
	// than silently relabelled, because it usually indicates an attacker
	// probing the fetch path.
	if !sameImageFamily(declared, format.ContentType) {
		return "", "", ErrUnsupportedImage
	}
	return format.ContentType, format.Ext, nil
}

// sameImageFamily compares the declared MIME with the sniffed canonical
// type, tolerating the common image/jpg alias.
func sameImageFamily(declared, canonical string) bool {
	d := strings.ToLower(strings.TrimSpace(declared))
	if d == "image/jpg" {
		d = formatJPEG.ContentType
	}
	return d == canonical
}
