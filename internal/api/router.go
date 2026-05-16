package api

import (
	"io/fs"
	"net/http"
	"path"
	"strings"
)

func BuildRouter(admin *AdminHandler, proxy *ProxyHandler, web fs.FS) *http.ServeMux {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/admin/channels", admin.ListChannels)
	mux.HandleFunc("POST /api/admin/channels/{id}/account-logins", admin.StartAccountLogin)
	mux.HandleFunc("GET /api/admin/channels/{id}/account-logins/{sessionID}", admin.PollAccountLogin)
	mux.HandleFunc("POST /api/admin/channels/{id}/account-logins/{sessionID}/complete", admin.CompleteAccountLogin)
	mux.HandleFunc("GET /api/admin/accounts", admin.ListAccounts)
	mux.HandleFunc("POST /api/admin/accounts", admin.CreateAccount)
	mux.HandleFunc("POST /api/admin/accounts/batch", admin.BatchUpdateAccounts)
	mux.HandleFunc("PUT /api/admin/accounts/{id}", admin.UpdateAccount)
	mux.HandleFunc("DELETE /api/admin/accounts/{id}", admin.DeleteAccount)
	mux.HandleFunc("GET /api/admin/sessions", admin.ListSessions)
	mux.HandleFunc("GET /api/admin/logs", admin.ListLogs)
	mux.HandleFunc("GET /api/admin/metrics", admin.ListMetrics)
	mux.HandleFunc("GET /api/admin/metrics/series", admin.ListMetricSeries)
	mux.HandleFunc("GET /api/admin/usage/summary", admin.ListUsageSummary)
	mux.HandleFunc("GET /api/admin/usage/accounts", admin.ListUsageAccounts)
	mux.HandleFunc("GET /api/admin/usage/events", admin.ListUsageEvents)

	mux.HandleFunc("/channels/{id}/", proxy.Handle)
	mux.HandleFunc("/channels/{id}", proxy.Handle)

	if web != nil {
		mux.Handle("/", webAppHandler(web))
	}

	return mux
}

func webAppHandler(web fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(web))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.NotFound(w, r)
			return
		}
		requestPath := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if requestPath != "" && strings.Contains(path.Base(requestPath), ".") {
			if _, err := fs.Stat(web, requestPath); err != nil {
				http.NotFound(w, r)
				return
			}
			fileServer.ServeHTTP(w, r)
			return
		}
		serveIndexHTML(web, w, r)
	})
}

func serveIndexHTML(web fs.FS, w http.ResponseWriter, r *http.Request) {
	body, err := fs.ReadFile(web, "index.html")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if r.Method == http.MethodHead {
		return
	}
	_, _ = w.Write(body)
}
