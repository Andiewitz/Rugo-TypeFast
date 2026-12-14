package observability

// Version is the build version stamped into logs and the rugo_user_build_info
// metric. It defaults to "dev" and can be overridden at link time, for
// example: go build -ldflags "-X typefast/services/user/internal/observability.Version=1.2.3"
var Version = "dev"
