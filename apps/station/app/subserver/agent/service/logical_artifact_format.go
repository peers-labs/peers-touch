package service

import (
	"path"
	"strings"
)

// The original version owner determines document support from the settled
// file's name. Request metadata cannot turn a binary artifact into a document.
func artifactDocumentContentType(name string) string {
	if name == "" || name != path.Base(name) || strings.ContainsAny(name, "\\\x00") {
		return ""
	}
	switch strings.ToLower(path.Ext(name)) {
	case ".md", ".markdown":
		return "text/markdown"
	case ".csv":
		return "text/csv"
	case ".tsv":
		return "text/tab-separated-values"
	case ".json":
		return "application/json"
	case ".jsonl", ".ndjson":
		return "application/x-ndjson"
	case ".yaml", ".yml":
		return "application/yaml"
	case ".toml":
		return "application/toml"
	case ".xml":
		return "application/xml"
	case ".html", ".htm":
		return "text/html"
	case ".txt", ".log", ".go", ".rs", ".js", ".jsx", ".ts", ".tsx",
		".mjs", ".cjs", ".py", ".rb", ".java", ".kt", ".swift", ".c",
		".h", ".cpp", ".hpp", ".cs", ".sh", ".bash", ".sql", ".css",
		".scss", ".vue", ".svelte", ".ini", ".conf":
		return "text/plain"
	}
	return ""
}
