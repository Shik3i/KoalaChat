"""Initialize the volumes used by the local MatrixRTC lab."""

import json
import os
from pathlib import Path
from secrets import token_hex

os.chown("/data", 991, 991)
registration = Path("/registration/lk-jwt.json")
if not registration.exists():
    config = {
        "id": "koalachat-lab-livekit",
        "as_token": token_hex(32),
        "hs_token": token_hex(32),
        "sender_localpart": "_lk_jwt_service",
        "namespaces": {"users": [{"exclusive": False, "regex": "@.*:koalachat-rtc[.]test"}]},
        "url": None,
        "io.element.msc4502.scopes": ["urn:matrix:client:io.element.msc4502:rooms:is_joined"],
        "io.element.msc4512.proxy_prefix": "rtc/livekit",
        "io.element.msc4512.proxy_url": "http://livekit:8080",
    }
    staging = registration.with_suffix(".tmp")
    staging.write_text(json.dumps(config), encoding="utf-8")
    staging.chmod(0o644)
    staging.replace(registration)
