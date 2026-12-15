package gateway

import "strings"

// MethodPathRule is one allowlisted access template.
//
// Method is an HTTP method (GET/POST/...) or "*". PathTemplate uses '/'
// segments:
//   - exact segment match:            /v1/notes
//   - single-segment parameter:       /v1/notes/{id}
//   - trailing wildcard (rest):       /v1/notes/*
//
// Matching is segment-wise, so `/v1/notes/*` matches `/v1/notes/a/b` but NOT
// `/v1/notes-evil` (a prefix string match would incorrectly accept that).
type MethodPathRule struct {
	Method       string `json:"method"`
	PathTemplate string `json:"pathTemplate"`
}

// Allows reports whether the rule permits method+path.
func (r MethodPathRule) Allows(method, path string) bool {
	if !methodAllowed(r.Method, method) {
		return false
	}
	return MatchPathTemplate(r.PathTemplate, path)
}

func methodAllowed(pattern, method string) bool {
	p := strings.ToUpper(strings.TrimSpace(pattern))
	m := strings.ToUpper(strings.TrimSpace(method))
	if p == "" || p == "*" {
		return true
	}
	return p == m
}

// MatchPathTemplate matches a template against a concrete request path.
// Query/fragment are expected to be stripped by the caller.
func MatchPathTemplate(template, path string) bool {
	t := normalizeSegments(template)
	p := normalizeSegments(path)
	if len(t) == 0 {
		return len(p) == 0
	}
	for i, seg := range t {
		if seg == "*" {
			// Trailing wildcard consumes one or more remaining segments. It
			// never matches the prefix itself (least privilege: the collection
			// endpoint must have its own exact rule).
			return len(p) > i
		}
		if strings.HasPrefix(seg, "{") && strings.HasSuffix(seg, "}") {
			if i >= len(p) || p[i] == "" {
				return false
			}
			continue
		}
		if i >= len(p) || seg != p[i] {
			return false
		}
	}
	return len(t) == len(p)
}

func normalizeSegments(raw string) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "/" {
		return nil
	}
	raw = strings.Trim(raw, "/")
	parts := strings.Split(raw, "/")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if part == "" || part == "." {
			continue
		}
		// Reject traversal segments in both template and request.
		if part == ".." {
			return nil
		}
		out = append(out, part)
	}
	return out
}

// AnyRule reports whether any rule permits the request.
func AnyRule(rules []MethodPathRule, method, path string) bool {
	for _, rule := range rules {
		if rule.Allows(method, path) {
			return true
		}
	}
	return false
}
