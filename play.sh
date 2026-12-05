#!/usr/bin/env sh
# Cross-Platform Local HTTP Server for BumCraft (macOS / Linux + Wi-Fi Phones & Tablets)
PORT="${1:-8080}"
DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$DIR" || exit 1

URL="http://localhost:${PORT}/"
echo "================================================="
echo "  BumCraft Cross-Platform Server: $URL"
echo "  (Open your machine's LAN IP:${PORT} on phones/tablets)"
echo "  Press Ctrl+C to stop."
echo "================================================="

if [ "${NO_BROWSER:-0}" != "1" ]; then
  if command -v open >/dev/null 2>&1; then open "$URL";
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 &
  fi
fi

exec python3 -c "
import http.server, mimetypes
mimetypes.add_type('application/javascript', '.js')
mimetypes.add_type('text/css', '.css')
http.server.ThreadingHTTPServer(('0.0.0.0', int('$PORT')), http.server.SimpleHTTPRequestHandler).serve_forever()
"
