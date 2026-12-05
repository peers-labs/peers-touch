package provisioning

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func testAvatar(t *testing.T) string {
	t.Helper()
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 64, 64))); err != nil {
		t.Fatal(err)
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(data.Bytes())
}

func TestBotAvatarRejectsNonImageAndUnboundedInput(t *testing.T) {
	for _, source := range []string{
		"https://example.com/image.png",
		"data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte("not an image")),
		"data:image/png;base64," + strings.Repeat("A", base64.StdEncoding.EncodedLen(maxAvatarBytes)+1),
		strings.Replace(testAvatar(t), "image/png", "image/jpeg", 1),
	} {
		if err := ValidateAvatarDataURL(source); err == nil {
			t.Fatal("accepted malformed avatar")
		}
	}
	if err := ValidateAvatarDataURL(""); err != nil {
		t.Fatalf("default avatar rejected: %v", err)
	}
}

func TestBotAvatarUploadAndCreateUseSameImage(t *testing.T) {
	source := testAvatar(t)
	expected, _, _, _ := avatarImage(source)
	uploaded := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.Header.Get("x-csrf-token") != "console-token" {
			t.Error("missing console CSRF token")
		}
		switch req.URL.Path {
		case developerAPIPath + "/app/upload/image":
			if err := req.ParseMultipartForm(maxAvatarBytes + 1024); err != nil {
				t.Fatal(err)
			}
			defer req.MultipartForm.RemoveAll()
			file, _, err := req.FormFile("file")
			if err != nil {
				t.Fatal(err)
			}
			data, _ := io.ReadAll(file)
			file.Close()
			if !bytes.Equal(data, expected) || req.FormValue("uploadType") != "4" || req.FormValue("scale") != `{"height":64,"width":64}` {
				t.Error("upload did not retain image or dimensions")
			}
			uploaded = true
			json.NewEncoder(w).Encode(map[string]any{"code": 0, "data": map[string]any{"url": "https://cdn.example/bot.png"}})
		case developerAPIPath + "/app/create":
			var payload map[string]any
			json.NewDecoder(req.Body).Decode(&payload)
			if !uploaded || payload["avatar"] != "https://cdn.example/bot.png" {
				t.Error("creation lost selected avatar")
			}
			json.NewEncoder(w).Encode(map[string]any{"code": 0, "data": map[string]any{"ClientID": "cli_avatar"}})
		default:
			t.Errorf("unexpected path %s", req.URL.Path)
		}
	}))
	defer server.Close()
	dev := newDeveloperClient(server.URL, server.Client())
	dev.csrf = "console-token"
	avatarURL, err := dev.uploadAvatar(context.Background(), source)
	if err != nil {
		t.Fatal(err)
	}
	appID, err := dev.createApp(context.Background(), "Bot", "Description", avatarURL)
	if err != nil || appID != "cli_avatar" {
		t.Fatalf("create: %s %v", appID, err)
	}
	summary := (botResult{appID: appID, avatarURL: avatarURL}).summary(server.URL)
	if summary.AvatarURL != avatarURL {
		t.Fatal("poll summary lost Bot avatar")
	}
}
