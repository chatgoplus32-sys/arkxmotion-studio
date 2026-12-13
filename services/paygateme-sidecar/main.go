// Command paygateme-sidecar — jembatan PayGateMe untuk pembayaran LISENSI
// ARKXMotion Studio (channel terpisah; gateway top-up existing tidak disentuh).
//
// Alur:
//   Node (POST /api/license/payment channel=paygateme)
//     -> sidecar POST /payments {reference:"license_payments:<id>", amount}
//     -> library PayGateMe membuat QRIS dinamis + nominal unik, mem-poll
//        feed merchant ShopeePay secara realtime
//     -> lunas: sidecar POST callback ke Node
//        (header x-paygateme-secret) -> lisensi aktif otomatis.
//
// Login merchant dilakukan SEKALI secara interaktif oleh owner memakai
// tool upstream (cmd/login), session JSON-nya dipakai ulang di sini.
// Library: https://github.com/hirotomasato/paygateme (MIT, unofficial).
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/hirotomasato/paygateme/core"
	"github.com/hirotomasato/paygateme/payment"
	"github.com/hirotomasato/paygateme/shopee"
	"github.com/hirotomasato/paygateme/utils"
)

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func persistSession(path string) func(shopee.Session) error {
	return func(s shopee.Session) error {
		data, err := json.MarshalIndent(s, "", "  ")
		if err != nil {
			return err
		}
		return os.WriteFile(path, data, 0o600)
	}
}

type server struct {
	svc          *payment.Service
	provider     *shopee.Provider
	apiSecret    string
	callbackURL  string
	callbackSec  string
}

func (s *server) paymentJSON(p core.Payment) map[string]any {
	out := map[string]any{
		"id":           p.ID,
		"reference":    p.Reference,
		"baseAmount":   p.BaseAmount,
		"uniqueAmount": p.UniqueAmount,
		"qrString":     p.QRString,
		"status":       string(p.Status),
		"expiresAt":    p.ExpiresAt.Format(time.RFC3339),
	}
	return out
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func (s *server) authorized(r *http.Request) bool {
	if s.apiSecret == "" {
		return true // bind loopback adalah pagarnya bila secret kosong
	}
	return r.Header.Get("x-paygateme-secret") == s.apiSecret
}

func (s *server) guard(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.authorized(r) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
			return
		}
		next(w, r)
	}
}

