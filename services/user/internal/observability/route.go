package observability

import "strings"

func RouteLabel(path string) string {
	switch {
	case strings.HasPrefix(path, "/healthz"), strings.HasPrefix(path, "/readyz"):
		return "health"
	case strings.HasPrefix(path, "/v1/auth/register"),
		strings.HasPrefix(path, "/v1/auth/email"),
		strings.HasPrefix(path, "/v1/auth/password"):
		return "auth_user"
	case strings.HasPrefix(path, "/v1/auth/login"),
		strings.HasPrefix(path, "/v1/auth/refresh"),
		strings.HasPrefix(path, "/v1/auth/logout"):
		return "auth_session"
	case strings.HasPrefix(path, "/v1/auth/cognito/"):
		return "auth_cognito"
	case path == "/v1/progress/completions":
		return "completion"
	case path == "/v1/progress":
		return "progress"
	case path == "/v1/courses/current":
		return "course"
	case strings.HasPrefix(path, "/v1/courses/"):
		return "lesson"
	case path == "/v1/profile":
		return "profile"
	case strings.HasPrefix(path, "/v1/profiles/"):
		return "public_profile"
	case path == "/v1/leagues/daily":
		return "league"
	case strings.HasPrefix(path, "/v1/account"):
		return "account"
	case strings.HasPrefix(path, "/v1/admin"):
		return "admin"
	case strings.HasPrefix(path, "/internal"):
		return "internal"
	case strings.HasPrefix(path, "/metrics"):
		return "metrics"
	default:
		return "other"
	}
}
