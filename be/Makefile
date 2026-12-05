.PHONY: build run test check
build:
	CGO_ENABLED=0 go build -mod=readonly -trimpath -ldflags="-s -w" -o bin/petung-api ./cmd/server
run: build
	@set -a; if [ -f .env ]; then . ./.env; fi; set +a; exec ./bin/petung-api
test:
	go test -mod=readonly ./...
check:
	go vet -mod=readonly ./...
	go test -mod=readonly -race ./...
