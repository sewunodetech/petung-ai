package main

import (
	"fmt"
	"net/url"
	"strings"
)

func validateOrigins(value string) error {
	for _, origin := range strings.Split(value, ",") {
		origin = strings.TrimSpace(origin)
		u, err := url.Parse(origin)
		if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Path != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.Contains(origin, "*") {
			return fmt.Errorf("CORS_ORIGIN harus daftar origin HTTP(S) spesifik, dipisahkan koma")
		}
	}
	return nil
}

func configuredOriginAllowed(value, origin string) bool {
	for _, allowed := range strings.Split(value, ",") {
		if strings.TrimSpace(allowed) == origin {
			return true
		}
	}
	return false
}
