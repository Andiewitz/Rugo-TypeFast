package httpapi

import (
	"net/http"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/support"
)

func (s *Server) handleSupportTicket(w http.ResponseWriter, r *http.Request) {
	if !s.checkOrigin(w, r) {
		return
	}
	var ticket support.Ticket
	if err := decodeJSON(w, r, &ticket); err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	if s.supportTickets == nil {
		writeError(w, r, apperr.Unavailable("support_unavailable"), s.logger)
		return
	}
	if err := s.supportTickets.Submit(r.Context(), ticket); err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]string{
		"status": "accepted",
		"id":     ticket.ID,
	})
}
