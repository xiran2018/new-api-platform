package main

import (
	"fmt"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

type hostRoute struct {
	proxy  *httputil.ReverseProxy
	target *url.URL
}

func main() {
	port := envOrDefault("PLATFORM_GATEWAY_PORT", "11115")
	upstreamURL, err := url.Parse(envOrDefault("PLATFORM_GATEWAY_UPSTREAM", "http://127.0.0.1:7000"))
	if err != nil {
		log.Fatal(err)
	}
	if err := validateUpstreamURL(upstreamURL); err != nil {
		log.Fatalf("invalid PLATFORM_GATEWAY_UPSTREAM: %v", err)
	}

	routes, err := parseHostRoutes(os.Getenv("PLATFORM_GATEWAY_HOST_ROUTES"))
	if err != nil {
		log.Fatalf("invalid PLATFORM_GATEWAY_HOST_ROUTES: %v", err)
	}

	assetDir := envOrDefault("PLATFORM_HOMEPAGE_DIR", "../homepage")
	absAssetDir, err := filepath.Abs(assetDir)
	if err != nil {
		log.Fatal(err)
	}
	defaultProxy := newReverseProxy(upstreamURL)

	handler := gatewayHandler(absAssetDir, defaultProxy, routes)

	if len(routes) == 0 {
		log.Printf("platform gateway listening on :%s; proxying application traffic to %s", port, upstreamURL)
	} else {
		log.Printf("platform gateway listening on :%s; default upstream %s; host routes: %s", port, upstreamURL, formatHostRoutes(routes))
	}
	certFile := os.Getenv("PLATFORM_GATEWAY_TLS_CERT_FILE")
	keyFile := os.Getenv("PLATFORM_GATEWAY_TLS_KEY_FILE")
	if certFile != "" || keyFile != "" {
		if certFile == "" || keyFile == "" {
			log.Fatal("PLATFORM_GATEWAY_TLS_CERT_FILE and PLATFORM_GATEWAY_TLS_KEY_FILE must be configured together")
		}
		log.Printf("TLS enabled with certificate %s", certFile)
		log.Fatal(http.ListenAndServeTLS(":"+port, certFile, keyFile, handler))
	}
	log.Fatal(http.ListenAndServe(":"+port, handler))
}

func gatewayHandler(assetDir string, defaultProxy *httputil.ReverseProxy, routes map[string]hostRoute) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(response http.ResponseWriter, request *http.Request) {
		if route, ok := routes[normalizeHost(request.Host)]; ok {
			route.proxy.ServeHTTP(response, request)
			return
		}
		if request.URL.Path == "/" {
			serveAsset(assetDir, "index.html", response, request)
			return
		}
		defaultProxy.ServeHTTP(response, request)
	})
	mux.HandleFunc("/home-assets/", func(response http.ResponseWriter, request *http.Request) {
		if route, ok := routes[normalizeHost(request.Host)]; ok {
			route.proxy.ServeHTTP(response, request)
			return
		}
		name := strings.TrimPrefix(request.URL.Path, "/home-assets/")
		if name == "" || strings.Contains(name, "..") {
			http.NotFound(response, request)
			return
		}
		serveAsset(assetDir, name, response, request)
	})
	return requestLogging(mux)
}

func newReverseProxy(upstreamURL *url.URL) *httputil.ReverseProxy {
	proxy := httputil.NewSingleHostReverseProxy(upstreamURL)
	originalDirector := proxy.Director
	proxy.Director = func(request *http.Request) {
		originalDirector(request)
		request.Header.Set("X-Forwarded-Host", request.Host)
		request.Header.Set("X-Forwarded-Proto", forwardedProto(request))
	}
	return proxy
}

func parseHostRoutes(raw string) (map[string]hostRoute, error) {
	routes := make(map[string]hostRoute)
	for _, item := range strings.Split(raw, ";") {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		parts := strings.SplitN(item, "=", 2)
		if len(parts) != 2 {
			return nil, fmt.Errorf("route %q must use host=http://upstream format", item)
		}
		host := normalizeHost(parts[0])
		if host == "" {
			return nil, fmt.Errorf("route %q has an empty host", item)
		}
		if _, exists := routes[host]; exists {
			return nil, fmt.Errorf("duplicate route for host %q", host)
		}
		target, err := url.Parse(strings.TrimSpace(parts[1]))
		if err != nil {
			return nil, fmt.Errorf("route for %q has an invalid upstream: %w", host, err)
		}
		if err := validateUpstreamURL(target); err != nil {
			return nil, fmt.Errorf("route for %q: %w", host, err)
		}
		routes[host] = hostRoute{proxy: newReverseProxy(target), target: target}
	}
	return routes, nil
}

func validateUpstreamURL(upstreamURL *url.URL) error {
	if upstreamURL == nil || upstreamURL.Host == "" {
		return fmt.Errorf("upstream URL must include a host")
	}
	if upstreamURL.Scheme != "http" && upstreamURL.Scheme != "https" {
		return fmt.Errorf("upstream URL scheme must be http or https")
	}
	if upstreamURL.User != nil {
		return fmt.Errorf("upstream URL must not include credentials")
	}
	return nil
}

func normalizeHost(value string) string {
	value = strings.TrimSpace(strings.ToLower(value))
	if value == "" {
		return ""
	}
	if host, _, err := net.SplitHostPort(value); err == nil {
		return strings.TrimSuffix(strings.Trim(host, "[]"), ".")
	}
	return strings.TrimSuffix(strings.Trim(value, "[]"), ".")
}

func formatHostRoutes(routes map[string]hostRoute) string {
	items := make([]string, 0, len(routes))
	for host, route := range routes {
		items = append(items, host+"="+route.target.String())
	}
	sort.Strings(items)
	return strings.Join(items, ";")
}

func serveAsset(assetDir string, name string, response http.ResponseWriter, request *http.Request) {
	file, err := os.Open(filepath.Join(assetDir, name))
	if err != nil {
		http.NotFound(response, request)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || info.IsDir() {
		http.NotFound(response, request)
		return
	}
	if name != "index.html" {
		response.Header().Set("Cache-Control", "public, max-age=604800")
	} else {
		response.Header().Set("Cache-Control", "no-cache")
	}
	http.ServeContent(response, request, name, info.ModTime(), file)
}

func requestLogging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		next.ServeHTTP(response, request)
	})
}

func forwardedProto(request *http.Request) string {
	if request.TLS != nil {
		return "https"
	}
	return "http"
}

func envOrDefault(key string, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
