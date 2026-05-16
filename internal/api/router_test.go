package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestWebAppHandlerServesIndexForClientRoutes(t *testing.T) {
	web := fstest.MapFS{
		"index.html": {Data: []byte("<main>app</main>")},
	}
	handler := webAppHandler(web)

	for _, route := range []string{"/", "/accounts", "/monitoring?range=all"} {
		req := httptest.NewRequest(http.MethodGet, route, nil)
		rec := httptest.NewRecorder()

		handler.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("%s status = %d body=%s", route, rec.Code, rec.Body.String())
		}
		if rec.Body.String() != "<main>app</main>" {
			t.Fatalf("%s body = %q, want index html", route, rec.Body.String())
		}
	}
}

func TestWebAppHandlerDoesNotFallbackForMissingAssets(t *testing.T) {
	web := fstest.MapFS{
		"index.html": {Data: []byte("<main>app</main>")},
	}
	req := httptest.NewRequest(http.MethodGet, "/missing.js", nil)
	rec := httptest.NewRecorder()

	webAppHandler(web).ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d body=%s, want 404", rec.Code, rec.Body.String())
	}
}
