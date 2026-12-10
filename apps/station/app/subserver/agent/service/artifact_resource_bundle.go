package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"mime/multipart"
	"net/textproto"
	"path"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"google.golang.org/protobuf/encoding/protojson"
)

var errNativeOutputStorePending = errors.New("native_output_store_pending")

func decodeArtifactBundle(encoded string) *model.ArtifactResourceBundle {
	if encoded == "" {
		return nil
	}
	bundle := &model.ArtifactResourceBundle{}
	if protojson.Unmarshal([]byte(encoded), bundle) != nil {
		return nil
	}
	return bundle
}

func encodeArtifactBundle(bundle *model.ArtifactResourceBundle) (string, error) {
	if bundle == nil {
		return "", nil
	}
	encoded, err := protojson.Marshal(bundle)
	return string(encoded), err
}

// Object keys are read handles, not content identity. Entry bytes and the
// deterministic dependency paths/types/bytes jointly identify the version.
func artifactBundleDigest(entrySHA string, bundle *model.ArtifactResourceBundle) string {
	if bundle == nil {
		return ""
	}
	type resourceIdentity struct {
		Path, MIME, SHA string
		Size            uint64
	}
	var resources []resourceIdentity
	for _, resource := range bundle.Resources {
		if resource == nil {
			return ""
		}
		resources = append(resources, resourceIdentity{resource.Path, resource.MimeType, resource.Sha256, resource.Size})
	}
	encoded, _ := json.Marshal(struct {
		Entry, SHA string
		Resources  []resourceIdentity
	}{bundle.EntryPath, entrySHA, resources})
	return hashBytes(encoded)
}

func nativeCapturedBundle(output *cli.NativeOutputSnapshot) *model.ArtifactResourceBundle {
	if output.EntryPath == "" {
		return nil
	}
	bundle := &model.ArtifactResourceBundle{EntryPath: output.EntryPath}
	for _, resource := range output.Resources {
		if resource == nil {
			return nil
		}
		bundle.Resources = append(bundle.Resources, &model.ArtifactResource{Path: resource.Path,
			Name: resource.Name, MimeType: resource.MIMEType, Size: resource.Size, Sha256: resource.SHA256})
	}
	bundle.Sha256 = artifactBundleDigest(output.SHA256, bundle)
	return bundle
}

func storeNativeOriginal(ctx context.Context, storage NativeArtifactStorage, actor, name, mime string,
	body []byte, size uint64, digest string,
) (*ossmodel.FileMeta, error) {
	meta, err := storage.SaveFile(ctx, ossservice.UploadAttribution{ActorPTID: actor,
		BucketName: "chat", Visibility: ossmodel.VisibilityPrivate}, &nativeArtifactFile{bytes.NewReader(body)},
		&multipart.FileHeader{Filename: name, Size: int64(size),
			Header: textproto.MIMEHeader{"Content-Type": []string{mime}}})
	if err != nil || meta == nil {
		return nil, errNativeOutputStorePending
	}
	expected := &model.TurnArtifact{Size: size, Sha256: digest, MimeType: mime}
	if !toolArtifactObjectMatches(meta, actor, expected) {
		return nil, toolObservationError("stored native output metadata differs from the original")
	}
	stored, actual, err := storage.ReadOwnedFile(ctx, actor, meta.Key, max(size, 1))
	if err != nil || !toolArtifactObjectMatches(stored, actor, expected) || !bytes.Equal(actual, body) {
		return nil, toolObservationError("stored native output bytes differ from the original")
	}
	return meta, nil
}

func readArtifactBundle(ctx context.Context, reader ossservice.AttachmentReader, actor string,
	body []byte, bundle *model.ArtifactResourceBundle,
) ([]*model.ArtifactResourceBody, error) {
	if bundle == nil {
		return nil, nil
	}
	if bundle.Sha256 == "" || bundle.Sha256 != artifactBundleDigest(hashBytes(body), bundle) ||
		len(body) > cli.NativeOutputFileLimit || len(bundle.Resources) > cli.NativeOutputCountLimit {
		return nil, artifactSourceConflict("HTML bundle differs from its immutable entry or resource identity", nil)
	}
	var originals []*cli.NativeOutputResource
	var result []*model.ArtifactResourceBody
	remaining := uint64(cli.NativeOutputTotalLimit - len(body))
	for _, resource := range bundle.Resources {
		if resource == nil || resource.Name != path.Base(resource.Path) || resource.StationObjectRef == "" ||
			resource.Size > cli.NativeOutputFileLimit || resource.Size > remaining || reader == nil {
			return nil, artifactSourceConflict("HTML bundle has no bounded original resource reader", nil)
		}
		meta, actual, err := reader.ReadOwnedFile(ctx, actor, resource.StationObjectRef, max(resource.Size, 1))
		if err != nil || !toolArtifactObjectMatches(meta, actor, &model.TurnArtifact{
			Size: resource.Size, Sha256: resource.Sha256, MimeType: resource.MimeType}) ||
			uint64(len(actual)) != resource.Size || hashBytes(actual) != resource.Sha256 {
			return nil, artifactSourceConflict("HTML dependency bytes differ from their captured original", err)
		}
		remaining -= resource.Size
		originals = append(originals, &cli.NativeOutputResource{Path: resource.Path, Name: resource.Name,
			MIMEType: resource.MimeType, Size: resource.Size, SHA256: resource.Sha256, Body: actual})
		result = append(result, &model.ArtifactResourceBody{Resource: resource, Body: actual})
	}
	if err := cli.ValidateNativeHTMLResources(ctx, bundle.EntryPath, body, originals, "", cli.NativeOutputTotalLimit-len(body)); err != nil {
		return nil, artifactSourceConflict("HTML bundle is missing an original dependency", err)
	}
	return result, nil
}

func (s *LogicalArtifactService) artifactBundleReader() ossservice.AttachmentReader {
	if s.resolveReader == nil {
		return nil
	}
	return s.resolveReader()
}

func (s *LogicalArtifactService) selectEditedArtifactBundle(ctx context.Context, actor string, body []byte,
	baseBody []byte, base *model.ArtifactResourceBundle,
) (*model.ArtifactResourceBundle, error) {
	if base == nil {
		base = &model.ArtifactResourceBundle{EntryPath: "index.html"}
		base.Sha256 = artifactBundleDigest(hashBytes(baseBody), base)
	}
	originals, err := readArtifactBundle(ctx, s.artifactBundleReader(), actor, baseBody, base)
	if err != nil {
		return nil, err
	}
	var available []*cli.NativeOutputResource
	byPath := map[string]*model.ArtifactResource{}
	for _, original := range originals {
		resource := original.Resource
		byPath[resource.Path] = resource
		available = append(available, &cli.NativeOutputResource{Path: resource.Path, Name: resource.Name,
			MIMEType: resource.MimeType, Size: resource.Size, SHA256: resource.Sha256, Body: original.Body})
	}
	selected, err := cli.SelectNativeHTMLResources(ctx, base.EntryPath, body, available)
	if err != nil {
		return nil, artifactSourceConflict("HTML edit requires a new captured version for changed or unavailable dependencies", err)
	}
	bundle := &model.ArtifactResourceBundle{EntryPath: base.EntryPath}
	for _, resource := range selected {
		bundle.Resources = append(bundle.Resources, byPath[resource.Path])
	}
	bundle.Sha256 = artifactBundleDigest(hashBytes(body), bundle)
	return bundle, nil
}
