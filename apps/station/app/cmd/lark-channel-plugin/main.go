package main

import (
	"os"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginlark/entry"
)

func main() {
	entry.Run(nil, os.Stdout, nil)
}
