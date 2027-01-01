package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestNormalizeHost(t *testing.T) {
	tests := map[string]string{
		"Sub2API.Example.COM":     "sub2api.example.com",
		"sub2api.example.com:443": "sub2api.example.com",
		"[::1]:443":               "::1",
		"example.com.":            "example.com",
	}
	for input, want := range tests {
		if got := normalizeHost(input); got != want {
			t.Fatalf("normalizeHost(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestParseHostRoutes(t *testing.T) {
	routes, err := parseHostRoutes("sub2api.example.com=http://sub2api:8080; API.EXAMPLE.COM = https://api:7000")
	if err != nil {
		t.Fatal(err)
	}
	if len(routes) != 2 {
		t.Fatalf("got %d routes, want 2", len(routes))
	}
	if got := routes["sub2api.example.com"].target.String(); got != "http://sub2api:8080" {
		t.Fatalf("unexpected sub2api target: %s", got)
	}
}

func TestParseHostRoutesRejectsInvalidRoute(t *testing.T) {
	if _, err := parseHostRoutes("sub2api.example.com=ftp://sub2api:8080"); err == nil {
		t.Fatal("expected invalid scheme to be rejected")
	}
	if _, err := parseHostRoutes("sub2api.example.com=http://sub2api:8080;sub2api.example.com=http://other:8080"); err == nil {
		t.Fatal("expected duplicate host to be rejected")
	}
}

func TestGatewayHandlerRoutesByHost(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Received-Forwarded-Proto", r.Header.Get("X-Forwarded-Proto"))
		w.WriteHeader(http.StatusNoContent)
	}))
	defer backend.Close()

	target, err := url.Parse(backend.URL)
	if err != nil {
		t.Fatal(err)
	}
	routes := map[string]hostRoute{
		"sub2api.example.com": {proxy: newReverseProxy(target), target: target},
	}
	handler := gatewayHandler(t.TempDir(), newReverseProxy(target), routes)

	req := httptest.NewRequest(http.MethodGet, "https://sub2api.example.com/", nil)
	req.Host = "Sub2API.Example.COM:443"
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, req)

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("got status %d, want %d", recorder.Code, http.StatusNoContent)
	}
	if got := recorder.Header().Get("X-Received-Forwarded-Proto"); got != "https" {
		t.Fatalf("backend received forwarded proto %q, want https", got)
	}
}
