# Third-party catalog curation

This directory contains reviewed upstream metadata for the original Agent
catalog. It does not host plugin implementations, credentials or runtime state.
Use `<publisher>/<package>/` for each curated package once its version, integrity
and supported adapter have been verified.

| Family candidate | Upstream publisher | Discovery / package source | Current scope |
|---|---|---|---|
| Lark | larksuite | [Official Lark MCP](https://github.com/larksuite/lark-openapi-mcp), npm `@larksuiteoapi/lark-mcp` | Candidate; authorization and selected document/contact operations must be verified before publishing |
| GitHub | github | [Official GitHub MCP](https://github.com/github/github-mcp-server) | Candidate; repository/issue operations must be verified before publishing |

Use the [official MCP Registry](https://modelcontextprotocol.io/registry/about)
for discovery and the publisher repository to verify an entry. Registry
metadata alone does not establish installation, account scope or readiness.
Lark MCP does not by itself promise file upload/download or direct document
editing; expose only the operations of the chosen verified version.

The original publisher workflow pins and signs accepted entries into
`../official-catalog.v1.envelope.json`. The existing installer retains package
provenance, the original runtime adapter executes it, and Station owns Agent
binding. Until that ingestion and verification are implemented, these
candidates are not advertised as installable or connected.
