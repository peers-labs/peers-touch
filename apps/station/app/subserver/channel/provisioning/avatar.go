package provisioning

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"strings"
)

const maxAvatarBytes = 3 * 1024 * 1024

func avatarImage(source string) ([]byte, string, image.Config, error) {
	fail := func() ([]byte, string, image.Config, error) {
		return nil, "", image.Config{}, fmt.Errorf("choose a PNG or JPG avatar up to 3 MB and 4096 pixels per side")
	}
	header, encoded, ok := strings.Cut(source, ",")
	if !ok || (header != "data:image/png;base64" && header != "data:image/jpeg;base64") ||
		len(encoded) > base64.StdEncoding.EncodedLen(maxAvatarBytes) {
		return fail()
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(data) == 0 || len(data) > maxAvatarBytes {
		return fail()
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width <= 0 || config.Height <= 0 || config.Width > 4096 || config.Height > 4096 ||
		(format != "png" && format != "jpeg") || header != "data:image/"+format+";base64" {
		return fail()
	}
	return data, format, config, nil
}

// ValidateAvatarDataURL accepts bytes only; no caller-controlled remote fetch.
func ValidateAvatarDataURL(source string) error {
	if source == "" {
		return nil
	}
	_, _, _, err := avatarImage(source)
	return err
}

func (d *developerClient) uploadAvatar(ctx context.Context, source string) (string, error) {
	data, format, config, err := avatarImage(source)
	if err != nil {
		return "", err
	}
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreatePart(textproto.MIMEHeader{
		"Content-Disposition": {`form-data; name="file"; filename="avatar.` + format + `"`},
		"Content-Type":        {"image/" + format},
	})
	if err != nil {
		return "", err
	}
	if _, err = part.Write(data); err != nil {
		return "", err
	}
	scale, _ := json.Marshal(map[string]int{"width": config.Width, "height": config.Height})
	for name, value := range map[string]string{"uploadType": "4", "isIsv": "0", "scale": string(scale)} {
		if err := writer.WriteField(name, value); err != nil {
			return "", err
		}
	}
	if err := writer.Close(); err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.apiRoot+"/app/upload/image", &body)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("x-csrf-token", d.csrf)
	response, err := d.httpc.Do(req)
	if err != nil {
		return "", fmt.Errorf("upload Bot avatar: %w", err)
	}
	defer response.Body.Close()
	var result map[string]any
	if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
		return "", fmt.Errorf("read Bot avatar upload: %w", err)
	}
	avatarURL := respString(result, "data", "url")
	if response.StatusCode != http.StatusOK || respCode(result) != 0 || avatarURL == "" {
		return "", fmt.Errorf("upload Bot avatar failed: %s", respSummary(result))
	}
	return avatarURL, nil
}
