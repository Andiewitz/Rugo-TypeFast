package mailer_test

import (
	"bufio"
	"context"
	"encoding/base64"
	"net"
	"strings"
	"testing"
	"time"

	"typefast/services/user/internal/mailer"
)

// startFakeSMTP runs a tiny SMTP speaker. It records the order of AUTH and
// MAIL FROM commands so the test can prove sign-in happens before mail.
func startFakeSMTP(t *testing.T) (addr string, commands *[]string) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })

	recorded := []string{}
	server := &struct {
		commands *[]string
	}{commands: &recorded}

	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(10 * time.Second))
		reader := bufio.NewReader(conn)
		io_WriteString(conn, "220 fake\r\n")
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				return
			}
			line = strings.TrimSpace(line)
			upper := strings.ToUpper(line)
			if upper == "QUIT" || strings.HasPrefix(upper, "QUIT ") {
				*server.commands = append(*server.commands, "QUIT")
				io_WriteString(conn, "221 bye\r\n")
				return
			}
			switch {
			case strings.HasPrefix(upper, "EHLO"), strings.HasPrefix(upper, "HELO"):
				*server.commands = append(*server.commands, "EHLO")
				io_WriteString(conn, "250-fake\r\n250 AUTH PLAIN\r\n")
			case strings.HasPrefix(upper, "AUTH"):
				*server.commands = append(*server.commands, "AUTH:"+line)
				io_WriteString(conn, "235 ok\r\n")
			case strings.HasPrefix(upper, "MAIL FROM"):
				*server.commands = append(*server.commands, "MAIL")
				io_WriteString(conn, "250 ok\r\n")
			case strings.HasPrefix(upper, "RCPT TO"):
				*server.commands = append(*server.commands, "RCPT")
				io_WriteString(conn, "250 ok\r\n")
			case upper == "DATA":
				*server.commands = append(*server.commands, "DATA")
				io_WriteString(conn, "354 ok\r\n")
				for {
					dataLine, err := reader.ReadString('\n')
					if err != nil {
						return
					}
					if strings.TrimSpace(dataLine) == "." {
						break
					}
				}
				io_WriteString(conn, "250 ok\r\n")
			default:
				io_WriteString(conn, "250 ok\r\n")
			}
		}
	}()
	return listener.Addr().String(), &recorded
}

func io_WriteString(conn net.Conn, value string) {
	_, _ = conn.Write([]byte(value))
}

func indexOf(commands []string, prefix string) int {
	for i, command := range commands {
		if strings.HasPrefix(command, prefix) {
			return i
		}
	}
	return -1
}

func TestSMTPAuthenticatesBeforeMail(t *testing.T) {
	t.Parallel()
	addr, commands := startFakeSMTP(t)
	sender := &mailer.SMTP{Addr: addr, From: "noreply@example.com", TLSMode: mailer.TLSNone, Username: "relay-user", Password: "relay-pass"}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := sender.Send(ctx, mailer.Message{To: "user@example.com", Subject: "Hi", Text: "hello"}); err != nil {
		t.Fatal(err)
	}

	authAt := indexOf(*commands, "AUTH")
	mailAt := indexOf(*commands, "MAIL")
	if authAt < 0 {
		t.Fatalf("AUTH not sent: %v", *commands)
	}
	if mailAt < 0 || authAt > mailAt {
		t.Fatalf("AUTH must come before MAIL FROM: %v", *commands)
	}
	want := base64.StdEncoding.EncodeToString([]byte("\x00relay-user\x00relay-pass"))
	found := false
	for _, command := range *commands {
		if strings.HasPrefix(command, "AUTH:") && strings.Contains(command, want) {
			found = true
		}
	}
	if !found {
		t.Fatalf("AUTH PLAIN payload missing: %v", *commands)
	}
}

func TestSMTPWithoutCredentialsSendsNoAuth(t *testing.T) {
	t.Parallel()
	addr, commands := startFakeSMTP(t)
	sender := &mailer.SMTP{Addr: addr, From: "noreply@example.com", TLSMode: mailer.TLSNone}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := sender.Send(ctx, mailer.Message{To: "user@example.com", Subject: "Hi", Text: "hello"}); err != nil {
		t.Fatal(err)
	}
	if indexOf(*commands, "AUTH") >= 0 {
		t.Fatalf("no AUTH expected without credentials: %v", *commands)
	}
	if indexOf(*commands, "MAIL") < 0 {
		t.Fatalf("MAIL FROM missing: %v", *commands)
	}
}
