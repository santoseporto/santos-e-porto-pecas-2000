#!/usr/bin/env python3
import base64
import json
import mimetypes
import os
import re
import sys
import uuid
import hmac
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
UPLOADS_DIR = PUBLIC_DIR / "uploads"
DATA_FILE = BASE_DIR / "data" / "catalog.json"

UPLOADS_DIR.mkdir(parents=True, exist_ok=True)


def load_data():
    with DATA_FILE.open("r", encoding="utf-8") as f:
        return json.load(f)


def public_data(data):
    """Never expose admin credentials or supplier costs to visitors."""
    clean = json.loads(json.dumps(data))
    clean.get("settings", {}).pop("adminPin", None)
    for part in clean.get("parts", []):
        part.pop("costPrice", None)
    return clean


def admin_authorized(handler, body=None):
    expected = os.environ.get("CATALOG_ADMIN_PIN", "")
    if not expected:
        return False
    provided = handler.headers.get("X-Admin-Pin", "")
    if not provided and isinstance(body, dict):
        provided = str(body.get("pin", ""))
    return bool(provided) and hmac.compare_digest(provided, expected)


def save_data(payload):
    tmp_file = DATA_FILE.with_suffix(".json.tmp")
    with tmp_file.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    os.replace(tmp_file, DATA_FILE)


class CatalogHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    def log_message(self, format, *args):
        sys.stderr.write("[Santos&Porto] %s - %s\n" % (self.address_string(), format % args))

    def _send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/catalog":
            try:
                self._send_json(public_data(load_data()))
            except Exception as e:
                self._send_json({"error": str(e)}, status=500)
            return

        if parsed.path == "/api/health":
            self._send_json({"ok": True, "service": "santos-e-porto-pecas"})
            return

        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        try:
            body = self._read_json()
        except Exception as e:
            self._send_json({"error": f"JSON inválido: {e}"}, status=400)
            return

        if parsed.path == "/api/admin-login":
            if admin_authorized(self, body):
                self._send_json({"ok": True})
            else:
                self._send_json({"error": "PIN inválido ou modo ADM não configurado"}, status=403)
            return

        if not admin_authorized(self, body):
            self._send_json({"error": "Modo ADM não autorizado"}, status=403)
            return

        if parsed.path == "/api/parts":
            data = load_data()
            part = {
                "id": body.get("id") or f"sp-{uuid.uuid4().hex[:8]}",
                "sku": str(body.get("sku", "")).strip().upper() or f"SP-{uuid.uuid4().hex[:6].upper()}",
                "oemCodes": body.get("oemCodes") or [],
                "name": str(body.get("name", "Nova Peça")).strip(),
                "category": body.get("category") or "outras",
                "brand": str(body.get("brand", "Santos & Porto")).strip(),
                "models": body.get("models") or [],
                "costPrice": round(float(body.get("costPrice", 0) or 0), 2),
                "salePrice": round(float(body.get("salePrice", 0) or 0), 2),
                "stock": int(body.get("stock", 0) or 0),
                "unit": str(body.get("unit", "UN")).strip().upper() or "UN",
                "imageUrl": str(body.get("imageUrl", "")).strip(),
                "description": str(body.get("description", "")).strip(),
                "specs": body.get("specs") if isinstance(body.get("specs"), dict) else {},
            }
            data["parts"].insert(0, part)
            save_data(data)
            self._send_json({"ok": True, "part": part}, status=201)
            return

        if parsed.path == "/api/bulk-markup":
            data = load_data()
            category = body.get("category", "all")
            mode = body.get("mode", "adjust_sale")
            pct = float(body.get("percent", 0))
            updated = 0
            for part in data["parts"]:
                if category != "all" and part.get("category") != category:
                    continue
                if mode == "markup_from_cost":
                    base = float(part.get("costPrice", 0) or 0)
                    if base > 0:
                        part["salePrice"] = round(base * (1.0 + pct / 100.0), 2)
                        updated += 1
                else:
                    base = float(part.get("salePrice", 0) or 0)
                    part["salePrice"] = max(0.0, round(base * (1.0 + pct / 100.0), 2))
                    updated += 1
            save_data(data)
            self._send_json({"ok": True, "updated": updated, "parts": public_data(data)["parts"]})
            return

        if parsed.path == "/api/import":
            data = load_data()
            incoming = body.get("parts") or []
            mode = body.get("mode", "merge")
            apply_margin = body.get("applyMarginPct")
            if mode == "replace":
                data["parts"] = []

            existing_by_sku = {p["sku"].upper(): p for p in data["parts"]}
            added = 0
            updated = 0
            for raw in incoming:
                sku = str(raw.get("sku", "")).strip().upper()
                if not sku:
                    sku = f"SP-{uuid.uuid4().hex[:6].upper()}"
                cost = round(float(raw.get("costPrice", 0) or 0), 2)
                sale = round(float(raw.get("salePrice", 0) or 0), 2)
                if apply_margin is not None and cost > 0 and sale == 0:
                    sale = round(cost * (1.0 + float(apply_margin) / 100.0), 2)
                elif apply_margin is not None and cost > 0 and body.get("forceMargin"):
                    sale = round(cost * (1.0 + float(apply_margin) / 100.0), 2)

                record = {
                    "id": raw.get("id") or f"sp-{uuid.uuid4().hex[:8]}",
                    "sku": sku,
                    "oemCodes": raw.get("oemCodes") if isinstance(raw.get("oemCodes"), list) else [],
                    "name": str(raw.get("name", "Peça Importada")).strip(),
                    "category": raw.get("category") or "outras",
                    "brand": str(raw.get("brand", "Multimarcas")).strip(),
                    "models": raw.get("models") if isinstance(raw.get("models"), list) else [],
                    "costPrice": cost,
                    "salePrice": sale,
                    "stock": int(raw.get("stock", 1) or 0),
                    "unit": str(raw.get("unit", "UN")).strip().upper() or "UN",
                    "imageUrl": str(raw.get("imageUrl", "")).strip(),
                    "description": str(raw.get("description", "")).strip(),
                    "specs": raw.get("specs") if isinstance(raw.get("specs"), dict) else {},
                }
                if sku in existing_by_sku:
                    target = existing_by_sku[sku]
                    record["id"] = target["id"]
                    target.update(record)
                    updated += 1
                else:
                    data["parts"].append(record)
                    existing_by_sku[sku] = record
                    added += 1

            save_data(data)
            self._send_json({"ok": True, "added": added, "updated": updated, "parts": public_data(data)["parts"]})
            return

        if parsed.path == "/api/settings":
            data = load_data()
            allowed = {
                "companyName",
                "portalTitle",
                "whatsapp",
                "whatsappDisplay",
                "phoneDisplay",
                "address",
                "defaultMarginPct",
                "showPricesToPublic",
            }
            for k, v in body.items():
                if k in allowed:
                    data["settings"][k] = v
            save_data(data)
            self._send_json({"ok": True, "settings": public_data(data)["settings"]})
            return

        if parsed.path == "/api/upload-image":
            data_url = str(body.get("dataUrl", ""))
            match = re.match(r"^data:image/([a-zA-Z0-9+.-]+);base64,(.+)$", data_url)
            if not match:
                self._send_json({"error": "Formato de imagem inválido"}, status=400)
                return
            ext = match.group(1).lower().replace("jpeg", "jpg")
            if ext not in {"png", "jpg", "webp", "gif", "svg+xml"}:
                self._send_json({"error": "Extensão não suportada"}, status=400)
                return
            if ext == "svg+xml":
                ext = "svg"
            raw_bytes = base64.b64decode(match.group(2))
            filename = f"part-{uuid.uuid4().hex[:10]}.{ext}"
            out_path = UPLOADS_DIR / filename
            out_path.write_bytes(raw_bytes)
            self._send_json({"ok": True, "imageUrl": f"/uploads/{filename}"})
            return

        self._send_json({"error": "Rota não encontrada"}, status=404)

    def do_PATCH(self):
        if not admin_authorized(self):
            self._send_json({"error": "Modo ADM não autorizado"}, status=403)
            return
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/parts/"):
            part_id = parsed.path.split("/api/parts/", 1)[1]
            try:
                body = self._read_json()
            except Exception as e:
                self._send_json({"error": str(e)}, status=400)
                return
            data = load_data()
            for part in data["parts"]:
                if part["id"] == part_id:
                    for key in [
                        "sku",
                        "oemCodes",
                        "name",
                        "category",
                        "brand",
                        "models",
                        "costPrice",
                        "salePrice",
                        "stock",
                        "unit",
                        "imageUrl",
                        "description",
                        "specs",
                    ]:
                        if key in body:
                            val = body[key]
                            if key in ("costPrice", "salePrice"):
                                val = round(float(val or 0), 2)
                            elif key == "stock":
                                val = int(val or 0)
                            part[key] = val
                    save_data(data)
                    self._send_json({"ok": True, "part": part})
                    return
            self._send_json({"error": "Peça não encontrada"}, status=404)
            return

        self._send_json({"error": "Rota não encontrada"}, status=404)

    def do_DELETE(self):
        if not admin_authorized(self):
            self._send_json({"error": "Modo ADM não autorizado"}, status=403)
            return
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/parts/"):
            part_id = parsed.path.split("/api/parts/", 1)[1]
            data = load_data()
            before = len(data["parts"])
            data["parts"] = [p for p in data["parts"] if p["id"] != part_id]
            if len(data["parts"]) == before:
                self._send_json({"error": "Peça não encontrada"}, status=404)
                return
            save_data(data)
            self._send_json({"ok": True, "deleted": part_id})
            return

        self._send_json({"error": "Rota não encontrada"}, status=404)


def main():
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("127.0.0.1", port), CatalogHandler)
    print(f"Santos & Porto Peças rodando em http://127.0.0.1:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor encerrado.")


if __name__ == "__main__":
    main()
