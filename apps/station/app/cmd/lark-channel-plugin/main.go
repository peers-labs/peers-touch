package main

import (
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginlark/entry"
	"os"
)

func main() {
	entry.Run(nil, os.Stdout, nil)
}