func (s *server) createPayment(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Reference string `json:"reference"`
		Amount    int64  `json:"amount"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Amount <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "reference dan amount (>0) diperlukan"})
		return
	}
	p, err := s.svc.CreatePayment(r.Context(), payment.CreatePaymentInput{
		Amount:    req.Amount,
		Reference: req.Reference,
	})
	if err != nil {
		log.Printf("createPayment gagal: %v", err)
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error()})
		return
	}
	if p.QRString == "" {
		_, _ = s.svc.CancelPayment(r.Context(), p.ID)
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": "QRString kosong — PAYGATEME_STATIC_QRIS belum terikat ke provider"})
		return
	}
	writeJSON(w, http.StatusCreated, s.paymentJSON(p))
}

func (s *server) getPayment(w http.ResponseWriter, r *http.Request) {
	p, err := s.svc.GetPayment(r.Context(), r.PathValue("id"))
	if err != nil || p == nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "tidak ditemukan"})
		return
	}
	writeJSON(w, http.StatusOK, s.paymentJSON(*p))
}

func (s *server) cancelPayment(w http.ResponseWriter, r *http.Request) {
	p, err := s.svc.CancelPayment(r.Context(), r.PathValue("id"))
	if err != nil || p == nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "tidak ditemukan"})
		return
	}
	writeJSON(w, http.StatusOK, s.paymentJSON(*p))
}

func (s *server) health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":           true,
		"authenticated": s.provider.Authenticated(),
		"running":      s.svc.IsRunning(),
	})
}

// callbackPayment mengirim kejadian lunas ke server Node dengan retry singkat.
func (s *server) callbackPayment(p core.Payment) {
	if s.callbackURL == "" {
		log.Printf("payment lunas %s tapi PAYGATEME_CALLBACK_URL kosong — callback dilewati", p.ID)
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"reference":    p.Reference,
		"paymentId":    p.ID,
		"uniqueAmount": p.UniqueAmount,
		"baseAmount":   p.BaseAmount,
		"status":       "paid",
	})
	for attempt := 1; attempt <= 3; attempt++ {
		req, err := http.NewRequest(http.MethodPost, s.callbackURL, bytes.NewReader(payload))
		if err != nil {
			log.Printf("callback build gagal: %v", err)
			return
		}
		req.Header.Set("Content-Type", "application/json")
		if s.callbackSec != "" {
			req.Header.Set("x-paygateme-secret", s.callbackSec)
		}
		client := &http.Client{Timeout: 10 * time.Second}
		resp, err := client.Do(req)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				log.Printf("callback lunas terkirim: %s (reference=%s)", p.ID, p.Reference)
				return
			}
			log.Printf("callback lunas HTTP %d (percobaan %d)", resp.StatusCode, attempt)
		} else {
			log.Printf("callback lunas gagal: %v (percobaan %d)", err, attempt)
		}
		time.Sleep(time.Duration(attempt*2) * time.Second)
	}
	log.Printf("callback lunas GAGAL setelah retry untuk %s — rekonsiliasi status via GET /payments/%s tetap tersedia", p.ID, p.ID)
}

func main() {
	sessionPath := os.Getenv("PAYGATEME_SESSION_FILE")
	if sessionPath == "" {
		log.Fatalf("PAYGATEME_SESSION_FILE wajib diisi (hasil login OTP via cmd/login upstream)")
	}
	data, err := os.ReadFile(sessionPath)
	if err != nil {
		log.Fatalf("baca session file: %v", err)
	}
	var sess shopee.Session
	if err := json.Unmarshal(data, &sess); err != nil {
		log.Fatalf("session JSON tidak terbaca: %v", err)
	}

	provider := shopee.NewProvider(shopee.ProviderConfig{
		Session:          &sess,
		StaticQris:       os.Getenv("PAYGATEME_STATIC_QRIS"),
		DeviceReport:     shopee.DeviceRiskBlob,
		Logger:           utils.NewConsoleLogger(utils.LevelInfo),
		OnSessionUpdated: persistSession(sessionPath),
	})

	ctx := context.Background()
	if !provider.Authenticated() {
		log.Fatalf("session ShopeePay tidak terautentikasi/expired — login ulang interaktif: go run ./paygateme/cmd/login -save %s", sessionPath)
	}
	// Pilih store bila sesi belum punya (auto bila tepat satu store).
	if s := provider.ExportSession(); s != nil && s.StoreID == "" {
		stores, err := provider.ListStores(ctx)
		if err != nil {
			log.Fatalf("listStores: %v (jalankan cmd/login upstream sekali untuk memilih store)", err)
		}
		if len(stores) == 1 {
			if _, err := provider.SelectStore(ctx, stores[0].ID); err != nil {
				log.Fatalf("selectStore: %v", err)
			}
		} else {
			log.Fatalf("merchant punya %d store — pilih store sekali via cmd/login upstream agar StoreID tersimpan", len(stores))
		}
	}
	if _, err := provider.RefreshSession(ctx); err != nil {
		log.Printf("refresh sesi awal dilewati: %v", err)
	}

	svc, err := provider.Payments()
	if err != nil {
		log.Fatalf("payments service: %v", err)
	}

	s := &server{
		svc:         svc,
		provider:    provider,
		apiSecret:   envOr("PAYGATEME_API_SECRET", os.Getenv("PAYGATEME_SECRET")),
		callbackURL: os.Getenv("PAYGATEME_CALLBACK_URL"),
		callbackSec: envOr("PAYGATEME_CALLBACK_SECRET", os.Getenv("PAYGATEME_SECRET")),
	}
	svc.OnPaid(s.callbackPayment)
	svc.OnError(func(err error) {
		log.Printf("payment service error: %v", err)
	})
	svc.Start()
	defer svc.Stop()

	mux := http.NewServeMux()
	mux.HandleFunc("POST /payments", s.guard(s.createPayment))
	mux.HandleFunc("GET /payments/{id}", s.guard(s.getPayment))
	mux.HandleFunc("DELETE /payments/{id}", s.guard(s.cancelPayment))
	mux.HandleFunc("GET /health", s.health)

	addr := envOr("PAYGATEME_HTTP_ADDR", "127.0.0.1:8091")
	httpServer := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Printf("paygateme-sidecar listen %s (authenticated=%v)", addr, provider.Authenticated())
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	fmt.Println("shutting down...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
}
