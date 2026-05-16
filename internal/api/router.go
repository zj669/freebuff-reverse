package api

import (
	"io/fs"
	"net/http"
)

func BuildRouter(admin *AdminHandler, proxy *ProxyHandler, web fs.FS) *http.ServeMux {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/admin/channels", admin.ListChannels)
	mux.HandleFunc("POST /api/admin/channels/{id}/account-logins", admin.StartAccountLogin)
	mux.HandleFunc("GET /api/admin/channels/{id}/account-logins/{sessionID}", admin.PollAccountLogin)
	mux.HandleFunc("POST /api/admin/channels/{id}/account-logins/{sessionID}/complete", admin.CompleteAccountLogin)
	mux.HandleFunc("GET /api/admin/accounts", admin.ListAccounts)
	mux.HandleFunc("POST /api/admin/accounts", admin.CreateAccount)
	mux.HandleFunc("PUT /api/admin/accounts/{id}", admin.UpdateAccount)
	mux.HandleFunc("DELETE /api/admin/accounts/{id}", admin.DeleteAccount)
	mux.HandleFunc("GET /api/admin/sessions", admin.ListSessions)
	mux.HandleFunc("GET /api/admin/logs", admin.ListLogs)
	mux.HandleFunc("GET /api/admin/metrics", admin.ListMetrics)
	mux.HandleFunc("GET /api/admin/metrics/series", admin.ListMetricSeries)

	mux.HandleFunc("/channels/{id}/", proxy.Handle)
	mux.HandleFunc("/channels/{id}", proxy.Handle)

	if web != nil {
		mux.Handle("/", http.FileServer(http.FS(web)))
	}

	return mux
}
