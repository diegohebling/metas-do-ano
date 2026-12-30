#!/usr/bin/env python3
"""Deploy dist-worker/worker.js to Cloudflare Workers via the Muse
Cloudflare connector. Free tier; KV binding METAS_KV for durable data.
SESSION_SECRET is generated once and set as a Worker secret if missing;
it is never printed or committed."""
import json
import secrets
import subprocess

KV_ID = "ae20193a97264abd9f398d620d115a45"
worker = open("/home/hatch/workspace/metas-do-ano/dist-worker/worker.js").read()
metadata = {
    "main_module": "worker.js",
    "compatibility_date": "2026-12-01",
    "bindings": [
        {"type": "kv_namespace", "name": "METAS_KV", "namespace_id": KV_ID},
        {
            "type": "plain_text",
            "name": "GOOGLE_CLIENT_ID",
            "text": "32637085691-b7dvl4r2p68rnu710c9a26ukd4qlbhun.apps.googleusercontent.com",
        },
        {
            "type": "plain_text",
            "name": "ALLOWED_EMAILS",
            "text": "hebling@gmail.com,diegoluizhebling1@gmail.com",
        },
    ],
}
secret = secrets.token_hex(32)
code = (
    "async () => { const worker = " + json.dumps(worker) + ";"
    " const metadata = " + json.dumps(metadata) + ";"
    " const form = new FormData();"
    " form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));"
    " form.append('worker.js', new Blob([worker], { type: 'application/javascript+module' }), 'worker.js');"
    " const up = await cloudflare.request({ method: 'PUT', path: `/accounts/${accountId}/workers/scripts/metas-do-ano`, body: form });"
    " const secretsList = await cloudflare.request({ method: 'GET', path: `/accounts/${accountId}/workers/scripts/metas-do-ano/secrets` });"
    " let secretSet = 'existing';"
    " if (!secretsList.result.some(s => s.name === 'SESSION_SECRET')) {"
    "   await cloudflare.request({ method: 'PUT', path: `/accounts/${accountId}/workers/scripts/metas-do-ano/secrets`, body: { name: 'SESSION_SECRET', text: " + json.dumps(secret) + ", type: 'secret_text' } });"
    "   secretSet = 'created';"
    " }"
    " const sub = await cloudflare.request({ method: 'POST', path: `/accounts/${accountId}/workers/scripts/metas-do-ano/subdomain`, body: { enabled: true } });"
    " return { deployed: up.success, secretSet, subdomain: sub.result }; }"
)
out = subprocess.run(
    ["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", json.dumps({"code": code})],
    capture_output=True, text=True, timeout=180,
)
print(out.stdout[-800:])
print(out.stderr[-300:])
