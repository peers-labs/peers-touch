package cli

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/url"
	"path"
	"strings"

	"github.com/tdewolff/parse/v2"
	"github.com/tdewolff/parse/v2/css"
	"golang.org/x/net/html"
)

// Resources are captured by the same original location reader as their entry.
// No path in this observation is a read request accepted by Station.
type NativeOutputResource struct {
	Path     string `json:"path"`
	Name     string `json:"name"`
	MIMEType string `json:"mime_type"`
	Size     uint64 `json:"size"`
	SHA256   string `json:"sha256,omitempty"`
	Body     []byte `json:"body,omitempty"`
	Error    string `json:"error,omitempty"`
}

func isNativeHTML(name string) bool {
	extension := strings.ToLower(path.Ext(name))
	return extension == ".html" || extension == ".htm"
}

func nativeResourcePath(base, reference string) (string, error) {
	reference = strings.TrimSpace(reference)
	if reference == "" || strings.HasPrefix(reference, "#") {
		return "", nil
	}
	u, err := url.Parse(reference)
	if err != nil || strings.ContainsAny(reference, "\\\x00\r\n") {
		return "", errors.New("HTML resource URL is invalid")
	}
	if strings.EqualFold(u.Scheme, "data") {
		return "", nil // Already part of the immutable entry bytes.
	}
	if u.Scheme != "" || u.Host != "" || u.IsAbs() || strings.HasPrefix(u.Path, "/") {
		return "", errors.New("HTML dependency is outside the original bundle")
	}
	if u.Path == "" {
		return "", nil
	}
	resolved := path.Clean(path.Join(path.Dir(base), u.Path))
	if resolved == "." || resolved == ".." || strings.HasPrefix(resolved, "../") {
		return "", errors.New("HTML dependency escapes the original project")
	}
	return resolved, nil
}

// CSS tokenization follows the CSS3 parser rather than matching URL-like text
// in comments or strings. Escaped URLs fail explicitly until a decoder is
// supported; they cannot silently disappear from a supposedly complete bundle.
func nativeCSSReferences(body []byte) ([]string, error) {
	lexer := css.NewLexer(parse.NewInputBytes(append([]byte(nil), body...)))
	var references []string
	importPending := false
	for {
		token, data := lexer.Next()
		if token == css.ErrorToken {
			if lexer.Err() != io.EOF {
				return nil, lexer.Err()
			}
			return references, nil
		}
		if token == css.BadURLToken || token == css.BadStringToken {
			return nil, errors.New("HTML dependency CSS is malformed")
		}
		if token == css.CommentToken || token == css.WhitespaceToken {
			continue
		}
		value := string(data)
		if token == css.FunctionToken && (strings.EqualFold(value, "image-set(") ||
			strings.EqualFold(value, "-webkit-image-set(")) {
			return nil, errors.New("CSS image-set dependency syntax is unsupported")
		}
		if token == css.AtKeywordToken {
			importPending = strings.EqualFold(value, "@import")
			if strings.Contains(value, "\\") {
				return nil, errors.New("escaped CSS dependency syntax is unsupported")
			}
			continue
		}
		if token == css.URLToken {
			open := strings.IndexByte(value, '(')
			if open < 0 || !strings.HasSuffix(value, ")") {
				return nil, errors.New("HTML dependency CSS URL is incomplete")
			}
			value = strings.TrimSpace(value[open+1 : len(value)-1])
		} else if !(importPending && token == css.StringToken) {
			importPending = false
			continue
		}
		importPending = false
		if len(value) >= 2 && (value[0] == '"' || value[0] == '\'') && value[len(value)-1] == value[0] {
			value = value[1 : len(value)-1]
		}
		if strings.Contains(value, "\\") {
			return nil, errors.New("escaped CSS dependency URL is unsupported")
		}
		references = append(references, value)
	}
}

func nativeHTMLReferences(body []byte) ([]string, error) {
	tokenizer := html.NewTokenizer(bytes.NewReader(body))
	var references []string
	inStyle := false
	for {
		switch tokenizer.Next() {
		case html.ErrorToken:
			if tokenizer.Err() != io.EOF {
				return nil, tokenizer.Err()
			}
			return references, nil
		case html.EndTagToken:
			if tokenizer.Token().Data == "style" {
				inStyle = false
			}
		case html.TextToken:
			if inStyle {
				cssRefs, err := nativeCSSReferences(tokenizer.Text())
				if err != nil {
					return nil, err
				}
				references = append(references, cssRefs...)
			}
		case html.StartTagToken, html.SelfClosingTagToken:
			tag := tokenizer.Token()
			inStyle = tag.Data == "style"
			linkResource := false
			for _, attr := range tag.Attr {
				if attr.Key == "rel" {
					for _, relation := range strings.Fields(strings.ToLower(attr.Val)) {
						if relation == "stylesheet" || relation == "icon" || relation == "preload" || relation == "modulepreload" {
							linkResource = true
						}
					}
				}
			}
			for _, attr := range tag.Attr {
				if tag.Data == "base" && attr.Key == "href" && attr.Val != "" {
					return nil, errors.New("HTML base URL is unsupported in an immutable bundle")
				}
				if attr.Key == "style" {
					cssRefs, err := nativeCSSReferences([]byte(attr.Val))
					if err != nil {
						return nil, err
					}
					references = append(references, cssRefs...)
				}
				if attr.Key == "srcset" {
					// Comma-bearing data URLs need a full srcset decoder.
					if strings.Contains(strings.ToLower(attr.Val), "data:") {
						return nil, errors.New("data URLs in srcset are unsupported")
					}
					for _, candidate := range strings.Split(attr.Val, ",") {
						fields := strings.Fields(candidate)
						if len(fields) != 0 {
							references = append(references, fields[0])
						}
					}
				}
				if attr.Key == "src" || attr.Key == "poster" ||
					(tag.Data == "link" && linkResource && attr.Key == "href") ||
					((tag.Data == "image" || tag.Data == "use") && (attr.Key == "href" || attr.Key == "xlink:href")) {
					references = append(references, attr.Val)
				}
				if tag.Data == "object" && attr.Key == "data" {
					return nil, errors.New("HTML object embedding is unsupported")
				}
				if attr.Key == "srcdoc" {
					return nil, errors.New("nested inline HTML is unsupported")
				}
			}
		}
	}
}

