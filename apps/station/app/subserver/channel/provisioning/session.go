package provisioning

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"sync"
	"time"
)

// Cookie matching and expiry remain owned by the standard library. This adapter
// only records server-issued cookies for the coordinator's encrypted vault.
type sessionJar struct {
	http.CookieJar
	mu      sync.Mutex
	cookies map[string]savedCookie
}

type savedCookie struct {
	Origin string
	Cookie http.Cookie
}

type loginSession struct {
	Console string
	SavedAt time.Time
	Cookies []savedCookie
}

func newSessionJar() *sessionJar {
	jar, _ := cookiejar.New(nil)
	return &sessionJar{CookieJar: jar, cookies: make(map[string]savedCookie)}
}

func (j *sessionJar) SetCookies(u *url.URL, cookies []*http.Cookie) {
	j.CookieJar.SetCookies(u, cookies)
	j.mu.Lock()
	defer j.mu.Unlock()
	for _, cookie := range cookies {
		key := u.Hostname() + "/" + cookie.Domain + "/" + cookie.Path + "/" + cookie.Name
		if cookie.MaxAge < 0 || (!cookie.Expires.IsZero() && cookie.Expires.Before(time.Now())) {
			delete(j.cookies, key)
			continue
		}
		copy := *cookie
		if copy.MaxAge > 0 {
			copy.Expires = time.Now().Add(time.Duration(copy.MaxAge) * time.Second)
			copy.MaxAge = 0
		}
		j.cookies[key] = savedCookie{Origin: u.Scheme + "://" + u.Host + u.Path, Cookie: copy}
	}
}

func (j *sessionJar) snapshot(console string) ([]byte, error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	state := loginSession{Console: console, SavedAt: time.Now().UTC()}
	for _, cookie := range j.cookies {
		if cookie.Cookie.Expires.IsZero() || cookie.Cookie.Expires.After(time.Now()) {
			state.Cookies = append(state.Cookies, cookie)
		}
	}
	return json.Marshal(state)
}

func restoreLoginSession(raw []byte) (*http.Client, string, error) {
	var state loginSession
	if err := json.Unmarshal(raw, &state); err != nil {
		return nil, "", err
	}
	if state.Console == "" || len(state.Cookies) == 0 || time.Since(state.SavedAt) > 30*24*time.Hour {
		return nil, "", fmt.Errorf("saved login session expired")
	}
	client := newHTTPClient()
	for _, item := range state.Cookies {
		origin, err := url.Parse(item.Origin)
		if err != nil || origin.Host == "" {
			return nil, "", fmt.Errorf("saved login cookie origin is invalid")
		}
		client.Jar.SetCookies(origin, []*http.Cookie{&item.Cookie})
	}
	return client, state.Console, nil
}
