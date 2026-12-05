package app

import (
	"embed"
	"io/fs"
	"net/http"
)

// Swagger UI 5.36.0 static distribution, Apache-2.0. See apidocs/LICENSE.
// The spec and UI are embedded once; no SDK, generator, or extra server process.
//
//go:embed apidocs
var docsFiles embed.FS

func registerDocs(mux *http.ServeMux) {
	root, err := fs.Sub(docsFiles, "apidocs")
	if err != nil {
		panic(err)
	} // Embedded directory is verified at build time.
	files := http.FileServerFS(root)
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/docs", http.StatusTemporaryRedirect)
	})
	mux.HandleFunc("GET /docs", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, root, "index.html")
	})
	mux.Handle("GET /docs/", http.StripPrefix("/docs/", files))
	mux.HandleFunc("GET /openapi.json", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, root, "openapi.json")
	})
}
