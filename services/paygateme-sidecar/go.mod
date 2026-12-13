module arkxmotion-studio/services/paygateme-sidecar

go 1.26.2

require github.com/hirotomasato/paygateme v0.0.0

// Library upstream TIDAK di-vendor ke repo ini. Clone ke folder paygateme/
// di samping file ini (lihat README.md), lalu jalankan: go mod tidy
replace github.com/hirotomasato/paygateme => ./paygateme
