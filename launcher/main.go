// World Simulator launcher.
//
// A tiny program that carries the whole game inside it: it serves the game's files on this
// computer only (127.0.0.1) and opens them in an app window of the installed browser
// (Edge, Chrome, Brave or Chromium; otherwise the default browser). Nothing is installed and
// nothing is downloaded. When the game window is closed, the launcher exits by itself.
package main

import (
	"embed"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
)

//go:embed all:web
var webFS embed.FS

const (
	basePort     = 37373
	appName      = "World Simulator"
	marker       = "world-simulator"
	firstPing    = 180 * time.Second // time allowed for the browser to open the page
	silence      = 300 * time.Second // background windows ping rarely: be patient
	afterGoodbye = 6 * time.Second
)

func dataDir() string {
	var base string
	switch runtime.GOOS {
	case "windows":
		base = os.Getenv("LOCALAPPDATA")
		if base == "" {
			base = os.Getenv("APPDATA")
		}
	case "darwin":
		home, _ := os.UserHomeDir()
		base = filepath.Join(home, "Library", "Application Support")
	default:
		base = os.Getenv("XDG_DATA_HOME")
		if base == "" {
			home, _ := os.UserHomeDir()
			base = filepath.Join(home, ".local", "share")
		}
	}
	if base == "" {
		base = os.TempDir()
	}
	return filepath.Join(base, "WorldSimulator")
}

// alreadyRunning reports whether our own server answers on the port.
func alreadyRunning(port int) bool {
	c := http.Client{Timeout: 700 * time.Millisecond}
	resp, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/__whoami", port))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return strings.TrimSpace(string(b)) == marker
}

func listen() (net.Listener, int, bool) {
	for p := basePort; p < basePort+20; p++ {
		ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p))
		if err == nil {
			return ln, p, false
		}
		if alreadyRunning(p) {
			return nil, p, true
		}
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatalf("não foi possível abrir uma porta local: %v", err)
	}
	return ln, ln.Addr().(*net.TCPAddr).Port, false
}

func exists(p string) bool {
	if p == "" {
		return false
	}
	_, err := os.Stat(p)
	return err == nil
}

// browserCandidates lists Chromium-based browsers that can open a page as an app window.
func browserCandidates() []string {
	switch runtime.GOOS {
	case "windows":
		pf := os.Getenv("ProgramFiles")
		pf86 := os.Getenv("ProgramFiles(x86)")
		local := os.Getenv("LOCALAPPDATA")
		return []string{
			filepath.Join(pf86, `Microsoft\Edge\Application\msedge.exe`),
			filepath.Join(pf, `Microsoft\Edge\Application\msedge.exe`),
			filepath.Join(pf, `Google\Chrome\Application\chrome.exe`),
			filepath.Join(pf86, `Google\Chrome\Application\chrome.exe`),
			filepath.Join(local, `Google\Chrome\Application\chrome.exe`),
			filepath.Join(pf, `BraveSoftware\Brave-Browser\Application\brave.exe`),
			filepath.Join(local, `BraveSoftware\Brave-Browser\Application\brave.exe`),
			filepath.Join(local, `Chromium\Application\chrome.exe`),
		}
	case "darwin":
		return []string{
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
			"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
			"/Applications/Chromium.app/Contents/MacOS/Chromium",
		}
	default:
		var out []string
		for _, name := range []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable", "brave-browser"} {
			if p, err := exec.LookPath(name); err == nil {
				out = append(out, p)
			}
		}
		return out
	}
}

func openBrowser(url, dir string) {
	profile := filepath.Join(dir, "janela")
	for _, b := range browserCandidates() {
		if !exists(b) {
			continue
		}
		cmd := exec.Command(b,
			"--app="+url,
			"--user-data-dir="+profile,
			"--no-first-run",
			"--no-default-browser-check",
			"--start-maximized",
			"--disable-features=Translate",
		)
		if err := cmd.Start(); err == nil {
			log.Printf("janela aberta com %s", b)
			go cmd.Wait()
			return
		} else {
			log.Printf("não abriu %s: %v", b, err)
		}
	}
	// Default browser.
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		log.Printf("não foi possível abrir o navegador: %v", err)
		fmt.Printf("\n%s está pronto. Abra este endereço no navegador:\n  %s\n\n", appName, url)
		return
	}
	go cmd.Wait()
	log.Printf("aberto no navegador padrão")
}

func main() {
	dir := dataDir()
	_ = os.MkdirAll(dir, 0o755)
	if f, err := os.OpenFile(filepath.Join(dir, "launcher.log"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644); err == nil {
		log.SetOutput(io.MultiWriter(f, os.Stderr))
	}
	noBrowser := len(os.Args) > 1 && os.Args[1] == "--sem-navegador"

	ln, port, running := listen()
	url := fmt.Sprintf("http://127.0.0.1:%d/", port)
	if running {
		// The game is already open: just bring up another window on it.
		log.Printf("já em execução na porta %d", port)
		if !noBrowser {
			openBrowser(url, dir)
		}
		return
	}

	sub, err := fs.Sub(webFS, "web")
	if err != nil {
		log.Fatalf("arquivos do jogo ausentes: %v", err)
	}
	var lastPing atomic.Int64
	var pinged atomic.Bool
	var goodbye atomic.Int64
	files := http.FileServer(http.FS(sub))
	mux := http.NewServeMux()
	mux.HandleFunc("/__whoami", func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, marker)
	})
	mux.HandleFunc("/__ping", func(w http.ResponseWriter, r *http.Request) {
		lastPing.Store(time.Now().UnixNano())
		pinged.Store(true)
		goodbye.Store(0)
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("/__bye", func(w http.ResponseWriter, r *http.Request) {
		goodbye.Store(time.Now().UnixNano())
		w.WriteHeader(http.StatusNoContent)
	})
	// The page learns that it runs inside the desktop app (it then reports that its window is open).
	indexHTML, _ := fs.ReadFile(sub, "index.html")
	page := strings.Replace(string(indexHTML), "</head>", "<script>window.__WS_DESKTOP = 1;</script></head>", 1)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" || r.URL.Path == "/index.html" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-cache")
			_, _ = io.WriteString(w, page)
			return
		}
		// Hashed assets can be cached; the page itself must always be fresh.
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	})
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Fatalf("servidor: %v", err)
		}
	}()
	log.Printf("%s em %s", appName, url)
	if !noBrowser {
		openBrowser(url, dir)
	} else {
		fmt.Printf("%s em %s\n", appName, url)
	}

	start := time.Now()
	for {
		time.Sleep(time.Second)
		if noBrowser {
			continue
		}
		now := time.Now()
		if !pinged.Load() {
			if now.Sub(start) > firstPing {
				log.Printf("a janela do jogo não abriu; encerrando")
				return
			}
			continue
		}
		if g := goodbye.Load(); g != 0 && now.Sub(time.Unix(0, g)) > afterGoodbye {
			log.Printf("janela fechada; encerrando")
			return
		}
		if now.Sub(time.Unix(0, lastPing.Load())) > silence {
			log.Printf("sem sinal da janela; encerrando")
			return
		}
	}
}
