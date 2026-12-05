window.addEventListener("DOMContentLoaded", function () {
  if (typeof SwaggerUIBundle !== "function") {
    document.getElementById("swagger-ui").textContent = "Swagger UI gagal dimuat. Coba refresh atau gunakan /openapi.json.";
    return;
  }
  window.ui = SwaggerUIBundle({
    url: "/openapi.json",
    dom_id: "#swagger-ui",
    deepLinking: true,
    docExpansion: "list",
    filter: true,
    displayRequestDuration: true,
    defaultModelsExpandDepth: -1,
    persistAuthorization: false,
    // Avoid sending our local specification to an external validation service.
    validatorUrl: null,
    supportedSubmitMethods: ["get", "post", "patch", "delete"],
    presets: [SwaggerUIBundle.presets.apis]
  });
});
