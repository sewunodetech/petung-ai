#!/usr/bin/env bash
set -euo pipefail

if [[ "$EUID" -ne 0 ]]; then
  echo "Jalankan dengan sudo bash setup-transcribe.sh" >&2
  exit 1
fi

app_dir=/opt/sebut-transcribe
state_dir=/var/lib/sebut-transcribe
config_dir=/etc/sebut-transcribe
model="${WHISPER_MODEL:-large-v3-turbo}"
threads="${CPU_THREADS:-2}"
if [[ ! "$model" =~ ^[a-zA-Z0-9][a-zA-Z0-9_./-]*$ || ! "$threads" =~ ^[1-9][0-9]*$ ]]; then
  echo "WHISPER_MODEL atau CPU_THREADS tidak valid." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends python3 python3-venv ffmpeg curl ca-certificates
if ! id sebut-transcribe >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --home-dir "$state_dir" --shell /usr/sbin/nologin sebut-transcribe
fi
install -d -m 0755 "$app_dir"
install -d -m 0700 "$config_dir"
install -d -m 0700 -o sebut-transcribe -g sebut-transcribe "$state_dir" "$state_dir/hf-cache"
/usr/bin/python3 -m venv "$app_dir/venv"
"$app_dir/venv/bin/pip" install 'faster-whisper==1.2.1' 'fastapi>=0.116,<1' 'uvicorn>=0.35,<1' 'python-multipart>=0.0.22,<1'

cat > "$app_dir/server.py" <<'PYTHON'
import asyncio
import os
import secrets
import subprocess
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from faster_whisper import WhisperModel
import numpy as np

MODEL = os.environ["WHISPER_MODEL"]
TOKEN = os.environ["SEBUT_TRANSCRIBE_TOKEN"]
MAX_AUDIO = 8 * 1024 * 1024
inference = asyncio.Lock()
model = None


def authorize(request):
    authorization = request.headers.get("authorization", "").encode()
    if not secrets.compare_digest(authorization, f"Bearer {TOKEN}".encode()):
        raise HTTPException(401, "Authorization required")


@asynccontextmanager
async def lifespan(_app):
    global model
    model = await asyncio.to_thread(
        WhisperModel, MODEL, device="cpu", compute_type="int8",
        cpu_threads=int(os.environ["CPU_THREADS"]), local_files_only=True,
    )
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


class BodyLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] != "POST":
            return await self.app(scope, receive, send)
        total = 0

        async def bounded_receive():
            nonlocal total
            message = await receive()
            total += len(message.get("body", b""))
            if total > MAX_AUDIO + 64 * 1024:
                raise HTTPException(413, "Audio too large")
            return message

        await self.app(scope, bounded_receive, send)


app.add_middleware(BodyLimit)


@app.get("/healthz")
async def health():
    return {"status": "ok", "model": MODEL}


def recognize(audio, prompt):
    decoded = subprocess.run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-protocol_whitelist", "pipe",
         "-i", "pipe:0", "-t", "60", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"],
        input=audio, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=15, check=True,
    )
    segments, _ = model.transcribe(
        np.frombuffer(decoded.stdout, dtype="<f4"), language="id",
        initial_prompt=prompt or None, vad_filter=True,
    )
    return " ".join(segment.text.strip() for segment in segments).strip()


@app.post("/v1/transcribe")
async def transcribe(request: Request):
    authorize(request)
    if inference.locked():
        raise HTTPException(429, "Whisper busy", headers={"Retry-After": "2"})
    async with inference:
        async with request.form(max_files=1, max_fields=1, max_part_size=4096) as form:
            audio = form.get("audio")
            if audio is None or isinstance(audio, str) or not audio.size:
                raise HTTPException(400, "Missing audio")
            if audio.size > MAX_AUDIO:
                raise HTTPException(413, "Audio too large")
            try:
                text = await asyncio.to_thread(recognize, await audio.read(), str(form.get("prompt", ""))[:600])
            except subprocess.TimeoutExpired:
                raise HTTPException(503, "Audio decoding timed out") from None
            except (subprocess.CalledProcessError, ValueError):
                raise HTTPException(400, "Invalid audio") from None
    return {"text": text, "language": "id-ID"}

PYTHON

if [[ ! -s "$config_dir/token.env" ]]; then
  (umask 077; python3 -c 'import secrets; print("SEBUT_TRANSCRIBE_TOKEN=" + secrets.token_hex(32))' > "$config_dir/token.env")
fi
chmod 0600 "$config_dir/token.env"
cat > "$config_dir/service.env" <<ENV
HF_HOME=$state_dir/hf-cache
WHISPER_MODEL=$model
CPU_THREADS=$threads
ENV
chmod 0600 "$config_dir/service.env"

echo "Mengunduh model $model dari Hugging Face"
runuser -u sebut-transcribe -- env HF_HOME="$state_dir/hf-cache" \
  "$app_dir/venv/bin/python" -c 'from faster_whisper import download_model; import sys; download_model(sys.argv[1])' "$model"

cat > /etc/systemd/system/sebut-transcribe.service <<UNIT
[Unit]
Description=Sebut AI Whisper Transcribe
After=network.target

[Service]
Type=simple
User=sebut-transcribe
Group=sebut-transcribe
WorkingDirectory=$app_dir
EnvironmentFile=$config_dir/token.env
EnvironmentFile=$config_dir/service.env
ExecStart=$app_dir/venv/bin/uvicorn server:app --host 127.0.0.1 --port 8067 --workers 1 --limit-concurrency 16 --no-access-log
Restart=on-failure
RestartSec=3
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable sebut-transcribe.service
systemctl restart sebut-transcribe.service
for ((attempt = 0; attempt < 60; attempt++)); do
  if curl -fsS --max-time 2 http://127.0.0.1:8067/healthz 2>/dev/null; then
    echo
    echo "Arahkan Cloudflare Tunnel ke http://127.0.0.1:8067"
    echo "Konfigurasi token ada di $config_dir/token.env"
    exit 0
  fi
  sleep 2
done
echo "Service belum sehat. Cek journalctl -u sebut-transcribe.service -n 50" >&2
exit 1
