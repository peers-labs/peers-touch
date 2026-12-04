// Command lark-tsp-provider adapts the official TSP Provider to Station's
// request-scoped credential pipe. This optional module is outside the public
// Station dependency graph because its SDK requires private registry access.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"

	"code.byted.org/security/tsp-creds-provider-go/provider"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "TSP credential retrieval failed")
		os.Exit(1)
	}
}

func run() error {
	var request struct {
		Audience    string `json:"audience"`
		PSM         string `json:"psm"`
		Environment string `json:"environment"`
		Runtime     string `json:"runtime"`
	}
	if err := json.NewDecoder(io.LimitReader(os.Stdin, 16<<10)).Decode(&request); err != nil {
		return err
	}
	if request.Audience == "" {
		return fmt.Errorf("audience required")
	}
	// Reserve stdout for the credential response; SDK diagnostics go to stderr.
	output := os.Stdout
	os.Stdout = os.Stderr
	credentials, err := provider.NewLarkCredentialsProvider(
		request.Environment, request.Runtime, request.PSM,
	)
	if err != nil {
		return err
	}
	defer credentials.Close()
	token, err := credentials.RetrieveToken(context.Background(), request.Audience)
	if err != nil || token == nil || token.Value == "" {
		return fmt.Errorf("token unavailable")
	}
	return json.NewEncoder(output).Encode(token)
}