func nativeHTMLResources(ctx context.Context, entry string, body []byte, remaining int,
	read func(string) ([]byte, error),
) ([]*NativeOutputResource, error) {
	if entry == "" || entry != path.Clean(entry) || strings.ContainsAny(entry, "\\\x00") ||
		strings.HasPrefix(entry, "/") || entry == ".." || strings.HasPrefix(entry, "../") {
		return nil, errors.New("HTML entry has no original project-relative identity")
	}
	seen := map[string]bool{entry: true}
	var resources []*NativeOutputResource
	var visit func(string, []byte, int) error
	visit = func(base string, content []byte, depth int) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		var references []string
		var err error
		switch {
		case isNativeHTML(base) || strings.EqualFold(path.Ext(base), ".svg"):
			references, err = nativeHTMLReferences(content)
		case strings.EqualFold(path.Ext(base), ".css"):
			references, err = nativeCSSReferences(content)
		}
		if err != nil {
			return err
		}
		for _, reference := range references {
			name, err := nativeResourcePath(base, reference)
			if err != nil {
				return err
			}
			if name == "" || seen[name] {
				continue
			}
			if depth >= 8 || len(resources) >= NativeOutputCountLimit {
				return errors.New("HTML dependency graph exceeds its bound")
			}
			seen[name] = true
			resource := &NativeOutputResource{Path: name, Name: path.Base(name), MIMEType: "application/octet-stream"}
			if kind := mime.TypeByExtension(path.Ext(name)); kind != "" {
				resource.MIMEType, _, _ = mime.ParseMediaType(kind)
			}
			resources = append(resources, resource)
			data, err := read(name)
			if err != nil || len(data) > NativeOutputFileLimit || len(data) > remaining {
				resource.Error = "native_output_dependency_unreadable"
				return fmt.Errorf("HTML dependency %q cannot be captured", name)
			}
			remaining -= len(data)
			resource.Body, resource.Size, resource.SHA256 = data, uint64(len(data)), nativeOutputDigest(data)
			if err := visit(name, data, depth+1); err != nil {
				return err
			}
		}
		return nil
	}
	err := visit(entry, body, 0)
	return resources, err
}

// Rebuild the dependency graph from the exact entry and resource bytes after
// transport. Extra/unreferenced paths or changed bytes cannot enter the bundle.
func ValidateNativeHTMLResources(ctx context.Context, entry string, body []byte, resources []*NativeOutputResource,
	bundleError string, remaining int,
) error {
	originals := map[string]*NativeOutputResource{}
	for _, resource := range resources {
		if resource == nil || originals[resource.Path] != nil {
			return errors.New("HTML dependency is missing or duplicated")
		}
		originals[resource.Path] = resource
		if resource.Error == "" {
			if resource.Size != uint64(len(resource.Body)) || resource.SHA256 != nativeOutputDigest(resource.Body) {
				return errors.New("HTML dependency bytes changed after original capture")
			}
		} else if resource.Size != 0 || len(resource.Body) != 0 || resource.SHA256 != "" {
			return errors.New("failed HTML dependency cannot claim bytes")
		}
	}
	reconstructed, err := nativeHTMLResources(ctx, entry, body, remaining,
		func(name string) ([]byte, error) {
			resource := originals[name]
			if resource == nil || resource.Error != "" {
				return nil, errors.New("original HTML dependency is unavailable")
			}
			return resource.Body, nil
		})
	if (err != nil) != (bundleError != "") || len(reconstructed) != len(resources) {
		return errors.New("HTML dependency graph differs from its original capture")
	}
	for index, expected := range reconstructed {
		actual := resources[index]
		if expected.Path != actual.Path || expected.Name != actual.Name || actual.MIMEType == "" ||
			expected.Size != actual.Size || expected.SHA256 != actual.SHA256 || expected.Error != actual.Error {
			return errors.New("HTML dependency source changed after capture")
		}
		if essence, _, err := mime.ParseMediaType(actual.MIMEType); err != nil || essence != actual.MIMEType {
			return errors.New("HTML dependency has an invalid original content type")
		}
	}
	return nil
}

// Version edits select only dependencies already captured in that immutable
// base. This reader cannot reach a newer workspace file or a network URL.
func SelectNativeHTMLResources(ctx context.Context, entry string, body []byte, available []*NativeOutputResource) ([]*NativeOutputResource, error) {
	originals := map[string]*NativeOutputResource{}
	for _, resource := range available {
		if resource == nil || originals[resource.Path] != nil || resource.Error != "" ||
			resource.Size != uint64(len(resource.Body)) || resource.SHA256 != nativeOutputDigest(resource.Body) {
			return nil, errors.New("immutable HTML dependency bytes are invalid")
		}
		originals[resource.Path] = resource
	}
	return nativeHTMLResources(ctx, entry, body, NativeOutputTotalLimit-len(body),
		func(name string) ([]byte, error) {
			original := originals[name]
			if original == nil {
				return nil, errors.New("HTML edit requires a newly captured dependency")
			}
			return original.Body, nil
		})
}
