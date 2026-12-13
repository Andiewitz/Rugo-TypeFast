package httpapi

import (
	"net/http"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/session"
)

// cognitoDisabled is returned when the service was started without a user
// pool, so a client can tell "not offered here" from "temporarily broken".
var cognitoDisabled = apperr.New(
	apperr.KindNotFound,
	"cognito_disabled",
	"Cognito sign-in is not configured on this service.",
)

// handleCognitoSession trades a Cognito id token for a local session. The
// id token only proves who is signing in; the credentials the client keeps
// afterwards are the same ones password sign-in hands out.
func (s *Server) handleCognitoSession(w http.ResponseWriter, r *http.Request) {
	if !s.checkOrigin(w, r) {
		return
	}
	if s.cognito == nil {
		writeError(w, r, cognitoDisabled, s.logger)
		return
	}

	var request struct {
		IDToken string `json:"id_token"`
	}
	if err := decodeJSON(w, r, &request); err != nil {
		writeError(w, r, err, s.logger)
		return
	}

	tokens, user, err := s.cognito.Session(r.Context(), request.IDToken, r.UserAgent(), clientIP(r, s.config))
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}

	s.setRefreshCookie(w, tokens.RefreshToken, tokens.RefreshExpiresAt)
	writeJSON(w, http.StatusOK, newTokenResponse(tokens, &user))
}

// handleCognitoLink attaches an identity to the signed-in account so future
// sign-ins through the provider reach the same local user.
func (s *Server) handleCognitoLink(w http.ResponseWriter, r *http.Request) {
	if !s.checkOrigin(w, r) {
		return
	}
	if s.cognito == nil {
		writeError(w, r, cognitoDisabled, s.logger)
		return
	}

	claims, ok := session.ClaimsFromContext(r.Context())
	if !ok {
		writeError(w, r, apperr.Unauthorized("invalid_token"), s.logger)
		return
	}
	userID, err := uuid.Parse(claims.Subject)
	if err != nil {
		writeError(w, r, apperr.Unauthorized("invalid_token"), s.logger)
		return
	}

	var request struct {
		IDToken string `json:"id_token"`
	}
	if err := decodeJSON(w, r, &request); err != nil {
		writeError(w, r, err, s.logger)
		return
	}

	user, err := s.cognito.Link(r.Context(), userID, request.IDToken)
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "linked", "user": newUserResponse(user)})
}
