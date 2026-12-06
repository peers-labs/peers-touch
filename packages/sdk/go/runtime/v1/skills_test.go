package runtimev1

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"google.golang.org/protobuf/proto"
)

func skillPackage(t *testing.T) *SkillPackage {
	t.Helper()
	pack := &SkillPackage{SkillId: "original-skill", Version: "1", Name: "Original",
		Files: []*SkillFile{{Path: "SKILL.md", Content: []byte("# Original\n")},
			{Path: "assets/icon.bin", Content: []byte{0, 255, 1}},
			{Path: "references/api.md", Content: []byte("original reference")},
			{Path: "scripts/run.py", Content: []byte("import sys\nsys.stdout.write('original\\n')\n")}}}
	for _, file := range pack.Files {
		sum := sha256.Sum256(file.Content)
		file.Sha256, file.Size, file.ExecutionOwner = hex.EncodeToString(sum[:]), uint64(len(file.Content)), "station"
	}
	pack.Sha256, _ = SkillPackageHash(pack)
	return pack
}

func TestNativeSkillPackagesKeepBytesAndRequireExactReceipts(t *testing.T) {
	for _, scenario := range []string{"loaded", "delivered", "missing", "foreign", "duplicate", "false-readback"} {
		t.Run(scenario, func(t *testing.T) {
			pack := skillPackage(t)
			caps := []string{"skill_packages"}
			if scenario != "false-readback" {
				caps = append(caps, "skill_readback")
			}
			root := t.TempDir()
			client := pair(t, testExecutor{capabilities: caps, execute: func(_ context.Context, req *ExecuteRequest, _ func(*Event) error) (*ExecuteResponse, error) {
				for _, file := range req.Skills[0].Files {
					name := filepath.Join(root, file.Path)
					if err := os.MkdirAll(filepath.Dir(name), 0700); err != nil {
						return nil, err
					}
					if err := os.WriteFile(name, file.Content, 0400); err != nil {
						return nil, err
					}
					actual, err := os.ReadFile(name)
					if err != nil {
						return nil, err
					}
					sum := sha256.Sum256(actual)
					if hex.EncodeToString(sum[:]) != file.Sha256 {
						t.Fatal("original Skill bytes changed")
					}
				}
				receipt := &SkillReceipt{SkillId: pack.SkillId, Version: pack.Version, Sha256: pack.Sha256, State: "loaded"}
				out := &ExecuteResponse{Content: "native Skill read", Status: "completed", SkillReceipts: []*SkillReceipt{receipt}}
				switch scenario {
				case "delivered":
					receipt.State = "delivered"
				case "missing":
					out.SkillReceipts = nil
				case "foreign":
					receipt.Version = "2"
					req.Skills[0].Version = "2" // Cannot mutate the original receipt authority.
				case "duplicate":
					out.SkillReceipts = append(out.SkillReceipts, proto.Clone(receipt).(*SkillReceipt))
				}
				return out, nil
			}})
			req := request()
			req.Skills = []*SkillPackage{pack}
			out, err := client.Execute(context.Background(), descriptor(caps...), req, nil)
			if scenario == "loaded" || scenario == "delivered" {
				if err != nil || out.SkillReceipts[0].State != scenario {
					t.Fatalf("native readback failed: %+v %v", out, err)
				}
			} else if err == nil {
				t.Fatal("invalid native resource receipt became success")
			}
		})
	}
}

func TestNativeSkillPackagesRejectBeforeExecution(t *testing.T) {
	var calls atomic.Int32
	client := pair(t, testExecutor{capabilities: []string{"skill_packages"}, execute: func(context.Context, *ExecuteRequest, func(*Event) error) (*ExecuteResponse, error) {
		calls.Add(1)
		return &ExecuteResponse{Content: "unexpected", Status: "completed"}, nil
	}})
	for _, change := range []func(*ExecuteRequest){
		func(req *ExecuteRequest) { req.Skills[0].Files[0].Content[0] = '!' },
		func(req *ExecuteRequest) { req.Skills[0].Files[0].Path = "../AGENTS.md" },
		func(req *ExecuteRequest) { req.Skills[0].Files[0].ExecutionOwner = "client_capability" },
		func(req *ExecuteRequest) { req.Skills[0].Files[0].Size++ },
		func(req *ExecuteRequest) { req.Skills[0].SkillId = "../foreign" },
		func(req *ExecuteRequest) { req.Skills[0].Version = "../2" },
	} {
		req := request()
		req.Skills = []*SkillPackage{skillPackage(t)}
		change(req)
		if _, err := client.Execute(context.Background(), descriptor("skill_packages"), req, nil); err == nil {
			t.Fatal("invalid Skill input was admitted")
		}
	}
	req := request()
	req.Skills = []*SkillPackage{skillPackage(t)}
	if _, err := client.Execute(context.Background(), descriptor(), req, nil); err == nil {
		t.Fatal("undeclared package capability was admitted")
	}
	if calls.Load() != 0 {
		t.Fatal("rejected resource input started native work")
	}
}
