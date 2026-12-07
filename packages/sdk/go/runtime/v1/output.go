package runtimev1

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"google.golang.org/protobuf/proto"
)

// NativeOutputReader reads only original reported output at its original
// workspace. It must not launch/resume a vendor or allocate another location.
// Offset/Limit use the existing bounded RPC frame, not an auxiliary store.
type NativeOutputReader interface {
	ReadNativeOutput(context.Context, *ReadNativeOutputRequest) (*ReadNativeOutputResponse, error)
}

func validateOutputChunk(request *ReadNativeOutputRequest, out *ReadNativeOutputResponse) error {
	if out == nil {
		return errors.New("native output reader returned no response")
	}
	if out.Error != nil {
		if len(out.Content) != 0 || out.Size != 0 || out.Sha256 != "" || out.Offset != 0 {
			return errors.New("failed native read claims output bytes")
		}
		return &Error{Details: out.Error}
	}
	if out.Offset != request.Offset || out.Size > NativeOutputFileLimit || out.Offset > out.Size ||
		uint64(len(out.Content)) > out.Size-out.Offset || len(out.Content) > int(request.Limit) ||
		!validSHA256(out.Sha256) || (out.Offset < out.Size && len(out.Content) == 0) {
		return errors.New("native output chunk changed its original range or digest")
	}
	return nil
}

// ReadNativeOutput verifies the complete original file across bounded chunks.
// Callers supply a unique read request ID separate from the active Execute ID.
func (c *Client) ReadNativeOutput(ctx context.Context, descriptor *DescribeResponse,
	request *ReadNativeOutputRequest,
) ([]byte, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := ValidateDescriptor(descriptor); err != nil {
		return nil, err
	}
	if request == nil {
		return nil, errors.New("native output read request is missing")
	}
	request = proto.Clone(request).(*ReadNativeOutputRequest)
	descriptor = proto.Clone(descriptor).(*DescribeResponse)
	request.Offset, request.Limit = 0, NativeOutputReadChunk
	if err := validateOutputRead(request, descriptor); err != nil {
		return nil, err
	}
	readCtx, stop := context.WithCancel(ctx)
	defer stop()
	pending := &pendingExecution{cancel: stop, descriptor: descriptor}
	c.mu.Lock()
	if c.pending[request.RequestId] != nil {
		c.mu.Unlock()
		return nil, errors.New("duplicate runtime request ID")
	}
	c.pending[request.RequestId] = pending
	c.mu.Unlock()
	defer func() { c.mu.Lock(); delete(c.pending, request.RequestId); c.mu.Unlock() }()
	var body []byte
	var size uint64
	var digest string
	for {
		out := &ReadNativeOutputResponse{}
		err := call(readCtx, c.transport, MethodReadNativeOutput, request, out)
		if readCtx.Err() != nil {
			cancelCtx, cancel := context.WithTimeout(context.Background(), time.Second)
			_, cancelErr := c.Cancel(cancelCtx, request.RequestId)
			cancel()
			if cancelErr != nil {
				return nil, errors.Join(ErrCancellationUnconfirmed, ctx.Err())
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			pending.mu.Lock()
			failure := pending.err
			pending.mu.Unlock()
			return nil, failure
		}
		if err != nil {
			return nil, err
		}
		if err := validateOutputChunk(request, out); err != nil {
			return nil, err
		}
		if request.Offset == 0 {
			size, digest = out.Size, out.Sha256
		} else if size != out.Size || digest != out.Sha256 {
			return nil, errors.New("native output changed between original byte reads")
		}
		body = append(body, out.Content...)
		request.Offset = uint64(len(body))
		if request.Offset == size {
			break
		}
	}
	sum := sha256.Sum256(body)
	if hex.EncodeToString(sum[:]) != digest {
		return nil, errors.New("native output bytes differ from the original digest")
	}
	reference, _ := outputReference(request)
	if request.RelativePath == "" && reference.Size != 0 && reference.Size != size {
		return nil, errors.New("native output replaced its reported original size")
	}
	if request.RelativePath == "" && reference.Sha256 != "" &&
		(reference.Sha256 != digest || reference.Size != size) {
		return nil, errors.New("native output replaced its reported original bytes")
	}
	return body, nil
}
