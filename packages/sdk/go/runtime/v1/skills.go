package runtimev1

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"path"
	"strconv"
	"strings"

	"google.golang.org/protobuf/proto"
)

// SkillPackageHash binds the original revision, every path, execution owner and
// exact byte sequence. The hash field itself is excluded from the preimage.
func SkillPackageHash(pack *SkillPackage) (string, error) {
	if pack == nil {
		return "", errors.New("native Skill package is missing")
	}
	copy := proto.Clone(pack).(*SkillPackage)
	copy.Sha256 = ""
	body, err := (proto.MarshalOptions{Deterministic: true}).Marshal(copy)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:]), nil
}

// ValidateSkillPackages applies transport bounds in addition to the resource
// owner's limits. Paths never refer to the host's HOME or project rules.
func ValidateSkillPackages(packages []*SkillPackage) error {
	if len(packages) > 64 {
		return errors.New("native Skill package count exceeds its bound")
	}
	seen := make(map[string]bool)
	total := 0
	for _, pack := range packages {
		if pack == nil || pack.SkillId == "" || len(pack.SkillId) > 256 ||
			pack.Version == "" || len(pack.Version) > 128 || len(pack.Name) > 512 ||
			len(pack.Files) == 0 || len(pack.Files) > 65 || seen[pack.SkillId] {
			return errors.New("invalid native Skill revision")
		}
		version, err := strconv.Atoi(pack.Version)
		if version <= 0 || err != nil || strconv.Itoa(version) != pack.Version ||
			pack.SkillId == "." || pack.SkillId == ".." ||
			strings.ContainsAny(pack.SkillId, "/\\\x00\r\n") {
			return errors.New("native Skill identity cannot be a projection path")
		}
		seen[pack.SkillId] = true
		last := ""
		hasBody := false
		for _, file := range pack.Files {
			if file == nil || file.Path == "" || len(file.Path) > 255 ||
				path.Clean(file.Path) != file.Path || path.IsAbs(file.Path) ||
				file.Path == "." || file.Path == ".." || strings.HasPrefix(file.Path, "../") ||
				strings.ContainsAny(file.Path, "\\\x00\r\n") || file.Path <= last ||
				len(file.Content) == 0 || len(file.Content) > 128*1024 ||
				file.Size != uint64(len(file.Content)) || file.ExecutionOwner != "station" {
				return errors.New("native Skill file is invalid or not readable at Station")
			}
			sum := sha256.Sum256(file.Content)
			if file.Sha256 != hex.EncodeToString(sum[:]) {
				return errors.New("native Skill file integrity mismatch")
			}
			last, hasBody = file.Path, hasBody || file.Path == "SKILL.md"
			total += len(file.Content)
			if total > 4*1024*1024 {
				return errors.New("native Skill transport exceeds its byte bound")
			}
		}
		digest, err := SkillPackageHash(pack)
		if err != nil || digest != pack.Sha256 || !hasBody {
			return errors.New("native Skill package integrity mismatch")
		}
	}
	return nil
}

func validateSkillReceipts(request *ExecuteRequest, result *ExecuteResponse, descriptor *DescribeResponse) error {
	expected := make(map[string]*SkillPackage)
	for _, pack := range request.Skills {
		expected[pack.SkillId] = pack
	}
	if len(result.SkillReceipts) != len(expected) {
		return errors.New("native Skill delivery receipts are incomplete")
	}
	for _, receipt := range result.SkillReceipts {
		pack := expected[receipt.GetSkillId()]
		if pack == nil || receipt.GetVersion() != pack.Version || receipt.GetSha256() != pack.Sha256 {
			return errors.New("native Skill receipt has a foreign or duplicate revision")
		}
		if receipt.State != "delivered" &&
			(receipt.State != "loaded" || !HasCapability(descriptor, "skill_readback")) {
			return errors.New("native Skill receipt claims unsupported readback")
		}
		delete(expected, receipt.SkillId)
	}
	return nil
}
